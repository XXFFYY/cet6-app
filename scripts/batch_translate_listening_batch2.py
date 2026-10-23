#!/usr/bin/env python3
"""离线批量注水（听力第二批）：为 all_listening_bundle.json 全部 Section C（讲座/演讲）单元
回填分句中文译文、题干/选项译文与题眼证据解析。至此听力 A/B/C 三个板块全部离线自洽。

回填字段（缺省即前端沿用旧的在线 AI 路径，向后兼容；与第一批完全同构）：
  unit.transcript[].translation_zh      每个录音分句的中文译文（含 "Recording One." 与 "Question 16." 之类的播报句）
  unit.questions[].stem_zh              录音提问（resolveListeningQuestionStem 取到的题干）的译文；取不到题干则不写
  unit.questions[].options_zh           {A,B,C,D} 选项译文
  unit.questions[].explanation          {clue_sentence, clue_sentence_zh, clue_sentence_id, why_correct, why_wrong}
                                        clue_sentence 由模型返回 sentence_id 后从 transcript 原文取回，保证逐字摘录；
                                        结构与 AIListeningExplanation 一致，前端命中后不再请求在线 AI

流水线：每个单元（一篇讲座 + 其全部题目）一次请求，端点为 8080 antigravity 极速免思考接口
（model=gemini-3.8-flash-no，reasoning_effort=none）。输出经结构+质量校验，不过则带反馈重试。
Checkpoint：scripts/cache/listening_batch2_checkpoint.json（与第一批互相独立），键为 paper_id#unit_id，附输入内容哈希
（原文/题目改动后自动失效）；每个单元完成即原子落盘，可随时 Ctrl-C 并断点续跑，写回 bundle 幂等。
写回 bundle 前会对本批涉及的单元整体复核（结构+质量），全部合格才原子替换 bundle；
仅处理 section_c，不触碰 Section A/B 的任何字段。

用法：
  python3 scripts/batch_translate_listening_batch2.py --workers 8             # 翻译缺失部分并写回 bundle
  python3 scripts/batch_translate_listening_batch2.py --papers cet6_2016-06_01 --dry-run
  python3 scripts/batch_translate_listening_batch2.py --limit 4 --workers 2   # 试跑
  python3 scripts/batch_translate_listening_batch2.py --apply-only            # 只用 checkpoint 写回，不发请求
"""
import argparse
import hashlib
import json
import os
import random
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUNDLE = ROOT / 'src' / 'assets' / 'all_listening_bundle.json'
CHECKPOINT = ROOT / 'scripts' / 'cache' / 'listening_batch2_checkpoint.json'
ENDPOINT = 'http://127.0.0.1:8080/api/antigravity/v1/chat/completions'
CPA_API_KEY = os.environ.get('CPA_API_KEY', '').strip() or sys.exit('CPA_API_KEY 未设置，请参考 .env.example')
HEADERS = {'Authorization': f'Bearer {CPA_API_KEY}', 'Content-Type': 'application/json'}
MODEL = 'gemini-3.8-flash-no'
SECTIONS = ('section_c',)
TIMEOUT = 240
MAX_ATTEMPTS = 6
VALIDATE_ATTEMPTS = 4
LABELS = ('A', 'B', 'C', 'D')
HAN = re.compile(r'[一-鿿]')
LATIN = re.compile(r'[A-Za-z]')
BAD_ZH = re.compile(r'<think|```|\?\?|undefined|null|TODO|占位')
# 内部分句编号（S140 / [S140]）不得泄漏进面向用户的中文文本
SID_LEAK = re.compile(r'(?<![A-Za-z])S\d{1,3}(?!\d)')

