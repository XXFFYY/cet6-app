const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cet6-calendar-'));
const fixture = path.join(folder, 'fixture.cjs');

function validate(api) {
  const assert = require('node:assert/strict');
  const late = new Date(2026, 9, 15, 23).getTime();
  const sameDay = new Date(2026, 9, 15, 23, 59, 59, 999).getTime();
  const midnight = new Date(2026, 9, 16).getTime();
  const morning = new Date(2026, 9, 16, 8).getTime();
  const word = { vocabulary_id: 'w', word: 'word', category: 'unlearned', examples: [] };
  const book = { book_id: 'calendar', words: [word] };
  for (const action of ['good', 'again', 'hard']) {
    const core = api.settleShanbayProgress('w', null, action, late);
    assert.equal(core.nextReviewAt, midnight, `${action}: core is due at tomorrow's midnight`);
    assert.equal(api.shanbayDailyPlan(book, { w: core }, undefined, sameDay).dueCount, 0);
    assert.equal(api.shanbayDailyPlan(book, { w: core }, undefined, midnight).dueCount, 1);
    assert.equal(api.shanbayDailyPlan(book, { w: core }, { date: '2026-10-15', reviewedIds: ['w'], newLearnedIds: [], extraCompletedIds: [] }, morning).dueCount, 1);
    const session = api.createShanbaySession(book, { w: core }, 10, undefined, undefined, morning);
    assert.equal(session.wordKinds.w, 'review'); assert.equal(session.planMode, 'daily');
    const notebook = api.applyReviewResult({ word: 'word', added_at: late, review_count: 0, stage: 0 }, action, late);
    assert.equal(notebook.next_review_at, midnight);
    assert.equal(api.isWordDue(notebook, sameDay), false);
    assert.equal(api.isWordDue(notebook, midnight), true);
    assert.equal(api.isWordDue(notebook, morning), true);
    assert.equal(notebook.last_reviewed_at, late);
  }
  const legacyDue = new Date(2026, 9, 16, 23).getTime();
  const legacy = { vocabularyId: 'w', proficiency: 0, status: 'learning', reviewCount: 2, lastRating: 'again', lastStudiedAt: late, nextReviewAt: legacyDue, relearningStep: 0, scheduleVersion: 2 };
  const before = JSON.stringify(legacy);
  assert.equal(api.shanbayDailyPlan(book, { w: legacy }, undefined, morning).dueCount, 1, 'Legacy 23:00 deadlines are due the whole day');
  assert.equal(api.isWordDue({ stage: 1, next_review_at: legacyDue }, morning), true);
  assert.equal(api.isWordDue({ stage: 1, next_review_at: legacyDue }, sameDay), false);
  const recovered = api.settleShanbayProgress('w', legacy, 'good', morning);
  assert.equal(recovered.relearningStep, 1); assert.equal(recovered.proficiency, 1);
  assert.equal(recovered.nextReviewAt, new Date(2026, 9, 18).getTime());
  const repeated = api.settleShanbayProgress('w', recovered, 'good', morning + 3600000);
  assert.equal(repeated.relearningStep, 1); assert.equal(repeated.nextReviewAt, recovered.nextReviewAt);
  assert.equal(JSON.stringify(legacy), before);
  for (const [stage, days] of [[0, 1], [1, 1], [3, 2], [4, 4], [5, 8], [6, 15]]) {
    assert.equal(api.calcNextReview(stage, 'hard', late).nextReviewAt, new Date(2026, 9, 15 + days).getTime(), 'Half intervals round up to future calendar days');
  }
  for (const [start, days, expected] of [
    [new Date(2026, 11, 31, 23), 1, new Date(2027, 0, 1)],
    [new Date(2028, 1, 28, 23), 1, new Date(2028, 1, 29)],
    [new Date(2026, 3, 30, 23), 2, new Date(2026, 4, 2)],
    [new Date(2026, 2, 8), 1, new Date(2026, 2, 9)],
    [new Date(2026, 10, 1), 1, new Date(2026, 10, 2)]
  ]) assert.equal(api.nextStudyReviewAt(start.getTime(), days), expected.getTime());
  if (process.env.TZ === 'America/New_York') {
    assert.equal(api.nextStudyReviewAt(new Date(2026, 2, 8).getTime(), 1) - new Date(2026, 2, 8).getTime(), 23 * 3600000);
    assert.equal(api.nextStudyReviewAt(new Date(2026, 10, 1).getTime(), 1) - new Date(2026, 10, 1).getTime(), 25 * 3600000);
  }
  assert.equal(api.isStudyReviewDue(NaN, morning), false);
  console.log(`PASS ${process.env.TZ}: midnight/08:00 due, same-day exclusion, legacy records, recovery idempotence, rounded hard intervals, leap/month/year/DST boundaries`);
}

try {
  fs.writeFileSync(fixture, buildSync({ stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/studyCalendar';export * from './src/services/shanbay';export * from './src/services/ebbinghaus'" }, bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text);
  for (const timezone of ['Asia/Shanghai', 'UTC', 'America/New_York']) {
    const child = spawnSync(process.execPath, ['-e', `(${validate.toString()})(require(${JSON.stringify(fixture)}))`], { env: { ...process.env, TZ: timezone }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr || child.stdout); process.stdout.write(child.stdout);
  }
} finally { fs.rmSync(folder, { recursive: true, force: true }); }
