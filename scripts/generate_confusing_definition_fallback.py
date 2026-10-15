"""Embed offline first-sense definitions missing from the compact CET-6 dictionary."""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
NAMES = ['shanbay_cet6_core_1854.json', 'book_cet6_lianlian_6731.json', 'book_cet6_xdf_luanxu_4264.json', 'book_cet6_shanguo_5422.json']
normalize = lambda word: word.strip().lower().replace('’', "'").replace('‘', "'")
dictionary = json.loads((ROOT / 'src/assets/cet6_dict_compact.json').read_text())
definitions = {}
for name in NAMES:
    for word in json.loads((ROOT / 'public/data' / name).read_text())['words']:
        key = normalize(word['word'])
        if key in dictionary or key in definitions or not word['senses']:
            continue
        sense = word['senses'][0]
        definitions[key] = f"{sense['pos']} {sense['definition_cn']}".strip()
(ROOT / 'src/assets/cet6_definition_fallback.json').write_text(json.dumps(definitions, ensure_ascii=False, separators=(',', ':')) + '\n')
print(f'Embedded {len(definitions)} offline definitions')