SYSTEM_PROMPT = (
    '你是一位精通大学英语六级(CET-6)听力的资深命题研究专家。'
    '用户会给出一篇六级 Section C 讲座/演讲/访谈类听力材料的录音文本（已按“[S编号]”逐句编号，包含开头的“Recording One.”之类播报句和结尾的“Question N.”提问句）'
    '以及该材料对应的单选题（含录音提问、四个选项与官方答案）。\n'
    '请输出：\n'
    '1. translations：对每一个编号句给出准确自然的中文翻译，数量与编号必须与输入完全一致，不得合并、拆分、遗漏。'
    '讲座保持清晰的书面演讲语体，专有名词、机构名、数字与年份准确无误；“Question 16.”译为“第16题。”；“Recording One.”译为“录音一。”；播报句（如“Questions 16 to 18 are based on the recording you have just heard.”）照实翻译。'
    '录音由语音识别产生，个别词可能有误，请按上下文合理理解后翻译，不要在译文中评论原文错误。\n'
    '2. questions：对每道题输出 stem_zh（录音提问的中文翻译；若输入的录音提问为空则输出空字符串）、'
    'options_zh（A/B/C/D 四个选项的忠实中文翻译）、'
    'explanation：{"clue_sentence_id": 最直接支持官方答案的那一个原文编号句的整数编号（只写数字，不含“S”），'
    '该句必须是讲座正文中的句子，不能是 “Question N.” 提问句或提问内容本身；'
    '"clue_sentence_zh": 该句中文翻译；'
    '"why_correct": 3~5 句中文，说明题眼如何定位，正确项与原文哪些词句构成同义替换/转述/概括关系；'
    '"why_wrong": 只包含除官方答案之外的另外 3 个字母键，每个给出具体错因（无中生有、偷换概念、与原文相反、张冠李戴、过度推论等）并指向原文内容（1~2 句中文）}。\n'
    '官方答案是唯一标准，解析必须与其一致，不得质疑或更换答案。\n'
    '面向用户的所有中文文本（译文、why_correct、why_wrong 等）中严禁出现“S140”“[S3]”之类的内部编号，需要指代原文时请直接引用英文词句或写“原文提到”“讲话者指出”。\n'
    '只输出一个 JSON 对象：{"translations": [{"id": 编号整数, "zh": "..."}, ...], '
    '"questions": [{"number": 题号整数, "stem_zh": "...", "options_zh": {"A": "...", "B": "...", "C": "...", "D": "..."}, '
    '"explanation": {"clue_sentence_id": 整数, "clue_sentence_zh": "...", "why_correct": "...", "why_wrong": {"<干扰项字母>": "...", ...}}}, ...]}，'
    'questions 按题号升序。所有字符串值内部不得出现未转义的英文双引号 "；引用原文词句时请使用中文引号“”或单引号 \'。不得输出思考过程、拼音、Markdown 代码块或 JSON 以外的任何文字。'
)

_ckpt_lock = threading.Lock()
_print_lock = threading.Lock()


def log(msg):
    with _print_lock:
        print(msg, flush=True)


# ---------------------------------------------------------------- 题干（与 src/services/listeningStem.ts 一致）
QUESTION_MARKER = re.compile(r'\bQuestion\s+(\d+)\b\s*[.:：．、)）-]?\s*', re.I)


def resolve_stem(question, transcript):
    if (question.get('audio_stem') or '').strip():
        return question['audio_stem'].strip()
    text = '\n'.join(s['text'] for s in transcript)
    markers = list(QUESTION_MARKER.finditer(text))
    idx = next((i for i, m in enumerate(markers) if int(m.group(1)) == question['number']), -1)
    if idx < 0:
        return None
    m = markers[idx]
    end = markers[idx + 1].start() if idx + 1 < len(markers) else None
    body = text[m.end():end]
    lines = list(dict.fromkeys(line.strip() for line in body.split('\n') if line.strip()))
    return ' '.join(lines).strip() or None


# ---------------------------------------------------------------- 任务
def unit_jobs(bundle, paper_ids):
    jobs = []
    for pid in paper_ids:
        for section in bundle[pid]['sections']:
            if section['section_id'] not in SECTIONS:
                continue
            for unit in section['units']:
                if not unit.get('transcript'):
                    continue
                jobs.append((f'{pid}#{unit["unit_id"]}', pid, section['section_id'], unit))
    return jobs


