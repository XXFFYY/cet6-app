// Phase 2：Content Pack 契约校验 / 索引 / 加载器 与 纯离线零-AI 模式（TDD 红灯用例）。
// 规范：.specs/cet6-phase2-content-pack_spec.md
// 运行：node tests/unit/test_cet6_phase2_content_pack_and_offline.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { build: esbuild } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// ───────────────────────── 构建：按需把 TS 模块打成 bundle（缺失模块只让依赖它的用例红灯） ─────────────────────────
const storageStub = `
export const getTranslationCache = async () => null;
export const saveTranslationCache = async () => {};
export const getBatchTranslationCache = async () => ({});
export const saveBatchTranslationCache = async () => {};
`;
const bundles = new Map();
function bundle(key, entry) {
  if (!bundles.has(key)) {
    bundles.set(key, (async () => {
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
      return loaded.exports;
    })());
  }
  return bundles.get(key);
}
const packApi = () => bundle('pack', `
export * as validator from './src/services/contentPack/packValidator';
export * as pack from './src/services/contentPack/packBundle';
`);
const offlineApi = () => bundle('offline', `
export * as offline from './src/services/offlineMode';
export * as contract from './src/ai-contract';
export * as translate from './src/services/aiTranslate';
`);
const baseApi = () => bundle('base', `
export * as contract from './src/ai-contract';
export * as runtime from './src/services/aiRuntime';
export * as translate from './src/services/aiTranslate';
`);

// ───────────────────────── 夹具与替身 ─────────────────────────
const sha = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const chunk = (p, ch = 'a', bytes = 10) => ({ path: p, bytes, sha256: ch.repeat(64) });
function makeManifest() {
  return {
    schema: 'cet-content-pack/1', id: 'fixture-pack', name: 'Fixture', exam: 'CET-6', version: 'v1',
    stats: { papers: 2, reading: 2, sectionAB: 1, listening: 1, chunks: 4, chunkBytes: 40 },
    papers: [
      {
        id: '2023-12-1', title: '2023年12月 第1套', session: '2023-12', set: 1,
        reading: { chunk: chunk('papers/2023-12-1/reading.json', 'a'), units: [{ numbers: [46, 47], answers: 'AB' }, { numbers: [48], answers: 'C' }] },
        sectionAB: { chunk: chunk('papers/2023-12-1/section_ab.json', 'b'), sectionA: { numbers: [26, 27, 28], answers: 'ABC' }, sectionB: { numbers: [36, 37], answers: 'DE' } },
        listening: {
          chunk: chunk('papers/2023-12-1/listening.json', 'c'), audioUrl: 'audio/2023-12-1.mp3',
          sections: [
            { title: 'Section A', units: [{ numbers: [1, 2], answers: 'AB', startMs: [0, 5000], sentenceIds: [1, 4] }] },
            { title: 'Section B', units: [{ numbers: [3], answers: 'C', startMs: [null], sentenceIds: null }] }
          ]
        }
      },
      { id: '2023-12-2', title: '2023年12月 第2套', session: '2023-12', set: 2, reading: { chunk: chunk('papers/2023-12-2/reading.json', 'd'), units: [{ numbers: [46], answers: 'D' }] } }
    ]
  };
}
const deepFreeze = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(deepFreeze); } return v; };
const mutate = fn => { const m = makeManifest(); fn(m); return m; };
const has = (issues, code, p) => issues.some(i => i.code === code && i.path === p);
const describeIssues = r => JSON.stringify(r.issues);

