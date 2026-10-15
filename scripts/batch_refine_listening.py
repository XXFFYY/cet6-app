#!/usr/bin/env python3
"""Batch refine all CET-6 listening transcripts with Gemini 3.8 Flash via CPA.

Preserves exact sentence boundaries (start_ms, end_ms, sentence_id) while correcting
ASR homophones, proper nouns, numbers, and stutters using exam questions as anchors.
"""
from __future__ import annotations

import argparse
import copy
import glob
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

APP = Path('/home/ubuntu/cet6-app')
PUBLIC_DATA_DIR = APP / 'public/data/listening'
BUNDLE_PATH = APP / 'src/assets/all_listening_bundle.json'
CACHE_DIR = APP / 'verification/refinement-cache'
CACHE_DIR.mkdir(parents=True, exist_ok=True)

ENDPOINT = 'http://127.0.0.1:8317/v1/chat/completions'
MODEL = 'gemini-3.8-flash-high'
TIMEOUT_SECONDS = 35

def load_env_key() -> str:
    value = os.environ.get('CPA_API_KEY', '').strip()
    env_path = Path('/home/ubuntu/.hermes-personal/.env')
    if not value and env_path.exists():
        for line in env_path.read_text().splitlines():
            if line.startswith('CPA_API_KEY='):
                value = line.split('=', 1)[1].strip().strip('\"\'')
                break
    if not value:
        raise RuntimeError('CPA_API_KEY is missing from environment and /home/ubuntu/.hermes-personal/.env')
    return value

def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()

def atomic_json(path: Path, value: object, indent: int | None = 2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + f'.tmp.{os.getpid()}')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + '\n')
    temporary.replace(path)

def clean_refined_text(text: str) -> str:
    value = re.sub(r'\s+', ' ', text.strip())
    value = value.replace('"', '').replace('“', '').replace('”', '')
    value = re.sub(r'\bwhen\s+when\b', 'when', value, flags=re.I)
    value = re.sub(r'\bto\s+to\b', 'to', value, flags=re.I)
    value = re.sub(r'\bin\s+in\b', 'in', value, flags=re.I)
    value = re.sub(r'\bthat\s+that\b', 'that', value, flags=re.I)
    return value

def question_context(unit: dict) -> list[dict]:
    return [
        {
            'number': q.get('number'),
            'stem': q.get('audio_stem') or q.get('stem'),
            'options': q.get('options', []),
            'official_answer': q.get('official_answer'),
        }
        for q in unit.get('questions', [])
    ]

def parse_json_content(content: str) -> object:
    cleaned = content.strip()
    cleaned = re.sub(r'^```(?:json)?\s*', '', cleaned, flags=re.I)
    cleaned = re.sub(r'\s*```$', '', cleaned)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r'\[[\s\S]*\]', cleaned)
        if match:
            return json.loads(match.group(0))
        match_obj = re.search(r'\{[\s\S]*\}', cleaned)
        if match_obj:
            return json.loads(match_obj.group(0))
        raise

def request_unit(unit: dict, api_key: str, retries: int = 3) -> list[dict]:
    sentences = [{'sentence_id': item['sentence_id'], 'text': item['text']} for item in unit.get('transcript', [])]
    if not sentences:
        return []

    system = (
        'You are a meticulous CET-6 listening transcript editor. Return JSON only. '
        'Correct the English transcript using the audio-derived text and the supplied exam questions as anchors. '
        'Keep spoken wording and order; repair names, places, academic terms, capitalization, punctuation and obvious ASR homophones. '
        'Remove stutters and duplicated fragments, but do not summarize, translate, add commentary, or invent content. '
        'Every input sentence must produce exactly one output item with the same sentence_id. '
        'Do not merge or split sentences. Return an array of objects with exactly sentence_id and text.'
    )
    user = {
        'unit_id': unit.get('unit_id'),
        'unit_title': unit.get('title'),
        'ground_truth_questions': question_context(unit),
        'sentences': sentences,
    }
    payload = {
        'model': MODEL,
        'thinking': {'type': 'disabled'},
        'thinking_budget': 0,
        'reasoning_effort': 'none',
        'response_format': {'type': 'json_object'},
        'messages': [
            {'role': 'system', 'content': system},
            {'role': 'user', 'content': json.dumps(user, ensure_ascii=False)},
        ],
    }
    request = urllib.request.Request(
        ENDPOINT,
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json'},
        method='POST',
    )
    expected_ids = [item['sentence_id'] for item in sentences]
    last_error = None

    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                if response.status != 200:
                    raise RuntimeError(f'HTTP {response.status}: {response.read().decode(errors="replace")[:300]}')
                body = json.load(response)
            content = body['choices'][0]['message']['content']
            parsed = parse_json_content(content)
            if isinstance(parsed, dict):
                parsed = parsed.get('sentences') or parsed.get('transcript') or parsed.get('items')
            if not isinstance(parsed, list):
                raise ValueError('Response is not a list')

            ids = [item.get('sentence_id') for item in parsed if isinstance(item, dict)]
            if ids != expected_ids or any(not isinstance(item.get('text'), str) or not item.get('text', '').strip() for item in parsed):
                raise ValueError(f'Sentence ID mismatch or empty text: expected {len(expected_ids)}, got {len(ids)}')

            return [{'sentence_id': item['sentence_id'], 'text': clean_refined_text(item['text'])} for item in parsed]
        except Exception as error:
            last_error = error
            if attempt < retries:
                time.sleep(2.0 * (attempt + 1))

    print(f"    [WARN] Unit {unit.get('unit_id')} refinement failed after {retries+1} attempts: {last_error}. Keeping original text.", flush=True)
    return [{'sentence_id': s['sentence_id'], 'text': clean_refined_text(s['text'])} for s in sentences]

