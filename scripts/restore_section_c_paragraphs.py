"""Recover actual exam paragraphs from PDF coordinates, not line/sentence counts.

pdftotext's plain output drops paragraph indentation. Its bbox layout retains
first-line x positions, page continuation and line spacing. Merge same-line OCR
fragments before testing indentation; remove headings/footers and stop before
the first question. Validate every exam before writing any application data.
"""
from pathlib import Path
import subprocess,xml.etree.ElementTree as ET,re,json,statistics,unicodedata
import argparse, hashlib, copy
ROOT=Path(__file__).resolve().parents[1]
NS={'x':'http://www.w3.org/1999/xhtml'}
def canon(s):return ''.join(c for c in unicodedata.normalize('NFKC',s).lower() if c.isalnum())
def lines_from_pdf(path):
    result=subprocess.run(['pdftotext','-bbox-layout',str(path),'-'],text=True,capture_output=True,check=True)
    root=ET.fromstring(result.stdout)
    out=[]
    for pi,page in enumerate(root.findall('.//x:page',NS)):
        rows=[]
        for line in page.findall('.//x:line',NS):
            text=' '.join(w.text or '' for w in line.findall('x:word',NS))
            if not text.strip():continue
            x=float(line.attrib['xMin']);y=float(line.attrib['yMin']);y1=float(line.attrib['yMax'])
            rows.append({'page':pi+1,'x':x,'y':y,'height':y1-y,'text':text,'words':[(float(w.attrib['xMin']),w.text or '') for w in line.findall('x:word',NS)]})
        groups=[]
        for row in sorted(rows,key=lambda r:r['y']+r['height']/2):
            if re.fullmatch(r'[-_*～~]+',row['text'].strip()):continue
            center=row['y']+row['height']/2
            if groups:
                anchor=max(groups[-1],key=lambda r:len(r['text']))
                anchor_center=anchor['y']+anchor['height']/2
                if abs(center-anchor_center)<min(row['height'],anchor['height'])*0.45:
                    groups[-1].append(row);continue
            groups.append([row])
        merged=[]
        for group in groups:
            anchor=max(group,key=lambda r:len(r['text']))
            row={k:v for k,v in anchor.items() if k!='words'}
            row['x']=min(r['x'] for r in group)
            row['text']=' '.join(t for _,t in sorted([word for r in group for word in r['words']]))
            merged.append(row)
        out.extend(sorted(merged,key=lambda r:(r['y'],r['x'])))
    return out

