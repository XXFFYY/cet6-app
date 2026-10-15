const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const code = buildSync({ stdin: { resolveDir: root, loader: 'ts', contents: "export {resolveListeningQuestionStem} from './src/services/listeningStem'" }, bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;
const fixture = { exports: {} }; new Function('module', 'exports', code)(fixture, fixture.exports);
const resolve = (number, texts, audio_stem = null) => fixture.exports.resolveListeningQuestionStem({ number, audio_stem }, texts.map(text => ({ text })));
assert.equal(resolve(1, ['Question 1. Inferred?'], '  Curated stem?  '), 'Curated stem?');
assert.equal(resolve(1, ['Question 1.', '', 'What did the woman say?', 'Question 2.', 'A different question?'], '  '), 'What did the woman say?');
assert.equal(resolve(1, ['Questions 1 to 4 are based on the conversation.', 'Question 1. What do we learn?', 'What do we learn?', 'Question 2: Why did he leave?']), 'What do we learn?');
assert.equal(resolve(2, ['question 1: First?', 'QUESTION 2：Second?', 'Question 3. Third?']), 'Second?');
assert.equal(resolve(1, ['Question 10. A different number?']), null);
assert.equal(resolve(1, ['Questions 1 to 4 are based on the conversation.']), null);
assert.equal(resolve(1, ['Question 1.', 'Question 2.', 'Second?']), null);
assert.equal(resolve(1, []), null);
assert.equal(resolve(1, ['Question 1. What do we learn? Question 2. Why?']), 'What do we learn?');
assert.equal(resolve(1, ['Question 1.', 'The speaker mentions a study.', 'What does it show?', 'Question 2. Another?']), 'The speaker mentions a study. What does it show?');
let recovered = 0;
for (const name of ['cet6_2023-12_01', 'cet6_2022-06_01', 'cet6_2025-12_02']) {
  const paper = JSON.parse(fs.readFileSync(path.join(root, `public/data/listening/${name}.json`)));
  const unit = paper.sections[0].units[0];
  for (const question of unit.questions) {
    const text = fixture.exports.resolveListeningQuestionStem(question, unit.transcript);
    assert.ok(text?.includes('?'), `${name} Q${question.number} must recover a real question`);
    assert.ok(!/Question\s+\d/i.test(text));
    recovered++;
  }
}
console.log(`PASS: curated/inline/split/multi-sentence/duplicate stems, exact numbering, missing-question fallback and ${recovered} real questions recovered`);
