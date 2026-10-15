#!/usr/bin/env python3
"""Word-timed English ASR for listening units; cached, resumable and offline.

/home/ubuntu/cet6-data/.venv-listening/bin/python scripts/transcribe_listening.py --write
python3 scripts/transcribe_listening.py --validate
"""
import argparse
import copy
import hashlib
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
MODEL = Path('/home/ubuntu/.cache/huggingface/hub/models--Systran--faster-whisper-base/snapshots/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66')
CONFIG = {'model': 'Systran/faster-whisper-base', 'device': 'cpu', 'compute_type': 'int8', 'language': 'en', 'beam_size': 5, 'word_timestamps': True, 'vad_filter': False, 'condition_on_previous_text': False, 'temperature': 0.0, 'silence_split_seconds': 2.5, 'silence_rms_threshold': 0.002}
ABBREVIATIONS = {'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'st.', 'e.g.', 'i.e.', 'u.s.', 'u.k.'}

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def atomic_json(path, value, indent=2):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + '\n')
    temporary.replace(path)

def sentences_from_words(words, start_ms, end_ms):
    """Preserve ASR words; split on punctuation or audible turn/pause boundaries."""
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
        if re.search(r'[.!?][\"\u201d\u2019\)\]]*$', token) and token not in ABBREVIATIONS:
            flush()
    flush()
    return sentences

def speech_ranges(waveform, start_ms, end_ms):
    """Separate long answer pauses before ASR so word alignment cannot span them."""
    import numpy as np
    clip = waveform[start_ms * 16:end_ms * 16]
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
    return ranges

