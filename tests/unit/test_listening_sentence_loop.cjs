const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const code = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/listeningLoop';export {createAudioSeekGuard} from './src/services/audioSeekGuard';export * from './src/services/transcriptGesture';" },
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
// Clicking a later/earlier sentence while looping: the pinned id switches immediately, so a stale
// playhead from the old sentence must never restart the old range.
for (const [from, to] of [[0, 2], [1, 2], [2, 0], [1, 0]]) {
  const pinned = sentences[to];
  for (const staleMs of [sentences[from].start_ms, sentences[from].end_ms - 1, sentences[from].end_ms, sentences[from].end_ms + 10]) {
    const restart = api.listeningLoopRestartMs('sentence', pinned, staleMs, true);
    if (staleMs >= pinned.end_ms) assert.equal(restart, pinned.start_ms, 'only the new range may restart');
    else assert.equal(restart, null, `stale ${staleMs}ms from sentence ${from} must not bounce loop ${to}`);
  }
  assert.equal(api.findListeningLoopSentence(sentences, sentences[to].start_ms, to).sentence_id, to);
}
{
  const pending = api.createAudioSeekGuard(() => clock);
  pending.begin(sentences[2].start_ms);
  assert.equal(pending.accepts(sentences[1].end_ms), false, 'old playhead is rejected until the seek lands');
  assert.equal(pending.accepts(sentences[2].start_ms), true);
}

// Tap vs. scroll: finger jitter on a half-visible row must still count as a tap.
const touch = { x: 100, y: 400, scrollTop: 120 };
assert.equal(api.isTranscriptScrollGesture(touch, 108, 405, 120), false);
assert.equal(api.isTranscriptScrollGesture(touch, 100, 412, 120), false, '12px jitter without list movement is a tap');
assert.equal(api.isTranscriptScrollGesture(touch, 100, 380, 120), true, 'long travel is a scroll');
assert.equal(api.isTranscriptScrollGesture(touch, 100, 404, 130), true, 'list actually scrolled');
assert.equal(api.isTranscriptScrollGesture(touch, 100, 404, 122), false, 'sub-pixel/inertia settle is still a tap');

// Wiring guard: explicit sentence taps retarget the loop and cancel pending resume/alignment.
const source = ['src/components/ListeningWorkspace.vue','src/composables/useListeningAudio.ts','src/composables/useTranscriptScroll.ts','src/composables/useSentenceTranslation.ts'].map(file => require('node:fs').readFileSync(path.join(root, file), 'utf8')).join('\n');
const play = source.slice(source.indexOf('function playTranscriptSentence'), source.indexOf('function clickTranscriptRow'));
for (const needle of ['clearTranscriptResume()', 'clearTranscriptOpenAlignment()', 'sentenceLoopId.value = sentence.sentence_id', 'scrollToActiveSentence(false, true)'])
  assert.ok(play.includes(needle), `playTranscriptSentence must call ${needle}`);
assert.ok(play.indexOf('sentenceLoopId.value = sentence.sentence_id') < play.indexOf('store.seekAudioToMs'), 'loop id is retargeted before seeking');
assert.ok(source.includes('isTranscriptScrollGesture('), 'touchmove uses the tap/scroll classifier');

console.log(JSON.stringify({ passed: 8, checks: [
  'Three-state cycling and valid timestamp selection handle ID zero, gaps and unavailable transcripts',
  'Pinned sentences retain their boundary despite the adjacent sentence becoming active',
  'Exact/overshot boundaries loop, invalid ranges and paused/none playback never seek',
  'Selecting another sentence retargets its loop; chapter loops retain a zero start',
  'Repeated looping cooperates with the existing stale timestamp seek guard',
  'Switching sentence while looping never restarts the old range from a stale playhead',
  'Finger jitter is a tap; real travel or list movement is a scroll',
  'playTranscriptSentence retargets the loop before seeking and clears resume/alignment timers'
] }, null, 2));
