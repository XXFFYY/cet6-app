#!/usr/bin/env python3
"""离线批量注水：为 all_sections_ab_bundle.json 全部 63 套试卷回填阅读 Section A / Section B 的静态中文内容。

回填字段（缺省即前端沿用旧的在线 AI 路径，向后兼容）：
  sectionA.sentences_zh[段落][句子]     与 SectionABankedCloze.vue 的 clozeParagraphs 分段/分句 1:1 对齐；
                                        译文中挖空已按官方答案补全（"[26]" -> 正确词的译义），不含 "[26]" 残留
  sectionA.word_bank[].meaning_zh       备选词当前词形的词性 + 中文释义，如 "adv. 自动地；无意识地"
  sectionA.blanks[].analysis            {grammar_role, explanation, word_pos}
  sectionB.paragraphs[].translation_zh  段落完整译文
  sectionB.questions[].statement_zh     陈述句译文
  sectionB.questions[].evidence         {clue_sentence, clue_sentence_zh, why_matched}
                                        clue_sentence 由模型返回"句序号"后从原文取回，保证是原文逐字摘录

流水线：每套试卷拆成 4 类任务（A 译文 / A 词义+解析 / B 段落译文 / B 题目依据），以内容哈希为键写入
scripts/cache/sections_ab_translations_cache.json；每个任务完成即落盘，可随时 Ctrl-C 并断点续跑。
并发：--workers N 个线程，第 i 个线程固定携带 X-Session-ID: worker_i，由账号池路由均摊到不同账号；
429/5xx/超时指数退避（带抖动），8080 反代与 8317 直连交替；模型输出经结构+质量校验，不过则重试。

用法：
  python3 scripts/batch_translate_sections_ab.py --workers 5            # 翻译缺失部分并写回 bundle
  python3 scripts/batch_translate_sections_ab.py --papers cet6_2016-06_01 --dry-run
  python3 scripts/batch_translate_sections_ab.py --limit 4 --workers 2  # 试跑
  python3 scripts/batch_translate_sections_ab.py --apply-only           # 只用缓存写回，不发请求
"""
import argparse
import hashlib
import json
import os
import math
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
from batch_translate_careful_reading import SOFT, check_pair, is_punct_only, parse_json_obj as _parse_json_obj  # noqa: E402
from fill_sample_translation_2026_06 import split_sentences  # noqa: E402

BUNDLE = ROOT / 'src' / 'assets' / 'all_sections_ab_bundle.json'
CACHE = ROOT / 'scripts' / 'cache' / 'sections_ab_translations_cache.json'
ENDPOINTS = [
    'http://127.0.0.1:8080/api/cpa/v1/chat/completions',
    'http://127.0.0.1:8317/v1/chat/completions',
]
AUTH = 'Bearer ' + (os.environ.get('CPA_API_KEY', '').strip() or sys.exit('CPA_API_KEY 未设置，请参考 .env.example'))
MODEL = 'gemini-3.8-flash-high'
TIMEOUT = 240
MAX_ATTEMPTS = 6
VALIDATE_ATTEMPTS = 3
B_CHUNK_CHARS = 4500  # Section B 段落译文按此字数切块，控制单次输出长度
HAN = re.compile(r'[一-鿿]')
POS = re.compile(r'(?:^|\s|\[)(?:n|v|vt|vi|adj|adv|pron|prep|conj|det|num|aux|int|art)\.', re.I)
BAD_ZH = re.compile(r'<think|```|\?\?|undefined|null|TODO|占位|\[\d{2}\]')

_cache_lock = threading.Lock()
_print_lock = threading.Lock()
_local = threading.local()


def log(msg):
    with _print_lock:
        print(msg, flush=True)


# ---------------------------------------------------------------- 分段 / 分句（与前端一致）

def cloze_groups(passage):
    """等价于 SectionABankedCloze.vue 的 clozeParagraphs 分组：返回 [[句子...], ...]（挖空标记仍在句内）。"""
    raw = passage.strip()
    natural = [t for t in re.split(r'\n\s*\n', raw) if t.strip()]
    if len(natural) > 1:
        groups = [split_sentences(t) for t in natural]
    else:
        sents = split_sentences(raw)
        target = 1 if len(sents) <= 4 else 4 if len(sents) >= 14 else 3
        per = math.ceil(len(sents) / target)
        groups = [sents[i * per:(i + 1) * per] for i in range(target)]
    return [g for g in groups if g]


