#!/usr/bin/env python3
"""离线批量注水：为 all_papers_bundle.json 全部仔细阅读题目（63 卷 × 2 篇 × 5 题 = 630 题）回填
题干/选项中文翻译与深度解析（题眼句、同义替换、3 个干扰项错因）。

  - 每篇 Passage 一次请求（带全文，按段落/句子编号），一次产出该篇 5 道题的 JSON。
  - 端点：8080 antigravity 极速免思考接口，model=gemini-3.8-flash-no，reasoning_effort=none。
  - 校验：题号对齐、stem_zh/options_zh 含中文、why_wrong 恰好为 3 个干扰项键、
    clue_sentence 必须能与篇章分句对齐（精确/包含/高相似度），对齐后自动写入 clue_sentence_id 与 clue_paragraph。
    校验失败自动重试（带上一次的问题反馈），仍失败则该篇留待下次重跑。
  - Checkpoint：scripts/careful_reading_questions_checkpoint.json，键为 paper_id#passage_idx，
    附输入内容哈希（题目改动后自动失效）；每篇完成即原子落盘，中断后重跑自动跳过已完成项。
  - clue_sentence_id 与 src/stores/paperStore.ts 的 `${paperId}_p${passageIdx}_s${globalSentIdx}` 一致；
    cet6_2023-12_01 运行时读取 public/data/2023-12-set1-careful-reading.json（句子 id 为 p{n}_s{k}），一并回填。

用法：
  python3 scripts/batch_translate_careful_reading_questions.py                  # 翻译缺失部分并写回
  python3 scripts/batch_translate_careful_reading_questions.py --limit 2 --dry-run
  python3 scripts/batch_translate_careful_reading_questions.py --papers cet6_2016-06_01 --workers 8
  python3 scripts/batch_translate_careful_reading_questions.py --apply-only     # 仅用 checkpoint 写回
"""
import argparse
import difflib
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
PUBLIC_2023_12 = ROOT / 'public' / 'data' / '2023-12-set1-careful-reading.json'
CHECKPOINT = ROOT / 'scripts' / 'careful_reading_questions_checkpoint.json'
ENDPOINT = 'http://127.0.0.1:8080/api/antigravity/v1/chat/completions'
CPA_API_KEY = os.environ.get('CPA_API_KEY', '').strip() or sys.exit('CPA_API_KEY 未设置，请参考 .env.example')
HEADERS = {'Authorization': f'Bearer {CPA_API_KEY}', 'Content-Type': 'application/json'}
MODEL = 'gemini-3.8-flash-no'
TIMEOUT = 180
MAX_ATTEMPTS = 6
LABELS = ('A', 'B', 'C', 'D')
HAN = re.compile(r'[一-鿿]')
FUZZY_MIN = 0.86

SYSTEM_PROMPT = (
    '你是一位精通大学英语六级(CET-6)仔细阅读(Section C)的资深命题研究专家。'
    '用户会给出一篇阅读短文（已按“[P段落号-S句号]”编号分句）和该篇的 5 道单选题（含题干、选项、官方答案）。'
    '请为每道题输出：题干与四个选项的准确流畅中文翻译，以及深度解题解析。\n'
    '要求：\n'
    '1. stem_zh、options_zh 忠实原文，不增不减；题干中的行号/段号标注（如 Line 4, Para. 1）照译为“第1段第4行”之类。'
    '原文由 OCR 提取，题干/选项中的明显错字（如 comedles=comedies）按上下文还原后翻译。\n'
    '2. explanation.clue_sentence 必须是从文章中逐字摘录的一整句核心证据句（与编号分句中的某一句完全一致，不含 [P-S] 标号），不得改写、拼接或缩写。\n'
    '3. clue_sentence_zh 为该句准确中文翻译；clue_paragraph 为该句所在段落号（整数，从 1 开始）。\n'
    '4. why_correct：详细说明正确选项为什么正确——题眼如何定位，正确项与原文哪些词句构成同义替换/概括关系，解题逻辑主线（3~5 句中文）。\n'
    '5. why_wrong：只包含除官方答案之外的另外 3 个字母键；每个键给出具体错因（无中生有、偷换概念、与原文相反、过度推论、张冠李戴、以偏概全等），并指向原文对应内容（1~2 句中文）。\n'
    '6. 官方答案是唯一标准，解析必须与其一致，不得质疑或更换答案。\n'
    '只输出一个 JSON 对象：{"questions": [ {...}, ... ]}，数组按题号升序，每项结构为：\n'
    '{"number": 题号整数, "stem_zh": "...", "options_zh": {"A": "...", "B": "...", "C": "...", "D": "..."}, '
    '"explanation": {"clue_sentence": "...", "clue_sentence_zh": "...", "clue_paragraph": 整数, "why_correct": "...", '
    '"why_wrong": {"<干扰项字母>": "...", ...}}}。\n'
    '不得输出思考过程、拼音、Markdown 代码块或 JSON 以外的任何文字。'
)

