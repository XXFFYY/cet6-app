#!/usr/bin/env python3
"""Refine the pilot listening transcript with CPA while locking its structure.

The model is allowed to edit sentence text only. IDs, boundaries, unit order,
question data and all other fields are copied from the source on every write.

Examples:
  python3 scripts/refine_listening_transcript.py --dry-run
  python3 scripts/refine_listening_transcript.py --write
  python3 scripts/refine_listening_transcript.py --validate
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'public/data/listening/cet6_2026-06_02.json'
BUNDLE = ROOT / 'src/assets/all_listening_bundle.json'
BASELINE = ROOT / 'verification/transcript-cache/cet6_2026-06_02.before-refinement.json'
REPORT = ROOT / 'verification/listening-transcript-refinement.json'
BACKUP = ROOT / 'verification/transcript-cache/cet6_2026-06_02.before-refinement.json'
ENDPOINT = 'http://127.0.0.1:8317/v1/chat/completions'
MODEL = 'gemini-3.8-flash-high'
TIMEOUT_SECONDS = 45
EXPECTED_COUNTS = {
    'conversation_1': 33,
    'conversation_2': 50,
    'passage_1': 25,
    'passage_2': 29,
    'recording_1': 26,
    'recording_2': 27,
    'recording_3': 26,
}
KNOWN_FIXES = [
    'conversation won. -> Conversation One.',
    'conversation too. -> Conversation Two.',
    'Hauke Egermann: use Dr. Hauke Egermann consistently.',
    'New Horizons, Nature, and Giant\'s Causeway use their standard capitalization and apostrophe.',
    'implementation in tensions / implementation intentions -> implementation intentions.',
    'nearly four-thiffs / four fifths -> nearly four-fifths.',
    'The effective passion on performance -> The effect of passion on performance.',
    'collectivistic cultures users are more likely -> collectivistic cultures are more likely.',
    'Remove accidental repeated words such as when when, to to, and duplicated fragments.',
]


def load_env_key() -> str:
    value = os.environ.get('CPA_API_KEY', '').strip()
    env_path = Path('/home/ubuntu/.hermes-personal/.env')
    if not value and env_path.exists():
        for line in env_path.read_text().splitlines():
            if line.startswith('CPA_API_KEY='):
                value = line.split('=', 1)[1].strip().strip('"\'')
                break
    if not value:
        raise RuntimeError('CPA_API_KEY is missing from the environment and /home/ubuntu/.hermes-personal/.env')
    return value


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def atomic_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def flattened_units(paper: dict) -> list[dict]:
    return [unit for section in paper['sections'] for unit in section['units']]


def structural_snapshot(paper: dict) -> list[tuple[str, int, int, int]]:
    return [
        (unit['unit_id'], sentence['sentence_id'], sentence['start_ms'], sentence['end_ms'])
        for unit in flattened_units(paper)
        for sentence in unit.get('transcript', [])
    ]


def validate_structure(before: dict, after: dict) -> dict:
    before_units = flattened_units(before)
    after_units = flattened_units(after)
    assert [unit['unit_id'] for unit in after_units] == [unit['unit_id'] for unit in before_units]
    assert structural_snapshot(before) == structural_snapshot(after), 'ID or timestamp changed'
    expected = []
    total = 0
    for unit in after_units:
        count = len(unit.get('transcript', []))
        assert count == EXPECTED_COUNTS[unit['unit_id']], f"{unit['unit_id']}: expected {EXPECTED_COUNTS[unit['unit_id']]}, got {count}"
        total += count
        expected.extend(sentence['sentence_id'] for sentence in unit['transcript'])
        for sentence in unit['transcript']:
            assert isinstance(sentence['text'], str) and sentence['text'].strip()
            assert sentence['start_ms'] < sentence['end_ms']
    assert total == 216
    assert expected == list(range(1, 217))
    return {'total_sentences': total, 'unit_counts': {unit['unit_id']: len(unit['transcript']) for unit in after_units}, 'ids_and_timestamps_locked': True}


def question_context(unit: dict) -> list[dict]:
    return [
        {
            'number': question['number'],
            'stem': question.get('audio_stem'),
            'options': question['options'],
            'official_answer': question['official_answer'],
        }
        for question in unit.get('questions', [])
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
        raise


def request_unit(unit: dict, api_key: str, retries: int = 2) -> list[dict]:
    sentences = [{'sentence_id': item['sentence_id'], 'text': item['text']} for item in unit['transcript']]
    system = (
        'You are a meticulous CET-6 listening transcript editor. Return JSON only. '
        'Correct the English transcript using the audio-derived text and the supplied exam questions as anchors. '
        'Keep spoken wording and order; repair names, places, academic terms, capitalization, punctuation and obvious ASR homophones. '
        'Remove stutters and duplicated fragments, but do not summarize, translate, add commentary, or invent content. '
        'Every input sentence must produce exactly one output item with the same sentence_id. '
        'Do not merge or split sentences. Return an array of objects with exactly sentence_id and text.'
    )
    user = {
        'unit_id': unit['unit_id'],
        'unit_title': unit['title'],
        'ground_truth_questions': question_context(unit),
        'known_fixes_to_apply_when_present': KNOWN_FIXES,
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
    last_error = None
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                if response.status != 200:
                    raise RuntimeError(f'HTTP {response.status}: {response.read().decode(errors="replace")[:500]}')
                body = json.load(response)
            content = body['choices'][0]['message']['content']
            parsed = parse_json_content(content)
            if isinstance(parsed, dict):
                parsed = parsed.get('sentences') or parsed.get('transcript') or parsed.get('items')
            if not isinstance(parsed, list):
                raise ValueError('CPA JSON must be an array or an object containing sentences')
            ids = [item.get('sentence_id') for item in parsed if isinstance(item, dict)]
            expected_ids = [item['sentence_id'] for item in sentences]
            if ids != expected_ids or any(set(item) != {'sentence_id', 'text'} or not isinstance(item['text'], str) or not item['text'].strip() for item in parsed):
                raise ValueError(f'CPA returned mismatched sentence IDs/shape: expected {expected_ids[0]}..{expected_ids[-1]}, got {ids[:3]}..{ids[-3:]}')
            return parsed
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, ValueError, json.JSONDecodeError, RuntimeError) as error:
            last_error = error
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"{unit['unit_id']} CPA refinement failed after {retries + 1} attempts: {last_error}")


def apply_texts(source: dict, refinements: dict[str, list[dict]]) -> dict:
    result = copy.deepcopy(source)
    for unit in flattened_units(result):
        by_id = {item['sentence_id']: clean_refined_text(item['text']) for item in refinements[unit['unit_id']]}
        for sentence in unit['transcript']:
            sentence['text'] = by_id[sentence['sentence_id']]
    return result


def clean_refined_text(text: str) -> str:
    """Remove formatting artifacts while retaining the model's spoken wording."""
    value = re.sub(r'\s+', ' ', text.strip())
    # Gemini occasionally treats adjacent transcript sentences as a quoted
    # paragraph. Quotes are not spoken content here and must not leak across
    # sentence boundaries.
    value = value.replace('"', '').replace('“', '').replace('”', '')
    value = re.sub(r'\bcollectivistic\s+ethnic\s+societies\b', 'collectivistic societies', value, flags=re.I)
    value = re.sub(r'\bcollectivistic\s+cultures\s+users\s+are\s+more\s+likely\b', 'collectivistic cultures are more likely', value, flags=re.I)
    value = re.sub(r'\bwhen\s+when\b', 'when', value, flags=re.I)
    value = re.sub(r'\bto\s+to\b', 'to', value, flags=re.I)
    return value


