// Exercise the published single-file build and every reading record.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const base = process.env.CET6_BASE || 'http://127.0.0.1:8080';
const names = ['cet6-app.html', 'cet6-master-workspace.html', 'cet6-master-demo.html'];
const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_papers_bundle.json')));
const ab = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_sections_ab_bundle.json')));
const canonical = t => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');

(async () => {
  const expectedHash = hash(fs.readFileSync(path.join(root, 'dist/index.html')));
  const published = [];
  for (const name of names) {
    const response = await fetch(`${base}/files/${name}`);
    assert.equal(response.status, 200);
    const sha256 = hash(Buffer.from(await response.arrayBuffer()));
    assert.equal(sha256, expectedHash);
    published.push({ name, status: response.status, sha256 });
  }
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.route('**/v1/chat/completions', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: '验收测试参考译文。' } }] })
    }));
    await page.goto(`${base}/files/${names[0]}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.paper-card').first().waitFor();
    assert.equal(await page.locator('.paper-card').count(), 63);
    assert.match(await page.locator('.total-badge').textContent(), /63/);
    const cards = await page.locator('.paper-card').evaluateAll(nodes => nodes.map(node => ({
      session: node.querySelector('.session-tag').textContent.trim(),
      set: Number(node.querySelector('.set-tag').textContent.match(/\d+/)[0])
    })));
    const years = {};
    for (const card of cards) years[card.session.slice(0, 4)] = (years[card.session.slice(0, 4)] || 0) + 1;
    assert.deepEqual(years, Object.fromEntries(Array.from({ length: 11 }, (_, i) => [String(2016 + i), i === 10 ? 3 : 6])));
    // Confirm the repaired volumes can be opened through the library controls.
    const uiPapers = ['cet6_2026-06_01', 'cet6_2020-12_02', 'cet6_2020-12_03', 'cet6_2022-06_03'];
    for (const id of uiPapers) {
      const card = page.locator('.paper-card').filter({ hasText: id.slice(5, 12) }).filter({ hasText: new RegExp(`第\\s*${Number(id.slice(-2))}\\s*套`) });
      assert.equal(await card.count(), 1);
      await card.locator('.reading-btn').click();
      await page.locator('.mode-pill').filter({ hasText: '仔细 (C)' }).click();
      await page.locator('.jump-pill').last().click();
      assert.match(await page.locator('.question-number').textContent(), /55/);
      assert.equal(await page.locator('.option-item').count(), 4);
      await page.locator('.nav-left').click();
      await page.locator('.paper-card').first().waitFor();
    }
    await page.locator('.paper-card').first().locator('.reading-btn').click();
    const results = [];
    for (const id of Object.keys(bundle)) {
      const state = await page.evaluate(async id => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
        await store.loadPaperById(id);
        store.selectedSentenceId = null;
        return {
          id: store.currentPaper.paper_id,
          questions: store.allQuestions.map(q => ({ number: q.number, stem: q.stem, options: q.options.map(o => o.text), answer: q.answer_option_id.split('_').at(-1).toUpperCase() })),
          paragraphs: store.currentPaper.units.map(u => u.paragraphs.map(p => p.sentences.map(s => s.text).join(' '))),
          a: JSON.parse(JSON.stringify(store.currentSectionA)),
          b: JSON.parse(JSON.stringify(store.currentSectionB))
        };
      }, id);
      assert.equal(state.id, id);
      assert.deepEqual(state.a, ab[id].sectionA);
      assert.deepEqual(state.b, ab[id].sectionB);
      assert.deepEqual(state.questions.map(q => q.number), Array.from({ length: 10 }, (_, i) => 46 + i));
      const expectedQuestions = bundle[id].passages.flatMap(p => p.questions);
      for (const [i, q] of state.questions.entries()) {
        assert.equal(q.options.length, 4);
        assert.ok(q.options.every(t => t.trim().length));
        assert.equal(q.answer, expectedQuestions[i].answer, `${id} answer ${q.number}`);
        assert.equal(canonical(q.stem), canonical(expectedQuestions[i].stem), `${id} stem ${q.number}`);
        assert.deepEqual(q.options.map(canonical), ['A','B','C','D'].map(label => canonical(expectedQuestions[i].options[label])), `${id} options ${q.number}`);
      }
      for (const [i, paragraphs] of state.paragraphs.entries()) {
        assert.equal(paragraphs.length, bundle[id].passages[i].paragraphs.length, `${id} passage ${i + 1} boundaries`);
        assert.equal(canonical(paragraphs.join(' ')), canonical(bundle[id].passages[i].text), `${id} passage ${i + 1} text`);
      }
      await page.locator('.mode-pill').filter({ hasText: '选词 (A)' }).click();
      assert.equal(await page.locator('.blank-pill').count(), 10, `${id} A blanks`);
      assert.equal(await page.locator('.word-pill-btn').count(), 15, `${id} A bank`);
      await page.locator('.mode-pill').filter({ hasText: '长篇 (B)' }).click();
      assert.equal(await page.locator('.question-item-card').count(), 10, `${id} B questions`);
      await page.locator('.mode-pill').filter({ hasText: '仔细 (C)' }).click();
      assert.equal(await page.locator('.jump-pill').count(), 10);
      results.push({ id, a: 10, b: 10, c: 10, paragraphs: state.paragraphs.map(p => p.length) });
    }
    // Mobile navigation uses the same repaired data and renders all controls.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      await store.loadPaperById('cet6_2026-06_01');
      store.readingSectionMode = 'sectionC';
    });
    assert.equal(await page.locator('.jump-pill').count(), 10);
    assert.equal(await page.locator('.option-item').count(), 4);
    await page.screenshot({ path: path.join(root, 'verification/github-ground-truth-mobile.png'), animations: 'disabled' });
    assert.deepEqual(pageErrors, []);
    const report = { published, papers: results.length, uiPapers, sectionChecks: results.length * 3, mobileVerified: true, pageErrors, results };
    fs.writeFileSync(path.join(root, 'verification/github-ground-truth-published.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ ...report, results: undefined }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