def input_digest(unit):
    # 只哈希原始输入字段：回填后的 translation_zh/stem_zh/options_zh/explanation 不能影响摘要，否则续跑会误判为已变更
    blob = json.dumps({
        't': [(s['sentence_id'], s['text']) for s in unit['transcript']],
        'q': [{k: q.get(k) for k in ('number', 'options', 'official_answer', 'audio_stem')} for q in unit['questions']],
    }, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(blob.encode('utf-8')).hexdigest()[:16]


def build_user_prompt(unit):
    lines = [f'[S{s["sentence_id"]}] {s["text"]}' for s in unit['transcript']]
    qs = []
    for q in unit['questions']:
        stem = resolve_stem(q, unit['transcript']) or ''
        opts = '\n'.join(f'  {k}. {q["options"][k]}' for k in LABELS)
        qs.append(f'第{q["number"]}题 官方答案：{q["official_answer"]}\n录音提问：{stem}\n{opts}')
    return '录音文本：\n' + '\n'.join(lines) + '\n\n题目：\n' + '\n\n'.join(qs)


# ---------------------------------------------------------------- 请求
def call_llm(user_content):
    payload = {
        'model': MODEL,
        'reasoning_effort': 'none',
        'messages': [{'role': 'system', 'content': SYSTEM_PROMPT}, {'role': 'user', 'content': user_content}],
        'response_format': {'type': 'json_object'},
        'temperature': 0.3,
    }
    body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    last = None
    for attempt in range(MAX_ATTEMPTS):
        try:
            req = urllib.request.Request(ENDPOINT, data=body, headers=HEADERS, method='POST')
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                data = json.load(resp)
            content = (data.get('choices') or [{}])[0].get('message', {}).get('content') or ''
            if content.strip():
                return content
            last = 'empty content'
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code not in (408, 409, 425, 429, 500, 502, 503, 504):
                raise RuntimeError(f'{last}: {e.read().decode("utf-8", "replace")[:200]}')
        except Exception as e:
            last = f'{type(e).__name__}: {e}'
        delay = min(60, 2 ** attempt) + random.random()
        log(f'    · 请求失败({last})，{delay:.1f}s 后重试 [{attempt + 1}/{MAX_ATTEMPTS}]')
        time.sleep(delay)
    raise RuntimeError(f'请求连续失败: {last}')


def parse_json_obj(text):
    text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text.strip())
    m = re.search(r'\{.*\}', text, re.S)
    body = m.group(0) if m else text
    # 模型偶发在结构位置上漏出 1~3 个孤立乱码 token（如 "}}}缸]}"、"}}}遮}"、"。"敌"}}"）：只处理紧跟在 " } ] 之后、
    # 报错位置上的非 ASCII 字符——依次尝试删除 1~3 个字符、或把 1~2 个字符换成 "]" / "}"，取能解析/推进最远的修复；
    # 字符串内部的正文不动，修复结果仍须通过后续严格校验（题号/编号/中文/键集合）
    for _ in range(4):
        try:
            return json.loads(body)
        except json.JSONDecodeError as err:
            pos = err.pos
            if not (0 < pos < len(body) and body[pos] > '\x7f' and body[pos - 1] in '"}]'):
                raise
            candidates = [body[:pos] + body[pos + k:] for k in (1, 2, 3)]
            candidates += [body[:pos] + ch + body[pos + k:] for ch in ']}' for k in (1, 2)]
            best, best_pos = None, pos
            for fixed in candidates:
                try:
                    return json.loads(fixed)
                except json.JSONDecodeError as e2:
                    if e2.pos > best_pos:
                        best, best_pos = fixed, e2.pos
            if best is None:
                raise
            body = best
    return json.loads(body)


# ---------------------------------------------------------------- 校验
def clean(s):
    return s.strip() if isinstance(s, str) else s


def nonblank(s):
    return isinstance(s, str) and bool(s.strip()) and not BAD_ZH.search(s) and not SID_LEAK.search(s)


def has_zh(s):
    return isinstance(s, str) and bool(HAN.search(s)) and not BAD_ZH.search(s) and not SID_LEAK.search(s)


