"""Annotate existing senses only; source example records and frequency remain untouched."""
import json, hashlib, copy
from pathlib import Path
root=Path(__file__).resolve().parent.parent
file=root/'public/data/shanbay_cet6_core_1854.json'
book=json.loads(file.read_text());before=copy.deepcopy(book)
references=[json.loads((root/'public/data'/name).read_text()) for name in ['book_cet6_lianlian_6731.json','book_cet6_xdf_luanxu_4264.json','book_cet6_shanguo_5422.json']]
# Explicit sense review for polysemy, misleading first senses and peripheral parts of speech.
reviewed={
 'capability':[0], 'browse':[0,2], 'concern':[0,2,3,5], 'process':[1,4], 'conversion':[0,1], 'firm':[0,4,5],
 'tissue':[0,1], 'concept':[1], 'probability':[0,2], 'mute':[2,5], 'outward':[2,3], 'press':[4,5,6],
 'figure':[0,1,4,5], 'infection':[0,1], 'reservation':[0,1], 'branch':[0,1], 'character':[1,2,3],
 'narrative':[0,2,3], 'graphic':[1,2], 'issue':[0,3,6], 'region':[0], 'bud':[0,2], 'digest':[0,1,2],
 'wage':[0,1], 'afloat':[0,1], 'stomach':[0], 'climate':[0,1], 'lane':[2], 'stimulus':[0,1],
 'flat':[0,4], 'staple':[1,3,4], 'cope':[1,2], 'pipe':[0,4], 'brief':[1,3,4,5], 'foremost':[2,4],
 'format':[1,4], 'desert':[0,1], 'shuttle':[0,1,3], 'revolution':[0,1], 'perfume':[0,1],
 'discrimination':[0,2], 'brilliant':[0,3,4], 'immune':[0,1], 'plain':[0,1,3], 'retention':[0,1],
 'buck':[0], 'patent':[0,3,4], 'tick':[0,1,2,3], 'dignity':[0,2], 'court':[0,2], 'ward':[0,3],
 'booth':[0,1], 'collaboration':[0,1], 'murmur':[0,2], 'express':[0,2,5,7], 'verbal':[0,2],
 'fuel':[0,4,5], 'guardian':[2], 'rough':[0,2,3], 'ruin':[0,2,3], 'probation':[2], 'nutrition':[0,3],
 'pedal':[0,1], 'present':[1,4,6,8,9], 'degree':[1,2], 'profession':[0,2], 'litter':[0,3],
 'incentive':[0,1], 'batter':[0,1], 'skip':[1,2], 'rapid':[2], 'drill':[2,3,5,7], 'compute':[1],
 'immediate':[0,2], 'dual':[0], 'fixture':[0,2], 'capital':[0,1], 'industry':[0,1], 'elite':[1,2],
 'phenomenon':[0], 'emergence':[0], 'suit':[0,2,3], 'slip':[0,2,4,6], 'bracket':[0,3], 'commute':[0,1],
 'discriminate':[0,1], 'score':[0,4], 'period':[0,1], 'fold':[0,2], 'feature':[0,3], 'general':[1,2],
 'liner':[2], 'void':[0,2,4], 'commitment':[0,1,3], 'string':[0,1,2], 'boom':[0,2,4],
 'surge':[0,3,5], 'contention':[0,1], 'crop':[0,1,7], 'content':[0,3,4], 'force':[0,5],
 'garage':[0,1], 'triple':[0,2], 'owe':[0,1], 'composition':[0,1,3], 'charge':[0,1,6,7,9],
 'code':[1,3,4,6], 'hatch':[2], 'plate':[0], 'soil':[0], 'drag':[2,3], 'stable':[2,3],
 'curb':[0,2], 'sake':[0], 'migrant':[0], 'mine':[0,4], 'evidence':[1], 'explore':[1,2],
 'edge':[0,2], 'tap':[0,2,4], 'version':[1], 'demand':[2,4], 'bear':[1,2],
 'bridge':[0,1,7], 'coin':[0,1], 'course':[0,1], 'plant':[0,1,3], 'betray':[1,2],
 'pool':[0,4], 'release':[0,1,5,10], 'output':[1,3], 'security':[2], 'engine':[0],
 'iron':[0,1,4], 'project':[0,4,5], 'cell':[0,3], 'true':[0,2], 'lead':[3,4,5,7,10]
}
selected=[]
for word in book['words']:
    if any(e['type']=='exam' for e in word['examples']) and any(s['ext_example_ids'] for s in word['senses']): continue
    senses=word['senses']
    indices=reviewed.get(word['word'])
    if indices is None:
        # Conservative baseline: one existing principal sense per ordinary part of speech.
        indices=[];seen=set()
        for i,s in enumerate(senses):
            if s['pos'] not in seen:
                indices.append(i);seen.add(s['pos'])
    assert indices and all(0<=i<len(senses) for i in indices),word['word']
    for i,s in enumerate(senses):
        if i in indices:s['is_key_sense']=True
        else:s.pop('is_key_sense',None)
    selected.append({'word':word['word'],'keySenses':[{'index':i,'pos':senses[i]['pos'],'definition':senses[i]['definition_cn']} for i in indices],
       'references': [{'book':b['book_id'],'senses':w['senses']} for b in references for w in b['words'] if w['word'].lower()==word['word'].lower()]})
assert len(selected)==333,len(selected)
example_hash=lambda b:hashlib.sha256(json.dumps([(w['vocabulary_id'],w['examples']) for w in b['words']],ensure_ascii=False,sort_keys=True).encode()).hexdigest()
assert example_hash(before)==example_hash(book)
without_flags=copy.deepcopy(book)
for w in without_flags['words']:
 for s in w['senses']:s.pop('is_key_sense',None)
original=copy.deepcopy(before)
for w in original['words']:
 for s in w['senses']:s.pop('is_key_sense',None)
assert without_flags==original,'Unexpected data change'
file.write_text(json.dumps(book,ensure_ascii=False,indent=2)+'\n')
report={'wordsAnnotated':len(selected),'exampleHashBefore':example_hash(before),'exampleHashAfter':example_hash(book),'onlySenseFlagsChanged':True,'words':selected}
(root/'verification/key-senses-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in report.items() if k!='words'},indent=2))
