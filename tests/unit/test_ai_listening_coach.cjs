const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const compiled = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/aiListeningCoach';export {CPA_MODEL} from './src/services/cpa';" },
  bundle: true, write: false, platform: 'node', format: 'cjs'
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', compiled)(loaded, loaded.exports);
const api = loaded.exports;
const checks = [];

const sentence = { sentence_id: 7, text: "That's all I'm going to say." };
function reportFor(source) {
  return {
    sentence_id: source.sentence_id, sentence_text: source.text,
    phonetics: [{ type: 'linking', label: '连读', tokens: "all I'm", ipa: '/ɔːl aɪm/', explanation: '可能把词尾辅音衔接到后面的元音；应对照录音确认。' }],
    listening_key_tips: '先抓住重读词，再跟随录音模仿。',
    chunk_breakdown: [{ en: source.text, zh: '这就是我要说的全部。' }]
  };
}

(async () => {
  const original = { fetch: global.fetch, storage: Object.getOwnPropertyDescriptor(global, 'localStorage') };
  const cache = new Map(), requests = [];
  let responder = body => JSON.stringify(reportFor(JSON.parse(body.messages.at(-1).content)));
  try {
    Object.defineProperty(global, 'localStorage', { configurable: true, value: {
      getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value)
    } });
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body); requests.push({ url, body });
      const content = await responder(body);
      return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
    };

    const report = await api.getOrGenerateListeningCoachReport(sentence);
    assert.deepEqual(report, reportFor(sentence));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.model, 'gemini-3.8-flash-high');
    assert.equal(requests[0].body.model, api.CPA_MODEL);
    assert.deepEqual(requests[0].body.response_format, { type: 'json_object' });
    assert.equal(requests[0].body.reasoning_effort, 'low');
    assert.match(requests[0].body.messages[0].content, /没有听到录音/);
    assert.match(requests[0].body.messages[0].content, /失爆/);
    assert.equal(cache.get('cet6_ai_coach_7'), JSON.stringify(report));
    assert.deepEqual(api.getCachedListeningCoachReport(sentence), report);
    assert.deepEqual(await api.getOrGenerateListeningCoachReport(sentence), report);
    assert.equal(requests.length, 1, 'cache hit must not make an AI request');
    checks.push('Structured report uses the unified model, JSON and low reasoning; validated local cache returns without network');

    const other = { ...sentence, text: 'Another paper reuses sentence seven.' };
    assert.equal(api.getCachedListeningCoachReport(other), null);
    assert.equal((await api.getOrGenerateListeningCoachReport(other)).sentence_text, other.text);
    assert.equal(api.getCachedListeningCoachReport(sentence), null);
    cache.set('cet6_ai_coach_7', '{broken');
    assert.equal(api.getCachedListeningCoachReport(sentence), null);
    await api.getOrGenerateListeningCoachReport(sentence);
    cache.set('cet6_ai_coach_7', JSON.stringify({ ...report, phonetics: [{ type: 'invented' }] }));
    assert.equal(api.getCachedListeningCoachReport(sentence), null);
    checks.push('Same sentence ID with different text, broken JSON and invalid cached schema cannot return stale coaching');

    let resolveResponse;
    responder = () => new Promise(resolve => { resolveResponse = resolve; });
    const concurrentSentence = { ...sentence, sentence_id: 'concurrent' };
    const first = api.getOrGenerateListeningCoachReport(concurrentSentence);
    const beforeCount = requests.length;
    const second = api.getOrGenerateListeningCoachReport({ ...concurrentSentence });
    assert.equal(first, second);
    assert.equal(requests.length, beforeCount);
    resolveResponse('```json\n' + JSON.stringify(reportFor(concurrentSentence)) + '\n```');
    assert.deepEqual(await first, reportFor(concurrentSentence));
    checks.push('Concurrent requests for the same sentence share one request; fenced JSON is accepted');

    const invalidSentence = { ...sentence, sentence_id: 'invalid' };
    for (const response of ['not JSON', JSON.stringify({ ...reportFor(invalidSentence), sentence_text: 'wrong sentence' }), JSON.stringify({ ...reportFor(invalidSentence), chunk_breakdown: [] })]) {
      responder = () => response;
      await assert.rejects(api.getOrGenerateListeningCoachReport(invalidSentence), /格式有误|不完整/);
      assert.equal(cache.has('cet6_ai_coach_invalid'), false);
    }
    responder = () => JSON.stringify(reportFor(invalidSentence));
    assert.equal((await api.getOrGenerateListeningCoachReport(invalidSentence)).sentence_id, 'invalid');
    checks.push('Malformed or mismatched model output is never cached; failed inflight requests can be retried');

    Object.defineProperty(global, 'localStorage', { configurable: true, get() { throw new Error('Storage disabled'); } });
    const uncached = { ...sentence, sentence_id: 'private-storage' };
    responder = () => JSON.stringify(reportFor(uncached));
    assert.equal(api.getCachedListeningCoachReport(uncached), null);
    assert.deepEqual(await api.getOrGenerateListeningCoachReport(uncached), reportFor(uncached));
    checks.push('Blocked/full browser storage does not block a successful report');

    const history = [{ role: 'user', content: '这里的 l 如何发音？' }, { role: 'assistant', content: '先保留舌尖接触，再过渡到元音。' }];
    responder = () => '**注意**：失爆不一定是省音。';
    const answer = await api.askListeningCoachFollowUp({ sentenceText: sentence.text, report, history, userQuestion: ' 为什么听不到 t？ ' });
    assert.match(answer, /\*\*注意\*\*/);
    const followup = requests.at(-1).body;
    assert.equal(followup.model, api.CPA_MODEL);
    assert.equal(followup.reasoning_effort, 'low');
    assert.equal('response_format' in followup, false);
    assert.deepEqual(followup.messages.slice(-3), [...history, { role: 'user', content: '为什么听不到 t？' }]);
    assert.ok(followup.messages[0].content.includes(sentence.text));
    assert.ok(followup.messages[0].content.includes('listening_key_tips'));
    const count = requests.length;
    await assert.rejects(api.askListeningCoachFollowUp({ sentenceText: sentence.text, report, history, userQuestion: ' ' }), /输入/);
    await assert.rejects(api.askListeningCoachFollowUp({ sentenceText: other.text, report, history, userQuestion: '解释一下' }), /句子已切换/);
    assert.equal(requests.length, count);
    await assert.rejects(api.getOrGenerateListeningCoachReport({ ...sentence, text: '' }), /不可用/);
    checks.push('Follow-up includes the sentence, report and conversation history, accepts Markdown, and rejects empty/stale questions');

    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  } finally {
    global.fetch = original.fetch;
    if (original.storage) Object.defineProperty(global, 'localStorage', original.storage);
    else delete global.localStorage;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