def validate(result, unit):
    """校验模型输出；返回 (规范化结果, 问题列表)。"""
    problems = []
    if not isinstance(result, dict):
        return None, ['顶层不是 JSON 对象']

    ids = [s['sentence_id'] for s in unit['transcript']]
    texts = {s['sentence_id']: s['text'] for s in unit['transcript']}
    raw = result.get('translations')
    zh_by_id = {}
    if not isinstance(raw, list):
        problems.append('缺少 translations 数组')
    else:
        for it in raw:
            if isinstance(it, dict) and isinstance(it.get('id'), int):
                zh_by_id[it['id']] = clean(it.get('zh'))
        missing = [i for i in ids if i not in zh_by_id]
        extra = [i for i in zh_by_id if i not in texts]
        if missing:
            problems.append(f'translations 缺少编号 {missing[:10]}（共 {len(missing)} 句），必须覆盖输入的全部 {len(ids)} 句')
        if extra:
            problems.append(f'translations 含输入中不存在的编号 {extra[:10]}')
        for i in ids:
            zh, en = zh_by_id.get(i), texts[i]
            if i not in zh_by_id:
                continue
            if LATIN.search(en) and not has_zh(zh):
                problems.append(f'S{i} 译文缺失或无中文')
            elif isinstance(zh, str) and len(zh) > 6 * len(en) + 30:
                problems.append(f'S{i} 译文长度异常')

    out_q = []
    items = result.get('questions')
    by_num = {it.get('number'): it for it in items if isinstance(it, dict)} if isinstance(items, list) else {}
    if not isinstance(items, list):
        problems.append('缺少 questions 数组')
    for q in unit['questions']:
        n, ans = q['number'], q['official_answer'].upper()
        tag = f'第{n}题'
        it = by_num.get(n)
        if not it:
            problems.append(f'缺少{tag}')
            continue
        stem = resolve_stem(q, unit['transcript'])
        stem_zh = clean(it.get('stem_zh')) or ''
        if stem and not has_zh(stem_zh):
            problems.append(f'{tag}: stem_zh 缺失或无中文')
        oz = it.get('options_zh')
        # 纯数字/符号选项（如 "31%."）的译文不要求含汉字，但不得为空
        if not isinstance(oz, dict) or any(not (has_zh(oz.get(k)) if LATIN.search(q['options'][k]) else nonblank(oz.get(k))) for k in LABELS):
            problems.append(f'{tag}: options_zh 缺 A/B/C/D 或无中文')
        ex = it.get('explanation')
        if not isinstance(ex, dict):
            problems.append(f'{tag}: 缺少 explanation')
            continue
        for key in ('clue_sentence_zh', 'why_correct'):
            if not has_zh(ex.get(key)):
                problems.append(f'{tag}: {key} 缺失或无中文')
        expect = {k for k in LABELS if k != ans}
        ww = ex.get('why_wrong')
        if not isinstance(ww, dict) or set(ww) != expect or any(not has_zh(ww[k]) for k in expect):
            problems.append(f'{tag}: why_wrong 键应恰为 {sorted(expect)}，实际 {sorted(ww) if isinstance(ww, dict) else type(ww).__name__}')
        cid = ex.get('clue_sentence_id')
        if isinstance(cid, str) and re.fullmatch(r'S?\d+', cid.strip()):
            cid = int(cid.strip().lstrip('S'))
        if not isinstance(cid, int) or cid not in texts:
            problems.append(f'{tag}: clue_sentence_id 不是输入中的编号句（{ex.get("clue_sentence_id")!r}）')
            continue
        if re.fullmatch(r'\s*Questions?\s+\d+.*', texts[cid], re.I) and len(texts[cid]) < 24:
            problems.append(f'{tag}: 题眼句不能是 “Question N.” 播报句')
            continue
        out_q.append({
            'number': n,
            'stem_zh': stem_zh,
            'options_zh': {k: clean(oz.get(k)) for k in LABELS} if isinstance(oz, dict) else {},
            'explanation': {
                # 题眼句一律取回 transcript 原文，保证逐字来自录音文本
                'clue_sentence': texts[cid],
                'clue_sentence_zh': clean(ex.get('clue_sentence_zh')),
                'clue_sentence_id': cid,
                'why_correct': clean(ex.get('why_correct')),
                'why_wrong': {k: clean(ww[k]) for k in sorted(expect)} if isinstance(ww, dict) and set(ww) == expect else {},
            },
        })
    if problems:
        return None, problems
    return {'translations': {str(i): zh_by_id[i] for i in ids}, 'questions': out_q}, []


def translate_unit(key, unit):
    user = build_user_prompt(unit)
    feedback = ''
    last = ['未知']
    for attempt in range(VALIDATE_ATTEMPTS):
        try:
            out, problems = validate(parse_json_obj(call_llm(user + feedback)), unit)
        except Exception as e:
            out, problems = None, [f'解析/请求失败: {e}']
        if not problems:
            return out
        last = problems
        log(f'    · {key} 第{attempt + 1}次校验未过: {problems[:3]}')
        feedback = '\n\n【上一次输出存在以下问题，请修正后完整重新输出（translations 必须覆盖全部编号）】\n' + '\n'.join(problems[:8])
    raise RuntimeError(f'{key} 校验未通过: {last[:3]}')


# ---------------------------------------------------------------- checkpoint / 写回
def load_checkpoint():
    if CHECKPOINT.exists():
        return json.loads(CHECKPOINT.read_text(encoding='utf-8'))
    return {}


