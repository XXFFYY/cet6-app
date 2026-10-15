#!/usr/bin/env python3
"""Embed only shipped built-in book words; custom imports never expand the safety boundary."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
names=['shanbay_cet6_core_1854.json','book_cet6_lianlian_6731.json','book_cet6_xdf_luanxu_4264.json','book_cet6_shanguo_5422.json']
words=sorted({row['word'].strip().lower().replace('’',"'").replace('‘',"'") for name in names for row in json.loads((root/'public/data'/name).read_text())['words']})
(root/'src/assets/cet6_word_whitelist.json').write_text(json.dumps(words,ensure_ascii=False,separators=(',',':'))+'\n')
print(f'Embedded {len(words)} built-in words')
