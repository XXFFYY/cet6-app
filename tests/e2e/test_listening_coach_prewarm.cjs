// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_listening_coach_prewarm.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const storeExpression = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')";
const audio = Buffer.alloc(44 + 1800 * 8000, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(8000, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let server, browser;
  const errors = [], results = [];
  try {
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/audio/')) {
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
        res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', end - start + 1);
        if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${audio.length}` });
        return res.end(audio.subarray(start, end + 1));
      }
      const file = path.resolve(root, 'dist', '.' + new URL(req.url, 'http://localhost').pathname);
      if (req.url !== '/' && file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) return fs.createReadStream(file).pipe(res);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(process.env.COACH_TEST_HTML || path.join(root, 'dist/index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: true });
      const page = await context.newPage(); page.setDefaultTimeout(12000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (['warning', 'error'].includes(message.type())) errors.push(message.text()); });
      const requests = [];
      let holdResponse = true, releaseResponse, failReport = false;
      await page.route('**/v1/chat/completions', async route => {
        const body = route.request().postDataJSON(), sentence = JSON.parse(body.messages.at(-1).content);
        requests.push(sentence.sentence_id);
        assert.equal(body.model, 'gemini-3.8-flash-high');
        assert.equal(body.max_tokens, 800); assert.equal(body.reasoning_effort, 'low');
        if (holdResponse) await new Promise(resolve => { releaseResponse = resolve; });
        const content = failReport ? 'malformed report' : JSON.stringify({
          sentence_id: sentence.sentence_id, sentence_text: sentence.text,
          phonetics: [{ type: 'weak', label: '弱读', tokens: 'to', ipa: '/tə/', explanation: '舌尖轻触齿龈，听短元音。' }],
          listening_key_tips: '抓住重读词，再听弱读。', chunk_breakdown: [{ en: sentence.text, zh: '听力测试意群。' }]
        });
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' }); await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
      await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      const sentences = await call(`
        const start=s.currentListeningUnit.audio_start_ms+1000;
        const sentences=Array.from({length:5},(_,i)=>({sentence_id:'prewarm-'+i,start_ms:start+i*30000,end_ms:start+(i+1)*30000,text:'Listen to sentence number '+i+'.'}));
        s.currentListeningUnit.transcript=sentences;s.seekAudioToMs(start);s.audioPlaying=false;return sentences;
      `);
      // The seek path starts native playback; pause after that asynchronous handoff settles.
      await page.waitForFunction(() => document.querySelector('audio')?.paused === false);
      await page.locator('audio').evaluate(el => el.pause());
      await page.waitForFunction(`${storeExpression}.audioPlaying === false`);
      await page.locator('audio').evaluate(el => { el.playbackRate = .25; });
      await page.locator('.transcript-toggle-btn').click(); await page.waitForTimeout(1700);
      assert.deepEqual(requests, [], 'Paused playback must not prefetch');
      await call('s.audioPlaying=true');
      await page.waitForTimeout(900);
      await call(`s.seekAudioToMs(${sentences[1].start_ms})`);
      await page.waitForTimeout(900);
      assert.deepEqual(requests, [], 'Quick sentence changes must reset debounce');
      await page.waitForFunction(() => document.querySelector('audio')?.paused === false);
      for (let i = 0; i < 30 && !requests.length; i++) await page.waitForTimeout(100);
      assert.deepEqual(requests, ['prewarm-1'], 'Current sentence must warm without opening the coach');
      const row = id => page.locator(`[data-sentence-id="${id}"]`);
      await row('prewarm-1').locator('.acoustic-lens-inline-btn').click();
      const sheet = page.getByRole('dialog', { name: '原声透镜', exact: true });
      await sheet.locator('.coach-status').waitFor();
      assert.equal(requests.length, 1, 'Opening during prewarm must share its promise');
      releaseResponse(); holdResponse = false;
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      await sheet.getByRole('button', { name: '关闭原声透镜', exact: true }).click();
      await sheet.waitFor({ state: 'detached' });
      await page.evaluate(() => {
        window.coachLoadingSeen = false;
        window.coachObserver = new MutationObserver(() => { if (document.querySelector('.coach-status')) window.coachLoadingSeen = true; });
        window.coachObserver.observe(document.body, { childList: true, subtree: true });
      });
      const started = Date.now();
      await row('prewarm-1').locator('.acoustic-lens-inline-btn').click();
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      const cachedOpenMs = Date.now() - started;
      assert.equal(await page.evaluate(() => window.coachLoadingSeen), false, 'A warmed report must render without a loading frame');
      assert.equal(requests.length, 1);
      await page.evaluate(() => window.coachObserver.disconnect());
      await sheet.getByRole('button', { name: '关闭原声透镜', exact: true }).click(); await sheet.waitFor({ state: 'detached' });

      failReport = true;
      await call(`s.seekAudioToMs(${sentences[2].start_ms})`);
      for (let i = 0; i < 35 && requests.length < 2; i++) await page.waitForTimeout(100);
      assert.deepEqual(requests, ['prewarm-1', 'prewarm-2']);
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.listening-coach-overlay').count(), 0, 'Failed prewarm must not open an error UI');
      failReport = false;
      await row('prewarm-2').locator('.acoustic-lens-inline-btn').click();
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      assert.equal(requests.length, 3, 'Foreground click can retry a failed prewarm');
      await sheet.getByRole('button', { name: '关闭原声透镜', exact: true }).click(); await sheet.waitFor({ state: 'detached' });
      await call(`s.seekAudioToMs(${sentences[3].start_ms})`); await page.waitForTimeout(500);
      await call('s.audioPlaying=false'); await page.waitForTimeout(1800);
      assert.equal(requests.length, 3, 'Pausing must cancel scheduled warmup');
      await call(`s.seekAudioToMs(${sentences[4].start_ms});s.audioPlaying=true`); await page.waitForTimeout(300);
      await page.locator('.back-action-btn').click(); await page.waitForTimeout(1800);
      assert.equal(requests.length, 3, 'Leaving the workspace must cancel scheduled warmup');
      results.push({ width, cachedOpenMs, noLoadingFrame: true, requests, debounce: true, silentFailure: true, pauseAndUnmount: true });
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, results, errors }, null, 2));
  } finally {
    await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
