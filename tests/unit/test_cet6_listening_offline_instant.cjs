// 听力译文/题目离线秒出门禁：纯 Node CommonJS，仅依赖 node 内置模块与仓库已有的 esbuild。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const PACK_DIR = path.join(root, 'public/data/packs/cet6-builtin/papers');
const MODULE_REL = 'src/services/listeningStaticTranslations.ts';
const VUE_PATH = path.join(root, 'src/components/ListeningWorkspace.vue');
const LABELS = ['A', 'B', 'C', 'D'];
const HAN = /[一-鿿]/;
const LATIN = /[A-Za-z]/;

let cachedApi = null;
function loadApi() {
  if (cachedApi) return cachedApi;
  const code = buildSync({
    stdin: { resolveDir: root, loader: 'ts', contents: `export * from './${MODULE_REL.replace(/\.ts$/, '')}';` },
    bundle: true, write: false, platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' }
  }).outputFiles[0].text;
  const loaded = { exports: {} };
  new Function('module', 'exports', 'require', code)(loaded, loaded.exports, require);
  cachedApi = loaded.exports;
  return cachedApi;
}

function readPapers() {
  return fs.readdirSync(PACK_DIR).sort()
    .filter(id => fs.existsSync(path.join(PACK_DIR, id, 'listening.json')))
    .map(id => JSON.parse(fs.readFileSync(path.join(PACK_DIR, id, 'listening.json'), 'utf8')));
}
function allUnits(papers) {
  return papers.flatMap(p => p.sections.flatMap(s => s.units.map(u => ({ paperId: p.paper_id, unit: u }))));
}
function readVue() { return ['src/components/ListeningWorkspace.vue','src/composables/useListeningAudio.ts','src/composables/useTranscriptScroll.ts','src/composables/useSentenceTranslation.ts'].map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n'); }

// ───────────── 回归：静态数据完整性（当前应为绿） ─────────────

test('test_static_data_every_sentence_has_translation_and_unique_ids', () => {
  const papers = readPapers();
  assert.ok(papers.length >= 40, `内置包应含约 41 卷听力，实得 ${papers.length}`);
  let sentences = 0;
  for (const { paperId, unit } of allUnits(papers)) {
    const tag = `${paperId}#${unit.unit_id}`;
    assert.ok(unit.transcript.length > 0, `${tag}: transcript 为空`);
    assert.equal(new Set(unit.transcript.map(s => s.sentence_id)).size, unit.transcript.length, `${tag}: sentence_id 重复`);
    for (const s of unit.transcript) {
      sentences++;
      assert.ok(typeof s.translation_zh === 'string' && s.translation_zh.trim(), `${tag} S${s.sentence_id}: translation_zh 缺失`);
      assert.ok(!/undefined|null/.test(s.translation_zh), `${tag} S${s.sentence_id}: 译文含 undefined/null 字样`);
      if (LATIN.test(s.text)) assert.ok(HAN.test(s.translation_zh), `${tag} S${s.sentence_id}: 译文无中文`);
    }
  }
  assert.ok(sentences >= 9000, `句子总数应约 9,290，实得 ${sentences}`);
});

test('test_static_data_sentence_anchoring_is_one_to_one_and_ordered', () => {
  for (const { paperId, unit } of allUnits(readPapers())) {
    let prevId = -Infinity;
    for (const s of unit.transcript) {
      assert.ok(typeof s.text === 'string' && s.text.trim(), `${paperId}#${unit.unit_id} S${s.sentence_id}: 原文为空`);
      assert.ok(s.sentence_id > prevId, `${paperId}#${unit.unit_id}: sentence_id 必须严格递增`);
      assert.ok(s.start_ms <= s.end_ms, `${paperId}#${unit.unit_id} S${s.sentence_id}: 时间轴倒置`);
      prevId = s.sentence_id;
    }
  }
});

test('test_static_data_every_question_has_stem_and_options_zh', () => {
  let questions = 0;
  for (const { paperId, unit } of allUnits(readPapers())) {
    for (const q of unit.questions) {
      questions++;
      const tag = `${paperId}#${unit.unit_id} Q${q.number}`;
      assert.ok(typeof q.stem_zh === 'string' && HAN.test(q.stem_zh), `${tag}: stem_zh 缺失`);
      assert.deepEqual(Object.keys(q.options_zh || {}).sort(), LABELS, `${tag}: options_zh 键应为 A-D`);
      for (const k of LABELS) {
        assert.ok(typeof q.options_zh[k] === 'string' && q.options_zh[k].trim(), `${tag}: options_zh.${k} 为空`);
        assert.ok(typeof q.options[k] === 'string', `${tag}: options.${k} 缺失`);
      }
    }
  }
  assert.ok(questions >= 1000, `题目总数应约 1,025，实得 ${questions}`);
});

test('test_checkpoint_files_exist_and_parse', () => {
  for (const f of ['listening_batch1_checkpoint.json', 'listening_batch2_checkpoint.json']) {
    const p = path.join(root, 'scripts/cache', f);
    assert.ok(fs.existsSync(p), `缺少 ${f}`);
    assert.ok(Object.keys(JSON.parse(fs.readFileSync(p, 'utf8'))).length > 0, `${f} 为空`);
  }
});

test('test_workspace_keeps_sync_functions_and_playback_controls', () => {
  const src = readVue();
  for (const name of ['syncStaticTranscriptTranslations', 'syncStaticQuizTranslations', 'cycleLoopMode',
    'preserveTranscriptViewport', 'activeSentenceId', 'openListeningCoach']) {
    assert.ok(src.includes(name), `ListeningWorkspace.vue 不应丢失 ${name}`);
  }
  assert.ok(/getSentenceKey/.test(src), '句子译文 key 函数应保留');
});

// ───────────── 新行为：纯同步静态译文模块 ─────────────

test('test_module_key_formats_match_workspace', () => {
  const api = loadApi();
  assert.equal(api.sentenceTranslationKey('conversation_1', 5), 'conversation_1_s5');
  assert.equal(api.sentenceTranslationKey(undefined, 7), 'listening_s7');
  assert.equal(api.quizTranslationKey('P', 'U', 3, 'stem'), 'listening:P:U:q3:stem');
  assert.equal(api.quizTranslationKey('P', 'U', 3, 'B'), 'listening:P:U:q3:B');
});

test('test_static_sentence_zh_trims_and_never_undefined', () => {
  const api = loadApi();
  assert.equal(api.staticSentenceZh({ sentence_id: 1, text: 'Hi.', translation_zh: '  你好。 ' }), '你好。');
  assert.equal(api.staticSentenceZh({ sentence_id: 2, text: 'Hi.', translation_zh: '甲 乙\n丙' }), '甲 乙\n丙', '内部内容不得被改写或丢词');
  for (const bad of [undefined, null, '', '   ', 42, {}, []]) {
    const out = api.staticSentenceZh({ sentence_id: 3, text: 'Hi.', translation_zh: bad });
    assert.equal(out, '', `非法译文 ${JSON.stringify(bad)} 应兜底为空串`);
  }
});

test('test_static_sentence_zh_null_safe', () => {
  const api = loadApi();
  for (const bad of [undefined, null, {}, 'str', 7]) assert.equal(api.staticSentenceZh(bad), '');
  for (const bad of [undefined, null, {}, { options_zh: null }]) {
    assert.equal(api.staticStemZh(bad), '');
    for (const l of LABELS) assert.equal(api.staticOptionZh(bad, l), '');
  }
  assert.deepEqual(api.buildStaticTranscriptMap('u', undefined), {});
  assert.deepEqual(api.buildStaticTranscriptMap('u', null), {});
  assert.deepEqual(api.buildStaticQuizMap('p', 'u', undefined), {});
  assert.deepEqual(api.listMissingTranscriptItems('u', null), []);
  assert.deepEqual(api.listMissingQuizItems('p', 'u', null), []);
});

test('test_build_transcript_map_synthetic', () => {
  const api = loadApi();
  const sentences = [
    { sentence_id: 1, text: 'One.', translation_zh: '一。' },
    { sentence_id: 2, text: 'Two.', translation_zh: ' 二。 ' },
    { sentence_id: 3, text: 'Three.', translation_zh: '' },
    { sentence_id: 4, text: 'Four.' }
  ];
  assert.deepEqual(api.buildStaticTranscriptMap('conversation_1', sentences), {
    conversation_1_s1: '一。', conversation_1_s2: '二。'
  });
  assert.deepEqual(api.buildStaticTranscriptMap(undefined, [sentences[0]]), { listening_s1: '一。' });
});

test('test_build_transcript_map_unit_isolation', () => {
  const api = loadApi();
  const a = api.buildStaticTranscriptMap('conversation_1', [{ sentence_id: 1, text: 'A.', translation_zh: '甲' }]);
  const b = api.buildStaticTranscriptMap('passage_1', [{ sentence_id: 1, text: 'B.', translation_zh: '乙' }]);
  assert.deepEqual(Object.keys({ ...a, ...b }).sort(), ['conversation_1_s1', 'passage_1_s1']);
  assert.equal(a.conversation_1_s1, '甲');
  assert.equal(b.passage_1_s1, '乙');
});

test('test_build_quiz_map_synthetic', () => {
  const api = loadApi();
  const q = {
    number: 1, options: { A: 'a', B: 'b', C: 'c', D: 'd' },
    stem_zh: ' 题干 ', options_zh: { A: '甲', B: '乙', C: '丙', D: '丁' }
  };
  assert.deepEqual(api.buildStaticQuizMap('P', 'U', [q]), {
    'listening:P:U:q1:stem': '题干',
    'listening:P:U:q1:A': '甲', 'listening:P:U:q1:B': '乙',
    'listening:P:U:q1:C': '丙', 'listening:P:U:q1:D': '丁'
  });
  assert.equal(api.staticStemZh(q), '题干');
  assert.equal(api.staticOptionZh(q, 'C'), '丙');
});

test('test_quiz_partial_and_malformed_options_zh', () => {
  const api = loadApi();
  const q = { number: 2, options: { A: 'a', B: 'b', C: '   ', D: 'd' }, options_zh: { A: '甲', B: '  ', C: null } };
  assert.deepEqual(api.buildStaticQuizMap('P', 'U', [q]), { 'listening:P:U:q2:A': '甲' });
  const noOptions = { number: 3, stem_zh: '题干' };
  assert.deepEqual(api.buildStaticQuizMap('P', 'U', [noOptions]), { 'listening:P:U:q3:stem': '题干' });
  for (const v of Object.values(api.buildStaticQuizMap('P', 'U', [q, noOptions]))) assert.equal(typeof v, 'string');
});

test('test_missing_lists_synthetic', () => {
  const api = loadApi();
  const byKey = (a, b) => a.key.localeCompare(b.key);
  const sentences = [
    { sentence_id: 1, text: 'Covered.', translation_zh: '已覆盖' },
    { sentence_id: 2, text: 'Missing.', translation_zh: '  ' },
    { sentence_id: 3, text: '   ', translation_zh: '' },
    { sentence_id: 4, text: 'Absent.' }
  ];
  assert.deepEqual(api.listMissingTranscriptItems('u', sentences).sort(byKey), [
    { key: 'u_s2', text: 'Missing.' }, { key: 'u_s4', text: 'Absent.' }
  ]);
  const q = { number: 2, options: { A: 'a', B: 'b', C: '   ', D: 'd' }, options_zh: { A: '甲' } };
  const stems = new Map([[2, 'What?']]);
  assert.deepEqual(api.listMissingQuizItems('P', 'U', [q], stems).sort(byKey), [
    { key: 'listening:P:U:q2:B', text: 'b' },
    { key: 'listening:P:U:q2:D', text: 'd' },
    { key: 'listening:P:U:q2:stem', text: 'What?' }
  ]);
  // 无题干原文则不产生 stem 缺失项；有 stem_zh 也不缺失。
  assert.deepEqual(api.listMissingQuizItems('P', 'U', [{ ...q, stem_zh: '问' }], stems).map(i => i.key).sort(),
    ['listening:P:U:q2:B', 'listening:P:U:q2:D']);
  assert.ok(!api.listMissingQuizItems('P', 'U', [q]).some(i => i.key.endsWith(':stem')));
});

test('test_inputs_not_mutated', () => {
  const api = loadApi();
  const sentences = [{ sentence_id: 1, text: 'One.', translation_zh: ' 一 ' }];
  const q = [{ number: 1, options: { A: 'a' }, stem_zh: ' 题 ', options_zh: { A: ' 甲 ' } }];
  const before = JSON.stringify([sentences, q]);
  api.buildStaticTranscriptMap('u', sentences);
  api.buildStaticQuizMap('p', 'u', q);
  api.listMissingTranscriptItems('u', sentences);
  api.listMissingQuizItems('p', 'u', q, new Map([[1, 'S']]));
  assert.equal(JSON.stringify([sentences, q]), before);
});

test('test_real_data_zero_missing_and_zero_fetch', () => {
  const api = loadApi();
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => { fetchCalls++; throw new Error('offline: network forbidden'); };
  try {
    let sentenceTotal = 0, questionTotal = 0;
    for (const { paperId, unit } of allUnits(readPapers())) {
      const tag = `${paperId}#${unit.unit_id}`;
      const map = api.buildStaticTranscriptMap(unit.unit_id, unit.transcript);
      assert.equal(Object.keys(map).length, unit.transcript.length, `${tag}: 句子译文应 1:1 全覆盖`);
      for (const s of unit.transcript) assert.equal(map[api.sentenceTranslationKey(unit.unit_id, s.sentence_id)], s.translation_zh.trim());
      assert.deepEqual(api.listMissingTranscriptItems(unit.unit_id, unit.transcript), [], `${tag}: 不应有需联网翻译的句子`);

      const stems = new Map(unit.questions.map(q => [q.number, `stem of ${q.number}`]));
      const qmap = api.buildStaticQuizMap(paperId, unit.unit_id, unit.questions);
      assert.equal(Object.keys(qmap).length, unit.questions.length * 5, `${tag}: 每题应有题干+4 选项译文`);
      assert.deepEqual(api.listMissingQuizItems(paperId, unit.unit_id, unit.questions, stems), [], `${tag}: 不应有需联网翻译的题目项`);
      for (const v of [...Object.values(map), ...Object.values(qmap)]) assert.ok(typeof v === 'string' && v && v !== 'undefined');
      sentenceTotal += unit.transcript.length;
      questionTotal += unit.questions.length;
    }
    assert.ok(sentenceTotal >= 9000 && questionTotal >= 1000);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0, '静态直出路径严禁发起 fetch');
});

test('test_real_data_results_are_synchronous_not_thenable', () => {
  const api = loadApi();
  const { paperId, unit } = allUnits(readPapers())[0];
  const results = [
    api.buildStaticTranscriptMap(unit.unit_id, unit.transcript),
    api.buildStaticQuizMap(paperId, unit.unit_id, unit.questions),
    api.listMissingTranscriptItems(unit.unit_id, unit.transcript),
    api.listMissingQuizItems(paperId, unit.unit_id, unit.questions),
    api.staticSentenceZh(unit.transcript[0]),
    api.staticStemZh(unit.questions[0]),
    api.staticOptionZh(unit.questions[0], 'A')
  ];
  for (const r of results) assert.ok(!r || typeof r.then !== 'function', '必须同步返回，不得是 Promise');
  assert.equal(api.staticSentenceZh(unit.transcript[0]), unit.transcript[0].translation_zh.trim());
  assert.equal(api.staticStemZh(unit.questions[0]), unit.questions[0].stem_zh.trim());
  assert.equal(api.staticOptionZh(unit.questions[0], 'A'), unit.questions[0].options_zh.A.trim());
});

test('test_module_is_open_core_pure', () => {
  const src = fs.readFileSync(path.join(root, MODULE_REL), 'utf8');
  const imports = [...src.matchAll(/^\s*(?:import|export)\s[^;\n]*?from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
  for (const spec of imports) assert.ok(/^\.\.?\/types\//.test(spec), `仅允许类型导入，发现 ${spec}`);
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|localStorage|indexedDB|await\s|async\s/.test(src), '模块必须纯同步，无网络/存储/异步');
  assert.ok(!/cpa|deepseek|openai|apiKey/i.test(src), '核心模块不得出现商业 API 耦合');
});

// ───────────── 新行为：Vue 工作区接线 ─────────────

test('test_workspace_imports_static_module', () => {
  const src = readVue();
  assert.ok(/from\s+['"][^'"]*services\/listeningStaticTranslations['"]/.test(src), 'ListeningWorkspace.vue 应从 listeningStaticTranslations 导入');
  for (const fn of ['buildStaticTranscriptMap', 'buildStaticQuizMap', 'listMissingTranscriptItems', 'listMissingQuizItems']) {
    assert.ok(src.includes(fn), `ListeningWorkspace.vue 应使用 ${fn}`);
  }
});

test('test_workspace_has_no_loading_placeholders', () => {
  const src = readVue();
  assert.ok(!src.includes('获取译文中'), '原文行不得再出现“获取译文中…”占位');
  assert.ok(!src.includes('译文解析中'), '题目选项不得再出现“译文解析中”占位');
  assert.ok(!/transcript-translation-pending/.test(src), '不得保留转写译文 pending 占位元素');
});
