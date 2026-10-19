const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const bundle = buildSync({ entryPoints: [path.join(root, 'src/services/speech.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;
const audios = [], utterances = [], timers = new Map();
let timerId = 0, playback = 'resolve', cancellations = 0;
class FakeAudio {
  constructor(url) { this.url = url; this.paused = false; audios.push(this); }
  play() {
    if (playback === 'throw') throw new Error('No audio device');
    if (playback === 'reject') return Promise.reject(new Error('Autoplay blocked'));
    if (playback === 'pending') return new Promise((resolve, reject) => { this.reject = reject; });
    return Promise.resolve();
  }
  pause() { this.paused = true; }
  removeAttribute() { this.unloaded = true; }
  load() {}
}
const synth = { cancel() { cancellations++; }, getVoices: () => [{ lang: 'zh-CN' }, { lang: 'en-US', localService: false }, { lang: 'en-US', localService: true }], speak: utterance => utterances.push(utterance) };
const environment = { exports: {}, module: { exports: {} }, Audio: FakeAudio, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } }, window: { navigator: { onLine: true }, speechSynthesis: synth }, setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id) };
vm.runInNewContext(bundle, environment);
const { isSingleWord, isSpeakableText, playWordAudio, playWordSpeech, stopWordAudio } = environment.module.exports;
const checks = [];
(async () => {
  for (const word of ['retain', 'Retain', ' state-of-the-art ', "don't", 'don’t', 'mother-in-law']) assert.equal(isSingleWord(word), true, word);
  for (const word of [undefined, null, '', '  ', 'two words', 'word\nword', '中文', 'abc123', '<script>', 'word!', '-word', 'word-', "word''word", 'a_b']) assert.equal(isSingleWord(word), false, String(word));
  for (const text of ['attention to detail', 'deal with', 'state-of-the-art design', "don't give up", '  take part  ']) assert.equal(isSpeakableText(text), true, text);
  for (const text of [undefined, null, '', '  ', 'word\nword', '中文', 'abc123', '<script>', 'word!', '-word', 'word-', "word''word", 'a_b']) assert.equal(isSpeakableText(text), false, String(text));
  playWordAudio('two words!'); assert.equal(audios.length, 0); assert.equal(utterances.length, 0);
  checks.push('English words and space-separated phrases with internal hyphens/apostrophes are speakable; malformed, non-English and markup inputs are rejected');
  playWordAudio(' retain ');
  assert.equal(audios.at(-1).url, 'https://dict.youdao.com/dictvoice?audio=retain&type=2');
  audios.at(-1).onplaying(); assert.equal(timers.size, 0);
  const first = audios.at(-1);
  playWordAudio("don't"); assert.ok(first.paused && first.unloaded); assert.equal(first.onerror, null);
  assert.ok(audios.at(-1).url.includes('audio=don'));
  checks.push('online audio uses the trimmed original word and US endpoint; new requests stop and unload prior audio');
  const audio = audios.at(-1), failure = audio.onerror;
  failure(); failure();
  assert.equal(utterances.length, 1); assert.equal(utterances[0].text, "don't"); assert.equal(utterances[0].lang, 'en-US'); assert.equal(utterances[0].voice.lang, 'en-US'); assert.equal(utterances[0].voice.localService, true);
  assert.ok(audio.paused); assert.equal(timers.size, 0);
  checks.push('audio load error falls back exactly once to an English US system voice');
  playback = 'reject'; playWordAudio('recall'); await Promise.resolve();
  assert.equal(utterances.at(-1).text, 'recall');
  playback = 'throw'; playWordAudio('memory'); assert.equal(utterances.at(-1).text, 'memory');
  checks.push('autoplay Promise rejections and synchronous media errors are caught and safely use synthesis');
  environment.window.navigator.onLine = false;
  const audioCount = audios.length;
  const utteranceCount = utterances.length;
  playback = 'resolve'; playWordAudio('offline');
  assert.equal(audios.length, audioCount + 1); assert.equal(utterances.length, utteranceCount);
  assert.equal(audios.at(-1).url, 'https://dict.youdao.com/dictvoice?audio=offline&type=2');
  audios.at(-1).onerror(); assert.equal(utterances.at(-1).text, 'offline');
  checks.push('offline playback still requests audio (SW cache-first) and only falls back to synthesis when it fails');
  environment.window.navigator.onLine = true; playback = 'pending';
  playWordAudio('obsolete'); const old = audios.at(-1), oldFailure = old.onerror;
  playWordAudio('current'); const current = audios.at(-1), countBefore = utterances.length;
  old.reject(new Error('Late aborted response')); oldFailure(); await Promise.resolve();
  assert.equal(utterances.length, countBefore); assert.equal(current.paused, false);
  checks.push('late rejected or errored audio from an old word cannot speak it or interrupt the current word');
  [...timers.values()][0](); assert.equal(utterances.at(-1).text, 'current'); assert.ok(current.paused);
  checks.push('a stalled audio load times out to system speech');
  playWordAudio('stop'); const last = audios.at(-1);
  const cancelBefore = cancellations; stopWordAudio();
  assert.ok(last.paused && last.unloaded); assert.equal(timers.size, 0); assert.ok(cancellations > cancelBefore);
  const synthBefore = utterances.length;
  last.reject(new Error('Cancelled')); await Promise.resolve(); assert.equal(utterances.length, synthBefore);
  checks.push('explicit stop clears audio, pending fallbacks and synthesis; cancelled playback cannot restart');
  playback = 'resolve'; playWordAudio('attention to detail');
  assert.equal(audios.at(-1).url, 'https://dict.youdao.com/dictvoice?audio=attention%20to%20detail&type=2');
  audios.at(-1).onerror(); assert.equal(utterances.at(-1).text, 'attention to detail');
  assert.equal(playWordSpeech('deal with'), true); assert.equal(utterances.at(-1).text, 'deal with');
  checks.push('Phrases use encoded recording requests and preserve the complete text in both failed-recording and direct system speech');
  environment.window.speechSynthesis = undefined; playback = 'reject'; playWordAudio('unsupported'); await Promise.resolve();
  delete environment.window; assert.doesNotThrow(() => playWordAudio('server')); assert.doesNotThrow(stopWordAudio);
  checks.push('missing speech APIs or a non-browser environment do not throw');
  console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
