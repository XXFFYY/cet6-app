// npm run build && PLAYWRIGHT_MODULE=/path/to/playwright npm run verify:p0
// CET6_URL can point at the deployed single-file artifact.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { build } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/library_manifest.json')));
const expectedTotal = manifest.length;
const expectedAudio = manifest.filter(paper => paper.has_audio).length;
const checks = [];
const issues = [];
const check = name => checks.push(name);
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;

(async () => {
  let server, browser;
  try {
    const fixture = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `import * as storage from './src/services/storage'; window.p0Storage = storage;` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    const deployedPath = '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html';
    assert.ok(html.equals(fs.readFileSync(deployedPath)), 'Deployment must match dist/index.html byte for byte');
    assert.ok(!/<script\b[^>]*\bsrc=/.test(html.toString()), 'Build must contain inline JavaScript');
    assert.ok(!/<link\b[^>]*rel="stylesheet"/.test(html.toString()), 'Build must contain inline CSS');
    server = http.createServer((req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const file = pathname === '/files/cet6-app.html' ? deployedPath : path.resolve(root, 'dist', '.' + pathname);
      if (!(file === deployedPath || file.startsWith(path.join(root, 'dist') + '/')) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.mp3': 'audio/mpeg' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = process.env.CET6_URL || `http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 850 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      page.on('pageerror', error => issues.push({ viewport, type: 'pageerror', text: error.message }));
      page.on('console', message => {
        if (['error', 'warning'].includes(message.type())) issues.push({ viewport, type: message.type(), text: message.text() });
      });
      // A/B background translation is external to P0; return deterministic translations.
      await page.route('**/api/cpa/v1/chat/completions', async route => {
        const text = route.request().postDataJSON().messages.at(-1).content;
        const content = text.startsWith('[ITEM_')
          ? [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match => `[ITEM_${match[1]}] 验证用译文。`).join('\n') : '验证用译文。';
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const storeCall = body => page.evaluate(`(async () => { const s = ${storeExpression}; ${body} })()`);
      const ready = async () => {
        await page.locator('#splash-screen').waitFor({ state: 'detached' });
        await page.waitForFunction(`!!(${storeExpression}).sessionReady`);
        await page.addScriptTag({ content: fixture.outputFiles[0].text });
      };
      const reload = async () => { await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); };
      const expectVocab = async count => {
        await page.waitForFunction(count => [...document.querySelectorAll('.dashboard-view .mod-badge')].some(element => element.textContent.trim() === `${count} 词已存`), count);
        const actual = await page.evaluate(async () => (await window.p0Storage.getVocabularyList()).length);
        assert.equal(actual, count);
      };
      const home = async () => { await page.locator('.brand-group').click(); await page.locator('.dashboard-view').waitFor(); await page.waitForFunction(() => !document.querySelector('.continue-action-btn')?.disabled); };
      const reset = async () => {
        await page.evaluate(async () => {
          const db = await window.p0Storage.getDB();
          await db.clear('attempts');
          localStorage.clear();
        });
        await reload();
      };
      const expectSummary = async text => {
        await page.waitForFunction(text => document.querySelector('.continue-meta')?.textContent.includes(text), text);
        assert.match(await page.locator('.continue-action-btn').innerText(), /继续练习/);
      };

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await ready();
      assert.equal(expectedTotal, 63);
      assert.equal(expectedAudio, 41);
      assert.match(await page.locator('.indicator-text').innerText(), /63 套/);
      assert.equal(await page.locator('.dashboard-view .mod-badge.count').innerText(), '63 套');
      assert.match(await page.locator('.continue-tag').innerText(), /开启首套真题冲刺/);
      assert.match(await page.locator('.continue-action-btn').innerText(), /开始练习/);
      assert.ok(!(await page.locator('.continue-card').innerText()).includes('已答'));
      await expectVocab(0);
      check(`${viewport.width}px: fresh user has an explicit first-practice card and real zero vocabulary`);
      await page.locator('.continue-action-btn').click();
      assert.equal(await storeCall('return s.activeNav'), 'reading');
      await home();
      assert.match(await page.locator('.continue-tag').innerText(), /开启首套真题冲刺/);
      await reload();
      assert.match(await page.locator('.continue-tag').innerText(), /开启首套真题冲刺/);
      check(`${viewport.width}px: opening/preloading a paper and saved session alone do not fabricate progress`);

      await page.locator('.bottom-tab-bar').getByRole('button', { name: /真题/ }).click();
      assert.equal((await page.locator('.global-nav .paper-session-tag').innerText()).trim(), '63 套真题');
      assert.match(await page.locator('.library-view .total-badge').innerText(), /63 套真题/);
      assert.match(await page.locator('.library-header .header-desc').innerText(), /含官方原声听力（41套）.*纯阅读真题卷（22套）/);
      assert.equal(await page.locator('.paper-card').count(), expectedTotal);
      assert.equal(await page.locator('.paper-card .badge').filter({ hasText: '纯阅读真题卷' }).count(), expectedTotal - expectedAudio);
      assert.ok(!(await page.locator('body').innerText()).includes('59 套'));
      await page.locator('.audio-filter-pill').click();
      assert.equal(await page.locator('.paper-card').count(), expectedAudio);
      await page.locator('.search-input').fill('2023');
      await page.locator('.year-pill').filter({ hasText: /^2023$/ }).click();
      assert.equal(await page.locator('.paper-card').count(), manifest.filter(paper => paper.has_audio && paper.exam_session.startsWith('2023')).length);
      check(`${viewport.width}px: top bar, dashboard and library use 63; resource labels and combined filtering use 41/22`);
      await home();

      await page.evaluate(() => localStorage.setItem('cet6_user_vocab', JSON.stringify(Array.from({ length: 59 }, () => ({ word: 'stale' })))));
      await reload();
      await expectVocab(0);
      await page.evaluate(async () => {
        for (const word of ['consistent', 'progress']) await window.p0Storage.saveWordToNotebook({ word, sentence_context: 'P0 vocabulary fixture.', sense_zh: '测试释义' });
      });
      await expectVocab(2);
      await page.evaluate(async () => window.p0Storage.removeWordFromNotebook('progress'));
      await expectVocab(1);
      // Bypass service notifications to simulate writes from another tab, then activate the page.
      for (const event of ['focus', 'visibilitychange']) {
        await page.evaluate(async event => {
          const db = await window.p0Storage.getDB();
          await db.put('vocabulary', { word: event, lemma: event, sentence_context: '', sense_zh: '测试', added_at: Date.now(), review_count: 0 });
          (event === 'focus' ? window : document).dispatchEvent(new Event(event));
        }, event);
        await expectVocab(event === 'focus' ? 2 : 3);
      }
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /生词/ }).click();
      await page.waitForFunction(() => document.querySelector('.vocab-container .total-badge')?.textContent.trim() === '3 词');
      await page.getByRole('button', { name: '删除 focus', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.vocab-container .total-badge')?.textContent.trim() === '2 词');
      await home();
      await expectVocab(2);
      await page.evaluate(async () => window.p0Storage.clearAllVocabulary());
      await expectVocab(0);
      check(`${viewport.width}px: stale LocalStorage is ignored; add/delete/clear, focus, visibility and notebook navigation match IndexedDB`);

      await storeCall('await s.selectAnswer(s.allQuestions[0], s.allQuestions[0].answer_option_id);');
      await expectSummary('仔细阅读 C（两篇）：已答 1/10 题 · 已答题正确率 100%');
      await storeCall("s.setReadingSectionMode('sectionA');");
      await expectSummary('仔细阅读 C（两篇）：已答 1/10');
      await page.locator('.continue-action-btn').click();
      assert.equal(await storeCall('return s.readingSectionMode'), 'sectionC');
      await home();
      await reload();
      await expectSummary('仔细阅读 C（两篇）：已答 1/10');
      check(`${viewport.width}px: C progress survives reload and an unanswered section cannot replace the real resume target`);

      for (const [mode, summary] of [['sectionA', '选词填空 A：已填 1/10 空'], ['sectionB', '长篇匹配 B：已答 1/10 题']]) {
        await reset();
        await storeCall(mode === 'sectionA'
          ? "s.setReadingSectionMode('sectionA'); s.fillBlank(s.currentSectionA.blanks[0].id, 'A'); await s.persistSectionAB();"
          : "s.setReadingSectionMode('sectionB'); s.selectSectionBAnswer(s.currentSectionB.questions[0].id, 'A'); await s.persistSectionAB();");
        await expectSummary(summary);
        await reload();
        await expectSummary(summary);
        await page.locator('.continue-action-btn').click();
        assert.equal(await storeCall('return s.readingSectionMode'), mode);
        await home();
      }
      check(`${viewport.width}px: A and B use the correct 10-space/10-question denominators and resume after reload`);

      await reset();
      const otherPaper = manifest.find(paper => paper.paper_id !== 'cet6_2023-12_01').paper_id;
      await storeCall(`await s.loadPaperById(${JSON.stringify(otherPaper)}); await s.selectAnswer(s.allQuestions[0], s.allQuestions[0].answer_option_id);`);
      await expectSummary('已答 1/10');
      const paperTitle = await storeCall('return s.currentPaper.meta.title');
      await page.evaluate(() => localStorage.clear());
      await reload();
      await expectSummary('仔细阅读 C（两篇）：已答 1/10');
      assert.equal((await page.locator('.continue-title').innerText()).trim(), paperTitle);
      assert.equal(await storeCall('return s.currentPaper.paper_id'), otherPaper);
      await storeCall("s.pushNav('reading'); await s.loadPaperById('cet6_2023-12_01');");
      assert.equal(await storeCall('return s.answeredCount'), 0, 'Loading another paper must immediately discard previous answers');
      await home();
      await expectSummary('仔细阅读 C（两篇）：已答 1/10');
      assert.equal(await storeCall('return s.currentPaper.paper_id'), otherPaper, 'Returning from an unanswered paper must retain real history');
      await reload();
      assert.equal(await storeCall('return s.currentPaper.paper_id'), otherPaper, 'An empty cached paper must not hide real history');
      check(`${viewport.width}px: non-default paper history restores without a session; changing paper clears stale answers`);

      await reset();
      await page.evaluate(async () => {
        const db = await window.p0Storage.getDB();
        await db.put('attempts', { attempt_id: 'ab_cet6_2023-12_01', paper_id: 'cet6_2023-12_01', mode: 'practice', start_time: Date.now(), answers: {} });
      });
      await reload();
      assert.match(await page.locator('.continue-tag').innerText(), /开启首套真题冲刺/);
      check(`${viewport.width}px: an empty persisted attempt is not practice history`);
      await page.screenshot({ path: path.join(root, `verification/p0-home-${viewport.width}.png`) });
      await context.close();
    }
    assert.deepEqual(issues, [], 'No browser JavaScript errors, console errors or warnings');
    check('Both viewports have zero JavaScript errors and console warnings/errors');
    const report = { status: 'passed', url, totalPapers: expectedTotal, audioPapers: expectedAudio, readingOnlyPapers: expectedTotal - expectedAudio, deploymentSHA256: crypto.createHash('sha256').update(html).digest('hex'), checks, issues };
    fs.writeFileSync(path.join(root, 'verification/p0-consistency-report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error);
    fs.writeFileSync(path.join(root, 'verification/p0-consistency-report.json'), JSON.stringify({ status: 'failed', checks, issues, error: String(error) }, null, 2) + '\n');
    process.exitCode = 1;
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})();