def structural_snapshot(paper: dict) -> list[tuple[str, int, int, int]]:
    return [
        (unit['unit_id'], sentence['sentence_id'], sentence['start_ms'], sentence['end_ms'])
        for section in paper.get('sections', [])
        for unit in section.get('units', [])
        for sentence in unit.get('transcript', [])
    ]

def is_already_refined(paper_path: Path) -> bool:
    cache_path = CACHE_DIR / f'{paper_path.stem}.json'
    if cache_path.exists():
        try:
            cache = json.loads(cache_path.read_text())
            if cache.get('status') == 'success':
                return True
        except Exception:
            pass
    # If paper JSON metadata says llm_refined
    try:
        data = json.loads(paper_path.read_text())
        prov = data.get('transcript_provenance', {})
        if prov.get('review_status') == 'llm_refined':
            return True
    except Exception:
        pass
    return False

def refine_single_paper(paper_path: Path, api_key: str, max_unit_workers: int = 4) -> dict:
    paper_id = paper_path.stem
    paper = json.loads(paper_path.read_text())
    original = copy.deepcopy(paper)
    before_snapshot = structural_snapshot(paper)

    units = [u for s in paper.get('sections', []) for u in s.get('units', [])]
    unit_map = {u['unit_id']: u for u in units}
    t0 = time.monotonic()

    refinements = {}
    with ThreadPoolExecutor(max_workers=max_unit_workers) as pool:
        futures = {pool.submit(request_unit, u, api_key): u['unit_id'] for u in units}
        for future in as_completed(futures):
            uid = futures[future]
            try:
                res = future.result()
                refinements[uid] = res
            except Exception as e:
                print(f"    [ERROR] {paper_id} unit {uid}: {e}", flush=True)
                refinements[uid] = [{'sentence_id': s['sentence_id'], 'text': s['text']} for s in unit_map[uid].get('transcript', [])]

    # Apply refined texts
    total_changed = 0
    total_sentences = 0
    for section in paper.get('sections', []):
        for unit in section.get('units', []):
            uid = unit['unit_id']
            by_id = {item['sentence_id']: item['text'] for item in refinements.get(uid, [])}
            for sentence in unit.get('transcript', []):
                sid = sentence['sentence_id']
                if sid in by_id and by_id[sid]:
                    if sentence['text'] != by_id[sid]:
                        total_changed += 1
                        sentence['text'] = by_id[sid]
                total_sentences += 1

    after_snapshot = structural_snapshot(paper)
    assert before_snapshot == after_snapshot, f"{paper_id}: Structural integrity check failed! Timestamps or IDs modified!"

    # Update provenance
    prov = paper.get('transcript_provenance', {})
    prov['review_status'] = 'llm_refined'
    prov['refinement_model'] = MODEL
    prov['refined_at'] = datetime.now(timezone.utc).isoformat()
    paper['transcript_provenance'] = prov

    # Save to public JSON
    atomic_json(paper_path, paper)

    # Save to refinement cache
    cache_record = {
        'paper_id': paper_id,
        'status': 'success',
        'total_sentences': total_sentences,
        'changed_sentences': total_changed,
        'elapsed_seconds': round(time.monotonic() - t0, 2),
        'timestamp': datetime.now(timezone.utc).isoformat()
    }
    atomic_json(CACHE_DIR / f'{paper_id}.json', cache_record)

    return cache_record

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=4, help='Concurrent unit workers per paper')
    parser.add_argument('--force', action='store_true', help='Force re-refine all papers')
    args = parser.parse_args()

    api_key = load_env_key()
    all_papers = sorted(PUBLIC_DATA_DIR.glob('cet6_*.json'))
    
    # Exclude pilot paper if already refined
    pending_papers = []
    for p in all_papers:
        if args.force or not is_already_refined(p):
            pending_papers.append(p)

    print(f"=== CET-6 LLM Listening Transcript Batch Refinement Started at {datetime.now()} ===", flush=True)
    print(f"Total papers: {len(all_papers)}, Already refined: {len(all_papers) - len(pending_papers)}, Pending: {len(pending_papers)}", flush=True)

    if not pending_papers:
        print("All papers already refined! Exiting.", flush=True)
        return

    batch_start = time.monotonic()
    success_count = 0
    fail_count = 0
    total_changed_all = 0

    for idx, paper_path in enumerate(pending_papers, start=1):
        pid = paper_path.stem
        print(f"[{idx}/{len(pending_papers)}] Refining {pid} ...", flush=True)
        try:
            res = refine_single_paper(paper_path, api_key, max_unit_workers=args.workers)
            success_count += 1
            total_changed_all += res['changed_sentences']
            print(f"[{idx}/{len(pending_papers)}] OK: {pid} done in {res['elapsed_seconds']}s ({res['changed_sentences']}/{res['total_sentences']} sentences revised).", flush=True)
        except Exception as err:
            fail_count += 1
            print(f"[{idx}/{len(pending_papers)}] ERROR: Failed on {pid}: {err}", flush=True)

    # Sync into embedded bundle
    print("\nUpdating all_listening_bundle.json ...", flush=True)
    bundle = {}
    for p in all_papers:
        bundle[p.stem] = json.loads(p.read_text())
    atomic_json(BUNDLE_PATH, bundle, indent=None)
    print(f"Updated all_listening_bundle.json ({len(bundle)} papers).", flush=True)

    total_time = time.monotonic() - batch_start
    print(f"\n=== Batch Refinement Finished at {datetime.now()} ===", flush=True)
    print(f"Summary: {success_count} papers refined ({total_changed_all} sentences modified), {fail_count} failed in {total_time/60:.1f} minutes.", flush=True)

if __name__ == '__main__':
    main()
