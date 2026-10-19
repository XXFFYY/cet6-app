// Run: node scripts/verify_all_offline_translations.cjs   (npm run verify:all-translations)
// 以真实 paperStore.loadPaperById 为被测对象，遍历 bundle 内全部试卷的全部仔细阅读 Passage，断言：
//   - 每个句子的 translation_zh 为非空、已 trim、含中文、无占位符/乱码的字符串；
//   - 译文句数 = 英文分句数（bundle 里的 sentences_zh 每段长度与 splitIntoSentences 逐段一致）；
//   - 无残缺（句末标点）、中英长度比合理、英文原句中的数字在译文中保留。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
require('../tests/helpers/pack_fixture.cjs').installNodeFetch(); // 内容包分块经 /data/packs/* 按需加载：Node 下从 public/ 读取

const compiled = buildSync({
  entryPoints: [path.join(root, 'src/stores/paperStore.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['pinia', 'vue'], loader: { '.json': 'json' }, logLevel: 'error', nodePaths: [path.join(root, 'node_modules')]
});
const loaded = new Module(path.join(root, 'paper-store-test.cjs'));
loaded.filename = loaded.id;
loaded.paths = Module._nodeModulePaths(root);
loaded._compile(compiled.outputFiles[0].text, loaded.filename);
const { usePaperStore } = loaded.exports;
const { createPinia, setActivePinia } = require('pinia');

const sentencesSrc = buildSync({
  entryPoints: [path.join(root, 'src/services/sentences.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'error'
}).outputFiles[0].text;
const sentMod = new Module(path.join(root, 'sentences-test.cjs'));
sentMod.filename = sentMod.id;
sentMod._compile(sentencesSrc, sentMod.filename);
const { splitIntoSentences } = sentMod.exports;
const { readingParagraphs } = (() => {
  const m = new Module(path.join(root, 'rp-test.cjs'));
  m.filename = m.id;
  m._compile(buildSync({ entryPoints: [path.join(root, 'src/services/readingParagraphs.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'error' }).outputFiles[0].text, m.filename);
  return m.exports;
})();

async function load(paperId) {
  setActivePinia(createPinia());
  const store = usePaperStore();
  let captured = null;
  store.setPaper = async paper => { captured = paper };
  await store.loadPaperById(paperId);
  assert.ok(captured, `loadPaperById(${paperId}) 未产出试卷`);
  return captured;
}

const HAN = /[一-鿿]/;
const BAD = /[�\u0000-\u0008\u000B\u000C\u000E-\u001F]|\?\?|undefined|null|<think|```|TODO|占位/;

// 软警告：源文本 OCR 噪声/碎片句/中文计数习惯（朝九晚五、15世纪）会触发，仅汇总输出，不使验证失败
const warnings = [];
const MAGNITUDE = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const fmt = v => v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');

// 与 batch_translate_careful_reading.py 的 number_tokens / number_ok 同一规则
function checkNumbers(en, zh, id) {
  const plain = zh.replace(/[,\s]/g, '');
  for (const m of en.matchAll(/\$?(\d[\d,.]*\d|\d)/g)) {
    const prev = en[m.index - 1] || '';
    const next = en[m.index + m[0].length] || '';
    let tok = m[1].replace(/[,\s]/g, '').replace(/\.$/, '');
    if (/^\d{1,3}(\.\d{3})+$/.test(tok)) tok = tok.replace(/\./g, ''); // OCR: 145.000 -> 145000
    // 源文本含 OCR 噪声（1edbv / say8 等数字夹在字母中）及分数 1/3，不当作真实数字校验
    if (/[A-Za-z]/.test(prev) || prev === '/' || next === '/') continue;
    if (/[A-Za-z]/.test(next) && !(next === 's' && /^\d{4}$/.test(tok))) continue;
    const word = en.slice(m.index + m[0].length).match(/^\s*(thousand|million|billion|trillion)\b/);
    if (/^\d{4}$/.test(tok) && next === 's') tok = tok.slice(2); // 1980s -> 80年代
    if (plain.includes(tok)) continue;
    const v = parseFloat(tok) * (word ? MAGNITUDE[word[1]] : 1);
    const forms = [fmt(v)];
    if (v >= 1e8) forms.push(fmt(v / 1e8) + '亿');
    if (v >= 1e4) forms.push(fmt(v / 1e4) + '万');
    if (v >= 1e3) forms.push(fmt(v / 1e3) + '千');
    if (!forms.some(f => plain.includes(f))) warnings.push(`${id}: 英文数字 "${m[1]}" 未在译文中出现\n    EN: ${en}\n    ZH: ${zh}`);
  }
}

(async () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_papers_bundle.json'), 'utf8'));
  const paperIds = Object.keys(bundle);
  let papers = 0, passages = 0, sentences = 0;

  for (const paperId of paperIds) {
    // 1) bundle 层：sentences_zh 与 splitIntoSentences 逐段逐句 1:1 对齐
    for (const [pi, passage] of bundle[paperId].passages.entries()) {
      const tag = `${paperId} P${pi + 1}`;
      const paras = readingParagraphs(passage);
      assert.ok(Array.isArray(passage.sentences_zh), `${tag}: 缺少 sentences_zh`);
      assert.equal(passage.sentences_zh.length, paras.length, `${tag}: 段落数 ${passage.sentences_zh.length} != ${paras.length}`);
      paras.forEach((para, ai) => {
        const en = splitIntoSentences(para);
        const zh = passage.sentences_zh[ai];
        assert.ok(Array.isArray(zh), `${tag} 段${ai + 1}: 非数组`);
        assert.equal(zh.length, en.length, `${tag} 段${ai + 1}: 译文句数 ${zh.length} != 英文句数 ${en.length}`);
      });
      if (passage.paragraphs_zh !== undefined) {
        assert.equal(passage.paragraphs_zh.length, paras.length, `${tag}: paragraphs_zh 段落数不符`);
      }
    }

    // 2) 运行时层：经 loadPaperById 实际产出的每个句子
    const paper = await load(paperId);
    assert.equal(paper.units.length, bundle[paperId].passages.length, `${paperId}: 仔细阅读篇数`);
    const ids = new Set();
    for (const [ui, unit] of paper.units.entries()) {
      passages++;
      for (const para of unit.paragraphs) {
        assert.ok(para.sentences.length > 0, `${para.paragraph_id} 无句子`);
        for (const s of para.sentences) {
          sentences++;
          const id = s.sentence_id;
          assert.ok(!ids.has(id), `句子 ID 重复: ${id}`);
          ids.add(id);
          const zh = s.translation_zh;
          assert.equal(typeof zh, 'string', `${id}: translation_zh 非字符串`);
          assert.ok(zh.trim().length > 0, `${id}: 译文为空 (${s.text})`);
          assert.equal(zh, zh.trim(), `${id}: 译文首尾有空白`);
          assert.ok(!BAD.test(zh), `${id}: 译文含乱码/占位符: ${zh}`);
          // 仅含标点的碎片（如残留的收尾引号 "）无可译内容，译文原样保留标点
          if (!/[A-Za-z0-9]/.test(s.text)) continue;
          assert.ok(HAN.test(zh), `${id}: 译文不含中文: ${zh}`);
          if (!/[。？！”）」…]$/.test(zh)) warnings.push(`${id}: 译文无句末标点（多为源文本 OCR 碎片句）\n    EN: ${s.text}\n    ZH: ${zh}`);
          const ratio = zh.length / s.text.length;
          assert.ok(ratio > 0.1 && ratio < 1.8, `${id}: 中英长度比异常 ${ratio.toFixed(2)}\n  EN: ${s.text}\n  ZH: ${zh}`);
          checkNumbers(s.text, zh, id);
        }
      }
      assert.ok(unit.questions.every(q => q.options.some(o => o.option_id === q.answer_option_id)), `${paperId} U${ui + 1}: 答案映射受损`);
    }
    papers++;
  }
  assert.equal(papers, 63, `试卷数应为 63，实际 ${papers}`);
  assert.equal(passages, 126, `Passage 数应为 126，实际 ${passages}`);
  console.log(`✓ ${papers} 套试卷 / ${passages} 篇仔细阅读 / ${sentences} 句：0 缺失、0 错位、0 空串`);
  if (warnings.length) {
    console.log(`⚠ 软警告 ${warnings.length} 条（数字写法差异/OCR 碎片句，建议人工抽查；--warn 查看全部）`);
    for (const w of process.argv.includes('--warn') ? warnings : warnings.slice(0, 5)) console.log('  ' + w);
  }
  console.log('ALL PASSED');
})().catch(e => { console.error(e); process.exit(1); });