function textSource(files, log = []) {
  return { async readText(p) { log.push(p); if (!(p in files)) throw new Error(`ENOENT ${p}`); return files[p]; } };
}
async function withFetchCounter(fn) {
  const original = globalThis.fetch;
  const counter = { calls: [] };
  globalThis.fetch = async (...args) => { counter.calls.push(args); throw new TypeError('fetch failed'); };
  try { return await fn(counter); } finally { globalThis.fetch = original; }
}
async function withConsoleSpy(fn) {
  const saved = { error: console.error, warn: console.warn };
  const seen = { error: [], warn: [] };
  console.error = (...a) => seen.error.push(a);
  console.warn = (...a) => seen.warn.push(a);
  try { return await fn(seen); } finally { console.error = saved.error; console.warn = saved.warn; }
}
function makeFakeProvider(caps = ['translate.sentence', 'translate.sentences', 'chat']) {
  const calls = [];
  return {
    id: 'fake', model: 'fake-model', calls, capabilities: new Set(caps), allowsBackgroundWork: true,
    async invoke(cap, input) {
      calls.push({ cap, input });
      if (cap === 'translate.sentence') return `ZH:${input.text}`;
      if (cap === 'translate.sentences') return Object.fromEntries(input.items.map(i => [i.id, `ZH:${i.text}`]));
      return 'pong';
    }
  };
}
function makeCache(seed = {}) {
  const calls = { get: 0, getBatch: 0, save: 0, saveBatch: 0 };
  const rows = new Map(Object.entries(seed));
  return {
    calls,
    get: async id => { calls.get++; return rows.get(id) ?? null; },
    getBatch: async items => { calls.getBatch++; const out = {}; for (const i of items) if (rows.has(i.id)) out[i.id] = rows.get(i.id); return out; },
    save: async () => { calls.save++; },
    saveBatch: async () => { calls.saveBatch++; }
  };
}
const ALL_CAPS = ['chat', 'chat.stream', 'translate.sentence', 'translate.sentences', 'translate.word'];
const OFFLINE_NET = () => ({ offline: true, reason: 'network_offline' });

// ═════════════════════════ A. 回归：既有行为必须保持 ═════════════════════════
test('test_builtin_pack_json_keeps_protocol_identity', () => {
  const manifest = JSON.parse(read('public/data/packs/cet6-builtin/pack.json'));
  assert.equal(manifest.schema, 'cet-content-pack/1');
  assert.equal(manifest.id, 'cet6-builtin');
  assert.ok(Array.isArray(manifest.papers) && manifest.papers.length > 0);
});

test('test_existing_pack_loader_and_types_exports_kept', () => {
  assert.match(read('src/services/contentPack/types.ts'), /CONTENT_PACK_SCHEMA\s*=\s*'cet-content-pack\/1'/);
  const loader = read('src/services/contentPack/packLoader.ts');
  for (const name of ['loadPaperUnit', 'peekPaperUnit', 'primePaperUnit', 'registerPackSource', 'PackLoadError']) {
    assert.match(loader, new RegExp(`export\\s+(async\\s+)?(function|class)\\s+${name}\\b`), `${name} 必须保持导出`);
  }
});

test('test_build_and_ai_gate_scripts_unchanged', () => {
  const scripts = JSON.parse(read('package.json')).scripts;
  assert.equal(scripts['test:ai:abstraction'], 'node tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs');
  assert.equal(scripts.build, 'npm run verify:packs && vue-tsc -b && vite build');
});