def unit_metadata_hash(unit):
    metadata = {key: value for key, value in unit.items() if key != 'transcript'}
    return hashlib.sha256(json.dumps(metadata, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

def validate(paper):
    units = [unit for section in paper['sections'] for unit in section['units']]
    ids, summaries = [], []
    total_duration = paper['meta']['audio_duration_ms']
    for unit in units:
        transcript = unit.get('transcript', [])
        assert transcript, f"Empty transcript: {unit['unit_id']}"
        previous_end = unit['audio_start_ms']
        for sentence in transcript:
            assert set(sentence) == {'sentence_id', 'start_ms', 'end_ms', 'text'}
            assert isinstance(sentence['sentence_id'], int) and sentence['sentence_id'] > 0
            assert isinstance(sentence['start_ms'], int) and isinstance(sentence['end_ms'], int)
            assert previous_end <= sentence['start_ms'] < sentence['end_ms'] <= unit['audio_end_ms'] <= total_duration
            assert sentence['text'].strip() and re.search('[a-zA-Z]', sentence['text'])
            previous_end = sentence['end_ms']
            ids.append(sentence['sentence_id'])
        summaries.append({'unit_id': unit['unit_id'], 'sentences': len(transcript), 'start_ms': transcript[0]['start_ms'], 'end_ms': transcript[-1]['end_ms'], 'metadata_sha256': unit_metadata_hash(unit)})
    assert ids == list(range(1, len(ids) + 1)), 'Sentence IDs must be unique and stable in playback order'
    question_markers = [int(number) for unit in units for sentence in unit['transcript']
                        for number in re.findall(r'\bQuestion (\d+)\b', sentence['text'], re.I)]
    if paper['paper_id'] == 'cet6_2026-06_02':
        assert question_markers == list(range(1, 26)), 'Pilot must include every spoken question marker'
    before_path = APP / 'verification/transcript-cache' / f"{paper['paper_id']}.before.json"
    if before_path.exists():
        before = json.loads(before_path.read_text())
        before_units = [unit for section in before['sections'] for unit in section['units']]
        assert [unit_metadata_hash(unit) for unit in before_units] == [unit_metadata_hash(unit) for unit in units], 'Original questions/metadata changed'
    return {'paper_id': paper['paper_id'], 'units': summaries, 'total_sentences': len(ids),
            'all_timestamps_in_unit_bounds': True, 'recognized_question_markers': question_markers,
            'original_unit_metadata_unchanged': before_path.exists(), 'provenance': paper.get('transcript_provenance')}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--paper-id', default='cet6_2026-06_02')
    parser.add_argument('--audio', type=Path)
    parser.add_argument('--model', type=Path, default=MODEL)
    parser.add_argument('--cpu-threads', type=int, default=2)
    parser.add_argument('--write', action='store_true')
    parser.add_argument('--validate', action='store_true')
    args = parser.parse_args()
    source = APP / 'public/data/listening' / f'{args.paper_id}.json'
    paper = json.loads(source.read_text())
    if args.validate:
        report = validate(paper)
        bundle = json.loads((APP / 'src/assets/all_listening_bundle.json').read_text())
        assert bundle[args.paper_id] == paper, 'Embedded bundle differs from public JSON'
        report['bundle_matches_public_json'] = True
        atomic_json(APP / 'verification/listening-transcript-data.json', report)
        print(json.dumps(report, indent=2))
        return
    from faster_whisper import WhisperModel, __version__
    from faster_whisper.audio import decode_audio
    audio_path = args.audio or Path('/home/ubuntu/cet6-data/papers') / args.paper_id / 'audio.mp3'
    audio_hash = digest(audio_path)
    model_hash = digest(args.model / 'model.bin')
    waveform = decode_audio(str(audio_path), sampling_rate=16000)
    duration_ms = round(len(waveform) / 16)
    assert abs(duration_ms - paper['meta']['audio_duration_ms']) <= 500, 'Audio/metadata duration mismatch'
    cache_path = APP / 'verification/transcript-cache' / f'{args.paper_id}.json'
    cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}
    cache_key = {'audio_sha256': audio_hash, 'model_sha256': model_hash, 'config': CONFIG, 'faster_whisper_version': __version__}
    if cache.get('key') != cache_key:
        if cache:
            archive = hashlib.sha256(json.dumps(cache.get('key', {}), sort_keys=True).encode()).hexdigest()[:8]
            atomic_json(cache_path.with_name(f'{args.paper_id}.{archive}.json'), cache)
        cache = {'key': cache_key, 'units': {}}
    original = copy.deepcopy(paper)
    model, next_id = None, 1
    began = time.monotonic()
    for section in paper['sections']:
        for unit in section['units']:
            start, end = unit['audio_start_ms'], min(unit['audio_end_ms'], duration_ms)
            saved = cache['units'].get(unit['unit_id'])
            if not saved or saved['bounds_ms'] != [start, end]:
                if model is None:
                    model = WhisperModel(str(args.model), device='cpu', compute_type='int8', cpu_threads=args.cpu_threads, local_files_only=True)
                print(f"Recognizing {unit['unit_id']} ({start/1000:.1f}–{end/1000:.1f}s)...", flush=True)
                records, words = [], []
                last_log = time.monotonic()
                ranges = speech_ranges(waveform, start, end)
                for clip_start, clip_end in ranges:
                    segments, _ = model.transcribe(waveform[clip_start * 16:clip_end * 16], language='en', beam_size=5, temperature=0.0, condition_on_previous_text=False, word_timestamps=True, vad_filter=False)
                    for segment in segments:
                        records.append({'start': segment.start + clip_start/1000, 'end': segment.end + clip_start/1000, 'text': segment.text.strip(), 'avg_logprob': segment.avg_logprob})
                        for word in segment.words or []:
                            words.append({'start': word.start + clip_start/1000, 'end': word.end + clip_start/1000, 'word': word.word, 'probability': word.probability})
                        if time.monotonic() - last_log > 25:
                            print(f"  {unit['unit_id']}: recognized through {segment.end + clip_start/1000:.1f}s", flush=True)
                            last_log = time.monotonic()
                saved = {'bounds_ms': [start, end], 'recognition_ranges_ms': ranges, 'segments': records, 'words': words}
                cache['units'][unit['unit_id']] = saved
                atomic_json(cache_path, cache)
            transcript = sentences_from_words(saved['words'], start, end)
            assert transcript, f"No recognized speech in {unit['unit_id']}"
            for sentence in transcript:
                sentence['sentence_id'] = next_id
                next_id += 1
            unit['transcript'] = transcript
            print(f"  {unit['unit_id']}: {len(transcript)} sentences ({time.monotonic()-began:.1f}s elapsed)", flush=True)
    for old_section, new_section in zip(original['sections'], paper['sections']):
        for old_unit, new_unit in zip(old_section['units'], new_section['units']):
            assert unit_metadata_hash(old_unit) == unit_metadata_hash(new_unit), 'Questions or original unit metadata changed'
    paper['transcript_provenance'] = {**cache_key, 'source_audio': str(audio_path), 'generated_at': datetime.now(timezone.utc).isoformat(), 'review_status': 'machine_transcribed', 'sentence_segmentation': 'word punctuation, 1.2s pauses, maximum 90 words/45s', 'source_duration_ms': duration_ms}
    report = validate(paper)
    report['audio_sha256'] = audio_hash
    report['model'] = CONFIG
    report['elapsed_seconds'] = round(time.monotonic() - began, 2)
    if args.write:
        backup = APP / 'verification/transcript-cache' / f'{args.paper_id}.before.json'
        if not backup.exists():
            atomic_json(backup, original)
        atomic_json(source, paper)
        bundle_path = APP / 'src/assets/all_listening_bundle.json'
        bundle = json.loads(bundle_path.read_text())
        bundle[args.paper_id] = paper
        atomic_json(bundle_path, bundle, indent=None)
        report['public_json_sha256'] = digest(source)
        print(f'Updated {source}', flush=True)
    else:
        atomic_json(APP / 'verification/transcript-cache' / f'{args.paper_id}.preview.json', paper)
    atomic_json(APP / 'verification/listening-transcript-data.json', report)
    print(json.dumps(report, indent=2), flush=True)

if __name__ == '__main__':
    main()
