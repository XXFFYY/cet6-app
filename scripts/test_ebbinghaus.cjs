const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const source = buildSync({
  stdin: {
    resolveDir: root,
    contents: `export * from './src/services/ebbinghaus'; export * from './src/services/reviewContext'; export { normalizeWordEntry } from './src/services/storage';`,
    loader: 'ts'
  },
  bundle: true, write: false, platform: 'node', format: 'cjs'
}).outputFiles[0].text;
const fixture = new Module(path.join(root, 'review-test.cjs'), module);
fixture._compile(source, path.join(root, 'review-test.cjs'));
const { calcNextReview, applyReviewResult, summarizeVocabulary, normalizeWordEntry, isWordDue, splitReviewContext, clozeMask, STAGE_INTERVALS_DAYS, DAY_MS } = fixture.exports;
const now = Date.UTC(2026, 9, 9, 4);
const checks = [];
function reviewAt(days) {
  const date = new Date(now);
  date.setDate(date.getDate() + Math.max(1, Math.ceil(days)));
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
const legacy = { word: 'retain', lemma: 'retain', sentence_context: 'We retain these words.', sense_zh: 'vt. 保留', added_at: now - DAY_MS, review_count: 0 };

let item = legacy;
for (let stage = 1; stage <= 6; stage++) {
  const previous = item;
  item = applyReviewResult(item, 'good', now);
  assert.equal(item.stage, stage);
  assert.equal(item.next_review_at, reviewAt(STAGE_INTERVALS_DAYS[stage]));
  assert.equal(item.review_count, stage);
  assert.equal(item.last_reviewed_at, now);
  assert.equal(item.lapse_count, 0);
  assert.notEqual(item, previous);
}
assert.equal(calcNextReview(6, 'good', now).nextStage, 6);
assert.equal(calcNextReview(5, 'good', now).isMastered, true);
assert.equal(legacy.stage, undefined);
checks.push('good advances from stage 0 through 6, schedules every required interval, caps at 6, and does not mutate the input');

for (let stage = 0; stage <= 6; stage++) {
  const again = applyReviewResult({ ...legacy, stage, review_count: 10, lapse_count: 2 }, 'again', now);
  assert.equal(again.stage, 1);
  assert.equal(again.next_review_at, reviewAt(1));
  assert.equal(again.review_count, 11);
  assert.equal(again.lapse_count, 3);
  assert.equal(calcNextReview(stage, 'again', now).isMastered, false);
  const hard = calcNextReview(stage, 'hard', now);
  assert.equal(hard.nextStage, stage);
  assert.equal(hard.nextReviewAt, reviewAt(STAGE_INTERVALS_DAYS[Math.max(1, stage)] / 2));
}
assert.equal(applyReviewResult(legacy, 'hard', now).lapse_count, 0);
assert.throws(() => calcNextReview(0, 'invalid', now), /无效/);
checks.push('again resets every stage to day 1 and increments lapses; hard retains stage with half an interval, rounded up to at least tomorrow for a new word');

const normalized = normalizeWordEntry(legacy, now);
assert.equal(normalized.stage, 0);
assert.equal(normalized.next_review_at, legacy.added_at);
assert.equal(normalized.lapse_count, 0);
assert.equal(calcNextReview(-100, 'good', now).nextStage, 1);
assert.equal(calcNextReview(NaN, 'good', now).nextStage, 1);
assert.equal(calcNextReview(100, 'good', now).nextStage, 6);
const corrupt = normalizeWordEntry({ ...legacy, stage: NaN, review_count: NaN, lapse_count: -2, next_review_at: NaN }, now);
assert.equal(corrupt.stage, 0);
assert.equal(corrupt.review_count, 0);
assert.equal(corrupt.lapse_count, 0);
assert.ok(isWordDue(corrupt, now));
checks.push('legacy and missing/invalid scheduling fields default safely to a new, immediately due word');

assert.ok(isWordDue({ ...legacy, stage: 5, next_review_at: now }, now));
assert.equal(isWordDue({ ...legacy, stage: 1, next_review_at: now + 1 }, now), true);
assert.equal(isWordDue({ ...legacy, stage: 6, next_review_at: 0 }, now), false);
const entries = Array.from({ length: 7 }, (_, stage) => ({ ...legacy, stage, next_review_at: stage % 2 ? reviewAt(1) : now }));
assert.deepEqual(summarizeVocabulary(entries, now), { total: 7, due: 3, learning: 5, mastered: 1, stageDistribution: [1, 1, 1, 1, 1, 1, 1] });
checks.push('due filtering honors the local due date and excludes mastered words; statistics include all seven stages');

const sentence = 'Retain, retain; retained? We retain the original <b>sentence</b>.';
const parts = splitReviewContext(sentence, 'retain');
assert.equal(parts.map(part => part.text).join(''), sentence);
assert.deepEqual(parts.filter(part => part.isTarget).map(part => part.text), ['Retain', 'retain', 'retain']);
assert.equal(splitReviewContext('cart art Arthur', 'art').filter(part => part.isTarget).length, 1);
assert.equal(splitReviewContext('They take   part in it.', 'take part').find(part => part.isTarget).text, 'take   part');
assert.equal(splitReviewContext('Use C++ here.', 'C++').find(part => part.isTarget).text, 'C++');
assert.equal(splitReviewContext('It’s important.', "it's").filter(part => part.isTarget).length, 1);
assert.equal(splitReviewContext('We retain it.', 'retained', 'retain').find(part => part.isTarget).text, 'retain');
assert.equal(splitReviewContext('', 'retain').length, 1);
assert.equal(splitReviewContext('No matching word.', 'retain').some(part => part.isTarget), false);
assert.match(clozeMask('take part'), /^t_+ p_+$/);
checks.push('context matching preserves exam text, supports repeated words/phrases/lemma/apostrophes, escapes regex characters, and avoids substring matches');

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