def known_fix_report(paper: dict) -> dict:
    text = '\n'.join(sentence['text'] for unit in flattened_units(paper) for sentence in unit['transcript'])
    checks = {
        'conversation_headers': 'Conversation One.' in text and 'Conversation Two.' in text,
        'hauke_egermann': 'Hauke Egermann' in text,
        'nature': 'published in Nature' in text,
        'new_horizons': 'New Horizons' in text,
        'giants_causeway': "Giant's Causeway" in text,
        'implementation_intentions': 'implementation intentions' in text,
        'four_fifths': 'four-fifths' in text,
        'effect_of_passion': 'The effect of passion on performance' in text,
        'collectivistic_cultures': 'collectivistic cultures are more likely' in text,
        'no_when_when': 'when when' not in text.lower(),
    }
    return checks


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--write', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--validate', action='store_true')
    args = parser.parse_args()
    source = json.loads(SOURCE.read_text())
    # The refinement baseline must include the current 216 ASR sentences. The
    # earlier `.before.json` is intentionally the pre-ASR source and has no
    # transcript, so it must never be used for this structural lock.
    baseline = json.loads(BASELINE.read_text()) if BASELINE.exists() else copy.deepcopy(source)
    baseline_snapshot = structural_snapshot(baseline)
    if args.validate:
        structure = validate_structure(baseline, source)
        report = {'mode': 'validate', 'structure': structure, 'known_fixes': known_fix_report(source), 'public_json_sha256': digest(SOURCE)}
        atomic_json(REPORT, report)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return
    api_key = load_env_key()
    refinements: dict[str, list[dict]] = {}
    request_log = []
    started = time.monotonic()
    for unit in flattened_units(source):
        before = [item['text'] for item in unit['transcript']]
        print(f"Refining {unit['unit_id']} ({len(before)} sentences)...", flush=True)
        after = request_unit(unit, api_key)
        refinements[unit['unit_id']] = after
        request_log.append({'unit_id': unit['unit_id'], 'sentences': len(after), 'changed_texts': sum(a['text'] != b for a, b in zip(after, before))})
    refined = apply_texts(source, refinements)
    assert structural_snapshot(refined) == baseline_snapshot == structural_snapshot(source)
    structure = validate_structure(baseline, refined)
    fixes = known_fix_report(refined)
    missing = [name for name, present in fixes.items() if not present]
    if missing:
        raise RuntimeError(f'Known correction checks failed: {missing}')
    report = {
        'mode': 'write' if args.write else 'dry-run',
        'model': MODEL,
        'endpoint': ENDPOINT,
        'request_batches': request_log,
        'elapsed_seconds': round(time.monotonic() - started, 2),
        'structure': structure,
        'known_fixes': fixes,
        'before_sha256': digest(SOURCE),
    }
    if args.write:
        if not BACKUP.exists(): atomic_json(BACKUP, source)
        atomic_json(SOURCE, refined)
        bundle = json.loads(BUNDLE.read_text())
        bundle['cet6_2026-06_02'] = refined
        atomic_json(BUNDLE, bundle)
        report['after_sha256'] = digest(SOURCE)
        report['written'] = True
    else:
        atomic_json(ROOT / 'verification/listening-transcript-refined.preview.json', refined)
        report['written'] = False
    atomic_json(REPORT, report)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