_ckpt_lock = threading.Lock()
_print_lock = threading.Lock()


def log(msg):
    with _print_lock:
        print(msg, flush=True)


# ---------------------------------------------------------------- 篇章结构 / 分句
def passage_sentences(paper_id, passage_idx, passage):
    """与 paperStore.loadPaperById 一致的分句编号：[(sentence_id, paragraph_no, text)]，globalSentIdx 跳过空句。"""
    out, g = [], 0
    for p_no, para in enumerate(reading_paragraphs(passage), 1):
        norm = re.sub(r'\s+', ' ', re.sub(r'[\r\n]+', ' ', para)).strip()
        for st in split_sentences(norm):
            text = re.sub(r'\s+', ' ', re.sub(r'[\r\n]+', ' ', st)).strip()
            if not text:
                continue
            g += 1
            out.append((f'{paper_id}_p{passage_idx}_s{g}', p_no, text))
    return out


def input_digest(passage, sents):
    # 只哈希原始输入字段：回填后的 stem_zh/options_zh/explanation 不能影响摘要，否则续跑会误判为已变更
    qs = [{k: q.get(k) for k in ('number', 'stem', 'options', 'answer')} for q in passage['questions']]
    blob = json.dumps({'s': [t for _, _, t in sents], 'q': qs}, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(blob.encode('utf-8')).hexdigest()[:16]


def norm_text(s):
    s = s.lower().replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"')
    return re.sub(r'[^a-z0-9]+', '', s)


def match_sentence(clue, sents):
    """把模型摘录的证据句对齐到分句；返回 (index, 匹配方式) 或 (None, 原因)。"""
    c = norm_text(clue)
    if len(c) < 12:
        return None, '证据句过短'
    keys = [norm_text(t) for _, _, t in sents]
    for i, k in enumerate(keys):
        if k == c:
            return i, 'exact'
    # 摘录是某句的连续子串，或某句是摘录的子串（OCR 碎句）：取包含关系里最长的
    contain = [(len(k), i) for i, k in enumerate(keys) if len(k) >= 12 and (c in k or k in c)]
    if contain:
        return max(contain)[1], 'contain'
    best, best_i = 0.0, None
    for i, k in enumerate(keys):
        r = difflib.SequenceMatcher(None, c, k, autojunk=False).ratio()
        if r > best:
            best, best_i = r, i
    if best >= FUZZY_MIN:
        return best_i, f'fuzzy{best:.2f}'
    return None, f'证据句无法对齐原文(最高相似度 {best:.2f})'


# ---------------------------------------------------------------- 请求
def build_user_prompt(sents, questions):
    lines, cur = [], 0
    for sid, p_no, text in sents:
        if p_no != cur:
            cur = p_no
            lines.append(f'\n【第{p_no}段】')
        s_no = sid.rsplit('_s', 1)[1]
        lines.append(f'[P{p_no}-S{s_no}] {text}')
    qs = []
    for q in questions:
        opts = '\n'.join(f'  {k}. {q["options"][k]}' for k in LABELS)
        qs.append(f'第{q["number"]}题 官方答案：{q["answer"]}\n题干：{q["stem"]}\n{opts}')
    return '文章：' + '\n'.join(lines) + '\n\n题目：\n' + '\n\n'.join(qs)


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
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r'\{.*\}', text, re.S)
        if not m:
            raise
        body = m.group(0)
        try:
            return json.loads(body)
        except json.JSONDecodeError as err:
            # 模型偶发在末尾多/漏括号或夹杂脏字符：截到最后一个 } 后尝试补全收尾；修复结果仍须通过后续结构校验
            for tail in (']}', '}]}', '}}]}', ']}}'):
                try:
                    return json.loads(body + tail)
                except json.JSONDecodeError:
                    pass
            for cut in range(len(body) - 1, max(len(body) - 400, 0), -1):
                if body[cut] == '}':
                    for tail in ('', ']}', '}]}'):
                        try:
                            return json.loads(body[:cut + 1] + tail)
                        except json.JSONDecodeError:
                            pass
            raise err


