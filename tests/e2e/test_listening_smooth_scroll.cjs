// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_listening_smooth_scroll.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const rate = 8000, audio = Buffer.alloc(44 + 1800 * rate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);

(async () => {
  let browser, server;
  const results = [], errors = [];
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/audio/')) {
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
        res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${audio.length}` });
        return res.end(audio.subarray(start, end + 1));
      }
      if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const file = path.resolve(root, 'dist', '.' + req.url);
      if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) return fs.createReadStream(file).pipe(res);
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      for (const reducedMotion of ['no-preference', 'reduce']) {
        const context = await browser.newContext({ viewport, hasTouch: true, isMobile: viewport.width < 600, reducedMotion });
        const page = await context.newPage(); page.setDefaultTimeout(20000);
        page.on('pageerror', error => errors.push(error.message));
        const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.locator('#splash-screen').waitFor({ state: 'detached' });
        await page.waitForFunction(`${storeExpression}.sessionReady`);
        await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
        await page.locator('.listening-home .task-primary:enabled').click();
        await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
        await page.locator('audio').evaluate(el => { el.playbackRate = .25; });
        await page.locator('.transcript-toggle-btn').click();
        const list = page.locator('.transcript-list'); await list.waitFor();
        await page.waitForTimeout(300);
        // Record the actual native scroll calls and each rendered color/position frame.
        await list.evaluate(el => {
          window.__scrollCalls = [];
          const scrollTo = el.scrollTo.bind(el);
          el.scrollTo = options => { window.__scrollCalls.push({ ...options }); scrollTo(options); };
        });
        const sentences = await call('return s.currentListeningUnit.transcript');
        const candidates = await list.locator('.transcript-sentence').evaluateAll(rows => rows.map((row, index) => ({
          index, id: Number(row.dataset.sentenceId), height: row.clientHeight, listHeight: row.parentElement.clientHeight
        })).filter(row => row.index >= 3 && row.index < rows.length - 3 && row.height < row.listHeight * .4));
        assert.ok(candidates.length >= 2, 'Need middle sentences that fit in the viewport');
        const target = sentences.find(sentence => sentence.sentence_id === candidates[Math.floor(candidates.length / 2)].id);
        const other = sentences.find(sentence => sentence.sentence_id === candidates[0].id);
        assert.notEqual(target.sentence_id, other.sentence_id);
        const selector = `.transcript-sentence[data-sentence-id="${target.sentence_id}"]`;
        const prepare = async () => {
          await page.locator('audio').evaluate(el => el.pause());
          await call(`s.seekAudioToMs(${other.start_ms});s.focusedListeningSentenceId=null`);
          await list.evaluate((el, id) => {
            el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 1 }));
            const row = el.querySelector(`[data-sentence-id="${id}"]`);
            el.scrollTo({ top: el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight * .65, behavior: 'instant' });
          }, target.sentence_id);
          await page.waitForTimeout(300);
        };
        const startFrames = () => list.evaluate((el, id) => {
          const row = el.querySelector(`[data-sentence-id="${id}"]`);
          window.__scrollCalls = []; window.__motionFrames = [];
          const end = performance.now() + 700;
          window.__motionDone = new Promise(resolve => {
            const sample = () => {
              const style = getComputedStyle(row), text = getComputedStyle(row.querySelector('.transcript-text'));
              window.__motionFrames.push({ top: el.scrollTop, background: style.backgroundColor, border: style.borderLeftColor, color: text.color });
              if (performance.now() < end) requestAnimationFrame(sample); else resolve();
            };
            sample();
          });
        }, target.sentence_id);
        const readFrames = () => list.evaluate(async el => {
          await window.__motionDone;
          const row = el.querySelector('.active');
          return { frames: window.__motionFrames, calls: window.__scrollCalls,
            id: Number(row?.dataset.sentenceId), ratio: (row.getBoundingClientRect().top - el.getBoundingClientRect().top) / el.clientHeight,
            rowTransition: getComputedStyle(row).transitionDuration, textTransition: getComputedStyle(row.querySelector('.transcript-text')).transitionDuration };
        });
        for (const trigger of ['row', 'sentence', 'button']) {
          await prepare(); await startFrames();
          const row = page.locator(selector);
          if (trigger === 'button') await row.locator('.transcript-position').click();
          else if (trigger === 'sentence') await row.locator('.word-token').first().click();
          else await row.click({ position: { x: 2, y: 12 } });
          const result = await readFrames();
          assert.equal(result.id, target.sentence_id);
          assert.ok(Math.abs(result.ratio - .36) < .015, `${trigger}: expected 36% reading position, got ${result.ratio}`);
          assert.ok(result.calls.some(call => call.behavior === (reducedMotion === 'reduce' ? 'auto' : 'smooth')));
          if (reducedMotion === 'reduce') {
            assert.equal(result.rowTransition, '0s'); assert.equal(result.textTransition, '0s');
            assert.ok(!result.calls.some(call => call.behavior === 'smooth'));
          } else {
            assert.ok(new Set(result.frames.map(frame => frame.top)).size >= 4, `${trigger}: scroll must have intermediate frames`);
            for (const property of ['background', 'border', 'color']) assert.ok(new Set(result.frames.map(frame => frame[property])).size >= 4, `${trigger}: ${property} must transition across frames`);
          }
          results.push({ viewport: viewport.width, reducedMotion, trigger, ratio: result.ratio, scrollPositions: new Set(result.frames.map(frame => frame.top)).size });
        }
        if (reducedMotion === 'no-preference') {
          await prepare(); await startFrames();
          await page.locator(selector).locator('.transcript-position').click();
          await page.waitForFunction(() => new Set(window.__motionFrames.map(frame => frame.top)).size >= 3);
          const cdp = await context.newCDPSession(page), bounds = await list.boundingBox();
          const x = bounds.x + bounds.width * .75, y = bounds.y + bounds.height * .55;
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          const stopped = await list.evaluate(el => el.scrollTop);
          await page.waitForTimeout(100);
          assert.ok(Math.abs(await list.evaluate(el => el.scrollTop) - stopped) < 2, 'Touch must stop the smooth scroll immediately');
          for (let i = 1; i <= 4; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 12 }] });
            await page.waitForTimeout(20);
          }
          await page.waitForTimeout(150);
          const dragged = await list.evaluate(el => el.scrollTop);
          assert.ok(dragged > stopped + 10, 'Native touch drag must take over scrolling');
          assert.equal(await page.locator('.transcript-follow-btn.is-following').count(), 0);
          await page.waitForTimeout(150);
          assert.ok(Math.abs(await list.evaluate(el => el.scrollTop) - dragged) < 2, 'Held touch must not rebound toward the active sentence');
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await page.getByRole('button', { name: '继续跟随', exact: true }).click();
          await page.waitForTimeout(700);
          assert.equal(await page.locator('.transcript-follow-btn.is-following').count(), 1);
          results.push({ viewport: viewport.width, nativeTouch: 'interrupt, drag, hold, resume passed' });
        }
        // Opening and switching units must still calibrate instantly.
        await page.locator('.transcript-toggle-btn').click();
        await page.waitForTimeout(260);
        await page.locator('.transcript-toggle-btn').click();
        await list.waitFor(); await page.waitForTimeout(300);
        const opening = await list.evaluate(el => {
          const row = el.querySelector('.active');
          return (row.getBoundingClientRect().top - el.getBoundingClientRect().top) / el.clientHeight;
        });
        assert.ok(Math.abs(opening - .36) < .015, 'Reopening must preserve calibrated reading position');
        await list.evaluate(el => {
          window.__scrollCalls = [];
          const original = el.scrollTo.bind(el);
          // Reopening creates a new list, so install the recorder again.
          el.scrollTo = options => { window.__scrollCalls.push({ ...options }); original(options); };
        });
        const unitFrames = await call(`
          s.setListeningUnit(0,1);
          const sentences=s.currentListeningUnit.transcript;
          s.seekAudioToMs(sentences[Math.floor(sentences.length/2)].start_ms);
          const frames=[];
          for(let i=0;i<20;i++) {
            await new Promise(requestAnimationFrame);
            frames.push(document.querySelector('.transcript-list').scrollTop);
          }
          return frames;
        `);
        const unitCalls = await page.evaluate(() => window.__scrollCalls);
        assert.equal(unitCalls.at(-1)?.behavior, 'instant', 'Unit initialization must finish with instant calibration');
        assert.ok(Math.max(...unitFrames) - Math.min(...unitFrames) < 2, 'Unit initialization must not slowly drift');
        results.push({ viewport: viewport.width, reducedMotion, openingRatio: opening, unitSwitch: 'instant calibration passed' });
        await context.close();
      }
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, results }, null, 2));
  } catch (error) {
    console.error(error); process.exitCode = 1;
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})();