test('test_offline_provider_type_resolves_to_null_provider_without_fetch', async () => {
  const { contract, runtime } = await baseApi();
  await withFetchCounter(async counter => {
    const state = { type: 'offline', custom: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-live', model: 'm' } };
    const provider = runtime.resolveAIProvider(state);
    assert.equal(provider.id, 'null');
    assert.equal(provider.capabilities.size, 0);
    for (const cap of ALL_CAPS) {
      await assert.rejects(provider.invoke(cap, {}), e => e instanceof contract.AIError && e.code === 'unavailable');
    }
    assert.equal(counter.calls.length, 0, '离线 Provider 不得发起任何 fetch');
  });
});

test('test_custom_provider_without_api_key_degrades_to_null_provider', async () => {
  const { runtime } = await baseApi();
  const provider = runtime.resolveAIProvider({ type: 'custom', custom: { baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'm' } });
  assert.equal(provider.id, 'null');
});

test('test_translation_service_with_null_provider_serves_local_hits_and_never_fetches', async () => {
  const { runtime, translate } = await baseApi();
  const cache = makeCache({ cached1: '缓存译文' });
  const service = translate.createTranslationService({ cache, getProvider: () => runtime.resolveAIProvider({ type: 'offline', custom: { baseUrl: '', apiKey: '', model: '' } }) });
  await withFetchCounter(async counter => withConsoleSpy(async seen => {
    assert.equal(await service.translateSingleSentence('s0', 'Hello.', { staticZh: '静态' }), '静态');
    assert.equal(await service.translateSingleSentence('cached1', 'Hi.'), '缓存译文');
    assert.equal(await service.translateSingleSentence('miss', 'Unknown.'), '');
    assert.equal(counter.calls.length, 0);
    assert.equal(seen.error.length, 0, '控制台 0 报错');
  }));
});

// ═════════════════════════ B. ContentPack 校验器（new-behavior） ═════════════════════════
test('test_validate_accepts_valid_manifest', async () => {
  const { validator } = await packApi();
  const input = makeManifest();
  const result = validator.validateManifest(input);
  assert.equal(result.ok, true, result.ok ? '' : describeIssues(result));
  assert.deepEqual(result.manifest, makeManifest());
});

test('test_validate_accepts_builtin_pack_json', async () => {
  const { validator } = await packApi();
  const result = validator.validateManifest(JSON.parse(read('public/data/packs/cet6-builtin/pack.json')));
  assert.equal(result.ok, true, result.ok ? '' : describeIssues(result).slice(0, 600));
});

test('test_validate_does_not_mutate_frozen_input', async () => {
  const { validator } = await packApi();
  const result = validator.validateManifest(deepFreeze(makeManifest()));
  assert.equal(result.ok, true);
});

test('test_validate_rejects_non_object_roots', async () => {
  const { validator } = await packApi();
  for (const bad of [null, undefined, 42, 'pack', true, []]) {
    const result = validator.validateManifest(bad);
    assert.equal(result.ok, false);
    assert.deepEqual(result.issues.map(i => i.code), ['not_object']);
    assert.equal(result.issues[0].path, '');
  }
});

test('test_validate_reports_missing_required_fields', async () => {
  const { validator } = await packApi();
  for (const key of ['schema', 'id', 'name', 'exam', 'version', 'stats', 'papers']) {
    const result = validator.validateManifest(mutate(m => { delete m[key]; }));
    assert.equal(result.ok, false, key);
    assert.ok(has(result.issues, 'field_missing', key), `${key}: ${describeIssues(result)}`);
  }
  const noTitle = validator.validateManifest(mutate(m => { delete m.papers[0].title; }));
  assert.ok(has(noTitle.issues, 'field_missing', 'papers[0].title'), describeIssues(noTitle));
});

test('test_validate_reports_wrong_field_types', async () => {
  const { validator } = await packApi();
  const cases = [
    [m => { m.papers = {}; }, 'papers'],
    [m => { m.id = 123; }, 'id'],
    [m => { m.stats = 'x'; }, 'stats'],
    [m => { m.papers[0].set = '1'; }, 'papers[0].set'],
    [m => { m.papers[0].title = null; }, 'papers[0].title'],
    [m => { m.papers[0].reading.chunk.bytes = '10'; }, 'papers[0].reading.chunk.bytes'],
    [m => { m.papers[0].reading.chunk.bytes = -1; }, 'papers[0].reading.chunk.bytes'],
    [m => { m.papers[0].reading.units[0].numbers = '46,47'; }, 'papers[0].reading.units[0].numbers'],
    [m => { m.papers[0].reading.units[0].answers = ['A', 'B']; }, 'papers[0].reading.units[0].answers']
  ];
  for (const [fn, p] of cases) {
    const result = validator.validateManifest(mutate(fn));
    assert.equal(result.ok, false, p);
    assert.ok(has(result.issues, 'field_type', p), `${p}: ${describeIssues(result)}`);
  }
});

test('test_validate_rejects_incompatible_schema_versions', async () => {
  const { validator } = await packApi();
  for (const schema of ['cet-content-pack/2', 'cet-content-pack/0', 'cet-content-pack/', 'other-pack/1', '']) {
    const result = validator.validateManifest(mutate(m => { m.schema = schema; }));
    assert.equal(result.ok, false, schema);
    assert.ok(has(result.issues, 'schema_unsupported', 'schema'), `${schema}: ${describeIssues(result)}`);
  }
  assert.ok(has(validator.validateManifest(mutate(m => { m.schema = 1; })).issues, 'field_type', 'schema'));
});

test('test_validate_rejects_duplicate_paper_ids', async () => {
  const { validator } = await packApi();
  const result = validator.validateManifest(mutate(m => { m.papers[1].id = m.papers[0].id; }));
  assert.equal(result.ok, false);
  assert.ok(has(result.issues, 'duplicate_paper_id', 'papers[1].id'), describeIssues(result));
});

test('test_validate_rejects_unsafe_chunk_paths', async () => {
  const { validator } = await packApi();
  for (const bad of ['../secret.json', '/etc/passwd', 'a\\b.json', 'papers/../x.json', '', 'https://evil.example/x.json']) {
    const result = validator.validateManifest(mutate(m => { m.papers[0].reading.chunk.path = bad; }));
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.ok(has(result.issues, 'chunk_path_unsafe', 'papers[0].reading.chunk.path'), `${bad}: ${describeIssues(result)}`);
  }
});

test('test_validate_rejects_malformed_sha256', async () => {
  const { validator } = await packApi();
  for (const bad of ['abc', 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
    const result = validator.validateManifest(mutate(m => { m.papers[0].sectionAB.chunk.sha256 = bad; }));
    assert.equal(result.ok, false, bad);
    assert.ok(has(result.issues, 'chunk_sha256_invalid', 'papers[0].sectionAB.chunk.sha256'), `${bad}: ${describeIssues(result)}`);
  }
});

test('test_validate_rejects_answers_length_mismatch', async () => {
  const { validator } = await packApi();
  const reading = validator.validateManifest(mutate(m => { m.papers[0].reading.units[1].answers = 'CD'; }));
  assert.ok(has(reading.issues, 'answers_mismatch', 'papers[0].reading.units[1]'), describeIssues(reading));
  const listening = validator.validateManifest(mutate(m => { m.papers[0].listening.sections[0].units[0].answers = 'A'; }));
  assert.ok(has(listening.issues, 'answers_mismatch', 'papers[0].listening.sections[0].units[0]'), describeIssues(listening));
  const sectionB = validator.validateManifest(mutate(m => { m.papers[0].sectionAB.sectionB.answers = ''; }));
  assert.ok(has(sectionB.issues, 'answers_mismatch', 'papers[0].sectionAB.sectionB'), describeIssues(sectionB));
});

test('test_validate_collects_all_issues_in_deterministic_order', async () => {
  const { validator } = await packApi();
  const build = () => mutate(m => { delete m.name; delete m.exam; m.papers[1].id = m.papers[0].id; m.papers[0].reading.chunk.sha256 = 'zz'; });
  const first = validator.validateManifest(build());
  const second = validator.validateManifest(build());
  assert.equal(first.ok, false);
  assert.deepEqual(first.issues, second.issues);
  assert.deepEqual(first.issues.map(i => `${i.code}@${i.path}`), [
    'field_missing@name', 'field_missing@exam', 'chunk_sha256_invalid@papers[0].reading.chunk.sha256', 'duplicate_paper_id@papers[1].id'
  ]);
  for (const issue of first.issues) assert.equal(typeof issue.message, 'string');
});

test('test_assert_valid_manifest_throws_typed_error_with_first_issue_code', async () => {
  const { validator } = await packApi();
  assert.deepEqual(validator.assertValidManifest(makeManifest()), makeManifest());
  const bad = mutate(m => { m.schema = 'cet-content-pack/9'; delete m.id; });
  let caught;
  try { validator.assertValidManifest(bad); } catch (e) { caught = e; }
  assert.ok(caught instanceof validator.PackValidationError && caught instanceof Error);
  assert.equal(caught.name, 'PackValidationError');
  assert.equal(caught.code, 'schema_unsupported');
  assert.equal(caught.issues.length, 2);
});

test('test_verify_chunk_bytes_checks_size_then_hash', async () => {
  const { validator } = await packApi();
  const text = '{"title":"六级真题"}';
  const bytes = Buffer.byteLength(text, 'utf8');
  const ref = { path: 'x.json', bytes, sha256: sha(text) };
  assert.deepEqual(await validator.verifyChunkBytes(text, ref), { ok: true });
  assert.deepEqual(await validator.verifyChunkBytes(new TextEncoder().encode(text), ref), { ok: true });
  assert.deepEqual(await validator.verifyChunkBytes(text, { ...ref, sha256: sha('other') }), { ok: false, code: 'chunk_hash_mismatch' });
  assert.deepEqual(await validator.verifyChunkBytes(text, { ...ref, bytes: bytes + 1 }), { ok: false, code: 'chunk_size_mismatch' });
  assert.deepEqual(await validator.verifyChunkBytes(text, { ...ref, bytes: text.length }), { ok: false, code: 'chunk_size_mismatch' }, '字节数按 UTF-8 计，而非字符数');
  assert.equal(await validator.sha256Hex(text), sha(text));
});

// ═════════════════════════ C. 索引（new-behavior） ═════════════════════════
test('test_build_pack_index_locates_questions_and_chunks', async () => {
  const { pack } = await packApi();
  const manifest = makeManifest();
  const index = pack.buildPackIndex(manifest);
  assert.equal(index.packId, 'fixture-pack');
  assert.equal(index.version, 'v1');
  assert.deepEqual(index.paperIds(), ['2023-12-1', '2023-12-2']);
  assert.deepEqual(index.counts, { papers: 2, questions: 12 });
  assert.equal(index.getPaper('2023-12-2').title, '2023年12月 第2套');
  assert.equal(index.getPaper('nope'), null);

  assert.deepEqual(index.findQuestion('2023-12-1', 47), { paperId: '2023-12-1', kind: 'sectionC', unitIndex: 0, questionIndex: 1, number: 47, answer: 'B' });
  assert.deepEqual(index.findQuestion('2023-12-1', 48), { paperId: '2023-12-1', kind: 'sectionC', unitIndex: 1, questionIndex: 0, number: 48, answer: 'C' });
  assert.deepEqual(index.findQuestion('2023-12-1', 27), { paperId: '2023-12-1', kind: 'sectionA', unitIndex: 0, questionIndex: 1, number: 27, answer: 'B' });
  assert.deepEqual(index.findQuestion('2023-12-1', 37), { paperId: '2023-12-1', kind: 'sectionB', unitIndex: 0, questionIndex: 1, number: 37, answer: 'E' });
  assert.deepEqual(index.findQuestion('2023-12-1', 2), { paperId: '2023-12-1', kind: 'listening', unitIndex: 0, questionIndex: 1, number: 2, answer: 'B' });
  assert.deepEqual(index.findQuestion('2023-12-1', 3), { paperId: '2023-12-1', kind: 'listening', unitIndex: 1, questionIndex: 0, number: 3, answer: 'C' }, '听力 unitIndex 为跨 section 的扁平序号');
  assert.equal(index.findQuestion('2023-12-1', 999), null);
  assert.equal(index.findQuestion('missing', 47), null);
  assert.equal(index.findQuestion('2023-12-2', 47), null, '题号索引按卷隔离');
  assert.equal(index.findQuestion('2023-12-2', 46).answer, 'D');

  assert.deepEqual(index.chunkRef('2023-12-1', 'reading'), manifest.papers[0].reading.chunk);
  assert.deepEqual(index.chunkRef('2023-12-1', 'sectionAB'), manifest.papers[0].sectionAB.chunk);
  assert.deepEqual(index.chunkRef('2023-12-1', 'listening'), manifest.papers[0].listening.chunk);
  assert.equal(index.chunkRef('2023-12-2', 'listening'), null);
  assert.equal(index.chunkRef('missing', 'reading'), null);
});

// ═════════════════════════ D. 加载器与回退（new-behavior） ═════════════════════════
test('test_load_content_pack_happy_path_reads_only_manifest', async () => {
  const { pack } = await packApi();
  const log = [];
  const result = await pack.loadContentPack(textSource({ 'pack.json': JSON.stringify(makeManifest()) }, log));
  assert.equal(result.ok, true);
  assert.equal(result.source, 'primary');
  assert.equal(result.manifest.id, 'fixture-pack');
  assert.equal(result.index.findQuestion('2023-12-1', 47).answer, 'B');
  assert.deepEqual(log, ['pack.json'], '加载包只读清单，不预读分块');
});

test('test_load_content_pack_returns_deterministic_failures_without_throwing', async () => {
  const { pack } = await packApi();
  const unreadable = await pack.loadContentPack(textSource({}));
  assert.equal(unreadable.ok, false);
  assert.equal(unreadable.error.code, 'read_failed');

  const garbled = await pack.loadContentPack(textSource({ 'pack.json': '{"schema": ' }));
  assert.equal(garbled.ok, false);
  assert.equal(garbled.error.code, 'invalid_json');

  const invalid = await pack.loadContentPack(textSource({ 'pack.json': JSON.stringify(mutate(m => { m.schema = 'cet-content-pack/2'; })) }));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'invalid_manifest');
  assert.ok(has(invalid.error.issues, 'schema_unsupported', 'schema'));
  for (const r of [unreadable, garbled, invalid]) assert.equal(typeof r.error.message, 'string');

  const wrongId = await pack.loadContentPack(textSource({ 'pack.json': JSON.stringify(makeManifest()) }), { expectedPackId: 'another-pack' });
  assert.equal(wrongId.ok, false);
  assert.equal(wrongId.error.code, 'pack_id_mismatch');
  const rightId = await pack.loadContentPack(textSource({ 'pack.json': JSON.stringify(makeManifest()) }), { expectedPackId: 'fixture-pack' });
  assert.equal(rightId.ok, true);
});

test('test_load_content_pack_falls_back_when_primary_is_corrupt', async () => {
  const { pack } = await packApi();
  const good = { 'pack.json': JSON.stringify(makeManifest()) };
  const primaryLog = [], fallbackLog = [];

  const recovered = await pack.loadContentPack(textSource({ 'pack.json': 'not json' }, primaryLog), { fallback: textSource(good, fallbackLog) });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.source, 'fallback');
  assert.equal(recovered.primaryError.code, 'invalid_json');
  assert.equal(recovered.index.counts.papers, 2);

  const untouched = [];
  const primaryOk = await pack.loadContentPack(textSource(good), { fallback: textSource(good, untouched) });
  assert.equal(primaryOk.ok, true);
  assert.equal(primaryOk.source, 'primary');
  assert.equal(primaryOk.primaryError, undefined);
  assert.deepEqual(untouched, [], '主包有效时不得读取回退包');

  const bothBad = await pack.loadContentPack(textSource({ 'pack.json': 'not json' }), { fallback: textSource({}) });
  assert.equal(bothBad.ok, false);
  assert.equal(bothBad.error.code, 'invalid_json');
  assert.equal(bothBad.fallbackError.code, 'read_failed');
});

