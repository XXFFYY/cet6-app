#!/usr/bin/env python3
"""离线批量注水：为 all_papers_bundle.json 全部试卷的仔细阅读回填句子级静态中文译文。

  - 分句直接复用 fill_sample_translation_2026_06.split_sentences（src/services/sentences.ts 的逐行移植），
    passage.sentences_zh[段落][句子] 与 splitIntoSentences(段落)[句子] 严格按索引 1:1 对齐。
  - 每篇 Passage 一次请求（带全文上下文），要求模型按段落/句子输出等长 JSON 数组；
    句数不符、含空串/无中文、数字缺失时自动重试，最终仍失败则降级为逐段翻译。
  - 本地缓存 scripts/cache/careful_reading_translations_cache.json：以英文句子内容哈希为键，
    已翻译的篇章直接跳过，可随时中断（Ctrl-C）和断点续跑；每篇完成即落盘缓存。
  - 限流/超时/5xx 指数退避重试；双端点（8080 反代、8317 直连）轮换。
  - 已带 sentences_zh 且与当前分句对齐的篇章（如 cet6_2026-06_01 人工精译）原样保留。

用法：
  python3 scripts/batch_translate_careful_reading.py                 # 翻译缺失部分并写回 bundle
  python3 scripts/batch_translate_careful_reading.py --papers cet6_2016-06_01 --dry-run
  python3 scripts/batch_translate_careful_reading.py --workers 4 --limit 5
  python3 scripts/batch_translate_careful_reading.py --apply-only    # 只用缓存写回，不发请求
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
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fill_sample_translation_2026_06 import reading_paragraphs, split_sentences  # noqa: E402

BUNDLE = ROOT / 'src' / 'assets' / 'all_papers_bundle.json'
PUBLIC_2023_12 = ROOT / 'public' / 'data' / '2023-12-set1-careful-reading.json'  # paperStore 对 cet6_2023-12_01 走此独立 JSON，不读 bundle
CACHE = ROOT / 'scripts' / 'cache' / 'careful_reading_translations_cache.json'
ENDPOINTS = [
    'http://127.0.0.1:8080/api/cpa/v1/chat/completions',
    'http://127.0.0.1:8317/v1/chat/completions',
]
CPA_API_KEY = os.environ.get('CPA_API_KEY', '').strip() or sys.exit('CPA_API_KEY 未设置，请参考 .env.example')
HEADERS = {'Authorization': f'Bearer {CPA_API_KEY}', 'Content-Type': 'application/json'}
MODEL = 'gemini-3.8-flash-high'
TIMEOUT = 180
MAX_ATTEMPTS = 6
HAN = re.compile(r'[一-鿿]')

SYSTEM_PROMPT = (
    '你是一位精通大学英语六级(CET-6)阅读的资深翻译专家。用户会给出一篇阅读短文，已按段落、句子拆分为二维 JSON 数组。'
    '请逐句翻译成准确、自然、通顺的中文（忠实原文，不增不减，不合并、不拆分句子）。'
    '专有名词用通行译名，数字、百分比、年份务必与原文一致；原文中的引号内容照译。'
    '只输出一个 JSON 对象：{"translations": [[段落1句1译文, 段落1句2译文, ...], [段落2...], ...]}，'
    '其结构（段落数、每段句数）必须与输入数组完全一致。注意：原文由 OCR 提取，常有粘连/错字（如 \"cook.Families\"、\"1edbv\"），某个数组元素内即使含多个粘连的句子，或只是半截句，也必须作为一个元素整体翻译成一个字符串，绝不能拆分或合并元素；对明显的 OCR 错字按上下文合理还原后翻译；仅含标点的元素（如 \"\\\"\"）原样返回该标点。不得输出思考过程、解释、拼音或 Markdown 代码块。'
)

_cache_lock = threading.Lock()
_print_lock = threading.Lock()
_endpoint_counter = [0]


def log(msg):
    with _print_lock:
        print(msg, flush=True)


def key_of(paper_id, passage_idx, paras_sents):
    digest = hashlib.sha256(json.dumps(paras_sents, ensure_ascii=False).encode('utf-8')).hexdigest()[:16]
    return f'{paper_id}#{passage_idx}#{digest}'


def load_cache():
    if CACHE.exists():
        return json.loads(CACHE.read_text(encoding='utf-8'))
    return {}


def save_cache(cache):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix('.tmp')
    tmp.write_text(json.dumps(cache, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    tmp.replace(CACHE)


def call_llm(user_content):
    """带指数退避的请求；返回模型文本。"""
    payload = {
        'model': MODEL,
        'reasoning_effort': 'none',
        'thinking': {'type': 'disabled'},
        'thinking_budget': 0,
        'messages': [{'role': 'system', 'content': SYSTEM_PROMPT}, {'role': 'user', 'content': user_content}],
        'response_format': {'type': 'json_object'},
    }
    body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    last = None
    for attempt in range(MAX_ATTEMPTS):
        with _cache_lock:
            _endpoint_counter[0] += 1
            endpoint = ENDPOINTS[_endpoint_counter[0] % len(ENDPOINTS)]
        try:
            req = urllib.request.Request(endpoint, data=body, headers=HEADERS, method='POST')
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
        except Exception as e:  # 超时、连接重置等
            last = f'{type(e).__name__}: {e}'
        delay = min(60, 2 ** attempt) + random.random()
        log(f'    · 请求失败({last})，{delay:.1f}s 后重试 [{attempt + 1}/{MAX_ATTEMPTS}]')
        time.sleep(delay)
    raise RuntimeError(f'请求连续失败: {last}')


def parse_json_obj(text):
    text = text.strip()
    text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r'\{.*\}', text, re.S)
        if not m:
            raise
        return json.loads(m.group(0))


SOFT = '[软]'  # 软警告：源文本 OCR 噪声/碎片句/中文计数习惯（朝九晚五、15世纪）易触发，重试后仍存在则放行并记录
MAGNITUDE = {'thousand': 1e3, 'million': 1e6, 'billion': 1e9, 'trillion': 1e12}


def number_tokens(en):
    """提取英文中需在译文里保留的数字：(数字串, 量级倍数, 前字符, 后字符)。OCR 噪声（数字夹在字母中、分数）跳过。"""
    out = []
    for m in re.finditer(r'\$?(\d[\d,.]*\d|\d)', en):
        tok = m.group(1).replace(',', '').replace(' ', '').rstrip('.')
        if re.fullmatch(r'\d{1,3}(?:\.\d{3})+', tok):  # OCR 把千分位逗号识别成句点：145.000 -> 145000
            tok = tok.replace('.', '')
        prev, nxt = en[m.start() - 1:m.start()], en[m.end():m.end() + 1]
        if re.match(r'[A-Za-z]', prev) or prev == '/' or nxt == '/':
            continue
        if re.match(r'[A-Za-z]', nxt) and not (nxt == 's' and re.fullmatch(r'\d{4}', tok)):
            continue
        word = re.match(r'\s*(thousand|million|billion|trillion)\b', en[m.end():])
        out.append((tok, MAGNITUDE[word.group(1)] if word else 1, prev, nxt))
    return out


def fmt_num(v):
    return ('%.6f' % v).rstrip('0').rstrip('.')


def number_ok(tok, mult, nxt, zh):
    """译文含原数字，或其中文计数形式（350,000 -> 35万；500 million -> 5亿；969 billion -> 9690亿）。"""
    plain = zh.replace(',', '').replace(' ', '')
    if re.fullmatch(r'\d{4}', tok) and nxt == 's':
        tok = tok[2:]
    if tok in plain:
        return True
    try:
        v = float(tok) * mult
    except ValueError:
        return True
    forms = {fmt_num(v)}
    if v >= 1e8:
        forms.add(fmt_num(v / 1e8) + '亿')
    if v >= 1e4:
        forms.add(fmt_num(v / 1e4) + '万')
    if v >= 1e3:
        forms.add(fmt_num(v / 1e3) + '千')
    return any(f in plain for f in forms)


def is_punct_only(en):
    return not re.search(r'[A-Za-z0-9]', en)


def punct_zh(en):
    return en.replace('"', '”').replace("'", '’')


def check_pair(en, zh):
    """单句基础质量校验；返回问题描述或 None。"""
    if is_punct_only(en):
        return None  # 仅含标点的碎片（如残留的收尾引号）没有可译内容，译文原样保留标点
    if not isinstance(zh, str) or not zh.strip():
        return '空译文'
    if not HAN.search(zh):
        return '不含中文'
    if re.search(r'<think|```|\?\?|undefined|null|TODO|占位', zh):
        return '含占位符/思考标签'
    if not re.search(r'[。？！”）」…]$', zh.strip()):
        return SOFT + '疑似截断'
    ratio = len(zh) / max(1, len(en))
    if ratio < 0.12 or ratio > 1.8:
        return f'中英长度比异常 {ratio:.2f}'
    for tok, mult, prev, nxt in number_tokens(en):
        if not number_ok(tok, mult, nxt, zh):
            return SOFT + f'数字 {tok} 缺失'
    return None


def validate(paras_sents, result):
    """校验结构与逐句质量；返回问题列表（空 = 通过）。"""
    if not isinstance(result, list) or len(result) != len(paras_sents):
        return [f'段落数不符 {len(result) if isinstance(result, list) else type(result)} != {len(paras_sents)}']
    problems = []
    for pi, (sents, zhs) in enumerate(zip(paras_sents, result)):
        if not isinstance(zhs, list) or len(zhs) != len(sents):
            problems.append(f'段{pi + 1} 句数不符 {len(zhs) if isinstance(zhs, list) else type(zhs)} != {len(sents)}')
            continue
        for si, (en, zh) in enumerate(zip(sents, zhs)):
            issue = check_pair(en, zh)
            if issue:
                problems.append(f'段{pi + 1}句{si + 1}: {issue}')
    return problems


def translate_block(paras_sents, label):
    """翻译一个由若干段落组成的块，校验失败则重试；返回 (译文二维数组, 问题列表)。"""
    user = json.dumps(paras_sents, ensure_ascii=False)
    best, best_problems = None, None
    for attempt in range(3):
        try:
            obj = parse_json_obj(call_llm(user))
            result = obj.get('translations') if isinstance(obj, dict) else obj
            if isinstance(result, list):
                result = [[s.strip() if isinstance(s, str) else s for s in p] if isinstance(p, list) else p for p in result]
            if isinstance(result, list) and len(result) == len(paras_sents):
                for pi, sents in enumerate(paras_sents):
                    if isinstance(result[pi], list) and len(result[pi]) == len(sents):
                        for si, en in enumerate(sents):
                            if is_punct_only(en):
                                result[pi][si] = punct_zh(en)
            problems = validate(paras_sents, result)
        except Exception as e:
            result, problems = None, [f'解析/请求失败: {e}']
        if not problems:
            return result, []
        log(f'    · {label} 第{attempt + 1}次校验未过: {problems[:3]}')
        if best_problems is None or len(problems) < len(best_problems):
            best, best_problems = result, problems
    if best_problems and all(p.startswith(SOFT) or SOFT in p for p in best_problems):
        log(f'    ~ {label} 放行(仅软警告): {best_problems[:4]}')
        return best, []
    return best, best_problems


def translate_passage(paper_id, idx, paras_sents):
    label = f'{paper_id} P{idx}'
    result, problems = translate_block(paras_sents, label)
    if not problems:
        return result
    # 降级：逐段翻译
    log(f'  ! {label} 整篇未通过，降级为逐段翻译')
    out = []
    for pi, sents in enumerate(paras_sents):
        r, probs = translate_block([sents], f'{label} 段{pi + 1}')
        if probs:
            raise RuntimeError(f'{label} 段{pi + 1} 仍未通过: {probs[:3]}')
        out.append(r[0])
    return out


def fill_public_2023_12(cache, translate, apply_only):
    """cet6_2023-12_01 的运行时数据来自 public JSON（句子已拆好、translation_zh 为空），按其自带分句直接回填。"""
    data = json.loads(PUBLIC_2023_12.read_text(encoding='utf-8'))
    changed = missing = 0
    for ui, unit in enumerate(data['units'], 1):
        sents = [[s['text'] for s in para['sentences']] for para in unit['paragraphs']]
        if all(s.get('translation_zh', '').strip() for para in unit['paragraphs'] for s in para['sentences']):
            continue
        k = key_of('public_2023-12_01', ui, sents)
        if k not in cache and not apply_only:
            cache[k] = translate('public_2023-12_01', ui, sents)
            save_cache(cache)
        if k not in cache:
            missing += 1
            continue
        for para, zhs in zip(unit['paragraphs'], cache[k]):
            for sent, zh in zip(para['sentences'], zhs):
                sent['translation_zh'] = zh
        changed += 1
    if changed:
        PUBLIC_2023_12.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'public 2023-12 set1: 回填 {changed} 篇，缺 {missing} 篇')
    return missing


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--papers', nargs='*', help='只处理指定 paper_id')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--limit', type=int, default=0, help='最多翻译多少篇（0=不限，用于试跑）')
    ap.add_argument('--dry-run', action='store_true', help='只统计，不请求、不写 bundle')
    ap.add_argument('--apply-only', action='store_true', help='仅用缓存写回 bundle，不发请求')
    args = ap.parse_args()

    bundle = json.loads(BUNDLE.read_text(encoding='utf-8'))
    cache = load_cache()
    paper_ids = args.papers or list(bundle.keys())

    todo, kept = [], 0
    for pid in paper_ids:
        for pi, passage in enumerate(bundle[pid]['passages'], 1):
            paras_sents = [split_sentences(p) for p in reading_paragraphs(passage)]
            existing = passage.get('sentences_zh')
            if (isinstance(existing, list) and [len(x) for x in existing] == [len(x) for x in paras_sents]
                    and all(isinstance(z, str) and z.strip() for x in existing for z in x)):
                kept += 1
                continue
            todo.append((pid, pi, paras_sents, key_of(pid, pi, paras_sents)))
    pending = [t for t in todo if t[3] not in cache]
    print(f'篇章: 已有静态译文 {kept}，待写回 {len(todo)}（其中缓存命中 {len(todo) - len(pending)}，待翻译 {len(pending)}）')
    if args.dry_run:
        return 0

    if not args.apply_only:
        if args.limit:
            pending = pending[:args.limit]
        failed = []
        done = 0
        try:
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                futures = {pool.submit(translate_passage, pid, pi, ps): (pid, pi, ps, k) for pid, pi, ps, k in pending}
                for fut in as_completed(futures):
                    pid, pi, ps, k = futures[fut]
                    try:
                        zh = fut.result()
                    except Exception as e:
                        failed.append((pid, pi, str(e)))
                        log(f'✗ {pid} P{pi}: {e}')
                        continue
                    with _cache_lock:
                        cache[k] = zh
                        save_cache(cache)
                    done += 1
                    log(f'✓ [{done}/{len(pending)}] {pid} P{pi} ({sum(len(p) for p in zh)} 句)')
        except KeyboardInterrupt:
            print('\n中断：已完成的篇章已写入缓存，重新运行即可续跑', file=sys.stderr)
            return 130
        if failed:
            print(f'失败 {len(failed)} 篇（缓存已保留成功部分，重跑即可补齐）：', file=sys.stderr)
            for f in failed:
                print('  ', f, file=sys.stderr)

    written = 0
    for pid, pi, paras_sents, k in todo:
        if k in cache:
            bundle[pid]['passages'][pi - 1]['sentences_zh'] = cache[k]
            written += 1
    BUNDLE.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'已写回 {written} 篇 -> {BUNDLE}；仍缺 {len(todo) - written} 篇')
    missing_public = 0 if args.dry_run else fill_public_2023_12(cache, translate_passage, args.apply_only)
    return 0 if written == len(todo) and not missing_public else 1


if __name__ == '__main__':
    raise SystemExit(main())
