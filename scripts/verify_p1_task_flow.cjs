// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p1
// Serves the synchronized deployment artifact; audio is a seekable WAV fixture, not a mocked player.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const deployed = '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html';
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const checks = [], errors = [];
const rate = 8000, audio = Buffer.alloc(44 + 1800 * rate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let browser, server;
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    assert.ok(html.equals(fs.readFileSync(deployed)), 'dist and deployment must match');
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/audio/')) {
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
        if (start >= audio.length) { res.writeHead(416); return res.end(); }
        res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${audio.length}` });
        return res.end(audio.subarray(start, end + 1));
      }
      if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (/\.(png|svg|json)$/.test(req.url)) {
        const file = path.resolve(root, 'dist', '.' + req.url);
        if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file)) return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(deployed));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 850 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage(); page.setDefaultTimeout(20000);
      page.on('pageerror', error => errors.push({ viewport, type: 'pageerror', text: error.message }));
      page.on('console', msg => { if (msg.type() === 'error') errors.push({ viewport, type: 'console', text: msg.text() }); });
      await page.route('**/api/cpa/v1/chat/completions', async route => {
        const text = route.request().postDataJSON().messages.at(-1).content;
        const content = text.startsWith('[ITEM_') ? [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m => `[ITEM_${m[1]}] 验证译文。`).join('\n') : '验证译文。';
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async () => { const s = ${storeExpression}; ${body} })()`);
      const ready = async () => {
        await page.locator('#splash-screen').waitFor({ state: 'detached' });
        await page.waitForFunction(`${storeExpression}.sessionReady`);
      };
      const tab = name => page.locator('.bottom-tab-bar').getByRole('button', { name }).click();
      const back = () => page.locator('.back-action-btn').click();
      const bottom = async visible => {
        await page.locator('.bottom-tab-bar').waitFor({ state: visible ? 'visible' : 'detached' });
        assert.equal(await call('return s.isWorkspaceActive'), !visible);
      };
      const audioReady = () => page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`); await ready();
      assert.ok(await page.locator('.continue-action-btn').innerText().then(t => t.includes('开始')));
      await tab(/阅读/); await bottom(true);
      assert.equal(await page.locator('.reading-home .task-training-card').count(), 3);
      await page.getByRole('region', { name: '阅读断点续做' }).waitFor();
      assert.equal(await page.locator('.back-action-btn').count(), 0, 'Tab navigation does not create history');
      checks.push(`${viewport.width}: reading tab opens hall, three sections and resume card; tabs remain`);
      await page.screenshot({ path: path.join(root, `verification/p1-reading-home-${viewport.width}.png`) });
      for (const mode of ['sectionA', 'sectionB', 'sectionC']) {
        await page.locator(`[data-section="${mode}"] button`).click(); await bottom(false);
        assert.equal(await call('return s.readingSectionMode'), mode);
        await page.locator('.context-ribbon').waitFor();
        assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回阅读专区');
        await back(); await page.locator('.reading-home').waitFor(); await bottom(true);
      }
      checks.push(`${viewport.width}: A/B/C explicit start hides tabs; back restores reading hall`);
      // A focus and independent section positions, including a fresh reload.
      await page.locator('[data-section="sectionA"] button').click();
      await page.locator('#reading-blank-31').click();
      await page.locator('.mode-pill').filter({ hasText: '长篇 (B)' }).click();
      if (viewport.width < 900) await page.getByRole('button', { name: /匹配陈述句/ }).click();
      await page.locator('#matching-q-39').click();
      await page.locator('.mode-pill').filter({ hasText: '仔细 (C)' }).click();
      await page.locator('.passage-pill').filter({ hasText: 'P2' }).click();
      await page.locator('.jump-pill').filter({ hasText: /^53$/ }).click();
      await back();
      assert.ok((await page.locator('.task-location').innerText()).includes('Passage 2'));
      await page.reload(); await ready(); await bottom(true);
      assert.equal(await call('return s.activeNav'), 'dashboard');
      await tab(/阅读/);
      await page.getByRole('button', { name: /^继续练习/ }).click(); await bottom(false);
      assert.deepEqual(await call('return [s.readingSectionMode, s.currentUnitIndex, s.currentQuestion.number]'), ['sectionC', 1, 53]);
      await page.locator('.mode-pill').filter({ hasText: '选词 (A)' }).click();
      assert.equal(await call('return s.selectedBlankId'), 31);
      await page.locator('.mode-pill').filter({ hasText: '长篇 (B)' }).click();
      assert.equal(await call('return s.focusedSectionBQuestion'), 39);
      await back(); await bottom(true);
      checks.push(`${viewport.width}: cold resume restores paper, C Passage 2 Q53 and independent A31/B39 focus`);
      await tab(/听力/); await bottom(true); await page.locator('.listening-home .task-primary:enabled').waitFor();
      assert.equal(await page.locator('.listening-section').count(), 3);
      await page.getByRole('region', { name: '听力断点精听' }).waitFor();
      await page.screenshot({ path: path.join(root, `verification/p1-listening-home-${viewport.width}.png`) });
      await page.locator('.listening-home .task-primary').click(); await bottom(false); await audioReady();
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回听力专区');
      // Native player checkpoint in another unit; preserve a sentence ID without inventing answers.
      await call('s.setListeningUnit(1, 1); s.focusedListeningSentenceId = s.currentListeningUnit.transcript[0].sentence_id;');
      await page.locator('audio').evaluate(el => { el.currentTime = 640.125; el.dispatchEvent(new Event('timeupdate')); });
      await call('s.audioPlaybackRate = 1.25; s.saveSessionState()');
      const saved = await call('return {...s.listeningTaskAnchor}');
      await back(); await bottom(true); await page.locator('.listening-home').waitFor();
      assert.ok((await page.locator('.listening-home .task-resume-card').innerText()).includes('10:40'));
      await page.getByRole('button', { name: '继续精听 / 磨耳朵' }).click(); await bottom(false); await audioReady();
      const live = await page.locator('audio').evaluate(el => ({ ms: el.currentTime * 1000, paused: el.paused, rate: el.playbackRate }));
      assert.ok(Math.abs(live.ms - saved.timeMs) < 20); assert.equal(live.paused, true); assert.equal(live.rate, 1.25);
      assert.deepEqual(await call('return [s.currentListeningSectionIndex, s.currentListeningUnitIndex, s.focusedListeningSentenceId]'), [saved.sectionIndex, saved.unitIndex, saved.sentenceId]);
      // Page-background checkpoint without relying on the in-app back button.
      await page.locator('audio').evaluate(el => { el.currentTime = 645.25; el.dispatchEvent(new Event('timeupdate')); });
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
      await page.reload(); await ready(); await tab(/听力/);
      await page.getByRole('button', { name: '继续精听 / 磨耳朵' }).click(); await audioReady(); await bottom(false);
      assert.ok(Math.abs(await page.locator('audio').evaluate(el => el.currentTime * 1000) - 645250) < 20);
      assert.equal(await page.locator('audio').evaluate(el => el.paused), true);
      await back(); await bottom(true);
      checks.push(`${viewport.width}: listening hall, explicit start/back and warm/cold real-media timestamp, unit, sentence, rate resume (paused)`);
      // Unit list action seeks the selected data-defined module.
      await page.locator('.listening-section').nth(2).locator('.task-unit-button').nth(1).click();
      await audioReady(); await bottom(false);
      assert.deepEqual(await call('return [s.currentListeningSectionIndex, s.currentListeningUnitIndex]'), [2, 1]);
      const start = await call('return s.currentListeningUnit.audio_start_ms');
      assert.ok(Math.abs(await page.locator('audio').evaluate(el => el.currentTime * 1000) - start) < 20);
      await back(); await bottom(true);
      await page.locator('.listening-home .task-library-link').click();
      assert.equal(await page.locator('.paper-card').count(), 41);
      await back(); await page.locator('.listening-home').waitFor(); await bottom(true);
      // True source return from library preserves filters and scroll.
      await tab(/真题/);
      await page.locator('.search-input').fill('2023');
      await page.locator('.library-view').evaluate(el => { el.scrollTop = 140; el.dispatchEvent(new Event('scroll')); });
      const scroll = await page.locator('.library-view').evaluate(el => el.scrollTop);
      const selectedTitle = await page.locator('.paper-card').first().locator('.paper-title').innerText();
      await page.locator('.paper-card').first().click(); await bottom(false);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回真题库');
      assert.equal(await call('return s.currentPaper.meta.title'), selectedTitle);
      await back(); await bottom(true); assert.equal(await page.locator('.search-input').inputValue(), '2023');
      await page.waitForFunction(expected => Math.abs(document.querySelector('.library-view').scrollTop - expected) < 2, scroll);
      for (const name of [/首页/, /阅读/, /听力/, /真题/, /生词/]) { await tab(name); await bottom(true); }
      checks.push(`${viewport.width}: unit entry, audio-only 41-paper link, library context return and all five stable tabs`);
      await context.close();
    }
    assert.deepEqual(errors, [], 'No console errors or uncaught JavaScript errors');
    const report = { passed: true, checks, errors, audio: '1800s seekable PCM fixture; native HTMLMediaElement', sha256: crypto.createHash('sha256').update(fs.readFileSync(deployed)).digest('hex') };
    fs.writeFileSync(path.join(root, 'verification/p1-acceptance.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    fs.writeFileSync(path.join(root, 'verification/p1-acceptance.json'), JSON.stringify({ passed: false, checks, errors, failure: error.stack }, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