test('test_load_chunk_verifies_integrity_and_parses_json', async () => {
  const { pack } = await packApi();
  const payload = JSON.stringify({ title: '六级真题', n: 1 });
  const manifest = mutate(m => { m.papers[0].reading.chunk = { path: 'papers/2023-12-1/reading.json', bytes: Buffer.byteLength(payload, 'utf8'), sha256: sha(payload) }; });
  const index = pack.buildPackIndex(manifest);
  const log = [];
  const source = textSource({ 'papers/2023-12-1/reading.json': payload }, log);

  const ok = await pack.loadChunk(source, index, '2023-12-1', 'reading');
  assert.deepEqual(ok, { ok: true, data: { title: '六级真题', n: 1 }, verified: true });
  assert.deepEqual(log, ['papers/2023-12-1/reading.json']);

  const tampered = payload.replace('1 }', '2 }').replace('"n":1', '"n":2');
  const tamperedSource = textSource({ 'papers/2023-12-1/reading.json': tampered });
  assert.equal(tampered.length, payload.length);
  assert.deepEqual(await pack.loadChunk(tamperedSource, index, '2023-12-1', 'reading'), { ok: false, code: 'chunk_hash_mismatch' });
  assert.deepEqual(await pack.loadChunk(tamperedSource, index, '2023-12-1', 'reading', { integrity: 'strict' }), { ok: false, code: 'chunk_hash_mismatch' });
  const warned = await pack.loadChunk(tamperedSource, index, '2023-12-1', 'reading', { integrity: 'warn' });
  assert.deepEqual(warned, { ok: true, data: { title: '六级真题', n: 2 }, verified: false });

  const longer = textSource({ 'papers/2023-12-1/reading.json': payload + ' ' });
  assert.deepEqual(await pack.loadChunk(longer, index, '2023-12-1', 'reading'), { ok: false, code: 'chunk_size_mismatch' });
});

