// npm run build
// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_listening_transcript.cjs
// LISTENING_TRANSCRIPT_URL may target the deployed single-file application.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const paper = JSON.parse(fs.readFileSync(path.join(root, 'public/data/listening/cet6_2026-06_02.json')));
const audio = fs.readFileSync('/home/ubuntu/cet6-data/papers/cet6_2026-06_02/audio.mp3');
const screenshotDir = process.env.TRANSCRIPT_SCREENSHOT_DIR || path.join(root, 'verification');
(async () => {
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/audio/')) {
      const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
      response.setHeader('Content-Type', 'audio/mpeg'); response.setHeader('Accept-Ranges', 'bytes');
      if (start >= audio.length) { response.writeHead(416, { 'Content-Range': `bytes */${audio.length}` }); return response.end(); }
      if (range) response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${audio.length}`, 'Content-Length': end - start + 1 });
      else response.setHeader('Content-Length', audio.length);
      return response.end(audio.subarray(start, end + 1));
    }
    response.setHeader('Content-Type', 'text/html'); response.end(fs.readFileSync(path.join(root, 'dist/index.html')));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(15000);
    const checks = [], errors = [], jsonRequests = [], screenshots = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (request.url().includes('/data/listening/')) jsonRequests.push(request.url()); });
    const url = process.env.LISTENING_TRANSCRIPT_URL || `http://127.0.0.1:${server.address().port}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    await page.locator('.bottom-tab-bar').getByRole('button', { name: /真题/ }).click();
    await page.locator('.paper-card').filter({ hasText: '2026-06' }).filter({ hasText: /第\s*2\s*套/ }).locator('.listening-btn').click();
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
    const nativeDuration = await page.locator('audio').evaluate(element => element.duration * 1000);
    assert.ok(Math.abs(nativeDuration - paper.meta.audio_duration_ms) < 500);
    assert.equal(await page.locator('.paper-session-tag').textContent(), '2026-06');
    assert.equal(await page.locator('.transcript-panel').count(), 0);
    await page.locator('.transcript-toggle-btn').click();
    const list = page.locator('.transcript-list');
    const rows = page.locator('.transcript-sentence');
    const firstUnit = paper.sections[0].units[0];
    assert.equal(await rows.count(), firstUnit.transcript.length);
    assert.deepEqual(await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      return store.currentListeningUnit.transcript;
    }), firstUnit.transcript);
    assert.deepEqual(jsonRequests, []);
    checks.push('single-file bundle contains the exact pilot transcript without fetching public JSON; transcript starts collapsed');
    const rowFor = sentence => page.locator(`.transcript-sentence[data-sentence-id="${sentence.sentence_id}"]`);
    const activeId = () => page.locator('.transcript-sentence.active').getAttribute('data-sentence-id');
    const seekPaused = async ms => page.locator('audio').evaluate((element, ms) => {
      element.pause(); element.currentTime = ms / 1000; element.dispatchEvent(new Event('timeupdate'));
    }, ms);
    await rowFor(firstUnit.transcript[0]).click();
    await page.waitForFunction(() => !document.querySelector('audio').paused);
    assert.equal(Number(await activeId()), firstUnit.transcript[0].sentence_id);
    await page.waitForFunction(id => Number(document.querySelector('.transcript-sentence.active')?.dataset.sentenceId) === id, firstUnit.transcript[1].sentence_id);
    checks.push('clicking from paused audio seeks and plays; native timeupdate advances the highlighted sentence');
    const first = firstUnit.transcript[0], second = firstUnit.transcript[1];
    if (first.end_ms < second.start_ms) {
      await seekPaused(Math.floor((first.end_ms + second.start_ms) / 2));
      assert.equal(await page.locator('.transcript-sentence.active').count(), 0);
    }
    await seekPaused(second.start_ms);
    assert.equal(Number(await activeId()), second.sentence_id);
    await seekPaused(second.end_ms);
    assert.notEqual(await page.evaluate(() => document.querySelector('.transcript-sentence.active')?.dataset.sentenceId ?? null), String(second.sentence_id));
    checks.push('highlight uses start-inclusive/end-exclusive timestamps and clears in real audio gaps');
    const last = firstUnit.transcript.at(-1);
    await seekPaused(last.start_ms + 100);
    await page.waitForFunction(() => {
      const list = document.querySelector('.transcript-list'), row = list.querySelector('.active');
      const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
      return list.scrollTop > 0 && b.top >= a.top && b.bottom <= a.bottom;
    });
    checks.push('following playback smoothly brings an off-screen current sentence into the transcript viewport');
    await list.hover();
    await page.mouse.wheel(0, -240);
    await page.locator('.transcript-follow-btn').waitFor();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
    const manualScrollTop = await list.evaluate(element => element.scrollTop);
    await seekPaused(first.start_ms + 100);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await list.evaluate(element => element.scrollTop), manualScrollTop);
    await page.locator('.transcript-follow-btn').click();
    await page.waitForFunction(() => document.querySelector('.transcript-list').scrollTop < 2);
    checks.push('manual wheel scrolling suspends follow without fighting playback; continue-follow restores the current sentence');
    await list.focus(); await page.keyboard.press('PageDown');
    await page.locator('.transcript-follow-btn').waitFor();
    await page.locator('.transcript-follow-btn').click();
    const cdp = await page.context().newCDPSession(page);
    const bounds = await list.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + 100 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + 45 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await page.locator('.transcript-follow-btn').waitFor();
    checks.push('keyboard and real touch scrolling also suspend automatic follow');
    await rowFor(second).click();
    await page.waitForFunction(() => !document.querySelector('audio').paused);
    assert.equal(await page.locator('.transcript-follow-btn').count(), 0);
    await page.locator('.transcript-toggle-btn').click();
    assert.equal(await page.locator('.transcript-panel').count(), 0);
    assert.equal(await page.locator('audio').evaluate(element => element.paused), false);
    await page.locator('.transcript-toggle-btn').click();
    await seekPaused(second.start_ms + 100);
    checks.push('sentence clicks restore follow, and collapsing the transcript does not interrupt audio playback');
    fs.mkdirSync(screenshotDir, { recursive: true });
    await page.waitForFunction(() => {
      const list = document.querySelector('.transcript-list'), row = list.querySelector('.active');
      return row && row.getBoundingClientRect().top >= list.getBoundingClientRect().top;
    });
    for (const viewport of [{ width: 390, height: 844, name: 'mobile' }, { width: 1280, height: 850, name: 'desktop' }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const filename = path.join(screenshotDir, `listening-transcript-${viewport.name}.png`);
      await page.screenshot({ path: filename, animations: 'disabled' }); screenshots.push(filename);
    }
    const testedUnits = [];
    for (const [sectionIndex, section] of paper.sections.entries()) {
      await page.locator('.sec-pill').nth(sectionIndex).click();
      for (const [unitIndex, unit] of section.units.entries()) {
        if (unitIndex) await page.locator('.unit-pill').nth(unitIndex).click();
        if (!await list.count()) await page.locator('.transcript-toggle-btn').click();
        await page.waitForFunction(count => document.querySelectorAll('.transcript-sentence').length === count, unit.transcript.length);
        const sentence = unit.transcript.find(item => item.text.length > 20) || unit.transcript[0];
        await rowFor(sentence).click();
        await page.waitForFunction(start => !document.querySelector('audio').paused && Math.abs(document.querySelector('audio').currentTime * 1000 - start) < 700, sentence.start_ms);
        assert.equal(Number(await activeId()), sentence.sentence_id);
        await page.locator('audio').evaluate(element => element.pause());
        testedUnits.push({ unit_id: unit.unit_id, sentences: unit.transcript.length, clicked_sentence_id: sentence.sentence_id });
      }
    }
    checks.push('all seven real-audio units render their own transcript and allow seeking and starting playback at a sentence');
    await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      await store.loadListeningPaperById('cet6_2023-12_01');
    });
    assert.equal(await page.locator('.transcript-panel').count(), 0);
    assert.equal(await page.locator('.transcript-toggle-btn').isDisabled(), true);
    checks.push('papers without transcript data keep the original answering/player flow and show no stale pilot sentences');
    assert.deepEqual(errors, []);
    const report = { passed: checks.length, checks, testedUnits, native_audio_duration_ms: nativeDuration, media: 'actual pilot MP3 and native HTMLAudioElement', pageErrors: errors, transcriptJsonRequests: jsonRequests, testUrl: url, screenshots };
    fs.writeFileSync(path.join(root, 'verification/listening-transcript-browser.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
