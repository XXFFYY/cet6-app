// Run: node scripts/verify_offline_translation_sample.cjs
// 以真实 paperStore.loadPaperById 为被测对象（esbuild 打包后在 Node 中执行），
// 断言 cet6_2026-06_01 两篇仔细阅读的所有句子都带有完整的静态 translation_zh，且旧数据行为不变。
const assert = require('node:assert/strict');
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
const BAD = /[�\u0000-\u0008\u000B\u000C\u000E-\u001F]|\?\?|undefined|null/;
// 缩写（U. S. / U. K. / Mr. 等）不得把句子切成碎片：句子须以句末标点收尾、首字符不是小写、足够长
const isFragment = en => en.length < 5 || !/[.?!]["”]?$/.test(en) || /^[a-z]/.test(en) || /(^|\s)[A-Z]\.$/.test(en);
const ABBR_TAIL = /(?:^|\s)(?:[A-Z]|Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|e\.g|i\.e|al)\.$/;

function checkNumbers(en, zh, id) {
  const stripped = en.replace(/\$[\d,.]+\s*\w*/g, '');
  for (const m of stripped.matchAll(/\d[\d,.]*\d|\d/g)) {
    let tok = m[0].replace(/,/g, '').replace(/\.$/, '');
    const next = stripped[m.index + m[0].length];
    if (/^\d{4}$/.test(tok) && next === 's') tok = tok.slice(2); // 1980s -> 80年代
    assert.ok(zh.includes(tok), `${id}: 英文数字 "${m[0]}" 未在译文中出现\n  EN: ${en}\n  ZH: ${zh}`);
  }
}

(async () => {
  const paper = await load('cet6_2026-06_01');
  assert.equal(paper.units.length, 2, '应有两篇仔细阅读');
  const expectParas = [5, 9];
  const expectSentCounts = [[3, 5, 3, 7, 3], [2, 1, 2, 3, 3, 4, 2, 2, 1]];
  let total = 0;

  paper.units.forEach((unit, ui) => {
    assert.equal(unit.paragraphs.length, expectParas[ui], `Passage ${ui + 1} 段落数`);
    assert.equal(unit.questions.length, 5, `Passage ${ui + 1} 题目数`);
    const ids = new Set();
    for (const para of unit.paragraphs) {
      assert.ok(para.sentences.length > 0, `${para.paragraph_id} 无句子`);
      for (const s of para.sentences) {
        total++;
        assert.ok(!ids.has(s.sentence_id), `句子 ID 重复: ${s.sentence_id}`);
        ids.add(s.sentence_id);
        const zh = s.translation_zh;
        assert.equal(typeof zh, 'string', `${s.sentence_id}: translation_zh 非字符串`);
        assert.ok(zh.trim().length > 0, `${s.sentence_id}: 译文为空 (${s.text})`);
        assert.equal(zh, zh.trim(), `${s.sentence_id}: 译文首尾有空白`);
        assert.ok(HAN.test(zh), `${s.sentence_id}: 译文不含中文`);
        assert.ok(!BAD.test(zh), `${s.sentence_id}: 译文含乱码/占位符: ${zh}`);
        assert.ok(!/[A-Za-z]{4,}/.test(zh.replace(/G-20/g, '')), `${s.sentence_id}: 译文残留英文: ${zh}`);
        assert.ok(!isFragment(s.text), `${s.sentence_id}: 疑似分句碎片: ${JSON.stringify(s.text)}`);
        assert.ok(!ABBR_TAIL.test(s.text), `${s.sentence_id}: 句子以缩写结尾，疑似在缩写处误断: ${JSON.stringify(s.text)}`);
        // 完整句：以句末标点收尾（无截断）、长度比合理、数字对应
        assert.ok(/[。？！”）]$/.test(zh), `${s.sentence_id}: 译文疑似截断（无句末标点）: ${zh}`);
        const ratio = zh.length / s.text.length;
        assert.ok(ratio > 0.15 && ratio < 1.6, `${s.sentence_id}: 中英长度比异常 ${ratio.toFixed(2)}\n  EN: ${s.text}\n  ZH: ${zh}`);
        checkNumbers(s.text, zh, s.sentence_id);
      }
    }
  });
  assert.equal(total, 41, `句子总数应为 41（Passage 1: 23, Passage 2: 18），实际 ${total}`);
  assert.deepEqual(paper.units.map(u => u.paragraphs.map(p => p.sentences.length)), expectSentCounts, '各段句数');
  console.log(`✓ cet6_2026-06_01: ${total} 句全部具备静态译文，且无缩写分句碎片`);

  // 命名实体抽查
  const flat = paper.units.flatMap(u => u.paragraphs.flatMap(p => p.sentences));
  const find = re => flat.find(s => re.test(s.text)).translation_zh;
  assert.match(find(/^While younger children/), /13岁/);
  assert.match(find(/Matt Hancock/), /汉考克/);
  assert.match(find(/37%/), /37%.*9690亿美元/);
  assert.match(find(/Bahamas/), /巴哈马.*开曼群岛/);
  // U. S. / U. K. 相关整句必须以整句形式存在且译文通顺
  assert.match(find(/^The main reasons for the large increase/), /^这一大幅增长.*避税产业.*美国.*政策/);
  assert.match(find(/^U\. S\. multinational corporations alone/), /^仅美国跨国公司.*英国和德国。$/);
  assert.match(find(/EU, U\. K\., Japan/), /欧盟、英国、日本、印度尼西亚/);
  assert.match(find(/^The U\. S\. has notably/), /^值得注意的是，美国尚未能通过这项立法。$/);
  assert.match(find(/\$250 billion/), /2500亿美元/);
  assert.ok(!flat.some(s => /^(U\.|S\.|K\.)$/.test(s.text)), '不应存在单字母缩写碎片句');
  console.log('✓ 关键数字与专名抽查通过');

  // 兼容性：其他试卷已全量注水（见 verify_all_offline_translations.cjs），此处只确认结构未受损
  for (const id of ['cet6_2016-06_01', 'cet6_2026-06_02']) {
    const old = await load(id);
    const sents = old.units.flatMap(u => u.paragraphs.flatMap(p => p.sentences));
    assert.ok(sents.length > 0, `${id} 无句子`);
    assert.ok(old.units.every(u => u.questions.length > 0 && u.questions.every(q => q.options.length === 4 && q.answer_option_id)), `${id}: 题目结构受损`);
  }
  console.log('✓ 其他试卷题目结构完整');

  // 判分相关字段不受影响：答案 ID 指向存在的选项
  for (const q of paper.units.flatMap(u => u.questions)) {
    assert.ok(q.options.some(o => o.option_id === q.answer_option_id), `Q${q.number}: 答案选项缺失`);
  }
  console.log('✓ 题目答案映射完整');
  console.log('ALL PASSED');
})().catch(e => { console.error(e); process.exit(1); });