test('test_load_chunk_reports_unlisted_unreadable_and_non_json', async () => {
  const { pack } = await packApi();
  const garbage = '<<<not json>>>';
  const manifest = mutate(m => { m.papers[0].reading.chunk = { path: 'r.json', bytes: garbage.length, sha256: sha(garbage) }; });
  const index = pack.buildPackIndex(manifest);

  assert.deepEqual(await pack.loadChunk(textSource({}), index, '2023-12-2', 'listening'), { ok: false, code: 'chunk_not_listed' });
  assert.deepEqual(await pack.loadChunk(textSource({}), index, 'missing', 'reading'), { ok: false, code: 'chunk_not_listed' });
  assert.deepEqual(await pack.loadChunk(textSource({}), index, '2023-12-1', 'reading'), { ok: false, code: 'read_failed' });
  assert.deepEqual(await pack.loadChunk(textSource({ 'r.json': garbage }), index, '2023-12-1', 'reading'), { ok: false, code: 'invalid_json' });
});

// ═════════════════════════ E. 纯离线零-AI 模式（new-behavior） ═════════════════════════
test('test_get_offline_status_priority_matrix', async () => {
  const { offline } = await offlineApi();
  const custom = (apiKey) => ({ type: 'custom', custom: { baseUrl: 'https://api.example.com/v1', apiKey, model: 'm' } });
  const base = { custom: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' } };
  const rows = [
    [{ type: 'default', ...base }, true, { offline: false, reason: null }],
    [{ type: 'default', ...base }, false, { offline: true, reason: 'network_offline' }],
    [{ type: 'offline', ...base }, true, { offline: true, reason: 'provider_offline' }],
    [{ type: 'offline', ...base }, false, { offline: true, reason: 'provider_offline' }],
    [custom(''), true, { offline: true, reason: 'custom_config_invalid' }],
    [custom(''), false, { offline: true, reason: 'custom_config_invalid' }],
    [custom('sk-1'), true, { offline: false, reason: null }],
    [custom('sk-1'), false, { offline: true, reason: 'network_offline' }]
  ];
  for (const [state, online, expected] of rows) {
    assert.deepEqual(offline.getOfflineStatus(state, { online }), expected, `${state.type}/online=${online}`);
  }
});

test('test_classify_ai_failure_maps_offline_and_unavailable', async () => {
  const { offline, contract } = await offlineApi();
  for (const code of ['unavailable', 'quota_exhausted', 'rate_limited', 'timeout', 'invalid_output', 'unauthorized']) {
    assert.equal(offline.classifyAIFailure(new contract.AIError(code), { online: true }), code);
    assert.equal(offline.classifyAIFailure(new contract.AIError(code), { online: false }), code, 'AIError 的分类不受网络状态覆盖');
  }
  assert.equal(offline.classifyAIFailure(new TypeError('fetch failed'), { online: false }), 'offline');
  assert.equal(offline.classifyAIFailure(new Error('boom'), { online: false }), 'offline');
  assert.equal(offline.classifyAIFailure(new TypeError('fetch failed'), { online: true }), 'unknown');
  assert.equal(offline.classifyAIFailure('weird', { online: true }), 'unknown');
  assert.equal(offline.classifyAIFailure(undefined, { online: true }), 'unknown');
});

test('test_offline_guard_blocks_every_capability_without_touching_inner_provider', async () => {
  const { offline, contract } = await offlineApi();
  const inner = makeFakeProvider(ALL_CAPS);
  const guard = offline.createOfflineGuardedProvider(inner, OFFLINE_NET);
  await withFetchCounter(async counter => {
    assert.equal(guard.id, 'fake');
    assert.equal(guard.model, 'fake-model');
    assert.equal(guard.capabilities.size, 0);
    assert.equal(guard.allowsBackgroundWork, false);
    for (const cap of ALL_CAPS) {
      const pending = guard.invoke(cap, {});
      assert.ok(pending instanceof Promise, '被阻断时也必须返回 rejected Promise，而不是同步抛出');
      await assert.rejects(pending, e => e instanceof contract.AIError && e.code === 'unavailable' && e.message.includes('network_offline'));
    }
    assert.equal(inner.calls.length, 0, '内部 Provider 不得被调用');
    assert.equal(counter.calls.length, 0);
    for (const cap of ALL_CAPS) assert.equal(contract.providerSupports(guard, cap), false);
  });
});

test('test_offline_guard_tracks_status_dynamically', async () => {
  const { offline, contract } = await offlineApi();
  const inner = makeFakeProvider(['translate.sentence', 'chat']);
  let status = { offline: false, reason: null };
  const guard = offline.createOfflineGuardedProvider(inner, () => status);

  assert.deepEqual([...guard.capabilities].sort(), ['chat', 'translate.sentence']);
  assert.equal(guard.allowsBackgroundWork, true);
  assert.equal(await guard.invoke('translate.sentence', { id: 'a', text: 'Hi' }), 'ZH:Hi');
  assert.equal(inner.calls.length, 1);

  status = { offline: true, reason: 'provider_offline' };
  assert.equal(guard.capabilities.size, 0);
  assert.equal(contract.providerSupports(guard, 'chat'), false);
  await assert.rejects(guard.invoke('chat', {}), e => e.code === 'unavailable' && e.message.includes('provider_offline'));
  assert.equal(inner.calls.length, 1);

  status = { offline: false, reason: null };
  assert.equal(contract.providerSupports(guard, 'chat'), true);
  assert.equal(await guard.invoke('chat', {}), 'pong');
  assert.equal(inner.calls.length, 2);
});

test('test_zero_ai_translation_flow_degrades_silently_when_guard_offline', async () => {
  const { offline, translate } = await offlineApi();
  const inner = makeFakeProvider();
  const guard = offline.createOfflineGuardedProvider(inner, OFFLINE_NET);
  const cache = makeCache({ cached1: '缓存一', cached2: '缓存二' });
  const service = translate.createTranslationService({ cache, getProvider: () => guard });
  await withFetchCounter(async counter => withConsoleSpy(async seen => {
    assert.equal(await service.translateSingleSentence('x', 'Static.', { staticZh: '静态译文' }), '静态译文');
    assert.equal(await service.translateSingleSentence('cached1', 'One.'), '缓存一');
    assert.equal(await service.translateSingleSentence('miss', 'Nothing here.'), '');
    const batch = await service.translateTextItems([
      { key: 'cached2', text: 'Two.' },
      { key: 'miss2', text: 'Missing.' },
      { key: 'st', text: 'Static two.', staticZh: '静态二' }
    ]);
    assert.deepEqual(batch, { cached2: '缓存二', st: '静态二' });
    assert.equal(inner.calls.length, 0);
    assert.equal(counter.calls.length, 0);
    assert.equal(cache.calls.save + cache.calls.saveBatch, 0, '离线降级不得写入缓存');
    assert.equal(seen.error.length, 0, '控制台 0 报错');
  }));
});

// ═════════════════════════ F. 模块卫生（new-behavior） ═════════════════════════
test('test_new_modules_are_network_storage_and_framework_free', () => {
  const files = ['src/services/contentPack/packValidator.ts', 'src/services/contentPack/packBundle.ts', 'src/services/offlineMode.ts'];
  for (const file of files) {
    const src = read(file);
    assert.ok(!/\bfetch\s*\(/.test(src), `${file} 不得调用 fetch`);
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(src), `${file} 不得使用其他网络 API`);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), `${file} 不得直接触碰存储`);
    const specifiers = [...src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
    for (const spec of specifiers) assert.ok(spec.startsWith('.'), `${file} 只允许相对路径 import，发现 ${spec}`);
    assert.ok(!specifiers.some(s => /packLoader|packCache/.test(s)), `${file} 不得依赖 packLoader/packCache（含 idb / fetch 运行时）`);
  }
  const validator = read(files[0]);
  assert.ok(!/from\s+['"]\.\.?\/(?!types)/.test(validator.replace(/import type[^\n]*\n/g, '')), 'packValidator 只允许 import type 自 ./types');
});

test('test_package_json_exposes_content_pack_offline_gate_script', () => {
  const scripts = JSON.parse(read('package.json')).scripts;
  assert.equal(scripts['test:content-pack:offline'], 'node tests/unit/test_cet6_phase2_content_pack_and_offline.cjs');
});