def save_checkpoint(ckpt):
    CHECKPOINT.parent.mkdir(parents=True, exist_ok=True)
    tmp = CHECKPOINT.with_suffix('.tmp')
    tmp.write_text(json.dumps(ckpt, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    tmp.replace(CHECKPOINT)


def entry_as_raw(entry):
    """把 checkpoint 条目还原成模型原始输出的形状，复用 validate() 做写回前的复核。"""
    return {
        'translations': [{'id': int(i), 'zh': zh} for i, zh in entry['translations'].items()],
        'questions': [{
            'number': r['number'], 'stem_zh': r['stem_zh'], 'options_zh': r['options_zh'],
            'explanation': {**r['explanation']},
        } for r in entry['questions']],
    }


def recheck_entry(entry, unit):
    """checkpoint 条目对当前 unit 仍满足结构+质量校验，且题眼句与分句原文逐字一致。"""
    out, problems = validate(entry_as_raw(entry), unit)
    if problems:
        return problems
    texts = {s['sentence_id']: s['text'] for s in unit['transcript']}
    return [f'第{r["number"]}题 clue_sentence 与原文不一致' for r in entry['questions']
            if texts.get(r['explanation'].get('clue_sentence_id')) != r['explanation'].get('clue_sentence')]


def checkpoint_ok(entry, unit, digest):
    return bool(entry) and entry.get('digest') == digest and not recheck_entry(entry, unit)


def apply_to_unit(unit, entry):
    for s in unit['transcript']:
        s['translation_zh'] = entry['translations'][str(s['sentence_id'])]
    by_num = {r['number']: r for r in entry['questions']}
    for q in unit['questions']:
        res = by_num[q['number']]
        if res['stem_zh']:
            q['stem_zh'] = res['stem_zh']
        else:
            q.pop('stem_zh', None)
        q['options_zh'] = dict(res['options_zh'])
        q['explanation'] = json.loads(json.dumps(res['explanation'], ensure_ascii=False))


def write_bundle(bundle):
    tmp = BUNDLE.with_suffix('.tmp')
    tmp.write_text(json.dumps(bundle, ensure_ascii=False) + '\n', encoding='utf-8')
    tmp.replace(BUNDLE)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--papers', nargs='*', help='只处理指定 paper_id')
    ap.add_argument('--workers', type=int, default=8, help='并发数（建议 5~10）')
    ap.add_argument('--limit', type=int, default=0, help='最多处理多少个单元（0=不限，用于试跑）')
    ap.add_argument('--dry-run', action='store_true', help='只统计，不请求、不写 bundle')
    ap.add_argument('--apply-only', action='store_true', help='仅用 checkpoint 写回，不发请求')
    args = ap.parse_args()

    bundle = json.loads(BUNDLE.read_text(encoding='utf-8'))
    ckpt = load_checkpoint()
    jobs = unit_jobs(bundle, args.papers or list(bundle.keys()))
    digests = {key: input_digest(unit) for key, _, _, unit in jobs}
    pending = [j for j in jobs if not checkpoint_ok(ckpt.get(j[0]), j[3], digests[j[0]])]
    sentences = sum(len(j[3]['transcript']) for j in jobs)
    print(f'单元 {len(jobs)}（{sentences} 句），checkpoint 命中 {len(jobs) - len(pending)}，待处理 {len(pending)}')
    if args.dry_run:
        return 0

    if not args.apply_only:
        if args.limit:
            pending = pending[:args.limit]
        failed, done = [], 0
        try:
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                futures = {pool.submit(translate_unit, key, unit): key for key, _, _, unit in pending}
                for fut in as_completed(futures):
                    key = futures[fut]
                    try:
                        out = fut.result()
                    except Exception as e:
                        failed.append((key, str(e)))
                        log(f'✗ {key}: {e}')
                        continue
                    with _ckpt_lock:
                        ckpt[key] = {'digest': digests[key], **out}
                        save_checkpoint(ckpt)
                    done += 1
                    log(f'✓ [{done}/{len(pending)}] {key}')
        except KeyboardInterrupt:
            print('\n中断：已完成的单元已写入 checkpoint，重新运行即可续跑', file=sys.stderr)
            return 130
        if failed:
            print(f'失败 {len(failed)} 个单元（checkpoint 已保留成功部分，重跑即可补齐）：', file=sys.stderr)
            for f in failed:
                print('  ', f, file=sys.stderr)

    written, rejected = 0, []
    for key, _, _, unit in jobs:
        entry = ckpt.get(key)
        if entry and entry.get('digest') == digests[key]:
            problems = recheck_entry(entry, unit)
            if problems:
                rejected.append((key, problems[:2]))
                continue
            apply_to_unit(unit, entry)
            written += 1
    for key, problems in rejected:
        print(f'✗ {key} 复核未过，未写回: {problems}', file=sys.stderr)
    write_bundle(bundle)
    print(f'已写回 {written}/{len(jobs)} 个单元 -> {BUNDLE}')
    return 0 if written == len(jobs) else 1


if __name__ == '__main__':
    sys.exit(main())
