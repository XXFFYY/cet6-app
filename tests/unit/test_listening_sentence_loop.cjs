const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const code = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/listeningLoop';export {createAudioSeekGuard} from './src/services/audioSeekGuard';" },
  bundle: true, write: false, platform: 'node', format: 'cjs'
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', code)(loaded, loaded.exports);
const api = loaded.exports;
const sentences = [
  { sentence_id: 0, start_ms: 1000, end_ms: 2000, text: 'First sentence.' },
  { sentence_id: 1, start_ms: 2000, end_ms: 3500, text: 'Second sentence.' },
  { sentence_id: 2, start_ms: 4000, end_ms: 5000, text: 'Third sentence.' }
];
let mode = 'none';
for (const expected of ['unit', 'sentence', 'none']) { mode = api.nextListeningLoopMode(mode); assert.equal(mode, expected); }
assert.equal(api.findListeningLoopSentence(sentences, 1000).sentence_id, 0);
assert.equal(api.findListeningLoopSentence(sentences, 2000).sentence_id, 1);
assert.equal(api.findListeningLoopSentence(sentences, 3500).sentence_id, 2);
assert.equal(api.findListeningLoopSentence(sentences, 0).sentence_id, 0);
assert.equal(api.findListeningLoopSentence(sentences, 9999).sentence_id, 2);
assert.equal(api.findListeningLoopSentence(sentences, 2500, 0).sentence_id, 0, 'pinned target survives crossing into the adjacent sentence');
assert.equal(api.findListeningLoopSentence([], 1000), null);

for (const invalid of [null, { start_ms: 0, end_ms: 0 }, { start_ms: 2, end_ms: 1 }, { start_ms: -1, end_ms: 2 }, { start_ms: NaN, end_ms: 2 }, { start_ms: 0, end_ms: Infinity }]) {
  assert.equal(api.validListeningLoopRange(invalid), false);
  assert.equal(api.listeningLoopRestartMs('sentence', invalid, 10000, true), null);
}
const target = sentences[0];
for (const ms of [0, 1000, 1999]) assert.equal(api.listeningLoopRestartMs('sentence', target, ms, true), null);
for (const ms of [2000, 2001, 3500]) assert.equal(api.listeningLoopRestartMs('sentence', target, ms, true), 1000);
assert.equal(api.listeningLoopRestartMs('none', target, 2000, true), null);
assert.equal(api.listeningLoopRestartMs('sentence', target, 2000, false), null, 'paused scrubbing must stay paused');
assert.equal(api.listeningLoopRestartMs('sentence', target, NaN, true), null);
assert.equal(api.listeningLoopRestartMs('unit', { start_ms: 0, end_ms: 10000 }, 10000, true), 0, 'a zero start is valid');
const switched = api.findListeningLoopSentence(sentences, sentences[1].start_ms, 1);
assert.equal(api.listeningLoopRestartMs('sentence', switched, 2500, true), null);
assert.equal(api.listeningLoopRestartMs('sentence', switched, 3500, true), 2000, 'explicit selection moves the loop to the new sentence');

let clock = 0;
const guard = api.createAudioSeekGuard(() => clock);
for (let cycle = 0; cycle < 3; cycle++) {
  const restart = api.listeningLoopRestartMs('sentence', target, 2010, true);
  guard.begin(restart);
  assert.equal(guard.accepts(2010), false, 'old end events cannot repeatedly restart a new loop');
  assert.equal(guard.accepts(1000), true);
  guard.settled(1000);
  clock += 500;
  assert.equal(guard.accepts(1500), true);
}
console.log(JSON.stringify({ passed: 5, checks: [
  'Three-state cycling and valid timestamp selection handle ID zero, gaps and unavailable transcripts',
  'Pinned sentences retain their boundary despite the adjacent sentence becoming active',
  'Exact/overshot boundaries loop, invalid ranges and paused/none playback never seek',
  'Selecting another sentence retargets its loop; chapter loops retain a zero start',
  'Repeated looping cooperates with the existing stale timestamp seek guard'
] }, null, 2));