def normalize_passage(passage):
    """等价于 paperStore.normalizeSectionA：[[26]] -> [26]。"""
    return re.sub(r'\[\s*\[\s*(\d+)\s*\]\s*\]', r'[\1]', passage)


def fill_blanks(text, words):
    return re.sub(r'\[(\d{2})\]', lambda m: words.get(int(m.group(1)), m.group(0)), text)


# ---------------------------------------------------------------- 缓存

def sha(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:16]


def load_cache():
    if CACHE.exists():
        return json.loads(CACHE.read_text(encoding='utf-8'))
    return {}


def save_cache(cache):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix('.tmp')
    tmp.write_text(json.dumps(cache, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    tmp.replace(CACHE)


# ---------------------------------------------------------------- 请求

def worker_init(counter, lock):
    with lock:
        counter[0] += 1
        _local.session = f'worker_{counter[0]}'


def call_llm(system, user):
    """带抖动指数退避的请求；返回模型文本。线程固定携带自己的 X-Session-ID。"""
    payload = {
        'model': MODEL,
        'reasoning_effort': 'none',
        'thinking': {'type': 'disabled'},
        'thinking_budget': 0,
        'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}],
        'response_format': {'type': 'json_object'},
    }
    body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    session = getattr(_local, 'session', 'worker_0')
    headers = {'Authorization': AUTH, 'Content-Type': 'application/json', 'X-Session-ID': session}
    last = None
    for attempt in range(MAX_ATTEMPTS):
        endpoint = ENDPOINTS[attempt % len(ENDPOINTS)]  # 首发走 8080 反代，重试时与 8317 直连交替
        try:
            req = urllib.request.Request(endpoint, data=body, headers=headers, method='POST')
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                data = json.load(resp)
            content = (data.get('choices') or [{}])[0].get('message', {}).get('content') or ''
            content = re.sub(r'<think>.*?</think>', '', content, flags=re.S)
            if content.strip():
                return content
            last = 'empty content'
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code not in (408, 409, 425, 429, 500, 502, 503, 504):
                raise RuntimeError(f'{last}: {e.read().decode("utf-8", "replace")[:200]}')
        except Exception as e:  # 超时、连接重置等
            last = f'{type(e).__name__}: {e}'
        delay = min(60, 2 ** attempt * 1.5) + random.random() * 2
        log(f'    · [{session}] 请求失败({last})，{delay:.1f}s 后重试 [{attempt + 1}/{MAX_ATTEMPTS}]')
        time.sleep(delay)
    raise RuntimeError(f'请求连续失败: {last}')


def parse_json_obj(text):
    """模型偶尔在长 JSON 末尾少吐 1~2 个 '}'：解析失败时补齐括号再试一次。"""
    try:
        return _parse_json_obj(text)
    except json.JSONDecodeError:
        body = re.sub(r'^```(?:json)?\s*|\s*```$', '', text.strip())
        for tail in ('}', '}}', '}}}'):
            try:
                return json.loads(body + tail)
            except json.JSONDecodeError:
                continue
        raise


def ask(system, user, validate, label):
    """请求 + 解析 + 校验，失败重试；仅软警告的最优结果放行。返回已通过校验的 JSON 对象。"""
    best, best_problems = None, None
    for attempt in range(VALIDATE_ATTEMPTS):
        try:
            obj = parse_json_obj(call_llm(system, user))
            problems = validate(obj)
        except RuntimeError:
            raise
        except Exception as e:
            obj, problems = None, [f'解析失败: {type(e).__name__}: {e}']
        if not problems:
            return obj
        log(f'    · {label} 第{attempt + 1}次校验未过: {problems[:3]}')
        if best_problems is None or len(problems) < len(best_problems):
            best, best_problems = obj, problems
        if attempt >= 1 and best is not None and all(SOFT in p for p in best_problems):
            break  # 仅软警告：重试一次仍在即放行（多为源文 OCR 噪声），不再浪费请求
    if best is not None and all(SOFT in p for p in best_problems):
        log(f'    ~ {label} 放行(仅软警告): {best_problems[:3]}')
        return best
    raise RuntimeError(f'{label} 仍未通过: {best_problems[:3]}')


def zh_ok(zh, min_len=1):
    return isinstance(zh, str) and len(zh.strip()) >= min_len and HAN.search(zh) and not BAD_ZH.search(zh)


# ---------------------------------------------------------------- 任务 A1：篇章译文

SYS_A_TRANS = (
    '你是一位精通大学英语六级(CET-6)的资深翻译专家。用户给出一篇选词填空短文，已按段落、句子拆成二维 JSON 数组，'
    '其中的挖空已按官方答案补全为完整单词。请逐句翻译成准确、自然、通顺的中文（忠实原文，不增不减，不合并、不拆分句子）。'
    '数字、年份、百分比务必与原文一致；专有名词用通行译名。'
    '只输出一个 JSON 对象：{"translations": [[段落1句1译文, 段落1句2译文, ...], [段落2...], ...]}，'
    '段落数与每段句数必须与输入完全一致。原文由 OCR 提取，常有粘连/错字；某个数组元素即使含多个粘连的句子或只是半截句，'
    '也必须作为一个元素整体翻译成一个字符串，绝不能拆分或合并元素。不得输出思考过程、解释、拼音或 Markdown 代码块。'
)


def validate_a_trans(filled, obj):
    result = obj.get('translations') if isinstance(obj, dict) else obj
    if not isinstance(result, list) or len(result) != len(filled):
        return [f'段落数不符 {len(result) if isinstance(result, list) else type(result)} != {len(filled)}']
    problems = []
    for pi, (sents, zhs) in enumerate(zip(filled, result)):
        if not isinstance(zhs, list) or len(zhs) != len(sents):
            problems.append(f'段{pi + 1} 句数不符 {len(zhs) if isinstance(zhs, list) else type(zhs)} != {len(sents)}')
            continue
        for si, (en, zh) in enumerate(zip(sents, zhs)):
            issue = None if is_punct_only(en) else check_pair(en, zh.strip() if isinstance(zh, str) else zh)
            if not issue and isinstance(zh, str) and BAD_ZH.search(zh):
                issue = '含占位符/挖空残留'
            if issue:
                problems.append(f'段{pi + 1}句{si + 1}: {issue}')
    return problems


def task_a_trans(paper):
    a = paper['sectionA']
    words = {b['id']: b['correct_word'] for b in a['blanks']}
    filled = [[fill_blanks(s, words) for s in g] for g in cloze_groups(normalize_passage(a['passage']))]
    key = f'A_trans|{paper["paper_id"]}|{sha(filled)}'

    def run():
        label = f'{paper["paper_id"]} A译文'
        obj = ask(SYS_A_TRANS, json.dumps(filled, ensure_ascii=False), lambda o: validate_a_trans(filled, o), label)
        result = obj.get('translations') if isinstance(obj, dict) else obj
        out = []
        for sents, zhs in zip(filled, result):
            out.append([s if is_punct_only(en) else s.strip() for en, s in zip(sents, zhs)])
        return out
    return key, run


# ---------------------------------------------------------------- 任务 A2：备选词释义 + 逐空解析

SYS_A_META = (
    '你是一位精通大学英语六级(CET-6)选词填空的教研名师。用户给出短文（挖空为 [26] 等）、15 个备选词、10 个空的官方答案。请输出：\n'
    '1) meanings：为每个备选词给出其"备选词当前词形"的词性与 1~3 个简明核心中文义项，必须带英文词性缩写，格式如 "adv. 自动地；无意识地"、"vt. 承担；从事"、"n. 衰退；萧条"。'
    '副词标 adv.，不要把词根的词性当作该词词性；分词/复数保留其词形含义（如 emphasizing 标 v.-ing 对应的 "vt. 强调"，可写 "v. 强调（现在分词）"）；不要例句、不要重复英文。\n'
    '2) blanks：为每个空写解析，字段：word_pos（正确词在此处的词性缩写，如 "v."）、grammar_role（该空所需的语法成分/词性要求，一句话，如 "谓语动词，第三人称单数"）、'
    'explanation（语义与搭配逻辑，60~160 字：先指出句法要求，再结合上下文线索说明为什么选这个正确词，必须点出该词的英文原形，可顺带说明易混干扰项为何不选）。\n'
    '只输出一个 JSON 对象：{"meanings": {"英文词": "词性. 释义", ...}, "blanks": {"26": {"word_pos": "...", "grammar_role": "...", "explanation": "..."}, ...}}。'
    'meanings 的键必须与给出的英文词完全一致且全部覆盖（15 个一个都不能少）；blanks 必须覆盖全部给出的空号。字符串值内部不得出现英文双引号 "，引用词句请用单引号或中文引号“”。不得输出思考过程或 Markdown 代码块。'
)


def validate_a_meta(a, obj):
    problems = []
    if not isinstance(obj, dict):
        return ['不是对象']
    meanings, blanks = obj.get('meanings'), obj.get('blanks')
    if not isinstance(meanings, dict) or not isinstance(blanks, dict):
        return ['缺 meanings/blanks']
    for w in a['word_bank']:
        m = meanings.get(w['word'])
        if not (zh_ok(m) and POS.search(m)):
            problems.append(f'词义无效 {w["word"]}: {m!r}')
    for b in a['blanks']:
        item = blanks.get(str(b['id']))
        if not isinstance(item, dict):
            problems.append(f'缺空 {b["id"]}')
            continue
        for f in ('word_pos', 'grammar_role', 'explanation'):
            if not zh_ok(item.get(f)) and not (f == 'word_pos' and isinstance(item.get(f), str) and POS.search(item[f])):
                problems.append(f'空{b["id"]} {f} 无效')
        expl = item.get('explanation')
        if isinstance(expl, str):
            if len(expl.strip()) < 30:
                problems.append(f'空{b["id"]} explanation 过短')
            elif b['correct_word'].lower() not in expl.lower():
                problems.append(SOFT + f'空{b["id"]} explanation 未点出 {b["correct_word"]}')
    return problems


def task_a_meta(paper):
    a = paper['sectionA']
    user = json.dumps({
        'passage': normalize_passage(a['passage']),
        'word_bank': {w['letter']: w['word'] for w in a['word_bank']},
        'answers': {str(b['id']): f'{b["answer"]}. {b["correct_word"]}' for b in a['blanks']},
    }, ensure_ascii=False)
    key = f'A_meta|{paper["paper_id"]}|{sha(user)}'

    def run():
        obj = ask(SYS_A_META, user, lambda o: validate_a_meta(a, o), f'{paper["paper_id"]} A词义解析')
        return {'meanings': {w['word']: obj['meanings'][w['word']].strip() for w in a['word_bank']},
                'blanks': {str(b['id']): {f: obj['blanks'][str(b['id'])][f].strip() for f in ('word_pos', 'grammar_role', 'explanation')}
                           for b in a['blanks']}}
    return key, run


# ---------------------------------------------------------------- 任务 B1：段落译文

SYS_B_TRANS = (
    '你是一位精通大学英语六级(CET-6)的资深翻译专家。用户给出一篇长篇阅读文章的标题和若干带字母编号的段落。'
    '请把每个段落完整翻译成准确、自然、通顺的中文（忠实原文，不增不减，不省略任何句子）。数字、年份、百分比务必与原文一致；专有名词用通行译名；'
    '原文括号里已有的中文注释保持在对应位置。原文由 OCR 提取，常有错字/粘连，请按上下文合理还原后翻译。'
    '只输出一个 JSON 对象：{"translations": {"A": "段落A译文", "B": "段落B译文", ...}}，键必须与输入的段落字母完全一致且全部覆盖。'
    '不得输出思考过程、解释、拼音或 Markdown 代码块。'
)


def b_chunks(paragraphs):
    chunks, cur, size = [], [], 0
    for p in paragraphs:
        if cur and size + len(p['text']) > B_CHUNK_CHARS:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(p)
        size += len(p['text'])
    if cur:
        chunks.append(cur)
    return chunks


def validate_b_trans(chunk, obj):
    tr = obj.get('translations') if isinstance(obj, dict) else None
    if not isinstance(tr, dict):
        return ['缺 translations']
    problems = []
    for p in chunk:
        zh = tr.get(p['letter'])
        if not isinstance(zh, str) or not zh.strip():
            problems.append(f'段{p["letter"]} 缺译文')
            continue
        issue = check_pair(p['text'], zh.strip())
        if issue:
            problems.append(f'段{p["letter"]}: {issue}')
        elif BAD_ZH.search(zh):
            problems.append(f'段{p["letter"]}: 含占位符')
    return problems


def tasks_b_trans(paper):
    out = []
    paras = paper['sectionB']['paragraphs']
    for ci, chunk in enumerate(b_chunks(paras), 1):
        user = json.dumps({'title': paper['sectionB']['title'], 'paragraphs': [{'letter': p['letter'], 'text': p['text']} for p in chunk]},
                          ensure_ascii=False)
        key = f'B_trans|{paper["paper_id"]}|{sha(user)}'

        def run(chunk=chunk, user=user, ci=ci):
            obj = ask(SYS_B_TRANS, user, lambda o: validate_b_trans(chunk, o), f'{paper["paper_id"]} B段落译文#{ci}')
            return {p['letter']: obj['translations'][p['letter']].strip() for p in chunk}
        out.append((key, run))
    return out


# ---------------------------------------------------------------- 任务 B2：陈述句译文 + 匹配依据

SYS_B_EVID = (
    '你是一位精通大学英语六级(CET-6)长篇阅读匹配题的教研名师。用户给出文章标题和 10 道题：每题有陈述句 statement、官方答案段落字母，以及该段落已按序号拆好的句子列表 sentences。'
    '请为每题输出：statement_zh（陈述句准确中文翻译）；clue_sentence_indexes（该段落中对应陈述句的核心依据句的序号列表，取 sentences 中的序号，通常 1 个，最多 3 个，必须真实对应）；'
    'clue_sentence_zh（依据句的中文翻译，多句时合并成一段）；why_matched（60~160 字：指出陈述句中的关键词/概念与依据句中哪些词句形成同义替换、句式转换或概念概括，说明为何匹配该段，必须引用双方的英文关键词）。'
    '只输出一个 JSON 对象：{"results": [{"id": 36, "statement_zh": "...", "clue_sentence_indexes": [3], "clue_sentence_zh": "...", "why_matched": "..."}, ...]}，'
    'id 必须与输入题号一致且全部覆盖。字符串值内部不得出现英文双引号 "，引用词句请用单引号或中文引号“”。不得输出思考过程或 Markdown 代码块。'
)


def evid_payload(paper):
    b = paper['sectionB']
    by_letter = {p['letter']: split_sentences(p['text']) for p in b['paragraphs']}
    return by_letter, {
        'title': b['title'],
        'questions': [{'id': q['id'], 'statement': q['statement'], 'answer_paragraph': q['answer'],
                       'sentences': {str(i + 1): s for i, s in enumerate(by_letter[q['answer']])}} for q in b['questions']],
    }


def validate_b_evid(paper, by_letter, obj):
    res = obj.get('results') if isinstance(obj, dict) else None
    if not isinstance(res, list):
        return ['缺 results']
    by_id = {r.get('id'): r for r in res if isinstance(r, dict)}
    problems = []
    for q in paper['sectionB']['questions']:
        r = by_id.get(q['id'])
        if not r:
            problems.append(f'缺题 {q["id"]}')
            continue
        n = len(by_letter[q['answer']])
        idx = r.get('clue_sentence_indexes')
        if (not isinstance(idx, list) or not 1 <= len(idx) <= 3 or not all(isinstance(i, int) and 1 <= i <= n for i in idx)
                or idx != sorted(set(idx))):
            problems.append(f'题{q["id"]} 句序号无效 {idx!r} (共{n}句)')
        for f, mn in (('statement_zh', 4), ('clue_sentence_zh', 4), ('why_matched', 30)):
            if not zh_ok(r.get(f), mn):
                problems.append(f'题{q["id"]} {f} 无效')
        issue = check_pair(q['statement'], r.get('statement_zh', '').strip()) if zh_ok(r.get('statement_zh')) else None
        if issue:
            problems.append(f'题{q["id"]} statement_zh: {issue}')
    return problems


def task_b_evid(paper):
    by_letter, payload = evid_payload(paper)
    user = json.dumps(payload, ensure_ascii=False)
    key = f'B_evid|{paper["paper_id"]}|{sha(user)}'

    def run():
        obj = ask(SYS_B_EVID, user, lambda o: validate_b_evid(paper, by_letter, o), f'{paper["paper_id"]} B匹配依据')
        by_id = {r['id']: r for r in obj['results']}
        out = {}
        for q in paper['sectionB']['questions']:
            r = by_id[q['id']]
            out[str(q['id'])] = {
                'statement_zh': r['statement_zh'].strip(),
                'clue_sentence': ' '.join(by_letter[q['answer']][i - 1] for i in r['clue_sentence_indexes']),
                'clue_sentence_zh': r['clue_sentence_zh'].strip(),
                'why_matched': r['why_matched'].strip(),
            }
        return out
    return key, run


# ---------------------------------------------------------------- 写回

def apply_paper(paper, cache):
    """用缓存写回单套试卷；返回缺失任务数。"""
    missing = 0
    a, b = paper['sectionA'], paper['sectionB']

    key, _ = task_a_trans(paper)
    if key in cache:
        a['sentences_zh'] = cache[key]
    else:
        missing += 1
    key, _ = task_a_meta(paper)
    if key in cache:
        m = cache[key]
        for w in a['word_bank']:
            w['meaning_zh'] = m['meanings'][w['word']]
        for blank in a['blanks']:
            it = m['blanks'][str(blank['id'])]
            blank['analysis'] = {'grammar_role': it['grammar_role'], 'explanation': it['explanation'], 'word_pos': it['word_pos']}
    else:
        missing += 1
    zh = {}
    for key, _ in tasks_b_trans(paper):
        if key in cache:
            zh.update(cache[key])
        else:
            missing += 1
    for p in b['paragraphs']:
        if p['letter'] in zh:
            p['translation_zh'] = zh[p['letter']]
    key, _ = task_b_evid(paper)
    if key in cache:
        for q in b['questions']:
            it = cache[key][str(q['id'])]
            q['statement_zh'] = it['statement_zh']
            q['evidence'] = {'clue_sentence': it['clue_sentence'], 'clue_sentence_zh': it['clue_sentence_zh'], 'why_matched': it['why_matched']}
    else:
        missing += 1
    return missing


def all_tasks(paper):
    return [task_a_trans(paper), task_a_meta(paper), *tasks_b_trans(paper), task_b_evid(paper)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--papers', nargs='*', help='只处理指定 paper_id')
    ap.add_argument('--workers', type=int, default=5)
    ap.add_argument('--limit', type=int, default=0, help='最多翻译多少个任务（0=不限，用于试跑）')
    ap.add_argument('--dry-run', action='store_true', help='只统计，不请求、不写 bundle')
    ap.add_argument('--apply-only', action='store_true', help='仅用缓存写回 bundle，不发请求')
    args = ap.parse_args()

    raw = BUNDLE.read_text(encoding='utf-8')
    bundle = json.loads(raw)
    cache = load_cache()
    paper_ids = args.papers or list(bundle.keys())

    tasks = [t for pid in paper_ids for t in all_tasks(bundle[pid])]
    pending = [t for t in tasks if t[0] not in cache]
    print(f'任务: 共 {len(tasks)}，缓存命中 {len(tasks) - len(pending)}，待请求 {len(pending)}')
    if args.dry_run:
        return 0

    if not args.apply_only and pending:
        if args.limit:
            pending = pending[:args.limit]
        failed, done = [], 0
        counter, lock = [0], threading.Lock()
        try:
            with ThreadPoolExecutor(max_workers=args.workers, initializer=worker_init, initargs=(counter, lock)) as pool:
                futures = {pool.submit(run): key for key, run in pending}
                for fut in as_completed(futures):
                    key = futures[fut]
                    try:
                        value = fut.result()
                    except Exception as e:
                        failed.append((key, str(e)))
                        log(f'✗ {key}: {e}')
                        continue
                    with _cache_lock:
                        cache[key] = value
                        save_cache(cache)
                    done += 1
                    log(f'✓ [{done}/{len(pending)}] {key}')
        except KeyboardInterrupt:
            print('\n中断：已完成的任务已写入缓存，重新运行即可续跑', file=sys.stderr)
            return 130
        if failed:
            print(f'失败 {len(failed)} 个任务（缓存已保留成功部分，重跑即可补齐）：', file=sys.stderr)
            for f in failed:
                print('  ', f, file=sys.stderr)

    missing = sum(apply_paper(bundle[pid], cache) for pid in paper_ids)
    BUNDLE.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'已写回 {len(paper_ids)} 套 -> {BUNDLE}；仍缺 {missing} 个任务')
    return 0 if missing == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
