#!/usr/bin/env python3
"""Batch Word-timed English ASR for all remaining CET-6 listening papers.
Loads WhisperModel once and processes papers sequentially with resume support.
"""
import copy
import glob
import hashlib
import json
import os
import re
import sys
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

APP = Path('/home/ubuntu/cet6-app')
MODEL_DIR = Path('/home/ubuntu/.cache/huggingface/hub/models--Systran--faster-whisper-base/snapshots/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66')
PAPERS_DATA_DIR = Path('/home/ubuntu/cet6-data/papers')
PUBLIC_DATA_DIR = APP / 'public/data/listening'
BUNDLE_PATH = APP / 'src/assets/all_listening_bundle.json'
CACHE_DIR = APP / 'verification/transcript-cache'
CACHE_DIR.mkdir(parents=True, exist_ok=True)

CONFIG = {
    'model': 'Systran/faster-whisper-base',
    'device': 'cpu',
    'compute_type': 'int8',
    'language': 'en',
    'beam_size': 5,
    'word_timestamps': True,
    'vad_filter': False,
    'condition_on_previous_text': False,
    'temperature': 0.0,
    'silence_split_seconds': 2.5,
    'silence_rms_threshold': 0.002
}
ABBREVIATIONS = {'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'st.', 'e.g.', 'i.e.', 'u.s.', 'u.k.'}

def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()

def atomic_json(path: Path, value, indent=2):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + f'.tmp.{os.getpid()}')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + '\n')
    temporary.replace(path)

def sentences_from_words(words, start_ms, end_ms):
    sentences, pending = [], []
    def flush():
        if not pending:
            return
        text = ''.join(item['word'] for item in pending).strip()
        start = max(start_ms, round(pending[0]['start'] * 1000))
        end = min(end_ms, round(pending[-1]['end'] * 1000))
        if sentences:
            start = max(start, sentences[-1]['end_ms'])
        if end > start and re.search('[a-zA-Z]', text):
            sentences.append({'sentence_id': 0, 'start_ms': start, 'end_ms': end, 'text': text})
        pending.clear()

    for word in words:
        if word['end'] < word['start'] or not word['word'].strip():
            continue
        if pending and (word['start'] - pending[-1]['end'] >= 1.2 or len(pending) >= 90 or word['end'] - pending[0]['start'] > 45):
            flush()
        pending.append(word)
        token = word['word'].strip().lower()
        if re.search(r'[.!?][\"\'\u201d\u2019\)\]]*$', token) and token not in ABBREVIATIONS:
            flush()
    flush()
    return sentences

