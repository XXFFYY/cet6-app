#!/usr/bin/env python3
"""Convert upstream CSV entries into reproducible, unlearned vocabulary books."""
import argparse
import csv
import hashlib
import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BOOKS = [
    ('cet6_lianlian', '《恋练有词》六级词汇', '恋练有词六级词汇', 6731),
    ('cet6_xdf_luanxu', '新东方《六级词汇乱序版》', '六级词汇乱序版', 4264),
    ('cet6_shanguo', '巨微英语《六级词汇闪过》', '六级词汇闪过', 5422),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source-dir', type=Path, help='Use previously downloaded CSV files')
    args = parser.parse_args()
    report = []
    core = json.loads((ROOT / 'public/data/shanbay_cet6_core_1854.json').read_text())
    phonetics = {word['word'].lower(): word for word in core['words']}
    for book_id, title, source_name, expected_count in BOOKS:
        url = 'https://raw.githubusercontent.com/busiyiworld/maimemo-export/main/exported/translation/' + urllib.parse.quote(source_name + '.csv')
        if args.source_dir:
            content = (args.source_dir / (source_name + '.csv')).read_bytes()
        else:
            try:
                content = urllib.request.urlopen(url, timeout=30).read()
            except Exception:
                proxy = urllib.request.build_opener(urllib.request.ProxyHandler({'https': 'http://127.0.0.1:7890'}))
                content = proxy.open(url, timeout=30).read()
        rows = list(csv.reader(io.StringIO(content.decode('utf-8-sig'))))
        assert len(rows) == expected_count, (source_name, len(rows))
        words = []
        for index, row in enumerate(rows):
            assert len(row) == 2 and row[0].strip(), (source_name, index)
            word, definition = row[0].strip(), row[1].strip()
            senses = []
            for sense in definition.splitlines():
                match = re.match(r'^(adj|adv|pron|prep|conj|interj|aux|num|det|art|int|vt|vi|n|v)\.\s*(.*)', sense.strip())
                senses.append({'pos': match[1] + '.' if match else '', 'definition_cn': match[2] if match else sense.strip(), 'definition_en': '', 'ext_example_ids': []})
            known = phonetics.get(word.lower(), {})
            voice = 'https://dict.youdao.com/dictvoice?audio=' + urllib.parse.quote(word, safe='')
            words.append({
                'word': word, 'vocabulary_id': f'{book_id}_{index + 1:05d}',
                'category': 'unlearned', 'category_label': '未学',
                'ipa_us': known.get('ipa_us', ''), 'ipa_uk': known.get('ipa_uk', ''),
                'audio_us_urls': [voice + '&type=2'], 'audio_uk_urls': [voice + '&type=1'],
                'senses': senses or [{'pos': '', 'definition_cn': '暂无释义', 'definition_en': '', 'ext_example_ids': []}],
                'examples': [],
            })
        name = f'book_{book_id}_{expected_count}.json'
        book = {'book_id': book_id, 'book_name': title, 'description': '按原词表顺序编排，配有中文释义和英美发音。',
                'total_count': len(words), 'words': words,
                'examples_stats': {'total_exam_examples': 0, 'total_examples_with_audio': 0, 'words_with_examples': 0}}
        output = ROOT / 'public/data' / name
        output.write_text(json.dumps(book, ensure_ascii=False, separators=(',', ':')) + '\n')
        report.append({'id': book_id, 'file': name, 'source': url, 'sourceSha256': hashlib.sha256(content).hexdigest(),
                       'entries': len(words), 'uniqueWords': len({w['word'].casefold() for w in words}),
                       'sha256': hashlib.sha256(output.read_bytes()).hexdigest()})
    (ROOT / 'verification/vocabulary-books-datasets.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
