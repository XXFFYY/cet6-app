// npm run build && PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_immersion_flow.cjs
// CET6_URL=http://127.0.0.1:8080/files/cet6-app.html tests the published artifact.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function getHTML(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const request = client.get(url, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.setTimeout(15000, () => request.destroy(new Error('HTML request timed out')));
    request.on('error', reject);
  });
}

async function serveBuild() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const assetPath = pathname.startsWith('/files/') ? pathname.slice('/files'.length) : pathname;
    const file = assetPath === '/' ? path.join(root, 'dist/index.html') : path.resolve(root, 'dist', '.' + assetPath);
    if (!file.startsWith(path.join(root, 'dist') + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); return res.end();
    }
    const size = fs.statSync(file).size;
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end) { res.writeHead(416); return res.end(); }
    const types = { '.html': 'text/html; charset=utf-8', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.png': 'image/png' };
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', end - start + 1);
    if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}` });
    const stream = fs.createReadStream(file, { start, end });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

(async () => {
  let server, browser;
  const checks = [], flows = [], errors = [], consoleErrors = [];
  const check = (name, details = {}) => checks.push({ name, ...details });
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    assert.ok(!/<script\b[^>]*\bsrc=/.test(html.toString()), 'JavaScript must be inline');
    assert.ok(!/<link\b[^>]*rel="stylesheet"/.test(html.toString()), 'CSS must be inline');
    const sha256 = digest(html);
    server = process.env.CET6_URL ? null : await serveBuild();
    const url = process.env.CET6_URL || `http://127.0.0.1:${server.address().port}/`;
    const response = await getHTML(url);
    assert.equal(response.status, 200);
    assert.equal(digest(response.body), sha256);
    check('HTTP 200 and served HTML matches the single-file build', { sha256, bytes: html.length });
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 1280, height: 850 }]) {
      const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: true });
      const page = await context.newPage();
      // Translation is outside navigation acceptance; keep automatic A/B translation deterministic.
      await page.route('**/api/cpa/v1/chat/completions', async route => {
        const payload = route.request().postDataJSON();
        const text = payload.messages.at(-1).content;
        const content = text.startsWith('[ITEM_')
          ? [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match => `[ITEM_${match[1]}] 导航验收用译文。`).join('\n')
          : '导航验收用译文。';
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) });
      });
      page.setDefaultTimeout(15000);
      const size = `${viewport.width}x${viewport.height}`;
      page.on('pageerror', error => errors.push({ viewport: size, message: error.message }));
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push({ viewport: size, message: message.text() }); });
      const state = () => page.evaluate(() => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
        const rect = selector => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const r = element.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right };
        };
        return {
          nav: store.activeNav, history: store.navHistory.map(entry => entry.nav),
          section: store.readingSectionMode, paper: store.currentPaper?.paper_id,
          listeningPaper: store.currentListeningPaper?.paper_id,
          body: rect('.workspace-body'), layout: rect('.workspace-layout'),
          tabs: rect('.bottom-tab-bar'), navBar: rect('.global-nav'),
          back: rect('.back-action-btn'), dock: rect('.listening-action-dock'),
          title: document.querySelector('.back-text')?.textContent,
          viewportWidth: window.innerWidth
        };
      });
      const waitNav = async nav => {
        await page.waitForFunction(expected => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          return store.activeNav === expected && !document.querySelector('.bottom-navigation-enter-active, .bottom-navigation-leave-active');
        }, nav);
      };
      const browsing = async nav => {
        await waitNav(nav);
        assert.equal(await page.locator('.bottom-tab-bar').count(), 1);
        const s = await state();
        assert.ok(Math.abs(s.body.bottom - s.tabs.top) < 1, 'No gap above the bottom bar');
        assert.ok(Math.abs(s.tabs.bottom - s.layout.bottom) < 1, 'Bottom bar reaches viewport bottom');
        return s;
      };
      const immersive = async (nav, parent, baseline) => {
        await waitNav(nav);
        assert.equal(await page.locator('.bottom-tab-bar').count(), 0, 'Immersive bottom bar must be removed from DOM');
        const s = await state();
        assert.equal(s.title, parent);
        assert.ok(s.back.left >= s.layout.left && s.back.right <= s.layout.right, 'Back button remains in view');
        assert.ok(Math.abs(s.body.bottom - s.layout.bottom) < 1, 'Workspace fills the freed viewport');
        assert.ok(Math.abs(s.body.top - s.navBar.bottom) < 1, 'No gap below the header');
        const gained = s.body.height - baseline.body.height;
        assert.ok(Math.abs(gained - baseline.tabs.height) < 1, 'The full tab bar height is reclaimed');
        if (nav === 'listening') {
          assert.ok(s.dock, 'Listening player is present');
          assert.ok(Math.abs(s.dock.bottom - s.body.bottom) < 1, 'Player reaches the bottom of the workspace');
        }
        return { s, gained };
      };
      const back = async nav => { await page.locator('.back-action-btn').click(); return browsing(nav); };
      const tab = label => page.locator('.bottom-tab-bar').getByRole('button', { name: label });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      let baseline = await browsing('dashboard');
      assert.deepEqual(baseline.history, []);
      assert.equal(await page.locator('.back-action-btn').count(), 0);
      check('Cold start is dashboard with bottom navigation and an empty stack', { viewport: size });

      for (const [selector, nav, section] of [
        ['.section-pill-btn >> text=选词填空 A', 'reading', 'sectionA'],
        ['.section-pill-btn >> text=长篇匹配 B', 'reading', 'sectionB'],
        ['.section-pill-btn >> text=仔细阅读 C', 'reading', 'sectionC'],
        ['.continue-card', 'reading', 'sectionC'],
        ['.module-card:has-text("真题听力训练")', 'listening', null],
        ['.bottom-tab-bar .tab-item:has-text("精读")', 'reading', null],
        ['.bottom-tab-bar .tab-item:has-text("听力")', 'listening', null]
      ]) {
        baseline = await browsing('dashboard');
        await page.locator(selector).click();
        const result = await immersive(nav, '首页', baseline);
        assert.deepEqual(result.s.history, ['dashboard']);
        if (section) assert.equal(result.s.section, section);
        await back('dashboard');
        assert.deepEqual((await state()).history, []);
        flows.push({ viewport: size, entry: selector, nav, returnedTo: 'dashboard', reclaimedPx: result.gained });
      }
      check('All three reading modes, continue, dashboard listening and both practice tabs return home', { viewport: size });

      for (const nav of ['reading', 'listening']) {
        await tab(/真题/).click();
        baseline = await browsing('library');
        await page.locator('.search-input').fill('2023');
        await page.locator('.year-pill').filter({ hasText: /^2023$/ }).click();
        await page.locator('.audio-filter-pill').click();
        const card = page.locator('.paper-card').filter({ hasText: '2023-12' }).filter({ hasText: /第\s*1\s*套/ });
        const button = card.locator(nav === 'reading' ? '.reading-btn' : '.listening-btn');
        await button.scrollIntoViewIfNeeded();
        const before = await page.locator('.library-view').evaluate(element => element.scrollTop);
        await button.click();
        const result = await immersive(nav, '真题库', baseline);
        assert.deepEqual(result.s.history, ['dashboard', 'library']);
        await page.waitForFunction(expected => {
          const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          return (expected === 'reading' ? s.currentPaper : s.currentListeningPaper)?.paper_id === 'cet6_2023-12_01';
        }, nav);
        await back('library');
        assert.equal(await page.locator('.search-input').inputValue(), '2023');
        assert.ok(await page.locator('.audio-filter-pill').evaluate(element => element.classList.contains('active')));
        assert.equal(await page.locator('.year-pill.active').filter({ hasText: /^2023$/ }).count(), 1);
        const after = await page.locator('.library-view').evaluate(element => element.scrollTop);
        assert.ok(Math.abs(after - before) < 1, `Library scroll restored: ${before} -> ${after}`);
        assert.deepEqual((await state()).history, ['dashboard']);
        assert.equal((await state()).title, '首页');
        await back('dashboard');
        assert.deepEqual((await state()).history, []);
        flows.push({ viewport: size, entry: 'filtered library', nav, returnedTo: 'library → dashboard', reclaimedPx: result.gained, scrollBefore: before, scrollAfter: after });
      }
      check('Reading and listening restore library filters, scroll and the two-level stack', { viewport: size });

      await tab(/真题/).click();
      baseline = await browsing('library');
      await page.locator('.search-input').fill('2023');
      const lastPaper = page.locator('.paper-card').last().locator('.reading-btn');
      await lastPaper.scrollIntoViewIfNeeded();
      const bottomScroll = await page.locator('.library-view').evaluate(element => element.scrollTop);
      assert.ok(bottomScroll > 0, 'The bottom-edge scenario must actually scroll the library');
      await lastPaper.click();
      const bottomFlow = await immersive('reading', '真题库', baseline);
      await back('library');
      const restoredBottom = await page.locator('.library-view').evaluate(element => element.scrollTop);
      assert.ok(Math.abs(restoredBottom - bottomScroll) < 1, `Bottom scroll must survive the height animation: ${bottomScroll} -> ${restoredBottom}`);
      await back('dashboard');
      flows.push({ viewport: size, entry: 'last filtered library paper', nav: 'reading', returnedTo: 'library → dashboard', reclaimedPx: bottomFlow.gained, scrollBefore: bottomScroll, scrollAfter: restoredBottom });
      check('Library bottom-edge scroll survives the expanding navigation animation', { viewport: size });

      await tab(/生词/).click();
      baseline = await browsing('vocabulary');
      await page.locator('.go-reading-btn').click();
      const vocabularyFlow = await immersive('reading', '生词本', baseline);
      await back('vocabulary');
      await back('dashboard');
      flows.push({ viewport: size, entry: 'vocabulary', nav: 'reading', returnedTo: 'vocabulary → dashboard', reclaimedPx: vocabularyFlow.gained });
      check('Vocabulary practice uses the same stack and restores browsing navigation', { viewport: size });

      await tab(/真题/).click();
      await browsing('library');
      // Repeat navigation is intentionally exercised through the public store action.
      await page.evaluate(() => {
        const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
        s.pushNav('library'); s.pushNav('library');
      });
      assert.deepEqual((await state()).history, ['dashboard']);
      await tab(/听力/).click();
      await waitNav('listening');
      assert.equal((await state()).title, '真题库');
      await back('library');
      await page.locator('.brand-group').click();
      await browsing('dashboard');
      assert.deepEqual((await state()).history, []);
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper').goBack());
      await browsing('dashboard');
      check('Duplicate jumps are ignored, practice tabs retain source, brand resets history and empty back falls home', { viewport: size });

      // Load a saved non-default paper, then reload: home starts clean while practice is retained.
      await tab(/真题/).click();
      await browsing('library');
      await page.locator('.search-input').fill('2026');
      await page.locator('.paper-card').filter({ hasText: '2026-06' }).filter({ hasText: /第\s*3\s*套/ }).locator('.reading-btn').click();
      await waitNav('reading');
      await page.locator('.mode-pill').filter({ hasText: '长篇 (B)' }).click();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      const restored = await browsing('dashboard');
      assert.equal(restored.paper, 'cet6_2026-06_03');
      assert.equal(restored.section, 'sectionB');
      assert.deepEqual(restored.history, []);
      check('Reload restores the selected paper and reading mode while starting at dashboard with a clean stack', { viewport: size });

      // Force IndexedDB restoration to remain pending while the user immediately goes back.
      await page.evaluate(() => {
        document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper').currentListeningPaper = null;
        window.immersionPendingSuccess = [];
        window.immersionOriginalGet = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function(...args) {
          const request = window.immersionOriginalGet.apply(this, args);
          const originalAdd = request.addEventListener.bind(request);
          request.addEventListener = (type, listener, ...options) => {
            if (type === 'success') originalAdd(type, event => window.immersionPendingSuccess.push(() => listener.call(request, event)), ...options);
            else originalAdd(type, listener, ...options);
          };
          return request;
        };
      });
      await tab(/听力/).click();
      await page.waitForFunction(() => window.immersionPendingSuccess.length > 0);
      await page.waitForFunction(() => !!document.querySelector('.back-action-btn'));
      await page.locator('.back-action-btn').click();
      await browsing('dashboard');
      await page.evaluate(() => {
        IDBObjectStore.prototype.get = window.immersionOriginalGet;
        for (const finish of window.immersionPendingSuccess) finish();
      });
      await page.waitForTimeout(250);
      await browsing('dashboard');
      check('Late asynchronous listening restoration cannot undo an immediate back action', { viewport: size });

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await tab(/精读/).click();
      await waitNav('reading');
      assert.equal(await page.locator('.bottom-tab-bar').count(), 0);
      await back('dashboard');
      check('Reduced-motion mode supports immersion and return', { viewport: size });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      if (viewport.width === 390) {
        await page.screenshot({ path: path.join(root, 'verification/immersion-dashboard.png') });
        await tab(/精读/).click();
        await waitNav('reading');
        await page.screenshot({ path: path.join(root, 'verification/immersion-reading.png') });
        await back('dashboard');
        await tab(/听力/).click();
        await waitNav('listening');
        await page.screenshot({ path: path.join(root, 'verification/immersion-listening.png') });
      }
      await context.close();
    }
    assert.deepEqual(errors, [], 'No uncaught browser exceptions');
    assert.deepEqual(consoleErrors, [], 'No browser console errors');
    const report = { url, passed: checks.length, flowCount: flows.length, checks, flows, pageErrors: errors, consoleErrors,
      transitionMs: 180, translationAPI: 'stubbed; navigation and audio use the real app', builtHtmlBytes: html.length, sha256, testedAt: new Date().toISOString() };
    const reportName = process.env.CET6_URL ? 'immersion-published.json' : 'immersion-local.json';
    fs.mkdirSync(path.join(root, 'verification'), { recursive: true });
    fs.writeFileSync(path.join(root, 'verification', reportName), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
