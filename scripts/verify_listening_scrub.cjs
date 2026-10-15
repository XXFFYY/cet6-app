// npm run build
// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_listening_scrub.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
// Real, seekable PCM audio: no mocked currentTime setter or timeupdate handler.
const seconds = 120, rate = 8000, audio = Buffer.alloc(44 + seconds * rate, 128);
audio.write('RIFF', 0); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/audio/')) {
      const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
      response.setHeader('Content-Type', 'audio/wav'); response.setHeader('Accept-Ranges', 'bytes');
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, hasTouch: true });
    page.setDefaultTimeout(15000);
    const errors = [], checks = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => document.addEventListener('pointerdown', event => { window.lastPointerId = event.pointerId; }, true));
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
    await page.locator('.listening-home .task-primary').click();
    await page.waitForFunction(() => !document.querySelector('.bottom-navigation-leave-active'));
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1 && document.querySelector('audio').duration === 120);
    const row = page.locator('.dock-scrubber-row');
    const bounds = await row.boundingBox();
    const y = bounds.y + bounds.height / 2;
    const x = ratio => bounds.x + bounds.width * ratio;
    const snapshot = () => page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      const row = document.querySelector('.dock-scrubber-row');
      return { storeMs: store.audioCurrentTimeMs, mediaMs: document.querySelector('audio').currentTime * 1000, paused: document.querySelector('audio').paused, dragging: row.classList.contains('dragging'), percent: parseFloat(document.querySelector('.scrub-handle').style.left), captured: row.hasPointerCapture(window.lastPointerId), opacity: getComputedStyle(document.querySelector('.scrub-handle')).opacity };
    });
    const closeTo = (actual, expected, tolerance = 150) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should be close to ${expected}`);
    await page.mouse.click(x(.25), y);
    closeTo((await snapshot()).mediaMs, 30000); closeTo((await snapshot()).storeMs, 30000);
    assert.equal((await snapshot()).paused, true);
    assert.equal(bounds.height, 20);
    assert.equal(await page.locator('.scrub-track').evaluate(element => element.getBoundingClientRect().height), 6);
    checks.push('click-to-seek updates real paused audio and store; the 20px hit area keeps a 6px track');
    await page.mouse.click(x(.6), y, { button: 'right' });
    closeTo((await snapshot()).mediaMs, 30000);
    assert.equal((await snapshot()).dragging, false);
    checks.push('secondary-button input does not seek or enter dragging');
    await page.locator('.play-main-btn').click();
    await page.waitForFunction(() => !document.querySelector('audio').paused);
    await page.mouse.move(x(.3), y); await page.mouse.down(); await page.mouse.move(x(.7), y - 70);
    const held = await snapshot();
    closeTo(held.percent, 70, .1); assert.equal(held.captured, true); assert.equal(held.dragging, true);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
    await page.locator('audio').evaluate(element => element.dispatchEvent(new Event('timeupdate')));
    const afterTimeupdate = await snapshot();
    assert.equal(afterTimeupdate.storeMs, held.storeMs); assert.equal(afterTimeupdate.percent, held.percent);
    assert.ok(afterTimeupdate.mediaMs > held.mediaMs, 'real audio continues playing while the drag preview stays fixed');
    assert.equal(afterTimeupdate.opacity, '1');
    checks.push('captured drag outside the row ignores live timeupdate while real playback continues and the handle stays visible');
    const activeId = await page.evaluate(() => window.lastPointerId);
    await row.dispatchEvent('pointermove', { pointerId: activeId + 1, clientX: x(.1), button: 0 });
    await row.dispatchEvent('pointerup', { pointerId: activeId + 1, clientX: x(.1), button: 0 });
    closeTo((await snapshot()).percent, 70, .1); assert.equal((await snapshot()).dragging, true);
    checks.push('an unrelated pointer cannot move or finish the active drag');
    await page.mouse.move(bounds.x + bounds.width + 30, y - 70); closeTo((await snapshot()).percent, 100, .1);
    await page.mouse.move(bounds.x - 30, y - 70); closeTo((await snapshot()).percent, 0, .1);
    await page.mouse.move(x(.8), y - 70); await page.mouse.up();
    closeTo((await snapshot()).mediaMs, 96000, 300); closeTo((await snapshot()).storeMs, 96000, 300);
    assert.equal((await snapshot()).dragging, false); assert.equal((await snapshot()).captured, false);
    assert.equal((await snapshot()).paused, false);
    checks.push('drag clamps to both ends and release commits the final seek without pausing playback or retaining capture');
    await page.locator('.play-main-btn').click();
    await page.mouse.move(x(.4), y); await page.mouse.down(); await page.mouse.move(x(.65), y);
    await row.dispatchEvent('lostpointercapture', { pointerId: await page.evaluate(() => window.lastPointerId) });
    assert.equal((await snapshot()).dragging, false);
    await page.mouse.up();
    checks.push('unexpected capture loss exits preview mode instead of leaving the slider stuck');
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      store.audioDurationMs = 0;
    });
    await page.mouse.click(x(.2), y); closeTo((await snapshot()).mediaMs, 24000);
    await page.locator('audio').evaluate(element => Object.defineProperty(element, 'duration', { configurable: true, get: () => NaN }));
    await page.mouse.click(x(.9), y); closeTo((await snapshot()).mediaMs, 24000); assert.equal((await snapshot()).dragging, false);
    await page.locator('audio').evaluate(element => { delete element.duration; element.dispatchEvent(new Event('loadedmetadata')); });
    checks.push('native duration is used when store metadata is missing; unknown duration cannot produce an invalid seek');
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await row.boundingBox(), touchY = mobile.y + mobile.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mobile.x + mobile.width * .3, y: touchY }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mobile.x + mobile.width * .75, y: touchY - 25 }] });
    closeTo((await snapshot()).percent, 75, .1);
    assert.equal(await row.evaluate(element => getComputedStyle(element).touchAction), 'none');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    closeTo((await snapshot()).mediaMs, 90000); assert.equal((await snapshot()).dragging, false);
    await page.touchscreen.tap(mobile.x + mobile.width * .5, touchY); closeTo((await snapshot()).mediaMs, 60000);
    checks.push('real touch drag/cancel commits the preview and touch tapping seeks on a 390px viewport');
    await page.mouse.move(mobile.x + mobile.width * .3, touchY); await page.mouse.down();
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      store.currentListeningPaper = { ...store.currentListeningPaper, paper_id: 'scrub-switch-fixture' };
    });
    assert.equal((await snapshot()).dragging, false);
    await page.mouse.up();
    checks.push('switching papers clears an active drag before the new audio loads');
    assert.deepEqual(errors, []);
    const report = { passed: checks.length, checks, pageErrors: errors, media: 'real HTMLAudioElement with a seekable 120-second PCM fixture', viewports: ['1280x850', '390x844'] };
    fs.writeFileSync(path.join(root, 'verification/listening-scrub.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
