// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:content-pack:e2e
// 真实浏览器验证内容包懒加载：首包瘦身、按需拉取、IndexedDB 二次直出、离线可用、失败与慢网体验。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const dist = path.join(root, 'dist');
const store = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const readingPaper = 'cet6_2022-12_02', listeningPaper = 'cet6_2021-06_01', slowPaper = 'cet6_2019-12_02', failPaper = 'cet6_2018-12_03';
const checks = [], errors = [];
(async () => {
  let browser, server;
  const hits = [];
  try {
    const html = fs.readFileSync(path.join(dist, 'index.html'));
    assert.ok(html.length < 3 * 1024 * 1024, `app shell must stay slim, got ${html.length}`);
    checks.push(`app shell ${(html.length / 1048576).toFixed(2)} MB (was 10.19 MB)`);
    server = http.createServer((req, res) => {
      const pathname = req.url.split('?')[0];
      if (pathname.startsWith('/data/packs/')) hits.push(pathname.replace('/data/packs/cet6-builtin/', ''));
      if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const file = path.resolve(dist, '.' + pathname);
      if (/\.(png|svg|json)$/.test(pathname) && file.startsWith(dist + path.sep) && fs.existsSync(file)) { res.setHeader('Content-Type', 'application/json'); return fs.createReadStream(file).pipe(res); }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|unsupported MIME type|content pack|Failed to load (paper|listening)/.test(m.text())) errors.push(m.text()); });
    const boot = async () => {
      await page.goto(url);
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.waitForFunction(`${store}.sessionReady`);
    };
    const call = body => page.evaluate(`(async()=>{const s=${store};${body}})()`);
    const chunks = () => hits.filter(h => h.startsWith('papers/'));

    // 1. 冷启动：不预拉任何整库；首页只带索引，最多取默认卷的选词/长篇分块
    await boot();
    assert.ok(chunks().every(h => h.endsWith('/section_ab.json')) && chunks().length <= 1, `cold start must not pull heavy chunks: ${chunks()}`);
    assert.equal(hits.filter(h => h === 'pack.json').length, 0, 'the index ships inside the app; it is never fetched at startup');
    checks.push(`cold start requested ${chunks().length} chunk(s): ${chunks().join(', ') || 'none'}`);

    // 2. 进入仔细阅读：只拉该卷的 reading + section_ab 分块
    hits.length = 0;
    const reading = await call(`await s.startReading('sectionC', false, '${readingPaper}');return {paper:s.currentPaper?.paper_id,units:s.currentPaper?.units.length,ws:s.isWorkspaceActive,zh:s.currentPaper.units.flatMap(u=>u.paragraphs).flatMap(p=>p.sentences).filter(x=>x.translation_zh).length,a:!!s.currentSectionA,b:!!s.currentSectionB,err:s.contentError}`);
    assert.equal(reading.paper, readingPaper); assert.equal(reading.ws, true); assert.ok(reading.units >= 2 && reading.zh > 20 && reading.a && reading.b && !reading.err);
    assert.deepEqual([...new Set(chunks())].sort(), [`papers/${readingPaper}/reading.json`, `papers/${readingPaper}/section_ab.json`].sort());
    checks.push(`reading entry pulled exactly its own 2 chunks (${reading.units} passages, ${reading.zh} static sentence translations, Section A/B ready)`);

    // 3. 进入听力：只拉该卷 listening 分块，讲座逐句译文与音频入口完整
    hits.length = 0;
    const listening = await call(`await s.startListening(false,0,0,'${listeningPaper}');return {paper:s.currentListeningPaper?.paper_id,ws:s.isWorkspaceActive,audio:!!s.currentListeningPaper?.audio_url,sections:s.currentListeningPaper?.sections.length,sentences:s.currentListeningPaper.sections.flatMap(x=>x.units).flatMap(u=>u.transcript||[]).filter(t=>t.translation_zh).length,err:s.contentError}`);
    assert.equal(listening.paper, listeningPaper); assert.equal(listening.ws, true); assert.ok(listening.audio && listening.sections === 3 && listening.sentences > 100 && !listening.err);
    assert.deepEqual([...new Set(chunks())], [`papers/${listeningPaper}/listening.json`]);
    checks.push(`listening entry pulled exactly 1 chunk (${listening.sentences} translated sentences)`);

    // 4. 刷新后二次进入：IndexedDB 直出，分块请求为 0
    await page.waitForTimeout(500);
    hits.length = 0;
    await boot();
    const again = await call(`await s.startReading('sectionC', false, '${readingPaper}');await s.startListening(false,0,0,'${listeningPaper}');return [s.currentPaper?.paper_id,s.currentListeningPaper?.paper_id]`);
    assert.deepEqual(again, [readingPaper, listeningPaper]);
    assert.deepEqual(chunks(), [], `revisit must be served by IndexedDB, got ${chunks()}`);
    checks.push('revisit after reload: 0 chunk requests (IndexedDB)');

    // 5. 离线：已缓存的卷照常打开
    await context.route('**/data/packs/**', route => route.abort());
    await boot();
    const offline = await call(`await s.startReading('sectionC', false, '${readingPaper}');return [s.currentPaper?.paper_id,s.isWorkspaceActive,s.contentError]`);
    assert.deepEqual(offline, [readingPaper, true, '']);
    checks.push('offline: cached paper still opens');

    // 6. 离线 + 未缓存：不进入工作区、不抛未捕获异常，给出轻提示；恢复网络后可正常进入
    const failed = await call(`await s.exitWorkspace?.();const before=s.currentPaper?.paper_id;await s.startReading('sectionC', false, '${failPaper}');return {before,paper:s.currentPaper?.paper_id,err:s.contentError}`);
    assert.equal(failed.paper, failed.before); assert.match(failed.err, /无法载入/);
    await page.locator('.content-load-notice').waitFor();
    await context.unroute('**/data/packs/**');
    const recovered = await call(`await s.startReading('sectionC', false, '${failPaper}');return [s.currentPaper?.paper_id,s.contentError]`);
    assert.deepEqual(recovered, [failPaper, '']);
    checks.push('uncached paper offline: graceful notice, no crash, recovers when network returns');

    // 7. 慢网：超过阈值才出现加载脉冲，加载完成后消失，期间不弹窗
    await context.route(`**/data/packs/**/${slowPaper}/*.json`, async route => { await new Promise(r => setTimeout(r, 900)); await route.continue(); });
    const pending = page.evaluate(`(async()=>{await ${store}.startReading('sectionC', false, '${slowPaper}')})()`);
    pending.catch(() => {});
    await page.waitForTimeout(60);
    assert.equal(await page.locator('.content-load-pulse').count(), 0, 'no flicker before the threshold');
    const dialogs = () => page.locator('dialog[open], [role="dialog"]').count();
    const baselineDialogs = await dialogs(); // 未登录时启动即有的登录面板，与内容加载无关
    await page.locator('.content-load-pulse').waitFor({ timeout: 2000 });
    assert.equal(await dialogs(), baselineDialogs, 'loading must never raise a dialog');
    await pending;
    await page.locator('.content-load-pulse').waitFor({ state: 'detached' });
    checks.push('slow network: pulse appears after 160 ms, disappears on completion, no dialogs');

    assert.deepEqual(errors, [], 'no uncaught page errors');
    checks.push('no uncaught page errors');
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => { console.error(error); process.exit(1); });