def speech_ranges(waveform, start_ms, end_ms):
    import numpy as np
    clip = waveform[start_ms * 16:end_ms * 16]
    if len(clip) < 320:
        return [[start_ms, end_ms]]
    frames = clip[:len(clip) // 320 * 320].reshape(-1, 320)
    quiet = np.sqrt(np.mean(frames ** 2, axis=1)) < CONFIG['silence_rms_threshold']
    changes = np.diff(np.r_[False, quiet, False].astype(int))
    starts, ends = np.where(changes == 1)[0], np.where(changes == -1)[0]
    ranges, cursor = [], start_ms
    for begin, finish in zip(starts, ends):
        if (finish - begin) * .02 < CONFIG['silence_split_seconds']:
            continue
        boundary = min(end_ms, start_ms + int(begin * 20) + 200)
        if boundary - cursor > 400:
            ranges.append([cursor, boundary])
        cursor = max(cursor, start_ms + int(finish * 20) - 200)
    if end_ms - cursor > 400:
        ranges.append([cursor, end_ms])
    return ranges or [[start_ms, end_ms]]

def unit_metadata_hash(unit):
    metadata = {key: value for key, value in unit.items() if key != 'transcript'}
    return hashlib.sha256(json.dumps(metadata, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

def is_paper_complete(paper_path: Path) -> bool:
    try:
        data = json.loads(paper_path.read_text())
        units = [u for s in data.get('sections', []) for u in s.get('units', [])]
        if not units:
            return False
        return all('transcript' in u and len(u['transcript']) > 0 for u in units)
    except Exception:
        return False

def process_one_paper(paper_path: Path, model, faster_whisper_version: str, model_hash: str):
    from faster_whisper.audio import decode_audio
    paper_id = paper_path.stem
    paper = json.loads(paper_path.read_text())
    original = copy.deepcopy(paper)

    audio_path = PAPERS_DATA_DIR / paper_id / 'audio.mp3'
    if not audio_path.exists():
        raise FileNotFoundError(f"Audio not found: {audio_path}")

    audio_hash = digest(audio_path)
    waveform = decode_audio(str(audio_path), sampling_rate=16000)
    duration_ms = round(len(waveform) / 16)

    cache_path = CACHE_DIR / f'{paper_id}.json'
    cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}
    cache_key = {
        'audio_sha256': audio_hash,
        'model_sha256': model_hash,
        'config': CONFIG,
        'faster_whisper_version': faster_whisper_version
    }
    if cache.get('key') != cache_key:
        cache = {'key': cache_key, 'units': {}}

    next_id = 1
    total_sentences = 0
    t0 = time.monotonic()

    for section in paper.get('sections', []):
        for unit in section.get('units', []):
            start = unit['audio_start_ms']
            end = min(unit['audio_end_ms'], duration_ms)
            saved = cache['units'].get(unit['unit_id'])
            if not saved or saved.get('bounds_ms') != [start, end]:
                ranges = speech_ranges(waveform, start, end)
                records, words = [], []
                for clip_start, clip_end in ranges:
                    segments, _ = model.transcribe(
                        waveform[clip_start * 16:clip_end * 16],
                        language='en',
                        beam_size=5,
                        temperature=0.0,
                        condition_on_previous_text=False,
                        word_timestamps=True,
                        vad_filter=False
                    )
                    for segment in segments:
                        records.append({
                            'start': segment.start + clip_start / 1000,
                            'end': segment.end + clip_start / 1000,
                            'text': segment.text.strip(),
                            'avg_logprob': segment.avg_logprob
                        })
                        for word in segment.words or []:
                            words.append({
                                'start': word.start + clip_start / 1000,
                                'end': word.end + clip_start / 1000,
                                'word': word.word,
                                'probability': word.probability
                            })
                saved = {'bounds_ms': [start, end], 'recognition_ranges_ms': ranges, 'segments': records, 'words': words}
                cache['units'][unit['unit_id']] = saved
                atomic_json(cache_path, cache)

            transcript = sentences_from_words(saved['words'], start, end)
            if not transcript:
                # Fallback if no words split
                transcript = [{'sentence_id': next_id, 'start_ms': start, 'end_ms': end, 'text': '...'}]
            for sentence in transcript:
                sentence['sentence_id'] = next_id
                next_id += 1
            unit['transcript'] = transcript
            total_sentences += len(transcript)

    paper['transcript_provenance'] = {
        **cache_key,
        'source_audio': str(audio_path),
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'review_status': 'machine_transcribed',
        'sentence_segmentation': 'word punctuation, 1.2s pauses, maximum 90 words/45s',
        'source_duration_ms': duration_ms
    }

    # Backup original before modifying
    backup = CACHE_DIR / f'{paper_id}.before.json'
    if not backup.exists():
        atomic_json(backup, original)

    # Save to public data
    atomic_json(paper_path, paper)

    # Update embedded bundle if bundle exists
    if BUNDLE_PATH.exists():
        try:
            bundle = json.loads(BUNDLE_PATH.read_text())
            bundle[paper_id] = paper
            atomic_json(BUNDLE_PATH, bundle, indent=None)
        except Exception as e:
            print(f"  Warning: failed to update bundle for {paper_id}: {e}", flush=True)

    elapsed = time.monotonic() - t0
    return total_sentences, elapsed

def main():
    print(f"=== CET-6 Listening Batch ASR Runner Started at {datetime.now()} ===", flush=True)
    all_paper_files = sorted(PUBLIC_DATA_DIR.glob('cet6_*.json'))
    pending_papers = [p for p in all_paper_files if not is_paper_complete(p)]
    
    total_all = len(all_paper_files)
    total_pending = len(pending_papers)
    print(f"Total papers: {total_all}, Already completed: {total_all - total_pending}, Pending: {total_pending}", flush=True)

    if not pending_papers:
        print("All papers already have transcripts! Nothing to do.", flush=True)
        return

    from faster_whisper import WhisperModel, __version__ as fw_ver
    print(f"Loading WhisperModel from {MODEL_DIR} ...", flush=True)
    model = WhisperModel(
        str(MODEL_DIR),
        device='cpu',
        compute_type='int8',
        cpu_threads=2,
        local_files_only=True
    )
    model_hash = digest(MODEL_DIR / 'model.bin')
    print(f"Model loaded successfully. Starting batch transcription of {total_pending} papers...", flush=True)

    success_count = 0
    fail_count = 0
    batch_start = time.monotonic()

    for idx, paper_path in enumerate(pending_papers, start=1):
        paper_id = paper_path.stem
        print(f"[{idx}/{total_pending}] Processing {paper_id} ...", flush=True)
        try:
            total_sentences, elapsed = process_one_paper(paper_path, model, fw_ver, model_hash)
            success_count += 1
            print(f"[{idx}/{total_pending}] OK: {paper_id} done in {elapsed:.1f}s ({total_sentences} sentences).", flush=True)
        except Exception as err:
            fail_count += 1
            print(f"[{idx}/{total_pending}] ERROR: Failed on {paper_id}: {err}", flush=True)
            traceback.print_exc()

    total_time = time.monotonic() - batch_start
    print(f"=== Batch Finished at {datetime.now()} ===", flush=True)
    print(f"Summary: {success_count} succeeded, {fail_count} failed in {total_time/60:.1f} minutes.", flush=True)

if __name__ == '__main__':
    main()
