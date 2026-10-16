// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_word_speech.cjs
// SPEECH_TEST_URL and SPEECH_SCREENSHOT_DIR optionally target the published app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const screenshotDir = process.env.SPEECH_SCREENSHOT_DIR || path.join(root, 'verification');
(async () => {
  fs.mkdirSync(screenshotDir, { recursive: true });
  const server = http.createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(fs.readFileSync(path.join(root, 'dist/index.html'))); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(15000);
    const errors = [], checks = [], screenshots = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(() => {
      window.speechProbe = { audios: [], spoken: [], cancels: 0, playback: 'success', offline: false };
      const state = window.speechProbe;
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !state.offline });
      window.Audio = class {
        constructor(url) { this.url = url; state.audios.push(this); }
        play() {
          if (state.playback === 'fail') return Promise.reject(new Error('simulated autoplay restriction'));
          queueMicrotask(() => this.onplaying?.());
          return Promise.resolve();
        }
        pause() { this.paused = true; }
        removeAttribute() { this.unloaded = true; }
        load() {}
      };
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        cancel() { state.cancels++; }, getVoices() { return [{ lang: 'en-US' }]; },
        speak(utterance) { state.spoken.push({ text: utterance.text, lang: utterance.lang }); }
      } });
    });
    await page.route('**/v1/chat/completions', async route => {
      const payload = route.request().postDataJSON();
      const text = payload.messages.at(-1).content;
      const content = payload.messages[0].content.includes('currentIndex')
        ? JSON.stringify({ definitions: [{ pos: 'n.', meaning: '权利；权益' }, { pos: 'adj.', meaning: '正确的；合适的' }], currentIndex: 0 })
        : text.startsWith('[ITEM_') ? [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match => `[ITEM_${match[1]}] 参考译文。`).join('\n') : '参考译文。';
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) });
    });
    const url = process.env.SPEECH_TEST_URL || `http://127.0.0.1:${server.address().port}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    const capture = async (locator, name) => {
      const filename = path.join(screenshotDir, name);
      await locator.screenshot({ path: filename, animations: 'disabled' }); screenshots.push(filename);
    };
    const count = () => page.evaluate(() => window.speechProbe.audios.length);
    const state = () => page.evaluate(() => ({ urls: window.speechProbe.audios.map(item => item.url), spoken: window.speechProbe.spoken, paused: window.speechProbe.audios.map(item => !!item.paused) }));
    const openNotebook = async () => {
      const sentenceClose = page.locator('.sentence-focus-dock .dock-close-btn');
      if (await sentenceClose.count()) await sentenceClose.click();
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /首页/ }).click();
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /生词/ }).click();
      await page.waitForFunction(() => !!document.querySelector('.vocab-container') && !document.querySelector('.loading-message'));
    };
    await page.locator('.bottom-tab-bar').getByRole('button', { name: /真题/ }).click();
    await page.locator('.paper-card').filter({ hasText: '2026-06' }).filter({ hasText: /第\s*3\s*套/ }).locator('.reading-btn').click();
    const token = page.locator('.reading-pane .word-token').filter({ hasText: /^\s*rights\s*$/ }).first();
    {await token.scrollIntoViewIfNeeded();const r=await token.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.waitForTimeout(1050);await page.mouse.up();}
    const popover = page.locator('.custom-selection-popover');
    await popover.locator('.word-audio-button').click();
    assert.equal(await count(), 1);
    assert.equal((await state()).urls[0], 'https://dict.youdao.com/dictvoice?audio=rights&type=2');
    assert.equal(await popover.isVisible(), true);
    await capture(popover, 'speech-popover-mobile.png');
    await popover.locator('.range-btn').filter({ hasText: '扩 ▶' }).click();
    await page.waitForFunction(() => document.querySelector('.selection-text')?.textContent.trim().includes(' '));
    assert.equal(await popover.locator('.word-audio-button').count(), 1);
    checks.push('actual exam word selection shows a speaker and uses only the word; expanding to a phrase retains it');
    await popover.locator('.detail-btn').click();
    const lookup = page.locator('.global-lookup-card');
    await lookup.waitFor();
    assert.equal(await lookup.locator('.word-audio-button').count(), 1);
    await lookup.locator('.close-x-btn').click();
    {await token.scrollIntoViewIfNeeded();const r=await token.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.waitForTimeout(1050);await page.mouse.up();}
    await popover.locator('.detail-btn').click();
    await lookup.locator('.word-audio-button').click();
    assert.equal(await count(), 2);
    await capture(lookup, 'speech-lookup-mobile.png');
    await lookup.locator('.close-x-btn').click();
    checks.push('full lookup exposes pronunciation for both single words and phrases');
    const seed = async entries => {
      await page.evaluate(entries => new Promise((resolve, reject) => {
        const request = indexedDB.open('cet6_master_db_guest', 2);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result, tx = db.transaction('vocabulary', 'readwrite'), store = tx.objectStore('vocabulary');
          store.clear(); entries.forEach(entry => store.put(entry));
          tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
        };
      }), entries);
      await openNotebook();
    };
    const now = Date.now();
    const entry = { word: 'rights', lemma: 'right', sense_zh: 'n. 权利；权益', sentence_context: 'Artists should retain the rights to their work.', added_at: now - 1000, review_count: 0 };
    await seed([entry, { ...entry, word: 'memory', lemma: 'memory', sense_zh: 'n. 记忆', added_at: now - 999 }, { ...entry, word: 'take part', lemma: 'take part', added_at: now - 998 }]);
    assert.equal(await page.locator('.word-card .word-audio-button').count(), 3);
    await page.locator('.word-card').filter({ has: page.locator('.word-text', { hasText: /^rights$/ }) }).locator('.word-audio-button').click();
    assert.equal(await count(), 3);
    await capture(page.locator('.vocab-container'), 'speech-notebook-mobile.png');
    checks.push('notebook cards support manual word playback, include phrase speakers and preserve delete/stage layout');
    await page.locator('.start-review-button').click();
    await page.waitForFunction(() => window.speechProbe.audios.length === 4);
    const card = page.locator('.recall-card');
    const speaker = card.locator('.review-card-face:not([inert]) .word-audio-button');
    assert.equal(await card.getAttribute('aria-expanded'), 'false');
    await speaker.click();
    assert.equal(await count(), 5);
    assert.equal(await card.getAttribute('aria-expanded'), 'false');
    await capture(page.locator('.review-dialog'), 'speech-review-front-mobile.png');
    await page.locator('.recall-card').click();
    assert.equal(await count(), 6);
    assert.equal(await card.getAttribute('aria-expanded'), 'true');
    await speaker.click();
    assert.equal(await count(), 7);
    assert.equal(await card.getAttribute('aria-expanded'), 'true');
    await speaker.focus(); await page.keyboard.press('Enter');
    assert.equal(await count(), 8);
    assert.equal(await card.getAttribute('aria-expanded'), 'true');
    await capture(page.locator('.review-dialog'), 'speech-review-back-mobile.png');
    checks.push('first review card autoplays once; answer autoplays once; manual mouse/keyboard speaker clicks on both faces never flip the card');
    await page.locator('.rating-button.again').click();
    await page.waitForFunction(() => document.querySelector('.review-card-face:not([inert]) .recall-word')?.textContent === 'memory');
    assert.equal(await count(), 9);
    await page.getByRole('button', { name: '原句挖空召回', exact: true }).click();
    assert.equal(await card.locator('.review-card-face:not([inert]) .word-audio-button').count(), 0);
    assert.equal(await card.locator('.review-card-face:not([inert]) .recall-word').count(), 0);
    await page.keyboard.press('Space');
    assert.equal(await count(), 10);
    assert.equal(await card.locator('.review-card-face:not([inert]) .word-audio-button').count(), 1);
    await card.focus(); await page.keyboard.press('Space');
    assert.equal(await count(), 10, 'already revealed cloze must not autoplay twice');
    await page.locator('.rating-button.good').click();
    await page.waitForFunction(() => document.querySelector('.review-card-face:not([inert]) .recall-word')?.textContent === 'take part');
    assert.equal(await count(), 11, 'a phrase card autoplays its complete text');
    await card.focus(); await page.keyboard.press('Space');
    assert.equal(await page.locator('.review-card-face:not([inert]) .recall-word').textContent(), 'take part');
    assert.equal(await count(), 12);
    assert.equal(await speaker.count(), 1);
    await page.locator('.rating-button.good').click();
    await page.waitForFunction(() => window.speechProbe.audios.length === 13);
    await card.focus(); await page.keyboard.press('Space');
    assert.equal(await count(), 14);
    await page.locator('.rating-button.good').click();
    await page.locator('.completion-card').waitFor();
    assert.ok((await state()).paused.every(Boolean), 'every earlier sound is cancelled by the next play or session completion');
    await page.locator('.finish-button').click();
    checks.push('new and retry cards autoplay; cloze hides the word speaker until reveal; phrases autoplay and have manual speakers; completion cancels playback');
    await seed([entry]);
    const initial = await count();
    await page.locator('.start-review-button').click();
    await page.waitForFunction(expected => window.speechProbe.audios.length === expected, initial + 1);
    await page.locator('.recall-card').click();
    await page.locator('.rating-button.again').click();
    await page.waitForFunction(expected => window.speechProbe.audios.length === expected, initial + 3);
    assert.equal(await card.getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('Escape');
    assert.equal((await state()).paused.at(-1), true);
    checks.push('a single-word again loop autoplays its new card exactly once; closing cancels the sound');
    await page.evaluate(() => { window.speechProbe.playback = 'fail'; });
    await page.locator('.word-card .word-audio-button').click();
    await page.waitForFunction(() => window.speechProbe.spoken.length > 0);
    assert.deepEqual((await state()).spoken.at(-1), { text: 'rights', lang: 'en-US' });
    const onlineCount = await count();
    await page.evaluate(() => { window.speechProbe.offline = true; });
    await page.locator('.word-card .word-audio-button').click();
    assert.equal(await count(), onlineCount);
    assert.equal((await state()).spoken.length, 2);
    checks.push('play rejection safely falls back to en-US system speech; offline playback avoids online audio');
    assert.deepEqual(errors, []);
    const report = { passed: checks.length, checks, pageErrors: errors, testUrl: url, screenshots, audioBackend: 'mocked Audio and SpeechSynthesis; actual production UI', pronunciation: await state() };
    fs.writeFileSync(path.join(root, 'verification/word-speech.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ passed: report.passed, checks, pageErrors: errors, screenshots }, null, 2));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
