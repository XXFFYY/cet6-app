// Verify persistence of last practice paper, section mode, passage index and answers, plus splash SVG.
// Run with PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_persistence.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');

(async () => {
  let server, browser;
  try {
    server = http.createServer((req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const asset = path.basename(pathname);
      const assets = { 'cet6-icon.svg': 'image/svg+xml', 'apple-touch-icon.png': 'image/png', 'cet6-icon-192.png': 'image/png' };
      res.setHeader('Content-Type', assets[asset] || 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(root, 'dist', assets[asset] ? asset : 'index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;

    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();

    // 1. 验证 HTML 内联开屏 SVG，不依赖外部图片下载
    const htmlContent = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
    const iconSource = fs.readFileSync(path.join(root, 'public/cet6-icon.svg'), 'utf8');
    const splash = htmlContent.match(/<svg\b[^>]*class="splash-logo-img"[\s\S]*?<\/svg>/)?.[0];
    assert.ok(splash, 'Splash screen contains inline SVG');
    assert.match(splash, /viewBox="0 0 180 180"/, 'Splash preserves the reference proportions');
    const paths = source => [...source.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(paths(splash), paths(iconSource), 'Splash uses the exact canonical vector paths');
    assert.ok(!/<image\b|<text\b|href=|url\(/.test(splash), 'Splash has no raster, font or external dependency');
    assert.ok(!htmlContent.includes('/vite.svg'), 'Default Vite favicon removed');
    assert.ok(!htmlContent.includes('<img src="/files/apple-touch-icon.png" class="splash-logo-img"'), 'External splash image removed');

    // 2. 访问首页，默认首次进入 Dashboard
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const svg = document.querySelector('#splash-screen svg');
      window.__splashSnapshot = svg && { viewBox: svg.getAttribute('viewBox'), width: getComputedStyle(svg).width, height: getComputedStyle(svg).height, paths: svg.querySelectorAll('path').length };
    }));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const snapshot = await page.evaluate(() => window.__splashSnapshot);
    assert.equal(snapshot.viewBox, '0 0 180 180');
    assert.equal(snapshot.width, '88px');
    assert.equal(snapshot.height, '88px');
    assert.equal(snapshot.paths, paths(iconSource).length);
    await page.screenshot({ path: path.join(root, 'verification/icon-splash.png') });
    await page.waitForFunction(() => !document.getElementById('splash-screen'));

    // 3. 点击历年真题，选择 2026-06 第 3 套
    await page.locator('.bottom-tab-bar').getByRole('button', { name: /真题/ }).click();
    await page.locator('.paper-card').filter({ hasText: '2026-06' }).filter({ hasText: /第\s*3\s*套/ }).locator('.reading-btn').click();

    // 4. 切换到 Section A 并填写一道题
    await page.locator('.mode-pill').filter({ hasText: '选词 (A)' }).click();
    await page.locator('.blank-pill').first().click();
    await page.locator('.word-pill-btn').filter({ hasText: 'buffer' }).click();

    // 验证状态已写入 localStorage
    const savedSession = await page.evaluate(() => localStorage.getItem('cet6_last_session'));
    assert.ok(savedSession, 'cet6_last_session exists');
    const parsedSession = JSON.parse(savedSession);
    assert.equal(parsedSession.lastPaperId, 'cet6_2026-06_03');
    assert.equal(parsedSession.readingSectionMode, 'sectionA');

    // 5. 模拟刷新/重新打开应用 (冷启动)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('splash-screen'));

    // 验证冷启动后停留在首页 (dashboard)，并且“继续练习”卡片展示保存的试卷和进度
    await page.waitForFunction(() => {
      const store = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('paper');
      return store && store.activeNav === 'dashboard' && store.currentPaper?.paper_id === 'cet6_2026-06_03';
    });

    // 点击首页的“继续练习”卡片进入做题页面
    await page.locator('.continue-card').click();

    // 验证进入做题页面后，保留了 2026-06 第 3 套和 Section A，且作答答案保留
    await page.waitForFunction(() => {
      const store = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('paper');
      return store && store.activeNav === 'reading' && store.currentPaper?.paper_id === 'cet6_2026-06_03' && store.readingSectionMode === 'sectionA';
    });

    const filledPill = page.locator('.blank-pill.filled');
    assert.equal(await filledPill.count(), 1, 'Restored filled blank count is 1');
    assert.match(await filledPill.first().textContent(), /buffer/, 'Restored answer is buffer');

    const report = {
      passed: true,
      checks: [
        'Inline SVG splash eliminates cold-start flash and network latency',
        'Practice session persists lastPaperId and readingSectionMode',
        'Reloading cold starts safely on dashboard homepage while preserving last practice paper',
        'Clicking resume on dashboard restores Section A and answers persist across sessions'
      ]
    };
    fs.writeFileSync(path.join(root, 'verification/icon-persistence.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
})();
