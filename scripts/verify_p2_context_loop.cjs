const {longPress}=require('../tests/helpers/long_press.cjs');
// npm run build; sync dist/index.html; PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p2
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { build } = require('esbuild');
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
const voice = Buffer.from(audio.subarray(0, 8044));
voice.writeUInt32LE(voice.length - 8, 4); voice.writeUInt32LE(voice.length - 44, 40);
(async () => {
  let browser, server, activePage;
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    assert.ok(html.equals(fs.readFileSync(deployed)), 'Deployment must match build');
    const fixture = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `import * as storage from './src/services/storage'; window.contextTest = storage;` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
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
      if (req.url === '/data/shanbay_cet6_core_1854.json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(fs.readFileSync(path.join(root, 'dist/data/shanbay_cet6_core_1854.json')));
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 850 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage(); page.setDefaultTimeout(20000);
      activePage = page;
      page.on('pageerror', error => errors.push({ viewport, type: 'pageerror', text: error.message }));
      page.on('console', msg => { if (msg.type() === 'error') errors.push({ viewport, type: 'console', text: msg.text() }); });
      await page.route('https://dict.youdao.com/**', route => route.fulfill({ contentType: 'audio/wav', body: voice }));
      await page.addInitScript(() => {
        const request = indexedDB.open('cet6_master_db_guest', 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('vocabulary', { keyPath: 'word' });
          store.put({ word: 'legacy', lemma: 'legacy', sentence_context: 'A legacy sentence.', sense_zh: '历史', added_at: 1, review_count: 7 });
        };
        request.onsuccess = () => request.result.close();
      });
      await page.route('**/v1/chat/completions', async route => {
        const payload = route.request().postDataJSON();
        const input = payload.messages.at(-1).content;
        const content = payload.response_format ? JSON.stringify({ definitions: [{ pos: 'n.', meaning: '验收释义' }], currentIndex: 0 })
          : input.startsWith('[ITEM_') ? [...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m => `[ITEM_${m[1]}] 验收译文。`).join('\n') : '验收译文。';
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async () => { const s = ${storeExpression}; ${body} })()`);
      const tab = name => page.locator('.bottom-tab-bar').getByRole('button', { name }).click();
      const back = () => page.locator('.back-action-btn').click();
      const entry = word => page.evaluate(async word => (await window.contextTest.getDB()).get('vocabulary', word), word);
      const ready = () => page.waitForFunction(`${storeExpression}.sessionReady`);
      const notebook = async () => { await tab(/首页/); await tab(/词汇/); await page.getByRole('tab', { name: '语境生词本', exact: true }).click(); await page.waitForFunction(() => document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready === 'true'); await page.locator('.loading-message').waitFor({ state: 'detached' }); };
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`); await ready();
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.addScriptTag({ content: fixture.outputFiles[0].text });
      assert.equal((await entry('legacy')).review_count, 7);
      assert.equal(await page.evaluate(async () => (await window.contextTest.getDB()).version), 2);
      checks.push(`${viewport.width}: v1 IndexedDB upgraded without losing legacy vocabulary`);
      const collected = [], collectedWords = [];
      for (const mode of ['sectionA', 'sectionB', 'sectionC']) {
        await tab(/阅读/);
        if (mode === 'sectionC') await call("await s.loadPaperById('cet6_2024-06_01')");
        await page.locator(`[data-section="${mode}"] button`).click();
        if (mode === 'sectionC') await page.locator('.passage-pill').filter({ hasText: 'P2' }).click();
        const sentence = page.locator('.sentence-span').first();
        const id = await sentence.getAttribute('data-sentence-id');
        const token = sentence.locator('.word-token').nth(1);
        const word = (await token.innerText()).trim().toLowerCase();
        await longPress(page,token);
        await page.locator('.custom-selection-popover .save-btn:enabled').click();
        await page.getByRole('status').filter({ hasText: '已收藏' }).waitFor();
        const saved = await entry(word);
        assert.equal(saved.contextSource.readingSectionMode, mode);
        assert.equal(saved.contextSource.sentenceId, id);
        assert.equal(saved.contextSource.passageIndex, mode === 'sectionC' ? 1 : 0);
        assert.equal(saved.contextSource.snippet, saved.sentence_context);
        if (mode === 'sectionC') assert.equal(saved.contextSource.paperId, 'cet6_2024-06_01');
        collected.push(saved.contextSource);
        collectedWords.push(word);
        // Details lookup preserves the same locator through popover dismissal.
        await page.locator('.custom-selection-popover .detail-btn').click();
        await page.locator('.global-lookup-card').waitFor();
        assert.deepEqual(await call('return s.globalLookupContextSource'), saved.contextSource);
        await page.locator('.global-lookup-card .close-x-btn').click();
        await back();
      }
      checks.push(`${viewport.width}: actual A/B/C word selection saves sentence, paper, mode, Passage 2 and details locator`);
      await tab(/听力/); await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      await page.locator('.transcript-toggle-btn').click();
      await page.locator('audio').evaluate(el => { el.currentTime = 46.125; el.dispatchEvent(new Event('timeupdate')); });
      await page.locator('.transcript-sentence.active').scrollIntoViewIfNeeded();
      const listeningSentence = page.locator('.transcript-sentence').nth(1);
      const listeningId = await listeningSentence.getAttribute('data-sentence-id');
      const hearingToken = listeningSentence.locator('.word-token').first();
      const hearingWord = (await hearingToken.innerText()).trim().toLowerCase();
      await longPress(page,hearingToken); await page.locator('.custom-selection-popover .save-btn:enabled').click();
      await page.waitForFunction(async word => {
        const db = await window.contextTest.getDB();
        const item = await db.get('vocabulary', word);
        return !!item?.contextSource;
      }, hearingWord);
      const listeningSource = (await entry(hearingWord)).contextSource;
      assert.equal(listeningSource.mode, 'listening'); assert.equal(listeningSource.timestamp, 46.125);
      assert.equal(listeningSource.sentenceId, listeningId);
      await back();
      checks.push(`${viewport.width}: actual transcript lookup saves audio seconds, sentence ID and original English`);
      await notebook(); await page.locator('.search-input').fill(collectedWords[2]);
      await page.locator('.source-context-tag').filter({ hasText: '仔细阅读' }).click();
      await page.locator('.context-source-highlight').waitFor();
      assert.ok(await page.locator('.context-target-word').count() > 0, 'Source sentence highlights the collected target word');
      await back(); await page.locator('.vocab-container').waitFor();
      await page.evaluate(async sources => {
        const common = { word: 'recollect', lemma: 'recollect', sentence_context: sources[0].snippet, sense_zh: '再收藏', added_at: 2, review_count: 9, stage: 4, next_review_at: 123456, lapse_count: 2 };
        const db = await window.contextTest.getDB(); await db.put('vocabulary', common);
        for (const source of sources) await window.contextTest.saveWordToNotebook({ word: common.word, sentence_context: source.snippet, sense_zh: common.sense_zh, contextSource: source });
        await window.contextTest.saveWordToNotebook({ word: common.word, sentence_context: sources[1].snippet, sense_zh: common.sense_zh, contextSource: sources[1] });
      }, collected);
      const recollect = await entry('recollect');
      assert.equal(recollect.review_count, 9); assert.equal(recollect.stage, 4); assert.equal(recollect.next_review_at, 123456);
      assert.equal(recollect.contextSources.length, 3);
      checks.push(`${viewport.width}: repeated collection retains review schedule and three deduplicated contexts`);
      const reviewSources = [collected[0], collected[1], collected[2], listeningSource];
      await page.evaluate(async sources => {
        const db = await window.contextTest.getDB(); const tx = db.transaction('vocabulary', 'readwrite'); await tx.store.clear();
        for (const [index, word] of ['first', 'second', 'third', 'fourth', 'legacy'].entries()) await tx.store.put({ word, lemma: word, sentence_context: sources[index]?.snippet || 'Legacy example.', sense_zh: '验收词义', added_at: index + 1, review_count: 0, contextSource: sources[index] });
        await tx.done;
      }, reviewSources);
      await notebook();
      // The hub now intentionally retains each track's search across navigation.
      await page.locator('.search-input').fill('');
      assert.equal(await page.locator('.source-context-tag').count(), 4);
      await page.locator('.search-input').fill('third');
      await page.locator('.source-context-tag').click();
      await page.locator('.context-source-highlight').waitFor();
      assert.equal(await call('return s.currentPaper.paper_id'), collected[2].paperId);
      assert.equal(await call('return s.currentUnitIndex'), 1);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回词汇');
      await back(); await page.locator('.vocab-container').waitFor();
      assert.equal(await page.locator('.search-input').inputValue(), 'third');
      assert.equal(await page.locator('.review-dialog').count(), 0);
      await page.locator('.search-input').fill('');
      await page.locator('.start-review-button').click();
      const expectWord = word => page.waitForFunction(word => document.querySelector('.review-card-face:not([inert]) .recall-word')?.textContent === word, word);
      await expectWord('first'); await page.locator('.recall-card').click(); await page.locator('.rating-button.again').click();
      await expectWord('second'); await page.locator('.recall-card').click(); await page.locator('.rating-button.good').click();
      await expectWord('third'); await page.locator('.recall-card').click();
      const sessionId = await page.locator('.review-dialog').getAttribute('data-session-id');
      const progress = await page.locator('.session-count').innerText();
      const beforeAnchors = await call('return [s.readingTaskAnchor, s.listeningTaskAnchor]');
      await page.locator('.view-context-button').click();
      await page.locator('.context-source-highlight').waitFor();
      const snapshot = await call('return s.reviewResumeState');
      assert.deepEqual(snapshot.queue.map(x => x.word), ['third', 'fourth', 'legacy', 'first']);
      assert.equal(snapshot.attempts, 2); assert.equal(snapshot.completedEntries.length, 1); assert.deepEqual(snapshot.retryWords, ['first']);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回生词复习');
      assert.equal(await page.locator('.review-dialog').count(), 0);
      assert.equal(await page.locator('#app').getAttribute('inert'), null);
      // New collection in the background must not alter the stable batch.
      await page.evaluate(async () => window.contextTest.saveWordToNotebook({ word: 'newcomer', sentence_context: 'New.', sense_zh: '新增' }));
      await back(); await expectWord('third');
      assert.equal(await page.locator('.review-dialog').getAttribute('data-session-id'), sessionId);
      assert.equal(await page.locator('.review-dialog').getAttribute('data-card-index'), '2');
      assert.equal(await page.locator('.recall-card').getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('.session-count').innerText(), progress);
      assert.equal((await entry('third')).review_count, 0);
      assert.deepEqual(await call('return [s.readingTaskAnchor, s.listeningTaskAnchor]'), beforeAnchors);
      await page.screenshot({ path: path.join(root, `verification/p2-resumed-review-${viewport.width}.png`) });
      // A second excursion must reproduce the complete queue snapshot.
      await page.locator('.view-context-button').click(); await page.locator('.context-source-highlight').waitFor();
      assert.deepEqual(await call('return s.reviewResumeState'), snapshot);
      await back(); await expectWord('third'); await page.locator('.rating-button.good').click();
      await expectWord('fourth');
      await page.getByRole('button', { name: '原句挖空召回' }).click(); await page.locator('.recall-card').click();
      await page.locator('.view-context-button').click();
      await page.locator('.listening-workbench').waitFor(); await page.locator('.context-source-highlight').waitFor();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      const media = await page.locator('audio').evaluate(el => ({ paused: el.paused, time: el.currentTime }));
      assert.equal(media.paused, true); assert.ok(Math.abs(media.time - 46.125) < .02);
      assert.equal(await page.locator('.context-source-highlight').getAttribute('data-sentence-id'), listeningId);
      await page.screenshot({ path: path.join(root, `verification/p2-listening-context-${viewport.width}.png`) });
      await page.locator('.context-source-highlight .transcript-position').click();
      await page.waitForFunction(() => !document.querySelector('audio').paused);
      const sentenceEnd = await call(`return s.currentListeningUnit.transcript.find(x => String(x.sentence_id) === ${JSON.stringify(listeningId)}).end_ms`);
      await page.locator('audio').evaluate((el, end) => { el.currentTime = end / 1000; el.dispatchEvent(new Event('timeupdate')); }, sentenceEnd);
      assert.equal(await page.locator('audio').evaluate(el => el.paused), true);
      await back(); await expectWord('fourth');
      assert.equal(await page.getByRole('button', { name: '原句挖空召回' }).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.recall-card').getAttribute('aria-expanded'), 'true');
      await page.locator('.rating-button.good').click();
      await page.waitForFunction(() => document.querySelector('.review-dialog')?.dataset.cardIndex === '4');
      await page.locator('.recall-card').click(); await expectWord('legacy');
      assert.equal(await page.locator('.view-context-button').count(), 0);
      await page.getByText('暂无原文定位', { exact: true }).last().waitFor();
      await page.locator('.return-button').click();
      checks.push(`${viewport.width}: source highlights target word; list restores search; review restores session, queue/retries, progress, ungraded back face, cloze mode; audio seeks paused and sentence playback stops at its end; anchors unchanged; legacy snapshot only`);
      // Unavailable source keeps the review card; stale sentence shows snapshot in workspace.
      await page.evaluate(async source => {
        const db = await window.contextTest.getDB(); await db.clear('vocabulary');
        await db.put('vocabulary', { word: 'unavailable', lemma: 'unavailable', sentence_context: 'Retained snapshot.', sense_zh: '不可用', added_at: 1, review_count: 0, contextSource: { ...source, paperId: 'missing-paper' } });
      }, collected[2]);
      await notebook(); await page.locator('.start-review-button').click(); await page.locator('.recall-card').click();
      await page.locator('.view-context-button').click(); await page.locator('.review-error').waitFor();
      assert.equal(await page.locator('.review-card-face:not([inert]) .recall-word').innerText(), 'unavailable');
      assert.equal(await call('return s.isWorkspaceActive'), false);
      await page.locator('.return-button').click();
      await page.evaluate(async source => {
        const db = await window.contextTest.getDB(); const item = await db.get('vocabulary', 'unavailable');
        item.contextSource = { ...source, sentenceId: 'removed-sentence', snippet: 'Retained snapshot.' }; await db.put('vocabulary', item);
      }, collected[2]);
      await notebook(); await page.locator('.source-context-tag').click();
      await page.locator('.context-visit-note').getByText('Retained snapshot.', { exact: true }).waitFor();
      await back(); await page.locator('.vocab-container').waitFor();
      checks.push(`${viewport.width}: unavailable paper stays in review; stale sentence shows saved snapshot with safe return`);
      await context.close();
    }
    assert.deepEqual(errors, [], 'Console must contain no JavaScript errors');
    const report = { passed: true, checks, errors, audio: 'seekable PCM fixture with native HTMLMediaElement', indexedDB: 'real Chromium v1 to v2 migration', sha256: crypto.createHash('sha256').update(html).digest('hex') };
    fs.writeFileSync(path.join(root, 'verification/p2-acceptance.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await activePage?.screenshot({ path: path.join(root, 'verification/p2-failure.png') }).catch(() => {});
    fs.writeFileSync(path.join(root, 'verification/p2-acceptance.json'), JSON.stringify({ passed: false, checks, errors, failure: error.stack }, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
