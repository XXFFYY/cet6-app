const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const compiled = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/shanbay';" },
  bundle: true, write: false, platform: 'node', format: 'cjs'
}).outputFiles[0].text;
const moduleRef = { exports: {} };
new Function('module', 'exports', compiled)(moduleRef, moduleRef.exports);
const api = moduleRef.exports;
const now = new Date(2026, 9, 15, 12).getTime();
const words = Array.from({ length: 12 }, (_, index) => ({
  vocabulary_id: `w${String(index).padStart(2, '0')}`, word: `word${index}`,
  senses: [], examples: [], category: 'unlearned', audio_us_urls: [], audio_uk_urls: []
}));
const checks = [];

function fixture(count, passCount, firstPassComplete = true) {
  const book = { book_id: 'tail-groups', words: words.slice(0, count) };
  const session = api.createShanbaySession(book, {}, 10, undefined, undefined, now);
  return { book, session: {
    ...session, firstPassComplete,
    introducedIds: firstPassComplete ? [...session.wordIds] : [],
    repeatedIds: [...session.wordIds],
    threePassTracker: Object.fromEntries(session.wordIds.map(id => [id, { passCount, targetBatch: 2 }]))
  } };
}

function move(session, rating = 'good') {
  assert.equal(session.checkpointReview, false, 'a pending group must stay open');
  const before = structuredClone(session);
  const next = api.advanceShanbaySession({ ...session, revealed: true, rating, attempts: session.attempts + 1 });
  assert.deepEqual(session, before, 'advancing must not mutate the source');
  assert.equal(next.checkpointAdvanceCount, session.checkpointAdvanceCount + 1);
  assert.ok(next.checkpointAdvanceCount <= 10);
  return next;
}

// Two words can require more than ten attempts when an answer resets their progress.
// The tracker caps each word at three pending successes, so also test a twelve-success
// tail below to cover a starting pending total > 10 without inventing invalid state.
let { session: failures } = fixture(2, 1, false);
for (let group = 0; group < 2; group++) {
  for (let step = 1; step <= 10; step++) {
    failures = move(failures, step % 4 < 2 ? 'again' : 'good');
    assert.equal(failures.checkpointReview, step === 10);
    assert.equal(failures.completedIds.length, 0);
    assert.equal(failures.checkpointBatchIds.length, Math.min(step, 2));
  }
  const frozen = structuredClone(failures);
  assert.equal(api.advanceShanbaySession(failures), failures);
  failures = api.continueShanbayBatch(failures);
  assert.equal(failures.checkpointAdvanceCount, 0);
  assert.deepEqual(failures.checkpointBatchIds, []);
  assert.deepEqual(failures.threePassTracker, frozen.threePassTracker);
  assert.deepEqual(new Set(failures.queueIds), new Set(frozen.queueIds));
}
checks.push('A: two unresolved words with repeated resets stop at exactly ten attempts per group, never after one round');

let { session: twelve } = fixture(4, 0, false);
for (let step = 1; step <= 10; step++) {
  twelve = move(twelve);
  assert.equal(twelve.checkpointReview, step === 10);
}
assert.equal(twelve.queueIds.length, 2);
assert.equal(twelve.completedIds.length, 2);
twelve = api.continueShanbayBatch(twelve);
twelve = move(twelve);
assert.equal(twelve.checkpointReview, false);
twelve = move(twelve);
assert.equal(twelve.checkpointReview, true);
assert.equal(twelve.checkpointAdvanceCount, 2);
assert.equal(api.isShanbaySessionComplete(twelve), true);
checks.push('A: twelve pending successes across four tail words split into groups of ten and two');

for (const firstPassComplete of [false, true]) {
  const { book, session } = fixture(2, 1, firstPassComplete);
  let short = session;
  for (let step = 1; step <= 4; step++) {
    short = move(short);
    assert.equal(short.checkpointReview, step === 4);
    if (step <= 2) assert.equal(short.completedIds.length, 0);
    // Reloading and changing the batch setting cannot introduce an early summary.
    short = api.normalizeShanbaySession(JSON.parse(JSON.stringify(short)), {}, api.localStudyDate(now));
    assert.equal(short.checkpointReview, step === 4);
    assert.equal(api.normalizeShanbaySession(short, {}, api.localStudyDate(now)), short);
    short = api.resizeShanbaySession(book, {}, short, 20, undefined, now);
    assert.equal(short.checkpointReview, step === 4);
  }
  assert.equal(short.checkpointAdvanceCount, 4);
  assert.equal(short.checkpointBatchIds.length, 2);
  assert.equal(api.isShanbaySessionComplete(short), true);
}
checks.push('B: two words needing four successes finish all four before the summary, including reload and resize');

// A review-stage tail must work even while ten unseen new words keep the global
// first pass incomplete. The summary belongs to the completed review stage.
let mixed = api.createShanbaySession({ book_id: 'mixed-tail', words }, {}, 10, undefined, undefined, now);
mixed = {
  ...mixed, wordIds: words.map(word => word.vocabulary_id), queueIds: words.map(word => word.vocabulary_id),
  wordKinds: Object.fromEntries(words.map((word, index) => [word.vocabulary_id, index < 2 ? 'review' : 'new'])),
  studyStage: 'review', firstPassComplete: false, introducedIds: [], repeatedIds: ['w00', 'w01'],
  threePassTracker: { w00: { passCount: 1, targetBatch: 3 }, w01: { passCount: 1, targetBatch: 3 } }
};
mixed = api.normalizeShanbaySession(mixed, {}, api.localStudyDate(now));
assert.equal(mixed.checkpointReview, false);
assert.equal(api.isTailShanbayRecall(mixed), true);
for (let step = 1; step <= 4; step++) {
  assert.equal(mixed.wordKinds[mixed.queueIds[0]], 'review');
  mixed = move(mixed);
  assert.equal(mixed.checkpointReview, step === 4);
}
assert.equal(mixed.firstPassComplete, false);
assert.equal(mixed.queueIds.length, 10);
assert.equal(mixed.studyStage, 'new');
mixed = api.continueShanbayBatch(mixed);
assert.equal(mixed.checkpointReview, false);
assert.equal(mixed.checkpointAdvanceCount, 0);
assert.equal(mixed.wordKinds[mixed.queueIds[0]], 'new');
checks.push('A short review stage completes all pending successes before its summary and unlocking the new stage');

for (const [count, passCount, total] of [[1, 0, 3], [3, 0, 9], [5, 1, 10]]) {
  let { session } = fixture(count, passCount, false);
  for (let step = 1; step <= total; step++) {
    session = move(session);
    assert.equal(session.checkpointReview, step === total);
  }
  assert.equal(api.isShanbaySessionComplete(session), true);
}
assert.equal(api.isTailShanbayRecall(fixture(9, 0, false).session), true);
assert.equal(api.isTailShanbayRecall(fixture(10, 0, false).session), false);
checks.push('One-word and nine-success tails finish without interruption; exactly ten successes stop once; the word threshold is strictly below ten');

// Entering the tail partway through a group preserves already counted attempts.
let { session: partial } = fixture(2, 0);
partial = { ...partial, checkpointAdvanceCount: 8 };
partial = move(partial);
assert.equal(partial.checkpointReview, false);
partial = move(partial);
assert.equal(partial.checkpointReview, true);
partial = api.continueShanbayBatch(partial);
for (let step = 1; step <= 4; step++) {
  partial = move(partial);
  assert.equal(partial.checkpointReview, step === 4);
}
assert.equal(api.isShanbaySessionComplete(partial), true);
checks.push('Entering a tail retains the current group count and carries every remaining recognition into the next group');

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
