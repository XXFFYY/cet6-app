const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_listening_bundle.json'), 'utf8'));
const ckptPath = path.join(root, 'scripts/cache/listening_batch2_checkpoint.json');
const LABELS = ['A', 'B', 'C', 'D'];
const HAN = /[一-鿿]/;
const LATIN = /[A-Za-z]/;
const SID_LEAK = /(?<![A-Za-z])S\d{1,3}(?!\d)/;
const zh = v => typeof v === 'string' && HAN.test(v) && !SID_LEAK.test(v);

// 复用线上同一份校验：每条 Section C 静态解析都必须被 staticListeningExplanation 原样采用，否则前端会回退到在线 AI。
const code = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export {staticListeningExplanation} from './src/services/aiExplanation';" },
  bundle: true, write: false, platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' }
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', 'localStorage', 'window', 'navigator', code)(loaded, loaded.exports, { getItem: () => null, setItem() {} }, {}, {});
const { staticListeningExplanation } = loaded.exports;

const papers = Object.entries(bundle);
const units = [];
for (const [pid, paper] of papers) {
  const sections = paper.sections.filter(s => s.section_id === 'section_c');
  assert.equal(sections.length, 1, `${pid}: 恰好一个 section_c`);
  assert.equal(sections[0].units.length, 3, `${pid}: Section C 应有 3 篇讲座`);
  for (const unit of sections[0].units) units.push([pid, unit]);
}
assert.equal(units.length, papers.length * 3);

let sentences = 0, questions = 0;
for (const [pid, unit] of units) {
  const tag = `${pid}#${unit.unit_id}`;
  assert.ok(unit.transcript.length > 0, `${tag}: 缺少 transcript`);
  assert.equal(new Set(unit.transcript.map(s => s.sentence_id)).size, unit.transcript.length, `${tag}: sentence_id 重复`);
  const byId = new Map(unit.transcript.map(s => [s.sentence_id, s]));
  for (const s of unit.transcript) {
    sentences++;
    assert.ok(typeof s.translation_zh === 'string' && s.translation_zh.trim(), `${tag} S${s.sentence_id}: translation_zh 为空`);
    if (LATIN.test(s.text)) assert.ok(zh(s.translation_zh), `${tag} S${s.sentence_id}: 译文无中文或含内部编号`);
  }
  assert.ok(unit.questions.length >= 2 && unit.questions.length <= 4, `${tag}: 题数异常`);
  for (const q of unit.questions) {
    questions++;
    const qt = `${tag} Q${q.number}`;
    assert.deepEqual(Object.keys(q.options_zh || {}).sort(), LABELS, `${qt}: options_zh 键应为 A-D`);
    for (const k of LABELS) assert.ok(LATIN.test(q.options[k]) ? zh(q.options_zh[k]) : q.options_zh[k].trim(), `${qt}: options_zh.${k} 无效`);
    if (q.stem_zh !== undefined) assert.ok(zh(q.stem_zh), `${qt}: stem_zh 无中文`);
    const ex = q.explanation;
    assert.ok(ex && typeof ex === 'object', `${qt}: 缺少 explanation`);
    assert.equal(byId.get(ex.clue_sentence_id)?.text, ex.clue_sentence, `${qt}: 题眼句应逐字取自本单元分句`);
    assert.ok(!/^\s*Questions?\s+\d+/i.test(ex.clue_sentence), `${qt}: 题眼句不能是提问播报句`);
    assert.ok(zh(ex.clue_sentence_zh) && zh(ex.why_correct), `${qt}: 题眼译文/正确项解析无效`);
    const wrongKeys = LABELS.filter(k => k !== q.official_answer);
    assert.deepEqual(Object.keys(ex.why_wrong).sort(), wrongKeys, `${qt}: why_wrong 键应恰为干扰项`);
    for (const k of wrongKeys) assert.ok(zh(ex.why_wrong[k]), `${qt}: why_wrong.${k} 无效`);
    const hit = staticListeningExplanation(ex, {
      paperId: pid, questionNumber: q.number, audioStem: q.audio_stem || '',
      options: LABELS.map(label => ({ label, text: q.options[label] })),
      correctLabel: q.official_answer, transcript: unit.transcript
    });
    assert.deepEqual(hit, ex, `${qt}: 前端未原样采用静态解析`);
  }
}

// Section A/B 不应被本批回填改动结构：仍保持第一批的覆盖。
for (const [pid, paper] of papers) {
  for (const section of paper.sections.filter(s => s.section_id !== 'section_c')) {
    for (const unit of section.units) assert.ok(unit.transcript.every(s => typeof s.translation_zh === 'string'), `${pid}#${unit.unit_id}: A/B 译文被破坏`);
  }
}

// checkpoint 与 bundle 一致：每个 Section C 单元都有条目，且译文逐句相同。
assert.ok(fs.existsSync(ckptPath), '缺少 listening_batch2_checkpoint.json');
const ckpt = JSON.parse(fs.readFileSync(ckptPath, 'utf8'));
assert.equal(Object.keys(ckpt).length, units.length, 'checkpoint 条目数应等于 Section C 单元数');
for (const [pid, unit] of units) {
  const e = ckpt[`${pid}#${unit.unit_id}`];
  assert.ok(e && /^[0-9a-f]{16}$/.test(e.digest), `${pid}#${unit.unit_id}: checkpoint 缺失`);
  for (const s of unit.transcript) assert.equal(e.translations[String(s.sentence_id)], s.translation_zh, `${pid}#${unit.unit_id} S${s.sentence_id}: 与 checkpoint 不一致`);
}

console.log(`listening batch2 static data OK (${units.length} units, ${sentences} sentences, ${questions} questions)`);
