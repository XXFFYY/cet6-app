// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_zoom_selection_polish.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const errors = [], results = [];

(async () => {
  let server, browser;
  try {
    server = http.createServer((req, res) => {
      const file = path.resolve(root, 'dist', '.' + new URL(req.url, 'http://localhost').pathname);
      if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : file.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
        return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(root, 'dist/index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
      browser = await engine.launch({ headless: true, ...(name === 'chromium' ? { args: ['--no-sandbox'] } : {}) });
      // Playwright's mobile WebKit cannot send wheel input; use its narrow viewport with touch support.
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: name === 'chromium' });
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', error => errors.push({ engine: name, message: error.message }));
      await page.route('**/v1/chat/completions', route => route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ definitions: [{ pos: 'n.', meaning: '测试释义' }], currentIndex: 0 }) } }] } }));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      assert.equal(await page.locator('meta[name="viewport"]').getAttribute('content'), 'width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no, viewport-fit=cover');
      assert.deepEqual(await page.evaluate(() => ['html', 'body', '#app'].map(selector => getComputedStyle(document.querySelector(selector)).touchAction)), ['manipulation', 'manipulation', 'manipulation']);
      assert.deepEqual(await page.evaluate(() => ['gesturestart', 'gesturechange', 'gestureend'].map(type => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        document.dispatchEvent(event);
        return event.defaultPrevented;
      })), [true, true, true]);

      await page.locator('.bottom-tab-bar').getByRole('button', { name: /阅读/ }).click();
      await page.locator('[data-section="sectionC"] button').click();
      await page.waitForFunction(() => document.querySelector('.workspace-layout').dataset.transitionLocked === 'false');
      const word = page.locator('.reading-pane .word-token').first();
      const hold = async () => {
        await word.scrollIntoViewIfNeeded();
        const box = await word.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(750);
        await page.mouse.up();
        await page.locator('.custom-selection-popover').waitFor();
        assert.equal(await page.locator('.selection-handle').count(), 2);
      };
      const cleared = async () => {
        await page.locator('.custom-selection-popover').waitFor({ state: 'detached' });
        assert.equal(await page.locator('.selection-handle, .handle-pin, .word-token.is-selected').count(), 0);
      };
      await hold();
      await page.locator('.popover-close-btn').click();
      await cleared();
      await hold();
      await page.locator('.passage-title').click();
      await cleared();

      const reader = page.locator('.reading-pane');
      assert.deepEqual(await reader.evaluate(el => ['touchstart', 'touchmove', 'touchend'].map(type => {
        const touch = { identifier: 1, target: el, clientX: 100, clientY: 300 };
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          touches: { value: type === 'touchend' ? [] : [touch] },
          changedTouches: { value: [touch] }
        });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      })), [false, false, false]);
      await reader.evaluate(el => { el.scrollTop = 0; });
      const bounds = await reader.boundingBox();
      if (name === 'chromium') {
        const cdp = await context.newCDPSession(page);
        const x = bounds.x + bounds.width / 2, y = Math.min(bounds.y + bounds.height - 30, 330);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let step = 1; step <= 8; step++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 18 }] });
          await page.waitForTimeout(20);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      } else {
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
        await page.mouse.wheel(0, 250);
      }
      await page.waitForFunction(() => document.querySelector('.reading-pane').scrollTop > 0).catch(async error => {
        console.error(name, await reader.evaluate(el => ({ height: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, bounds: el.getBoundingClientRect().toJSON(), targetAt330: document.elementFromPoint(195, 330)?.className })));
        throw error;
      });
      results.push({ engine: name, viewportAndGestures: true, closesWithoutHandles: true, readingScrollPreserved: true, scrollInput: name === 'chromium' ? 'single touch via CDP' : 'wheel in narrow WebKit viewport' });
      await context.close();
      await browser.close();
      browser = null;
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(root, 'verification/zoom-selection-polish.json'), JSON.stringify({ results, errors }, null, 2) + '\n');
    console.log(JSON.stringify({ results, errors }, null, 2));
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
