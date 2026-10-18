// Run: node scripts/test_sentences.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const compiled = buildSync({entryPoints:[path.join(root,'src/services/sentences.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
const loaded = new Module(path.join(root,'sentence-test.cjs'));
loaded.filename = loaded.id;
loaded._compile(compiled.outputFiles[0].text,loaded.filename);
const { splitIntoSentences } = loaded.exports;
const cases = [
  ['', []],
  ['  \n\t ', []],
  ['One sentence.', ['One sentence.']],
  ['No final punctuation', ['No final punctuation']],
  ['One. Two? Three!', ['One.','Two?','Three!']],
  ['A [26] zone matters. Is [27] helpful?', ['A [26] zone matters.','Is [27] helpful?']],
  ['A [26] and [27] example ends here. Next.', ['A [26] and [27] example ends here.','Next.']],
  ['One.\n\nTwo?\tThree!', ['One.','Two?','Three!']],
  ['Dr. Smith met Mr. Jones. They left.', ['Dr. Smith met Mr. Jones.','They left.']],
  ['Prof. J. A. Smith spoke. Next came J. R. R. Tolkien.', ['Prof. J. A. Smith spoke.','Next came J. R. R. Tolkien.']],
  ['The U.S. government spent $3.14 million. It helped.', ['The U.S. government spent $3.14 million.','It helped.']],
  ['He lives in the U.S. He travels.', ['He lives in the U.S.','He travels.']],
  ['It starts at 9 a.m. on weekdays. The office closes at 5 p.m. We leave.', ['It starts at 9 a.m. on weekdays.','The office closes at 5 p.m.','We leave.']],
  ['Choose a fruit, e.g. apples, i.e. a healthy snack. Next.', ['Choose a fruit, e.g. apples, i.e. a healthy snack.','Next.']],
  ['The U. S. has led. U. S. firms followed the U. K. and Germany.', ['The U. S. has led.','U. S. firms followed the U. K. and Germany.']],
  ['Smith et al. found it. Inc. and Co. filed; Apple Inc. announced a plan.', ['Smith et al. found it.','Inc. and Co. filed; Apple Inc. announced a plan.']],
  ['We sold shoes, bags, etc. Then we left.', ['We sold shoes, bags, etc.','Then we left.']],
  ['The answer is no. It was No. 5 on the list.', ['The answer is no.','It was No. 5 on the list.']],
  ['Sen. Lee met Gov. Kim. Prices rose to $969.5 billion.', ['Sen. Lee met Gov. Kim.','Prices rose to $969.5 billion.']],
  ['“The value is 3.5.” He agreed.', ['“The value is 3.5.”','He agreed.']],
  ['“Why?” she asked. “I agree!” he replied.', ['“Why?” she asked.','“I agree!” he replied.']],
  ['Wait... perhaps later. Then we left.', ['Wait... perhaps later.','Then we left.']],
  ['Ready?! Yes! (It works.) Next.', ['Ready?!','Yes!','(It works.)','Next.']],
  ['[26]____ stays inside this sentence. Next [27]____.', ['[26]____ stays inside this sentence.','Next [27]____.']]
];
for(const [input,expected] of cases) assert.deepEqual(splitIntoSentences(input),expected,input);

const bundle = JSON.parse(fs.readFileSync(path.join(root,'src/assets/all_sections_ab_bundle.json'),'utf8'));
const paper = bundle.cet6_2026_06_03 || bundle['cet6_2026-06_03'];
const expectedFirstThree = [
  'Imagine you and a stranger are sitting on a couch.',
  'How close would you sit to them?',
  'It turns out that how much of a [26] zone you prefer may reveal a lot about your personality.'
];
assert.deepEqual(splitIntoSentences(paper.sectionA.passage).slice(0,3),expectedFirstThree);
assert.deepEqual(splitIntoSentences(paper.sectionB.paragraphs[0].text),[
  'The cost of a mortgage or rents, meeting monthly utility bills, paying for a new car — all headaches most people get to worry about from their 20s.',
  'But while some may struggle to pay their bills after a few too many nights out at the start of the month, others will have a tightly followed plan for their repayments.',
  'So what is the difference between the shrewd saver and the more reckless spender?'
]);
let paragraphCount = 0;
let sentenceCount = 0;
let blankCount = 0;
for(const item of Object.values(bundle)) {
  const texts = [item.sectionA?.passage,...(item.sectionB?.paragraphs || []).map(paragraph=>paragraph.text)].filter(Boolean);
  for(const text of texts) {
    const sentences = splitIntoSentences(text);
    assert.ok(sentences.length);
    assert.equal(sentences.join(' '),text.replace(/\s+/g,' ').trim(),'Splitting must preserve the complete original text');
    const blanks = text.match(/\[\d{2}\]/g) || [];
    assert.deepEqual(sentences.flatMap(sentence=>sentence.match(/\[\d{2}\]/g) || []),blanks,'Blanks must remain intact and in order');
    paragraphCount++;
    sentenceCount += sentences.length;
    blankCount += blanks.length;
  }
}
const report = {edgeCasesPassed:cases.length,firstThreeSentences:expectedFirstThree,papersChecked:Object.keys(bundle).length,paragraphsChecked:paragraphCount,sentences:sentenceCount,blanksPreserved:blankCount};
fs.mkdirSync(path.join(root,'verification'),{recursive:true});
fs.writeFileSync(path.join(root,'verification/section-ab-sentences.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