# ---------------------------------------------------------------- 校验
def clean(s):
    return s.strip() if isinstance(s, str) else s


def has_zh(s):
    return isinstance(s, str) and bool(s.strip()) and bool(HAN.search(s))


def validate_and_enrich(result, questions, sents):
    """校验模型输出并补全 clue_sentence_id / 修正 clue_paragraph；返回 (题目结果列表, 问题列表)。"""
    problems, out = [], []
    items = result.get('questions') if isinstance(result, dict) else result
    if not isinstance(items, list):
        return None, ['缺少 questions 数组']
    by_num = {it.get('number'): it for it in items if isinstance(it, dict)}
    for q in questions:
        n, ans = q['number'], q['answer'].upper()
        it = by_num.get(n)
        if not it:
            problems.append(f'缺少第{n}题')
            continue
        tag = f'第{n}题'
        if not has_zh(it.get('stem_zh')):
            problems.append(f'{tag}: stem_zh 缺失或无中文')
        oz = it.get('options_zh')
        if not isinstance(oz, dict) or any(not has_zh(oz.get(k)) for k in LABELS):
            problems.append(f'{tag}: options_zh 缺 A/B/C/D 或无中文')
        ex = it.get('explanation')
        if not isinstance(ex, dict):
            problems.append(f'{tag}: 缺少 explanation')
            continue
        for key in ('clue_sentence_zh', 'why_correct'):
            if not has_zh(ex.get(key)):
                problems.append(f'{tag}: {key} 缺失或无中文')
        ww = ex.get('why_wrong')
        expect = {k for k in LABELS if k != ans}
        if not isinstance(ww, dict) or set(ww) != expect or any(not has_zh(ww[k]) for k in expect if isinstance(ww, dict) and k in ww):
            problems.append(f'{tag}: why_wrong 键应恰为 {sorted(expect)}，实际 {sorted(ww) if isinstance(ww, dict) else type(ww).__name__}')
        clue = ex.get('clue_sentence')
        idx, how = match_sentence(clue, sents) if isinstance(clue, str) else (None, 'clue_sentence 缺失')
        if idx is None:
            problems.append(f'{tag}: {how}')
            continue
        sid, p_no, text = sents[idx]
        out.append({
            'number': n,
            'stem_zh': clean(it.get('stem_zh')),
            'options_zh': {k: clean(oz.get(k)) for k in LABELS} if isinstance(oz, dict) else {},
            'explanation': {
                # 摘录与原文分句高度一致时直接采用原文句子，保证“逐字来自原文”
                'clue_sentence': text,
                'clue_sentence_zh': clean(ex.get('clue_sentence_zh')),
                'clue_paragraph': p_no,
                'clue_sentence_id': sid,
                'why_correct': clean(ex.get('why_correct')),
                'why_wrong': {k: clean(ww[k]) for k in sorted(expect)} if isinstance(ww, dict) and set(ww) == expect else {},
            },
        })
    return out, problems


def translate_passage(paper_id, idx, passage, sents):
    label = f'{paper_id} P{idx}'
    user = build_user_prompt(sents, passage['questions'])
    feedback = ''
    last_problems = ['未知']
    for attempt in range(4):
        try:
            result = parse_json_obj(call_llm(user + feedback))
            out, problems = validate_and_enrich(result, passage['questions'], sents)
        except Exception as e:
            out, problems = None, [f'解析/请求失败: {e}']
        if not problems:
            return out
        last_problems = problems
        log(f'    · {label} 第{attempt + 1}次校验未过: {problems[:3]}')
        feedback = '\n\n【上一次输出存在以下问题，请修正后完整重新输出】\n' + '\n'.join(problems[:8])
    raise RuntimeError(f'{label} 校验未通过: {last_problems[:3]}')


# ---------------------------------------------------------------- checkpoint
def load_checkpoint():
    if CHECKPOINT.exists():
        return json.loads(CHECKPOINT.read_text(encoding='utf-8'))
    return {}


