// Phase 2：AIProvider 抽象与依赖注入（TDD 红灯用例）。
// 规范：.specs/cet6-phase2-aiprovider-abstraction_spec.md
// 运行：node tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs（或 npm run test:ai:abstraction）
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build: esbuild } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// ───────────────────────── 构建：把待测模块打成一个 bundle（共享模块级状态），storage 换成可观测桩 ─────────────────────────
const entry = `
export * as contract from './src/ai-contract';
export * as runtime from './src/services/aiRuntime';
export * as cpaProvider from './src/services/cpaProvider';
export * as translate from './src/services/aiTranslate';
export * as providerConfig from './src/services/aiProvider';
export * as cpa from './src/services/cpa';
export * as gate from './src/components/CapabilityGate';
export * as vue from 'vue';
export { renderToString } from 'vue/server-renderer';
`;
const storageStub = `
const s = () => globalThis.__translationStore;
export const getTranslationCache = (...a) => s().get(...a);
export const saveTranslationCache = (...a) => s().save(...a);
export const getBatchTranslationCache = (...a) => s().getBatch(...a);
export const saveBatchTranslationCache = (...a) => s().saveBatch(...a);
`;

const results = [];
async function t(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n  ${String(error && error.stack || error).split('\n').slice(0, 6).join('\n  ')}`); }
}

// ───────────────────────── 测试替身 ─────────────────────────
function makeCache(seed = {}, log = []) {
  const rows = new Map(Object.entries(seed).map(([id, v]) => [id, typeof v === 'string' ? { translation_zh: v } : v]));
  const calls = { get: [], getBatch: [], save: [], saveBatch: [] };
  const flags = { failGet: false, failGetBatch: false, failSave: false, failSaveBatch: false };
  const mismatch = (row, text) => text && row.text_en && row.text_en.trim() !== text.trim();
  const cache = {
    calls, rows, flags,
    async get(id, text) {
      calls.get.push([id, text]); log.push('idb.get');
      if (flags.failGet) throw new Error('idb down');
      const row = rows.get(id);
      return !row || mismatch(row, text) ? null : row.translation_zh;
    },
    async getBatch(items) {
      calls.getBatch.push(items); log.push('idb.getBatch');
      if (flags.failGetBatch) throw new Error('idb down');
      const out = {};
      for (const item of items) {
        const id = typeof item === 'string' ? item : item.id;
        const row = rows.get(id);
        if (row && !mismatch(row, typeof item === 'string' ? undefined : item.text)) out[id] = row.translation_zh;
      }
      return out;
    },
    async save(id, text, zh) {
      calls.save.push([id, text, zh]);
      if (flags.failSave) throw new Error('idb write down');
      rows.set(id, { text_en: text, translation_zh: zh });
    },
    async saveBatch(entries) {
      calls.saveBatch.push(entries);
      if (flags.failSaveBatch) throw new Error('idb write down');
      for (const e of entries) rows.set(e.sentence_id, { text_en: e.text_en, translation_zh: e.translation_zh });
    }
  };
  cache.deps = { get: (...a) => cache.get(...a), getBatch: (...a) => cache.getBatch(...a), save: (...a) => cache.save(...a), saveBatch: (...a) => cache.saveBatch(...a) };
  return cache;
}

function makeProvider({ id = 'fake', model = 'fake-model', caps = ['translate.sentence', 'translate.sentences'], single, batch, log = [] } = {}) {
  const calls = [];
  return {
    id, model, calls, capabilities: new Set(caps), allowsBackgroundWork: true,
    async invoke(cap, input, opts) {
      calls.push({ cap, input, opts }); log.push(`provider.${cap}`);
      if (cap === 'translate.sentence') return single ? single(input) : `ZH:${input.text}`;
      if (cap === 'translate.sentences') return batch ? batch(input) : Object.fromEntries(input.items.map(i => [i.id, `ZH:${i.text}`]));
      throw new Error(`unexpected capability ${cap}`);
    }
  };
}

(async () => {
  // ───────────────────────── A. 源码结构（依赖方向与可抽包性） ─────────────────────────
  await t('A1 ai-contract 零依赖：不含任何 import / export-from，不触碰 fetch / localStorage / vue', () => {
    const src = read('src/ai-contract/index.ts');
    assert.ok(!/^\s*import\s/m.test(src), 'ai-contract 不得有 import');
    assert.ok(!/\bfrom\s+['"]/.test(src), 'ai-contract 不得有 from "..."（含 export * from）');
    assert.ok(!/\bfetch\s*\(/.test(src) && !/localStorage/.test(src), 'ai-contract 不得含网络/存储实现');
  });
  await t('A2 aiTranslate 与具体上游解耦：不再直接 import ./cpa，也不调用 requestCPA', () => {
    const src = read('src/services/aiTranslate.ts');
    assert.ok(!/from\s+['"]\.\/cpa['"]/.test(src), 'aiTranslate 不得 import ./cpa');
    assert.ok(!/requestCPA/.test(src), 'aiTranslate 不得直接调用 requestCPA');
  });
  await t('A3 package.json 暴露 test:ai:abstraction 脚本', () => {
    const scripts = JSON.parse(read('package.json')).scripts;
    assert.equal(scripts['test:ai:abstraction'], 'node tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs');
  });

  // ───────────────────────── 构建 bundle（模块缺失时在此红灯） ─────────────────────────
  let api;
  try {
    const code = (await esbuild({
      stdin: { contents: entry, resolveDir: root, loader: 'ts' },
      bundle: true, write: false, platform: 'node', format: 'cjs',
      plugins: [{ name: 'storage-stub', setup(build) {
        build.onResolve({ filter: /(^|\/)storage$/ }, () => ({ path: 'storage', namespace: 'storage-stub' }));
        build.onLoad({ filter: /.*/, namespace: 'storage-stub' }, () => ({ contents: storageStub, loader: 'js', resolveDir: root }));
      } }]
    })).outputFiles[0].text;
    const loaded = { exports: {} };
    new Function('module', 'exports', 'require', code)(loaded, loaded.exports, require);
    api = loaded.exports;
  } catch (error) {
    console.log(`FAIL B0 bundle build\n  ${String(error.message || error).split('\n').slice(0, 8).join('\n  ')}`);
    results.push({ name: 'B0 bundle build', ok: false });
    return finish();
  }
  const { contract, runtime, cpaProvider, translate, providerConfig, cpa } = api;

  // ───────────────────────── B. 契约：AIError / NullAIProvider / 能力查询 ─────────────────────────
  await t('B1 AIError 携带 code 并可被 instanceof 识别', () => {
    const e = new contract.AIError('rate_limited', 'slow down');
    assert.ok(e instanceof Error && e instanceof contract.AIError);
    assert.equal(e.code, 'rate_limited');
    assert.equal(e.name, 'AIError');
    assert.equal(e.message, 'slow down');
    for (const code of ['unavailable', 'quota_exhausted', 'rate_limited', 'timeout', 'invalid_output', 'unauthorized']) assert.equal(new contract.AIError(code).code, code);
  });
  await t('B2 NullAIProvider：无任何能力、不允许后台工作、invoke 一律 unavailable', async () => {
    const p = new contract.NullAIProvider();
    assert.equal(p.id, 'null');
    assert.equal(p.model, null);
    assert.equal(p.capabilities.size, 0);
    assert.equal(p.allowsBackgroundWork, false);
    for (const cap of ['chat', 'chat.stream', 'translate.sentence', 'translate.sentences', 'translate.word']) {
      await assert.rejects(p.invoke(cap, {}), e => e instanceof contract.AIError && e.code === 'unavailable');
    }
  });
  await t('B3 providerSupports / assertCapability', () => {
    const full = makeProvider();
    const nul = new contract.NullAIProvider();
    assert.equal(contract.providerSupports(full, 'translate.sentence'), true);
    assert.equal(contract.providerSupports(full, 'chat.stream'), false);
    assert.equal(contract.providerSupports(nul, 'translate.sentence'), false);
    assert.doesNotThrow(() => contract.assertCapability(full, 'translate.sentences'));
    assert.throws(() => contract.assertCapability(nul, 'translate.sentences'), e => e instanceof contract.AIError && e.code === 'unavailable');
  });

  // ───────────────────────── C. 内置/BYOK 适配器 ─────────────────────────
  await t('C1 createCPAProvider：身份、模型、能力集（不声明 chat.stream）', () => {
    const p = cpaProvider.createCPAProvider({ id: 'builtin:cpa', model: 'm-1', request: async () => '' });
    assert.equal(p.id, 'builtin:cpa');
    assert.equal(p.model, 'm-1');
    assert.equal(p.allowsBackgroundWork, true);
    assert.deepEqual([...p.capabilities].sort(), ['chat', 'translate.sentence', 'translate.sentences', 'translate.word']);
  });
  await t('C2 chat：映射到 CPA 请求选项并返回文本', async () => {
    const seen = [];
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async o => { seen.push(o); return 'pong'; } });
    const messages = [{ role: 'user', content: 'hi' }];
    assert.equal(await p.invoke('chat', { messages, maxTokens: 64, responseFormat: 'json_object', reasoningEffort: 'low', timeoutMs: 9000 }), 'pong');
    assert.deepEqual(seen[0].messages, messages);
    assert.equal(seen[0].max_tokens, 64);
    assert.deepEqual(seen[0].response_format, { type: 'json_object' });
    assert.equal(seen[0].reasoning_effort, 'low');
    assert.equal(seen[0].timeoutMs, 9000);
  });
  await t('C3 translate.sentence：沿用 singleSentenceRequest 提示词，返回译文', async () => {
    const seen = [];
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async o => { seen.push(o); return '你好。'; } });
    assert.equal(await p.invoke('translate.sentence', { id: 's1', text: '  Hello.  ' }), '你好。');
    assert.deepEqual(seen[0].messages, cpaProvider.singleSentenceRequest('Hello.').messages);
    assert.equal(seen[0].messages.at(-1).content, 'Hello.');
  });
  await t('C4 translate.sentences：批量提示词含 contextHint，[ITEM_n] 行解析回 id；坏行与越界序号被忽略', async () => {
    const seen = [];
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async o => { seen.push(o); return '[ITEM_1] 甲\n垃圾行\n[ITEM_2] 乙\n[ITEM_9] 越界\n[ITEM_3] '; } });
    const out = await p.invoke('translate.sentences', { items: [{ id: 'a', text: 'A.' }, { id: 'b', text: 'B.' }, { id: 'c', text: 'C.' }], contextHint: '听力原文' });
    assert.deepEqual(out, { a: '甲', b: '乙' });
    assert.equal(seen[0].messages.at(-1).content, '[ITEM_1] A.\n[ITEM_2] B.\n[ITEM_3] C.');
    assert.ok(seen[0].messages[0].content.includes('听力原文'));
    const defaulted = [];
    const q = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async o => { defaulted.push(o); return ''; } });
    await q.invoke('translate.sentences', { items: [{ id: 'a', text: 'A.' }] });
    assert.ok(defaulted[0].messages[0].content.includes('英语六级阅读与试题'), '缺省 contextHint');
  });
  await t('C5 translate.word：词条进入用户消息，返回去空白释义', async () => {
    const seen = [];
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async o => { seen.push(o); return '  放弃  '; } });
    assert.equal(await p.invoke('translate.word', { word: 'abandon', context: 'He had to abandon the plan.' }), '放弃');
    const user = seen[0].messages.at(-1).content;
    assert.ok(user.includes('abandon') && user.includes('He had to abandon the plan.'));
  });
  await t('C6 未声明的能力（chat.stream）：抛 unavailable 且不触发请求', async () => {
    let n = 0;
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async () => { n++; return ''; } });
    await assert.rejects(p.invoke('chat.stream', { messages: [] }), e => e instanceof contract.AIError && e.code === 'unavailable');
    assert.equal(n, 0);
  });
  await t('C7 toAIError 错误分类', () => {
    const same = new contract.AIError('quota_exhausted');
    assert.equal(cpaProvider.toAIError(same), same);
    const code = e => cpaProvider.toAIError(e).code;
    assert.equal(code(new cpa.CPARequestError('/api: 请求超过 25 秒', true)), 'timeout');
    assert.equal(code(new cpa.CPARequestError('/api: HTTP 401 Unauthorized: bad key', false)), 'unauthorized');
    assert.equal(code(new cpa.CPARequestError('/api: HTTP 403 Forbidden: x', false)), 'unauthorized');
    assert.equal(code(new cpa.CPARequestError('/api: HTTP 429 Too Many Requests: x', false)), 'rate_limited');
    assert.equal(code(new cpa.CPARequestError('/api: HTTP 500 Internal: x', false)), 'unavailable');
    assert.equal(code(new TypeError('Failed to fetch')), 'unavailable');
    assert.equal(code('weird'), 'unavailable');
    assert.ok(cpaProvider.toAIError(new TypeError('Failed to fetch')) instanceof contract.AIError);
  });
  await t('C8 适配器把上游异常统一为 AIError', async () => {
    const p = cpaProvider.createCPAProvider({ id: 'x', model: 'm', request: async () => { throw new cpa.CPARequestError('/api: HTTP 429 Too Many Requests: x', false); } });
    await assert.rejects(p.invoke('translate.sentence', { id: 'a', text: 'A.' }), e => e instanceof contract.AIError && e.code === 'rate_limited');
  });

  // ───────────────────────── D. 运行时注入与按配置热插拔 ─────────────────────────
  const KEY = 'cet6_ai_provider_config';
  const custom = { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-test', model: 'deepseek-chat' };
  const store = new Map();
  const origStorage = Object.getOwnPropertyDescriptor(global, 'localStorage');
  const origFetch = global.fetch;
  const origConsole = { warn: console.warn, error: console.error };
  Object.defineProperty(global, 'localStorage', { configurable: true, value: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  console.warn = () => {}; console.error = () => {};
  const resetRuntime = () => { store.clear(); providerConfig.loadProviderState(); runtime.setAIProviderOverride(null); };

  try {
    await t('D1 resolveAIProvider：default→builtin:cpa / custom→byok / offline→null', () => {
      const d = runtime.resolveAIProvider(providerConfig.defaultProviderState());
      assert.equal(d.id, 'builtin:cpa');
      assert.equal(d.model, cpa.CPA_MODEL);
      assert.ok(d.capabilities.has('translate.sentence') && d.capabilities.has('translate.sentences'));
      const c = runtime.resolveAIProvider({ type: 'custom', custom });
      assert.equal(c.id, 'byok:openai-compatible');
      assert.equal(c.model, 'deepseek-chat');
      const o = runtime.resolveAIProvider({ type: 'offline', custom });
      assert.equal(o.id, 'null');
      assert.equal(o.capabilities.size, 0);
    });
    await t('D2 无凭据降级：custom 配置不完整（缺 Key / 坏端点 / 缺模型）解析为 Null', () => {
      for (const bad of [{ ...custom, apiKey: '' }, { ...custom, baseUrl: 'ftp://x' }, { ...custom, model: '' }, { ...custom, baseUrl: '' }]) {
        const p = runtime.resolveAIProvider({ type: 'custom', custom: bad });
        assert.equal(p.id, 'null', JSON.stringify(bad));
        assert.equal(p.capabilities.size, 0);
      }
    });
    await t('D3 getAIProvider 跟随 providerState 热切换，且状态不变时实例稳定', () => {
      resetRuntime();
      const first = runtime.getAIProvider();
      assert.equal(first.id, 'builtin:cpa');
      assert.equal(runtime.getAIProvider(), first, '状态不变时返回同一实例');
      providerConfig.saveProviderState({ type: 'offline', custom });
      assert.equal(runtime.getAIProvider().id, 'null');
      providerConfig.saveProviderState({ type: 'custom', custom });
      assert.equal(runtime.getAIProvider().id, 'byok:openai-compatible');
      providerConfig.saveProviderState({ type: 'default', custom });
      assert.equal(runtime.getAIProvider().id, 'builtin:cpa');
    });
    await t('D4 setAIProviderOverride 注入优先于配置，传 null 即还原', () => {
      resetRuntime();
      const fake = makeProvider({ id: 'fake-di' });
      runtime.setAIProviderOverride(fake);
      assert.equal(runtime.getAIProvider(), fake);
      providerConfig.saveProviderState({ type: 'offline', custom });
      assert.equal(runtime.getAIProvider(), fake, '注入的 Provider 不被配置切换覆盖');
      runtime.setAIProviderOverride(null);
      assert.equal(runtime.getAIProvider().id, 'null');
    });
    await t('D5 useCapability 返回响应式 ComputedRef，随配置与注入变化', () => {
      resetRuntime();
      const can = runtime.useCapability('translate.sentence');
      assert.equal(can.value, true);
      assert.equal(runtime.canUseCapability('translate.sentence'), true);
      providerConfig.saveProviderState({ type: 'offline', custom });
      assert.equal(can.value, false);
      assert.equal(runtime.canUseCapability('translate.sentence'), false);
      runtime.setAIProviderOverride(makeProvider({ caps: ['translate.sentence'] }));
      assert.equal(can.value, true);
      assert.equal(runtime.useCapability('translate.sentences').value, false);
    });

    // ───────────────────────── E. <CapabilityGate>：无能力不输出任何元素 ─────────────────────────
    const renderGate = async cap => {
      const app = api.vue.createSSRApp({ render: () => api.vue.h(api.gate.CapabilityGate, { cap }, { default: () => api.vue.h('button', 'translate') }) });
      return (await api.renderToString(app)).replace(/<!--[\s\S]*?-->/g, '');
    };
    await t('E1 有能力：只渲染插槽内容，不包裹额外元素', async () => {
      resetRuntime();
      assert.equal(await renderGate('translate.sentence'), '<button>translate</button>');
    });
    await t('E2 无能力（纯离线 / 无凭据 / 注入 Null）：不输出任何元素', async () => {
      resetRuntime();
      providerConfig.saveProviderState({ type: 'offline', custom });
      assert.equal(await renderGate('translate.sentence'), '');
      providerConfig.saveProviderState({ type: 'custom', custom: { ...custom, apiKey: '' } });
      assert.equal(await renderGate('translate.sentence'), '');
      resetRuntime();
      runtime.setAIProviderOverride(new contract.NullAIProvider());
      assert.equal(await renderGate('translate.sentence'), '');
    });
    await t('E3 按能力粒度判定：Provider 只有 translate.sentence 时 chat 入口不渲染', async () => {
      resetRuntime();
      runtime.setAIProviderOverride(makeProvider({ caps: ['translate.sentence'] }));
      assert.equal(await renderGate('translate.sentence'), '<button>translate</button>');
      assert.equal(await renderGate('chat'), '');
    });

    // ───────────────────────── F. 翻译管线（createTranslationService，纯依赖注入） ─────────────────────────
    const svc = ({ seed, provider, log = [] } = {}) => {
      const cache = makeCache(seed, log);
      const prov = provider || makeProvider({ log });
      const holder = { provider: prov };
      const service = translate.createTranslationService({ cache: cache.deps, getProvider: () => holder.provider });
      return { service, cache, provider: prov, holder, log };
    };

    await t('F1 静态优先截断：命中 staticZh 时不读内存/IDB、不调 Provider、不写缓存', async () => {
      const k = svc({ seed: { s1: '旧的缓存译文' } });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.', { staticZh: '  静态译文  ' }), '静态译文');
      assert.equal(k.cache.calls.get.length, 0);
      assert.equal(k.cache.calls.save.length, 0);
      assert.equal(k.provider.calls.length, 0);
    });
    await t('F2 静态胜过内存；无静态时内存直出且不碰 IDB / Provider', async () => {
      const k = svc();
      k.service.setMemoryTranslation('s1', 'Hello.', 'MEM');
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.', { staticZh: 'STATIC' }), 'STATIC');
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'MEM');
      assert.equal(k.cache.calls.get.length, 0);
      assert.equal(k.provider.calls.length, 0);
    });
    await t('F3 静态为空白串视为未提供，继续走 IDB', async () => {
      const k = svc({ seed: { s1: '来自IDB' } });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.', { staticZh: '   ' }), '来自IDB');
      assert.equal(k.provider.calls.length, 0);
    });
    await t('F4 IDB 命中：不调 Provider，回填内存（getSyncTranslation 随后可同步命中），不重复写 IDB', async () => {
      const k = svc({ seed: { s1: { text_en: 'Hello.', translation_zh: ' 你好。 ' } } });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), '你好。');
      assert.deepEqual(k.cache.calls.get, [['s1', 'Hello.']], '查询必须带原文做一致性校验');
      assert.equal(k.provider.calls.length, 0);
      assert.equal(k.cache.calls.save.length, 0);
      assert.equal(k.service.getSyncTranslation('s1', 'Hello.'), '你好。');
    });
    await t('F5 IDB 原文不一致（同 ID 异文）视为未命中，转 Provider', async () => {
      const k = svc({ seed: { s1: { text_en: 'Another sentence.', translation_zh: '别的句子' } } });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'ZH:Hello.');
      assert.equal(k.provider.calls.length, 1);
    });
    await t('F6 Provider 兜底：先 IDB 后 Provider，结果写内存与 IDB（一次），第二次零请求', async () => {
      const log = [];
      const k = svc({ log });
      assert.equal(await k.service.translateSingleSentence('s1', ' Hello. '), 'ZH:Hello.');
      assert.deepEqual(log, ['idb.get', 'provider.translate.sentence']);
      assert.deepEqual(k.provider.calls[0].input, { id: 's1', text: 'Hello.' });
      assert.deepEqual(k.cache.calls.save, [['s1', 'Hello.', 'ZH:Hello.']]);
      assert.equal(k.service.getSyncTranslation('s1', 'Hello.'), 'ZH:Hello.');
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'ZH:Hello.');
      assert.equal(k.provider.calls.length, 1);
    });
    await t('F7 进行中请求去重：同 ID+原文共享一次 Provider 调用；同 ID 异文不共享', async () => {
      const k = svc();
      const [a, b] = await Promise.all([k.service.translateSingleSentence('s1', 'Hello.'), k.service.translateSingleSentence('s1', 'Hello.')]);
      assert.equal(a, b);
      assert.equal(k.provider.calls.length, 1);
      const k2 = svc();
      await Promise.all([k2.service.translateSingleSentence('s1', 'A.'), k2.service.translateSingleSentence('s1', 'B.')]);
      assert.equal(k2.provider.calls.length, 2);
    });
    await t('F8 Provider 失败：向调用方抛出 AIError（保留 code），不写任何缓存，下次可重试', async () => {
      let fail = true;
      const provider = makeProvider({ single: input => { if (fail) throw new contract.AIError('timeout', 'slow'); return 'OK:' + input.text; } });
      const k = svc({ provider });
      await assert.rejects(k.service.translateSingleSentence('s1', 'Hello.'), e => e instanceof contract.AIError && e.code === 'timeout');
      assert.equal(k.cache.calls.save.length, 0);
      assert.equal(k.service.getSyncTranslation('s1', 'Hello.'), null);
      fail = false;
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'OK:Hello.');
      assert.equal(provider.calls.length, 2, 'pending 必须在失败后清理');
    });
    await t('F9 Provider 返回空白：resolve 空串，不写内存/IDB', async () => {
      const k = svc({ provider: makeProvider({ single: () => '   ' }) });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), '');
      assert.equal(k.cache.calls.save.length, 0);
      assert.equal(k.service.getSyncTranslation('s1', 'Hello.'), null);
    });
    await t('F10 无能力降级（Null Provider）：resolve 空串，Provider 零调用；但静态与 IDB 缓存照常可用', async () => {
      const nul = new contract.NullAIProvider();
      let invoked = 0;
      const spy = { id: 'null', model: null, capabilities: new Set(), allowsBackgroundWork: false, invoke: async () => { invoked++; throw new Error('must not be called'); } };
      for (const provider of [nul, spy]) {
        const k = svc({ provider, seed: { cached: '缓存译文' } });
        assert.equal(await k.service.translateSingleSentence('miss', 'Nothing here.'), '');
        assert.equal(await k.service.translateSingleSentence('cached', 'Cached.'), '缓存译文');
        assert.equal(await k.service.translateSingleSentence('st', 'Static.', { staticZh: '静态' }), '静态');
      }
      assert.equal(invoked, 0);
    });
    await t('F11 热插拔：每次请求重新取 Provider（先 Null 后 Fake）', async () => {
      const k = svc({ provider: new contract.NullAIProvider() });
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), '');
      k.holder.provider = makeProvider();
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'ZH:Hello.');
    });
    await t('F12 IDB 读失败降级到 Provider；IDB 写失败不影响返回值', async () => {
      const k = svc();
      k.cache.flags.failGet = true;
      k.cache.flags.failSave = true;
      assert.equal(await k.service.translateSingleSentence('s1', 'Hello.'), 'ZH:Hello.');
      assert.equal(k.provider.calls.length, 1);
      assert.equal(k.cache.calls.save.length, 1, '写入必须已发起（可不等待）');
      await new Promise(r => setImmediate(r));
    });
    await t('F13 空入参：返回空串且零依赖调用', async () => {
      const k = svc();
      assert.equal(await k.service.translateSingleSentence('', 'Hello.'), '');
      assert.equal(await k.service.translateSingleSentence('s1', '   '), '');
      assert.equal(k.cache.calls.get.length + k.provider.calls.length, 0);
    });

    // ── 批量 ──
    await t('F20 批量四级穿透：静态→内存→IDB→Provider，下游只收到真正缺失的条目', async () => {
      const log = [];
      const k = svc({ log, seed: { k3: { text_en: 'Three.', translation_zh: 'IDB三' } } });
      k.service.setMemoryTranslation('k2', 'Two.', 'MEM二');
      const items = [
        { key: 'k1', text: 'One.', staticZh: '静态一' },
        { key: 'k2', text: 'Two.' },
        { key: 'k3', text: 'Three.' },
        { key: 'k4', text: 'Four.' },
        { key: 'k5', text: '   ' }
      ];
      const out = await k.service.translateTextItems(items, '听力原文');
      assert.deepEqual(out, { k1: '静态一', k2: 'MEM二', k3: 'IDB三', k4: 'ZH:Four.' });
      assert.deepEqual(k.cache.calls.getBatch, [[{ id: 'k3', text: 'Three.' }, { id: 'k4', text: 'Four.' }]], 'IDB 只查静态与内存都未命中的条目');
      assert.equal(k.provider.calls.length, 1);
      assert.equal(k.provider.calls[0].cap, 'translate.sentences');
      assert.deepEqual(k.provider.calls[0].input, { items: [{ id: 'k4', text: 'Four.' }], contextHint: '听力原文' });
      assert.deepEqual(k.cache.calls.saveBatch, [[{ sentence_id: 'k4', text_en: 'Four.', translation_zh: 'ZH:Four.' }]], '只持久化 AI 产出');
      assert.deepEqual(log, ['idb.getBatch', 'provider.translate.sentences']);
      assert.equal(k.service.getSyncTranslation('k4', 'Four.'), 'ZH:Four.');
      assert.equal(k.service.getSyncTranslation('k3', 'Three.'), 'IDB三', 'IDB 命中回填内存');
    });
    await t('F21 批量全部由静态/内存/IDB 满足时：Provider 零调用；全静态时 IDB 也零调用', async () => {
      const k = svc({ seed: { b: 'IDB乙' } });
      k.service.setMemoryTranslation('c', 'C.', '内存丙');
      const out = await k.service.translateTextItems([{ key: 'a', text: 'A.', staticZh: '静态甲' }, { key: 'b', text: 'B.' }, { key: 'c', text: 'C.' }]);
      assert.deepEqual(out, { a: '静态甲', b: 'IDB乙', c: '内存丙' });
      assert.equal(k.provider.calls.length, 0);
      const k2 = svc();
      assert.deepEqual(await k2.service.translateTextItems([{ key: 'a', text: 'A.', staticZh: '甲' }]), { a: '甲' });
      assert.equal(k2.cache.calls.getBatch.length + k2.provider.calls.length, 0);
    });
    await t('F22 批量 contextHint 缺省为“英语六级阅读与试题”', async () => {
      const k = svc();
      await k.service.translateTextItems([{ key: 'a', text: 'A.' }]);
      assert.equal(k.provider.calls[0].input.contextHint, '英语六级阅读与试题');
    });
    await t('F23 批量 Provider 失败：不抛错，返回已命中部分，不写缓存', async () => {
      const k = svc({ seed: { b: 'IDB乙' }, provider: makeProvider({ batch: () => { throw new contract.AIError('unavailable'); } }) });
      const out = await k.service.translateTextItems([{ key: 'a', text: 'A.', staticZh: '甲' }, { key: 'b', text: 'B.' }, { key: 'c', text: 'C.' }]);
      assert.deepEqual(out, { a: '甲', b: 'IDB乙' });
      assert.equal(k.cache.calls.saveBatch.length, 0);
    });
    await t('F24 批量无能力（Null）：Provider 零调用，返回已命中部分', async () => {
      const k = svc({ provider: new contract.NullAIProvider(), seed: { b: 'IDB乙' } });
      assert.deepEqual(await k.service.translateTextItems([{ key: 'b', text: 'B.' }, { key: 'c', text: 'C.' }]), { b: 'IDB乙' });
    });
    await t('F25 批量 IDB 读失败降级到 Provider', async () => {
      const k = svc();
      k.cache.flags.failGetBatch = true;
      assert.deepEqual(await k.service.translateTextItems([{ key: 'a', text: 'A.' }]), { a: 'ZH:A.' });
    });
    await t('F26 批量 Provider 部分返回：缺失项不出现在结果里，写入只含有译文的条目且已 trim；IDB 写失败不抛', async () => {
      const k = svc({ provider: makeProvider({ batch: () => ({ a: '  甲  ', b: '   ' }) }) });
      k.cache.flags.failSaveBatch = true;
      const out = await k.service.translateTextItems([{ key: 'a', text: 'A.' }, { key: 'b', text: 'B.' }, { key: 'c', text: 'C.' }]);
      assert.deepEqual(out, { a: '甲' });
      assert.deepEqual(k.cache.calls.saveBatch, [[{ sentence_id: 'a', text_en: 'A.', translation_zh: '甲' }]]);
      await new Promise(r => setImmediate(r));
    });
    await t('F27 批量空输入 / 空白静态：{} 且零调用；空白 staticZh 视为缺失', async () => {
      const k = svc();
      assert.deepEqual(await k.service.translateTextItems([]), {});
      const out = await k.service.translateTextItems([{ key: 'a', text: 'A.', staticZh: '  ' }]);
      assert.deepEqual(out, { a: 'ZH:A.' });
    });

    // ── 同步读取与预热 ──
    await t('F30 getSyncTranslation 原文校验；setMemoryTranslation 忽略空译文', () => {
      const k = svc();
      k.service.setMemoryTranslation('s1', 'Hello.', '你好');
      assert.equal(k.service.getSyncTranslation('s1'), '你好');
      assert.equal(k.service.getSyncTranslation('s1', 'Hello.'), '你好');
      assert.equal(k.service.getSyncTranslation('s1', 'Different.'), null);
      assert.equal(k.service.getSyncTranslation(''), null);
      k.service.setMemoryTranslation('s2', 'X.', '   ');
      assert.equal(k.service.getSyncTranslation('s2'), null);
    });
    await t('F31 preloadTranslations 只读 IDB 回填内存：永不调用 Provider（与 Provider 能力无关），失败不抛', async () => {
      const k = svc({ seed: { a: { text_en: 'A.', translation_zh: '甲' } }, provider: new contract.NullAIProvider() });
      await k.service.preloadTranslations([{ id: 'a', text: 'A.' }, { id: 'b', text: 'B.' }]);
      assert.equal(k.service.getSyncTranslation('a', 'A.'), '甲');
      assert.equal(k.service.getSyncTranslation('b', 'B.'), null);
      const k2 = svc();
      k2.cache.flags.failGetBatch = true;
      await k2.service.preloadTranslations([{ id: 'a', text: 'A.' }]);
      assert.equal(k2.provider.calls.length, 0);
      await k2.service.preloadTranslations([]);
    });

    // ───────────────────────── G. 默认绑定（真实 aiRuntime + 真实 requestCPA + fetch 计数） ─────────────────────────
    const fetches = [];
    let fetchImpl;
    const okJson = content => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }), text: async () => '' });
    const defaultFetch = body => {
      const user = body.messages.at(-1).content;
      return okJson(user.startsWith('[ITEM_') ? user.split('\n').map(l => l.replace(/^\[ITEM_(\d+)\] (.*)$/, '[ITEM_$1] 译:$2')).join('\n') : '译:' + user);
    };
    global.fetch = async (url, init) => { const body = JSON.parse(init.body); fetches.push({ url, init, body }); return fetchImpl(body, url, init); };
    const stubRows = new Map();
    const stubCalls = { get: 0, getBatch: 0, save: [], saveBatch: [] };
    global.__translationStore = {
      async get(id, text) { stubCalls.get++; const r = stubRows.get(id); return !r || (text && r.text_en && r.text_en.trim() !== text.trim()) ? null : r.translation_zh; },
      async getBatch(items) { stubCalls.getBatch++; const out = {}; for (const i of items) { const id = typeof i === 'string' ? i : i.id; const r = stubRows.get(id); if (r) out[id] = r.translation_zh; } return out; },
      async save(id, text, zh) { stubCalls.save.push([id, text, zh]); stubRows.set(id, { text_en: text, translation_zh: zh }); },
      async saveBatch(entries) { stubCalls.saveBatch.push(entries); for (const e of entries) stubRows.set(e.sentence_id, { text_en: e.text_en, translation_zh: e.translation_zh }); }
    };
    const resetG = () => { resetRuntime(); fetches.length = 0; fetchImpl = defaultFetch; stubCalls.get = 0; stubCalls.getBatch = 0; stubCalls.save.length = 0; stubCalls.saveBatch.length = 0; };

    await t('G1 默认导出保持兼容：旧名称仍然存在', () => {
      for (const name of ['getSyncTranslation', 'setMemoryTranslation', 'preloadTranslations', 'translateSingleSentence', 'translateTextItems', 'singleSentenceRequest', 'createTranslationService']) {
        assert.equal(typeof translate[name], 'function', name);
      }
      assert.deepEqual(translate.singleSentenceRequest(' Hi. ').messages.at(-1), { role: 'user', content: 'Hi.' });
    });
    await t('G2 静态命中：默认管线对上游零网络请求、零 IDB 读写', async () => {
      resetG();
      assert.equal(await translate.translateSingleSentence('g2', 'Good morning.', { staticZh: '早上好。' }), '早上好。');
      assert.deepEqual(await translate.translateTextItems([{ key: 'g2b', text: 'Hi.', staticZh: '嗨。' }]), { g2b: '嗨。' });
      assert.equal(fetches.length, 0);
      assert.equal(stubCalls.get + stubCalls.getBatch + stubCalls.save.length + stubCalls.saveBatch.length, 0);
    });
    await t('G3 IDB 命中：零网络请求；未命中才请求内置端点一次，结果落 IDB，再次调用走内存零请求', async () => {
      resetG();
      stubRows.set('g3', { text_en: 'Cached.', translation_zh: '已缓存' });
      assert.equal(await translate.translateSingleSentence('g3', 'Cached.'), '已缓存');
      assert.equal(fetches.length, 0);
      assert.equal(await translate.translateSingleSentence('g3b', 'Good morning.'), '译:Good morning.');
      assert.equal(fetches.length, 1);
      assert.equal(fetches[0].url, '/api/cpa/v1/chat/completions');
      assert.equal(fetches[0].body.model, cpa.CPA_MODEL);
      assert.deepEqual(stubCalls.save, [['g3b', 'Good morning.', '译:Good morning.']]);
      assert.equal(await translate.translateSingleSentence('g3b', 'Good morning.'), '译:Good morning.');
      assert.equal(fetches.length, 1);
    });
    await t('G4 批量默认管线：静态/IDB 命中的条目不进入请求体', async () => {
      resetG();
      stubRows.set('g4b', { text_en: 'Bee.', translation_zh: '蜜蜂' });
      const out = await translate.translateTextItems([{ key: 'g4a', text: 'Ay.', staticZh: '诶' }, { key: 'g4b', text: 'Bee.' }, { key: 'g4c', text: 'Sea.' }], '测试场景');
      assert.deepEqual(out, { g4a: '诶', g4b: '蜜蜂', g4c: '译:Sea.' });
      assert.equal(fetches.length, 1);
      assert.equal(fetches[0].body.messages.at(-1).content, '[ITEM_1] Sea.');
      assert.ok(fetches[0].body.messages[0].content.includes('测试场景'));
      assert.deepEqual(stubCalls.saveBatch, [[{ sentence_id: 'g4c', text_en: 'Sea.', translation_zh: '译:Sea.' }]]);
    });
    await t('G5 纯离线：未缓存句子零网络请求并返回空串；已缓存（IDB / 内存）仍可用；批量不抛错', async () => {
      resetG();
      providerConfig.saveProviderState({ type: 'offline', custom });
      stubRows.set('g5c', { text_en: 'Kept.', translation_zh: '保留' });
      assert.equal(await translate.translateSingleSentence('g5', 'Nothing cached.'), '');
      assert.equal(await translate.translateSingleSentence('g5c', 'Kept.'), '保留');
      assert.deepEqual(await translate.translateTextItems([{ key: 'g5c', text: 'Kept.' }, { key: 'g5d', text: 'Missing.' }]), { g5c: '保留' });
      assert.equal(fetches.length, 0);
    });
    await t('G6 无凭据降级：custom 缺 Key 不发请求（不会带着空 Bearer 出站）；补全后恢复并走自定义端点', async () => {
      resetG();
      providerConfig.saveProviderState({ type: 'custom', custom: { ...custom, apiKey: '' } });
      assert.equal(await translate.translateSingleSentence('g6', 'No key.'), '');
      assert.equal(fetches.length, 0);
      providerConfig.saveProviderState({ type: 'custom', custom });
      assert.equal(await translate.translateSingleSentence('g6', 'No key.'), '译:No key.');
      assert.equal(fetches.length, 1);
      assert.equal(fetches[0].url, 'https://api.deepseek.com/v1/chat/completions');
      assert.equal(fetches[0].init.headers.Authorization, 'Bearer sk-test');
      assert.equal(fetches[0].body.model, 'deepseek-chat');
    });
    await t('G7 热插拔贯穿默认管线：default→offline→default', async () => {
      resetG();
      assert.equal(await translate.translateSingleSentence('g7a', 'One.'), '译:One.');
      providerConfig.saveProviderState({ type: 'offline', custom });
      assert.equal(await translate.translateSingleSentence('g7b', 'Two.'), '');
      assert.equal(await translate.translateSingleSentence('g7a', 'One.'), '译:One.', '离线后已翻译的句子仍可读');
      providerConfig.saveProviderState({ type: 'default', custom });
      assert.equal(await translate.translateSingleSentence('g7b', 'Two.'), '译:Two.');
      assert.equal(fetches.length, 2);
    });
    await t('G8 依赖注入贯穿默认管线：setAIProviderOverride 的 Fake Provider 被调用，网络零请求', async () => {
      resetG();
      const fake = makeProvider({ id: 'fake-di' });
      runtime.setAIProviderOverride(fake);
      assert.equal(await translate.translateSingleSentence('g8', 'Injected.'), 'ZH:Injected.');
      assert.deepEqual(await translate.translateTextItems([{ key: 'g8b', text: 'Batch.' }]), { g8b: 'ZH:Batch.' });
      assert.equal(fake.calls.length, 2);
      assert.equal(fetches.length, 0);
    });
    await t('G9 网络异常：单句抛 AIError(unavailable)，批量不抛且返回已命中部分，均不落缓存', async () => {
      resetG();
      fetchImpl = () => { throw new TypeError('Failed to fetch'); };
      stubRows.set('g9b', { text_en: 'Bee.', translation_zh: '蜜蜂' });
      await assert.rejects(translate.translateSingleSentence('g9', 'Offline net.'), e => e instanceof contract.AIError && e.code === 'unavailable');
      assert.deepEqual(await translate.translateTextItems([{ key: 'g9b', text: 'Bee.' }, { key: 'g9c', text: 'Sea.' }]), { g9b: '蜜蜂' });
      assert.equal(stubCalls.save.length + stubCalls.saveBatch.length, 0);
    });
    await t('G10 HTTP 错误分类：401→unauthorized，429→rate_limited', async () => {
      resetG();
      fetchImpl = () => ({ ok: false, status: 401, statusText: 'Unauthorized', text: async () => 'bad key' });
      await assert.rejects(translate.translateSingleSentence('g10a', 'Auth.'), e => e instanceof contract.AIError && e.code === 'unauthorized');
      fetchImpl = () => ({ ok: false, status: 429, statusText: 'Too Many Requests', text: async () => '' });
      await assert.rejects(translate.translateSingleSentence('g10b', 'Rate.'), e => e instanceof contract.AIError && e.code === 'rate_limited');
    });
  } finally {
    global.fetch = origFetch;
    delete global.__translationStore;
    console.warn = origConsole.warn; console.error = origConsole.error;
    if (origStorage) Object.defineProperty(global, 'localStorage', origStorage); else delete global.localStorage;
  }
  finish();
})().catch(error => { console.error(error); process.exitCode = 1; });

function finish() {
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1; else console.log('AI provider abstraction tests passed');
}
