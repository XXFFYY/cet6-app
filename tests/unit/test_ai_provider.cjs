const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const compiled = buildSync({
  stdin: {
    resolveDir: root, loader: 'ts',
    contents: "export * from './src/services/aiProvider';export {requestCPA,createCPAPayload,CPARequestError,CPA_MODEL} from './src/services/cpa';"
  },
  bundle: true, write: false, platform: 'node', format: 'cjs'
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', 'require', compiled)(loaded, loaded.exports, require);
const api = loaded.exports;

const KEY = 'cet6_ai_provider_config';
const custom = { baseUrl: 'https://api.deepseek.com/v1/', apiKey: 'sk-test', model: 'deepseek-chat' };
const messages = [{ role: 'user', content: 'hi' }];
const original = { fetch: global.fetch, storage: Object.getOwnPropertyDescriptor(global, 'localStorage') };
const store = new Map();
let denyStorage = false;
const requests = [];
let respond = () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: ' pong ' } }] }), text: async () => '' });

function reset() { store.clear(); denyStorage = false; requests.length = 0; api.loadProviderState(); }

(async () => {
  try {
    Object.defineProperty(global, 'localStorage', { configurable: true, value: {
      getItem: key => { if (denyStorage) throw new Error('blocked'); return store.get(key) ?? null; },
      setItem: (key, value) => { if (denyStorage) throw new Error('blocked'); store.set(key, value); }
    } });
    global.fetch = async (url, init) => { requests.push({ url, init, body: JSON.parse(init.body) }); return respond(); };

    // 1. 默认值、保存与读取
    reset();
    assert.deepEqual(api.getProviderState(), { type: 'default', custom: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' } });
    assert.equal(api.saveProviderState({ type: 'custom', custom }), true);
    assert.deepEqual(JSON.parse(store.get(KEY)), { type: 'custom', custom });
    api.saveProviderState({ type: 'default', custom: { ...custom, apiKey: '  spaced  ' } });
    assert.equal(api.getProviderState().custom.apiKey, 'spaced');
    store.set(KEY, JSON.stringify({ type: 'offline', custom }));
    assert.equal(api.loadProviderState().type, 'offline');
    assert.deepEqual(api.getProviderState().custom, custom);

    // 2. 脏数据与存储不可用时回退默认值，不抛错
    store.set(KEY, '{not json');
    assert.deepEqual(api.loadProviderState(), api.defaultProviderState());
    store.set(KEY, JSON.stringify({ type: 'bogus', custom: { baseUrl: 5, model: null } }));
    assert.deepEqual(api.loadProviderState(), api.defaultProviderState());
    denyStorage = true;
    assert.deepEqual(api.loadProviderState(), api.defaultProviderState());
    assert.equal(api.saveProviderState({ type: 'offline', custom }), false);
    assert.equal(api.getProviderState().type, 'offline', '存储失败时本次会话内仍然生效');

    // 3. 纯离线模式：不发任何网络请求，抛出友好提示
    reset();
    api.saveProviderState({ type: 'offline', custom });
    await assert.rejects(api.requestCPA({ messages }), error => {
      assert.ok(error instanceof api.CPARequestError);
      assert.equal(error.isTimeout, false);
      assert.equal(error.message, '当前已开启纯离线模式，未发送网络请求。可前往“我的 - AI 设置”切换。');
      return true;
    });
    assert.equal(requests.length, 0);

    // 4. 自定义 API：端点、headers 与通用 OpenAI payload
    reset();
    api.saveProviderState({ type: 'custom', custom });
    assert.equal(await api.requestCPA({ messages, max_tokens: 64, response_format: { type: 'json_object' }, reasoning_effort: 'high' }), 'pong');
    assert.equal(requests.length, 1);
    const [custom1] = requests;
    assert.equal(custom1.url, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(custom1.init.headers.Authorization, 'Bearer sk-test');
    assert.equal(custom1.init.headers['Content-Type'], 'application/json');
    assert.deepEqual(custom1.body, { model: 'deepseek-chat', messages, response_format: { type: 'json_object' }, max_tokens: 64 });
    for (const field of ['thinking', 'thinking_budget', 'reasoning_effort']) assert.ok(!(field in custom1.body), `${field} 不应出现在自定义 payload`);

    // 5. 内置服务保持原有行为
    reset();
    await api.requestCPA({ messages });
    const [builtin] = requests;
    assert.equal(builtin.url, '/api/cpa/v1/chat/completions');
    assert.equal(builtin.init.headers.Authorization, undefined);
    assert.equal(builtin.body.model, api.CPA_MODEL);
    assert.deepEqual(builtin.body.thinking, { type: 'disabled' });
    assert.equal(builtin.body.thinking_budget, 0);
    assert.equal(builtin.body.reasoning_effort, 'none');

    // 6. 连通性探测
    reset();
    const ok = await api.testProviderConnection(custom);
    assert.equal(ok.success, true);
    assert.equal(requests[0].url, 'https://api.deepseek.com/v1/chat/completions');
    assert.deepEqual(requests[0].body, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }], max_tokens: 5 });
    assert.equal(requests[0].init.headers.Authorization, 'Bearer sk-test');
    api.saveProviderState({ type: 'custom', custom: { ...custom, model: 'saved-model' } });
    await api.testProviderConnection();
    assert.equal(requests.at(-1).body.model, 'saved-model', '省略参数时使用已保存的自定义配置');

    const before = requests.length;
    assert.equal((await api.testProviderConnection({ ...custom, apiKey: ' ' })).success, false);
    assert.equal((await api.testProviderConnection({ ...custom, baseUrl: 'ftp://x' })).success, false);
    assert.equal((await api.testProviderConnection({ ...custom, model: '' })).success, false);
    assert.equal(requests.length, before, '配置不完整时不发请求');

    respond = () => ({ ok: false, status: 401 });
    const unauthorized = await api.testProviderConnection(custom);
    assert.equal(unauthorized.success, false);
    assert.match(unauthorized.message, /401/);
    respond = () => { throw new TypeError('Failed to fetch'); };
    const network = await api.testProviderConnection(custom);
    assert.equal(network.success, false);
    assert.match(network.message, /跨域/);

    console.log('AI provider tests passed');
  } finally {
    global.fetch = original.fetch;
    if (original.storage) Object.defineProperty(global, 'localStorage', original.storage); else delete global.localStorage;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
