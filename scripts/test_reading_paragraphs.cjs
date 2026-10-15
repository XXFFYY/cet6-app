// Run: node scripts/test_reading_paragraphs.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const build = buildSync({entryPoints:[path.join(root,'src/services/readingParagraphs.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
const moduleUnderTest = new Module(path.join(root,'reading-paragraph-test.cjs'));
moduleUnderTest._compile(build.outputFiles[0].text,moduleUnderTest.id);
const { readingParagraphs } = moduleUnderTest.exports;
const cases = [
  [{},[]],
  [{paragraphs:[],text:'First.\n\nSecond.'},['First.','Second.']],
  [{paragraphs:['First line\ncontinues here.','Second.']},['First line continues here.','Second.']],
  [{paragraphs:['First.\n\nSecond.'],text:'Ignored fallback'},['First.','Second.']],
  [{paragraphs:['First.\r\n \t\r\nSecond.\r\n\r\n\r\nThird.']},['First.','Second.','Third.']],
  [{paragraphs:['  ','First.','\n\n','Second.']},['First.','Second.']],
  [{text:'First sentence. Second sentence.\nSoft wrap.'},['First sentence. Second sentence. Soft wrap.']]
];
for (const [input,expected] of cases) assert.deepEqual(readingParagraphs(input),expected);
const bundle = JSON.parse(fs.readFileSync(path.join(root,'src/assets/all_papers_bundle.json')));
const sources = JSON.parse(fs.readFileSync(path.join(root,'verification/section-c-paragraph-sources.json')));
// Counts reviewed against the original PDF first-line indents, including OCR
// fragments, a page-crossing paragraph and the curated default's missing endings.
const expected = {
  'cet6_2017-06_01':[5,6], 'cet6_2017-12_02':[5,9],
  'cet6_2019-12_01':[4,7], 'cet6_2023-12_01':[13,8],
  'cet6_2025-12_02':[7,9], 'cet6_2026-06_03':[9,8]
};
for (const [key,counts] of Object.entries(expected)) {
  assert.deepEqual(bundle[key].passages.map(p=>p.paragraphs.length),counts,key);
}
for (const source of sources.passage_sources) {
  const passage = bundle[source.paper_id].passages[source.passage_index-1];
  assert.equal(passage.paragraphs.length,source.paragraphs);
  assert.equal(passage.text,passage.paragraphs.join('\n\n'));
  assert.deepEqual(readingParagraphs(passage),passage.paragraphs);
  assert.ok(passage.questions.length > 0);
  assert.ok(passage.paragraphs.every(p=>p.trim() && !/\n|Questions?\s+\d|第\s*\d+\s*页/.test(p)));
  const individual=JSON.parse(fs.readFileSync(path.join(root,'public/data/papers',`${source.paper_id}.json`)));
  assert.deepEqual(individual.passages[source.passage_index-1].paragraphs,passage.paragraphs);
}
const curated=JSON.parse(fs.readFileSync(path.join(root,'public/data/2023-12-set1-careful-reading.json')));
for (const [index,unit] of curated.units.entries()) {
  const passage=bundle['cet6_2023-12_01'].passages[index];
  assert.deepEqual(unit.paragraphs.map(p=>p.sentences.map(s=>s.text).join(' ')),passage.paragraphs);
  const sentences=new Map(unit.paragraphs.flatMap(p=>p.sentences.map(s=>[s.sentence_id,s.text])));
  assert.equal(sentences.size,unit.paragraphs.flatMap(p=>p.sentences).length);
  for (const question of unit.questions) {
    for (const sid of question.clue_sentence_ids) assert.ok(sentences.has(sid));
    for (const row of question.paraphrase_matrix) {
      assert.equal(sentences.get(row.sentence_id).slice(row.source_span.start,row.source_span.end),row.source_span.quote);
    }
  }
}
console.log(JSON.stringify({normalizationCases:cases.length,papers:Object.keys(bundle).length,passages:sources.passages,paragraphs:sources.paragraphs,curatedEvidenceAndSpans:'passed'},null,2));
