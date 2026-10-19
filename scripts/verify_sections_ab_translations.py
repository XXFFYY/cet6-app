#!/usr/bin/env python3
"""断言 all_sections_ab_bundle.json 全部试卷的阅读 Section A / B 静态注水 100% 完整。

  Section A: sentences_zh 与前端 clozeParagraphs 分段/分句 1:1 对齐；word_bank[].meaning_zh（词性+中文）；
             blanks[].analysis.{grammar_role, explanation, word_pos}
  Section B: paragraphs[].translation_zh；questions[].statement_zh；
             questions[].evidence.{clue_sentence, clue_sentence_zh, why_matched}，clue_sentence 必须是答案段落的原文摘录

任一缺失/空串/null/占位符/残缺即以非零退出码失败。

用法：python3 -I scripts/verify_sections_ab_translations.py [--papers cet6_2016-06_01 ...]
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from batch_translate_sections_ab import BUNDLE, cloze_groups, normalize_passage  # noqa: E402
from batch_translate_careful_reading import check_pair, is_punct_only  # noqa: E402
from fill_sample_translation_2026_06 import split_sentences  # noqa: E402

HAN = re.compile(r'[一-鿿]')
POS = re.compile(r'(?:^|\s|\[)(?:n|v|vt|vi|adj|adv|pron|prep|conj|det|num|aux|int|art)\.', re.I)
BAD = re.compile(r'<think|```|\?\?|undefined|null|TODO|占位|\[\d{2}\]')
SOFT = '[软]'


def squash(s):
    return re.sub(r'\s+', ' ', s).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--papers', nargs='*')
    args = ap.parse_args()
    bundle = json.loads(BUNDLE.read_text(encoding='utf-8'))
    errors, soft = [], []
    counts = dict(papers=0, a_sentences=0, word_bank=0, blanks=0, b_paragraphs=0, b_questions=0, b_evidence=0)

    def need_zh(where, value, min_len=1):
        if not isinstance(value, str) or len(value.strip()) < min_len:
            errors.append(f'{where}: 缺失/空串 ({value!r})')
        elif value != value.strip():
            errors.append(f'{where}: 首尾含空白')
        elif not HAN.search(value):
            errors.append(f'{where}: 不含中文')
        elif BAD.search(value):
            errors.append(f'{where}: 含占位符/挖空残留')
        else:
            return True
        return False

    for pid in args.papers or bundle:
        paper = bundle[pid]
        counts['papers'] += 1
        a, b = paper['sectionA'], paper['sectionB']

        # ---- Section A 译文
        words = {x['id']: x['correct_word'] for x in a['blanks']}
        groups = cloze_groups(normalize_passage(a['passage']))
        zh = a.get('sentences_zh')
        if not isinstance(zh, list) or len(zh) != len(groups):
            errors.append(f'{pid} A sentences_zh 段数不符')
        else:
            for pi, (g, zs) in enumerate(zip(groups, zh), 1):
                if not isinstance(zs, list) or len(zs) != len(g):
                    errors.append(f'{pid} A 段{pi} 句数不符 {len(zs) if isinstance(zs, list) else zs!r} != {len(g)}')
                    continue
                for si, (en, z) in enumerate(zip(g, zs), 1):
                    en_filled = re.sub(r'\[(\d{2})\]', lambda m: words.get(int(m.group(1)), m.group(0)), en)
                    if is_punct_only(en_filled):
                        continue
                    if not need_zh(f'{pid} A 段{pi}句{si}', z):
                        continue
                    issue = check_pair(en_filled, z)
                    if issue:
                        (soft if SOFT in issue else errors).append(f'{pid} A 段{pi}句{si}: {issue}')
                    counts['a_sentences'] += 1

        # ---- Section A 词义 + 解析
        for w in a['word_bank']:
            if need_zh(f'{pid} A word_bank {w["letter"]}', w.get('meaning_zh')) and not POS.search(w['meaning_zh']):
                errors.append(f'{pid} A word_bank {w["letter"]} {w["word"]}: meaning_zh 缺词性 ({w["meaning_zh"]!r})')
            counts['word_bank'] += 1
        for blank in a['blanks']:
            an = blank.get('analysis')
            if not isinstance(an, dict):
                errors.append(f'{pid} A blank {blank["id"]}: 缺 analysis')
                continue
            need_zh(f'{pid} A blank {blank["id"]} grammar_role', an.get('grammar_role'), 4)
            if need_zh(f'{pid} A blank {blank["id"]} explanation', an.get('explanation'), 30) \
                    and blank['correct_word'].lower() not in an['explanation'].lower():
                soft.append(f'{pid} A blank {blank["id"]}: explanation 未点出 {blank["correct_word"]}')
            if not isinstance(an.get('word_pos'), str) or not POS.search(an['word_pos']):
                errors.append(f'{pid} A blank {blank["id"]}: word_pos 无效 ({an.get("word_pos")!r})')
            counts['blanks'] += 1

        # ---- Section B 段落译文
        for p in b['paragraphs']:
            if need_zh(f'{pid} B 段{p["letter"]}', p.get('translation_zh')):
                issue = check_pair(p['text'], p['translation_zh'])
                if issue:
                    (soft if SOFT in issue else errors).append(f'{pid} B 段{p["letter"]}: {issue}')
            counts['b_paragraphs'] += 1

        # ---- Section B 题目 + 依据
        by_letter = {p['letter']: squash(p['text']) for p in b['paragraphs']}
        for q in b['questions']:
            if need_zh(f'{pid} B 题{q["id"]} statement_zh', q.get('statement_zh'), 4):
                issue = check_pair(q['statement'], q['statement_zh'])
                if issue:
                    (soft if SOFT in issue else errors).append(f'{pid} B 题{q["id"]} statement_zh: {issue}')
            counts['b_questions'] += 1
            ev = q.get('evidence')
            if not isinstance(ev, dict):
                errors.append(f'{pid} B 题{q["id"]}: 缺 evidence')
                continue
            clue = ev.get('clue_sentence')
            if not isinstance(clue, str) or not clue.strip():
                errors.append(f'{pid} B 题{q["id"]}: clue_sentence 缺失')
            else:
                para = by_letter.get(q['answer'], '')
                if not all(squash(s) in para for s in split_sentences(clue) if s) and squash(clue) not in para:
                    errors.append(f'{pid} B 题{q["id"]}: clue_sentence 不在答案段落 {q["answer"]} 内')
            need_zh(f'{pid} B 题{q["id"]} clue_sentence_zh', ev.get('clue_sentence_zh'), 4)
            need_zh(f'{pid} B 题{q["id"]} why_matched', ev.get('why_matched'), 30)
            counts['b_evidence'] += 1

    expect = dict(papers=63, word_bank=945, blanks=630, b_questions=630, b_evidence=630)
    if not args.papers:
        for k, v in expect.items():
            if counts[k] != v:
                errors.append(f'计数不符 {k}: {counts[k]} != {v}')

    for s in soft:
        print(f'  [软警告] {s}')
    if errors:
        print(f'✗ 校验失败 {len(errors)} 项（前 40 项）：', file=sys.stderr)
        for e in errors[:40]:
            print('  ', e, file=sys.stderr)
        return 1
    print(f'✓ 通过：{counts}（软警告 {len(soft)}）')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
