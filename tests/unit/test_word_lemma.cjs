const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const root = path.resolve(__dirname, '../..');

(async () => {
  const code = (await build({
    stdin: {resolveDir: root, loader: 'ts', contents: "export * from './src/services/dictionary'; export {parseAIDefinitions} from './src/services/definitions'; export {normalizeWordEntry} from './src/services/storage';"},
    bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: [{name: 'mock-ai', setup(build) {
      build.onResolve({filter: /\/cpa$/}, () => ({path: 'cpa', namespace: 'mock-ai'}));
      build.onLoad({filter: /.*/, namespace: 'mock-ai'}, () => ({contents: 'export class CPARequestError extends Error {} export const requestCPA = options => globalThis.lemmaAI(options);'}));
    }}]
  })).outputFiles[0].text;
  const mod = {exports: {}};
  new Function('module', 'exports', code)(mod, mod.exports);
  const f = mod.exports;
  for (const [word, lemma] of Object.entries({
    flattering: 'flatter', flattered: 'flatter', ' Flattering! ': 'flatter',
    stopped: 'stop', stopping: 'stop', running: 'run', admitted: 'admit',
    admitting: 'admit', committed: 'commit', planned: 'plan', planning: 'plan',
    studied: 'study', studies: 'study', lying: 'lie', hoping: 'hope',
    went: 'go', books: 'book', flatter: 'flatter', flat: 'flat',
    qzxving: 'qzxving', 'look forward to': 'look forward to'
  })) assert.equal(f.resolveWordLemma(word), lemma, word);
  for (const word of ['flattering', 'flattered', 'admitted', 'planning']) {
    const lookup = f.getFastLocalLookup(word);
    assert.equal(lookup.lemma, f.resolveWordLemma(word));
    assert.equal(lookup.translation, f.getFastLocalLookup(lookup.lemma).translation);
  }
  const local = await f.lookupWordOrPhrase('flattering');
  assert.equal(local.source, 'local');
  assert.equal(local.lemma, 'flatter');
  assert.equal(local.word, 'flattering');
  const entry = {word: 'flattering', lemma: 'flattering', sentence_context: '', sense_zh: '奉承', added_at: 1};
  assert.equal(f.normalizeWordEntry(entry).lemma, 'flatter', 'Legacy cards repair raw-word lemmas');
  assert.equal(f.normalizeWordEntry({...entry, lemma: undefined}).lemma, 'flatter');
  assert.equal(f.normalizeWordEntry({...entry, lemma: 'explicit-lemma'}).lemma, 'explicit-lemma');
  assert.equal(entry.lemma, 'flattering', 'Normalization does not mutate saved input');

  const request = f.dictionaryLookupRequest('flattering', 'A flattering remark.');
  assert.match(request.messages[0].content, /"lemma":"flatter"/);
  assert.match(JSON.parse(request.messages[1].content).instruction, /lemma.*flattering.*flatter/);
  const response = lemma => JSON.stringify({definitions: [{pos: 'vt.', meaning: '奉承'}], currentIndex: 0, lemma});
  for (const invalid of [null, 42, '', '中文', '<script>']) assert.equal(f.parseAIDefinitions(response(invalid), true).lemma, undefined);
  assert.equal(f.parseAIDefinitions(response(' Flatter '), true).lemma, 'flatter');
  const previous = global.lemmaAI;
  try {
    let calls = 0;
    global.lemmaAI = async () => {calls++; return response('flatter');};
    const ai = await f.lookupWordOrPhrase('flattering', 'A flattering remark.');
    assert.equal(ai.source, 'ai'); assert.equal(ai.lemma, 'flatter');
    assert.equal((await f.lookupWithAI('flattering', 'A flattering remark.', f.getFastLocalLookup('flattering').definitions)).lemma, 'flatter');
    assert.equal(calls, 1, 'Cache preserves lemma and deduplicates requests');
    global.lemmaAI = async () => response(undefined);
    assert.equal((await f.lookupWordOrPhrase('flattering', 'A legacy AI reply.')).lemma, 'flatter');
    global.lemmaAI = async () => response('render');
    assert.equal((await f.lookupWordOrPhrase('renderings', 'AI resolves a word outside local rules.')).lemma, 'render');
    global.lemmaAI = async () => {throw new Error('offline');};
    const offline = await f.lookupWordOrPhrase('flattering', 'An offline remark.');
    assert.equal(offline.source, 'local'); assert.equal(offline.lemma, 'flatter');
  } finally { global.lemmaAI = previous; }
  console.log('PASS: dictionary-confirmed inflections, common forms, fast/offline lemmas, legacy repair, AI protocol, validation, caching and fallback');
})().catch(error => {console.error(error); process.exitCode = 1;});