def save_checkpoint(ckpt):
    tmp = CHECKPOINT.with_suffix('.tmp')
    tmp.write_text(json.dumps(ckpt, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    tmp.replace(CHECKPOINT)


# ---------------------------------------------------------------- 写回
def apply_to_question(q, res, clue_override=None):
    q['stem_zh'] = res['stem_zh']
    q['options_zh'] = dict(res['options_zh'])
    ex = dict(res['explanation'])
    if clue_override:
        ex['clue_sentence_id'], ex['clue_paragraph'] = clue_override
    q['explanation'] = ex


def fill_public_2023_12(ckpt, bundle_sents):
    """cet6_2023-12_01 的运行时数据来自 public JSON：按其自带分句（p{n}_s{k}）重新对齐题眼后回填选项/题干译文与解析。"""
    data = json.loads(PUBLIC_2023_12.read_text(encoding='utf-8'))
    changed = 0
    for ui, unit in enumerate(data['units'], 1):
        entry = ckpt.get(f'cet6_2023-12_01#{ui}')
        if not entry:
            continue
        sents = [(s['sentence_id'], pi, s['text']) for pi, para in enumerate(unit['paragraphs'], 1) for s in para['sentences']]
        by_num = {r['number']: r for r in entry['questions']}
        for q in unit['questions']:
            res = by_num.get(q['number'])
            if not res:
                continue
            i, _ = match_sentence(res['explanation']['clue_sentence'], sents)
            override = (sents[i][0], sents[i][1]) if i is not None else None
            q['stem_translation_zh'] = res['stem_zh']
            for opt in q['options']:
                opt['translation_zh'] = res['options_zh'][opt['label']]
            ex = dict(res['explanation'])
            if override:
                ex['clue_sentence_id'], ex['clue_paragraph'] = override
            else:
                ex.pop('clue_sentence_id', None)
            q['explanation'] = ex
            changed += 1
    PUBLIC_2023_12.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'public 2023-12 set1: 回填 {changed} 题')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--papers', nargs='*', help='只处理指定 paper_id')
    ap.add_argument('--workers', type=int, default=8, help='并发数（建议 5~10）')
    ap.add_argument('--limit', type=int, default=0, help='最多处理多少篇（0=不限，用于试跑）')
    ap.add_argument('--dry-run', action='store_true', help='只统计，不请求、不写 bundle')
    ap.add_argument('--apply-only', action='store_true', help='仅用 checkpoint 写回，不发请求')
    args = ap.parse_args()

    bundle = json.loads(BUNDLE.read_text(encoding='utf-8'))
    ckpt = load_checkpoint()
    paper_ids = args.papers or list(bundle.keys())

    jobs = []  # (key, pid, idx, passage, sents, digest)
    for pid in paper_ids:
        for idx, passage in enumerate(bundle[pid]['passages'], 1):
            sents = passage_sentences(pid, idx, passage)
            jobs.append((f'{pid}#{idx}', pid, idx, passage, sents, input_digest(passage, sents)))
    pending = [j for j in jobs if ckpt.get(j[0], {}).get('digest') != j[5]]
    print(f'篇章 {len(jobs)}，checkpoint 命中 {len(jobs) - len(pending)}，待处理 {len(pending)}')
    if args.dry_run:
        return 0

    if not args.apply_only:
        if args.limit:
            pending = pending[:args.limit]
        failed, done = [], 0
        try:
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                futures = {pool.submit(translate_passage, pid, idx, passage, sents): (key, pid, idx, digest)
                           for key, pid, idx, passage, sents, digest in pending}
                for fut in as_completed(futures):
                    key, pid, idx, digest = futures[fut]
                    try:
                        out = fut.result()
                    except Exception as e:
                        failed.append((key, str(e)))
                        log(f'✗ {key}: {e}')
                        continue
                    with _ckpt_lock:
                        ckpt[key] = {'digest': digest, 'questions': out}
                        save_checkpoint(ckpt)
                    done += 1
                    log(f'✓ [{done}/{len(pending)}] {key}')
        except KeyboardInterrupt:
            print('\n中断：已完成的篇章已写入 checkpoint，重新运行即可续跑', file=sys.stderr)
            return 130
        if failed:
            print(f'失败 {len(failed)} 篇（checkpoint 已保留成功部分，重跑即可补齐）：', file=sys.stderr)
            for f in failed:
                print('  ', f, file=sys.stderr)

    written = qcount = 0
    for key, pid, idx, passage, sents, digest in jobs:
        entry = ckpt.get(key)
        if not entry or entry.get('digest') != digest:
            continue
        by_num = {r['number']: r for r in entry['questions']}
        for q in passage['questions']:
            if q['number'] in by_num:
                apply_to_question(q, by_num[q['number']])
                qcount += 1
        written += 1
    BUNDLE.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'已写回 {written}/{len(jobs)} 篇、{qcount} 题 -> {BUNDLE}')
    if 'cet6_2023-12_01' in paper_ids:
        fill_public_2023_12(ckpt, None)
    return 0 if written == len(jobs) else 1


if __name__ == '__main__':
    sys.exit(main())