def extract(lines,index):
    heading='passageone' if index==1 else 'passagetwo'
    headers=[i for i,row in enumerate(lines) if canon(row['text']) in [heading,'passage'+str(index)]]
    # Read the exam text rather than listening passages or repeated headings in answers.
    start=next((i for i in headers if any(re.match(r'^Questions?\s+(?:4\s*6|5\s*[1iIl])',r['text'],re.I) for r in lines[i+1:i+4])),None)
    if start is None: raise ValueError('no reading header '+str(index))
    body=[];endrow=None
    for row in lines[start+1:]:
        s=row['text'].strip()
        if re.match(r'^(?:4\s*6|5\s*1)\s*[.．、)]',s):endrow=row;break
        if re.search(r'第\s*\d+\s*页|https?://|zhenti\.burning|Questions?\s+\d|^\d+$',s,re.I):continue
        if re.match(r'^Part\s+(IV|V)\s+Translation',s,re.I):break
        body.append(row)
    if not endrow:raise ValueError('no first question '+str(index))
    if len(body)<3:raise ValueError('short body')
    bases={p:statistics.median(sorted(r['x'] for r in body if r['page']==p)[:max(1,sum(r['page']==p for r in body)//3)]) for p in set(r['page'] for r in body)}
    steps=[b['y']-a['y'] for a,b in zip(body,body[1:]) if a['page']==b['page'] and 5<b['y']-a['y']<35]
    step=statistics.median(steps) if steps else 15
    indent_size=max(12,body[0]['x']-bases[body[0]['page']])
    paras=[];starts=[];cur=[]
    for i,row in enumerate(body):
        prev=body[i-1] if i else None
        indent=row['x']>bases[row['page']]+max(9,indent_size*0.65)
        gap=prev and row['page']==prev['page'] and row['y']-prev['y']>step*1.45 and bool(re.search(r'[.!?][\"\'”’)]*$',prev['text'].strip()))
        if i==0 or indent or gap:
            if cur:paras.append(' '.join(cur));cur=[]
            starts.append({'page':row['page'],'x':row['x'],'y':row['y'],'indent':indent,'gap':bool(gap),'text':row['text'][:120]})
        cur.append(row['text'])
    if cur:paras.append(' '.join(cur))
    return paras,starts,endrow

def write_json(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n')

def restore_curated(paper, paragraphs_by_passage):
    """Restore the exam's adapted text while retaining all question evidence IDs.

    The curated file used the longer source articles, including sentences omitted
    from the actual exam. These reviewed mappings retain IDs of equivalent exam
    sentences and add the two missing closing paragraphs.
    """
    ids = [
        [[1],[2,4],[5,6],[7,8,9],[10,11],[12,13],[14,15,16],[17],[19],
         [21,22,23],[25,26],[27,28,29,30],[31]],
        [[1,2],[3,4],[9,10,11],[14,15],[17],[18,19],[20,21,22,23],[24,25]]
    ]
    quotes = {
        'p1_s13': 'higher wages can fuel the engine of economic growth',
        'p1_s29': 'the widening gap between productivity growth and wage growth',
        'p2_s11': 'the proportion of female editors was significantly lower than the overall proportion of women psychology researchers',
        'p2_s17': 'the ideas, values and decision-making biases of men are overrepresented'
    }
    retained_translations=0
    for index,(unit,paragraphs) in enumerate(zip(paper['units'],paragraphs_by_passage),1):
        old={s['sentence_id']:s for p in unit['paragraphs'] for s in p['sentences']}
        new_paragraphs=[]
        for pi,(text,sentence_ids) in enumerate(zip(paragraphs,ids[index-1]),1):
            sentences=re.split(r'(?<=[.?!])\s+',text)
            assert len(sentences)==len(sentence_ids),(index,pi,sentences,sentence_ids)
            new=[]
            for text,si in zip(sentences,sentence_ids):
                sid=f'p{index}_s{si}'
                sentence=copy.deepcopy(old.get(sid,{'speaker':None,'core_tokens':[]}))
                translation=sentence.get('translation_zh','') if canon(sentence.get('text',''))==canon(text) else ''
                retained_translations+=bool(translation)
                sentence.update(sentence_id=sid,text=text,translation_zh=translation)
                new.append(sentence)
            new_paragraphs.append({'paragraph_id':f'p{index}_para{pi}','translation_zh':'','sentences':new})
        assert len(new_paragraphs)==len(paragraphs)
        unit['paragraphs']=new_paragraphs
        lookup={s['sentence_id']:s['text'] for p in new_paragraphs for s in p['sentences']}
        for q in unit['questions']:
            assert all(sid in lookup for sid in q['clue_sentence_ids'])
            for matrix in q['paraphrase_matrix']:
                text=lookup[matrix['sentence_id']]
                quote=quotes.get(matrix['sentence_id'],matrix['source_span']['quote'])
                start=text.index(quote)
                matrix['source_span'].update(start=start,end=start+len(quote),quote=quote)
    return retained_translations

def main():
    parser=argparse.ArgumentParser(description='Restore Section C from original PDF line indentation; never infer paragraphs from sentence counts.')
    parser.add_argument('--pdf-root',type=Path,default=Path('/home/ubuntu/cet6-data/papers'))
    parser.add_argument('--write',action='store_true',help='Update bundle, individual papers and curated default paper after validating all PDFs.')
    args=parser.parse_args()
    bundle_path=ROOT/'src/assets/all_papers_bundle.json'
    bundle=json.loads(bundle_path.read_text())
    questions_before={key:[copy.deepcopy(p['questions']) for p in paper['passages']] for key,paper in bundle.items()}
    reports=[];updates={};individuals={}
    for key,paper in bundle.items():
        pdf=args.pdf_root/key/'exam.pdf'
        lines=lines_from_pdf(pdf)
        pdf_hash=hashlib.sha256(pdf.read_bytes()).hexdigest()
        updates[key]=[]
        for index,passage in enumerate(paper['passages'],1):
            paragraphs,starts,endrow=extract(lines,index)
            assert len(paragraphs)>1,(key,index)
            assert all(p.strip() for p in paragraphs)
            updates[key].append(paragraphs)
            reports.append({'paper_id':key,'passage_index':index,'paragraphs':len(paragraphs),
                            'pdf_sha256':pdf_hash,'starts':starts,'first_question':endrow['text']})
            passage.update(paragraphs=paragraphs,text='\n\n'.join(paragraphs))
        assert [p['questions'] for p in paper['passages']]==questions_before[key]
        public_path=ROOT/'public/data/papers'/f'{key}.json'
        individual=json.loads(public_path.read_text())
        for passage,paragraphs in zip(individual['passages'],updates[key]):
            passage.update(paragraphs=paragraphs,text='\n\n'.join(paragraphs))
        individuals[public_path]=individual
    curated_path=ROOT/'public/data/2023-12-set1-careful-reading.json'
    curated=json.loads(curated_path.read_text())
    retained=restore_curated(curated,updates['cet6_2023-12_01'])
    report={'papers':len(bundle),'passages':len(reports),'paragraphs':sum(r['paragraphs'] for r in reports),
            'question_objects_preserved':True,'curated_evidence_ids_preserved':True,
            'curated_translations_retained':retained,'passage_sources':reports}
    if args.write:
        write_json(bundle_path,bundle)
        for path,value in individuals.items():write_json(path,value)
        write_json(curated_path,curated)
        write_json(ROOT/'verification/section-c-paragraph-sources.json',report)
    print(json.dumps({k:v for k,v in report.items() if k!='passage_sources'},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
