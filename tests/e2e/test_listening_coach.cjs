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
  const checks = [], errors = [], metrics = [];
  try {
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
      const file = path.resolve(root, 'dist', '.' + req.url.split('?')[0]);
      if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) return fs.createReadStream(file).pipe(res);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(root, 'dist/index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: true });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'warning') errors.push(message.text()); });
      const requests = [];
      let failReport = false, holdReply = false, releaseReply, replyReceived;
      await page.route('**/v1/chat/completions', async route => {
        const body = route.request().postDataJSON();
        requests.push(body);
        assert.equal(body.model, 'gemini-3.8-flash-high');
        let content;
        if (body.response_format && failReport) content = 'invalid report';
        else if (body.response_format) {
          const sentence = JSON.parse(body.messages.at(-1).content);
          content = JSON.stringify({
            sentence_id: sentence.sentence_id, sentence_text: sentence.text,
            phonetics: [{ type: 'linking', label: '连读', tokens: "all I'm", ipa: '/ɔːl aɪm/', explanation: '词尾辅音可能衔接到后面的元音，请对照录音。' }],
            listening_key_tips: '先抓住重读信息，再跟随录音练习。', chunk_breakdown: [{ en: sentence.text, zh: '这就是我要说的全部。' }]
          });
        } else {
          if (holdReply) await new Promise(resolve => { releaseReply = resolve; replyReceived(); });
          content = '**失爆**不一定是省音。\n\n1. 保留闭塞。\n2. 听前后元音。\n\n<img src=x onerror=alert(1)>';
        }
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
      await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      const sentences = await call(`
        const start=s.currentListeningUnit.audio_start_ms+1000;
        const lines=[
          {sentence_id:0,start_ms:start,end_ms:start+1000,text:"That's all I'm going to say."},
          {sentence_id:1,start_ms:start+900,end_ms:start+2000,text:'What do you want to hear?'},
          {sentence_id:2,start_ms:start+2500,end_ms:start+3500,text:'Listen to the final sentence.'}
        ];
        s.currentListeningUnit.transcript=lines;
        s.seekAudioToMs(start);s.audioPlaying=false;
        return lines;
      `);
      await page.waitForTimeout(400);
      const toggle = page.locator('.loop-toggle-btn');
      assert.equal(await toggle.getAttribute('data-loop-mode'), 'none');
      await toggle.click();
      assert.equal(await toggle.getAttribute('data-loop-mode'), 'unit');
      await toggle.click();
      assert.equal(await toggle.getAttribute('data-loop-mode'), 'sentence');
      await page.locator('.transcript-toggle-btn').click();
      await page.locator('.transcript-panel').waitFor();
      await page.locator('audio').evaluate(el => {
        window.loopSeeks = [];
        el.addEventListener('seeked', () => window.loopSeeks.push(el.currentTime * 1000));
      });
      const row = id => page.locator(`.transcript-sentence[data-sentence-id="${id}"]`);
      await row(0).locator('.transcript-position').click();
      await page.waitForFunction(start => window.loopSeeks.filter(ms => Math.abs(ms - start) < 100).length >= 3, sentences[0].start_ms);
      assert.equal(await page.locator('audio').evaluate(el => el.paused), false);
      assert.equal(await row(0).locator('.sentence-loop-badge').innerText(), '循环中');
      assert.equal(await page.locator('.transcript-sentence.active').getAttribute('data-sentence-id'), '0');
      await row(1).locator('.transcript-position').click();
      await page.waitForFunction(start => window.loopSeeks.filter(ms => Math.abs(ms - start) < 100).length >= 2, sentences[1].start_ms);
      assert.equal(await row(1).locator('.sentence-loop-badge').innerText(), '循环中');
      assert.equal(await row(0).locator('.sentence-loop-badge').count(), 0);
      assert.equal(await call('return s.focusedListeningSentenceId'), 1, 'overlapping timestamps must retain the explicitly selected sentence');
      await page.locator('.play-main-btn').click();
      const pausedAt = await page.locator('audio').evaluate(el => el.currentTime);
      await page.waitForTimeout(450);
      assert.equal(await page.locator('audio').evaluate(el => el.currentTime), pausedAt);
      metrics.push({ viewport, seeks: await page.evaluate(() => window.loopSeeks) });
      checks.push(`${viewport.width}: native audio repeats the pinned sentence, retargets on click and stays paused when requested`);

      await row(0).locator('.transcript-position').click();
      await page.locator('.play-main-btn').click();
      await row(0).locator('.acoustic-lens-inline-btn').click();
      const sheet = page.getByRole('dialog', { name: '原声透镜', exact: true });
      await sheet.waitFor();
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      assert.equal(await page.locator('#app').evaluate(el => el.inert), true);
      assert.equal(await sheet.locator('.coach-sentence-card p').innerText(), sentences[0].text);
      fs.mkdirSync(path.join(root, 'verification/listening-coach'), { recursive: true });
      await page.screenshot({ path: path.join(root, `verification/listening-coach/analysis-${viewport.width}.png`), fullPage: true });
      await sheet.locator('.coach-phenomenon summary').click();
      assert.equal(await sheet.locator('.coach-phenomenon').getAttribute('open'), '');
      await sheet.getByRole('button', { name: '为什么听不到辅音尾音？', exact: true }).click();
      await sheet.locator('.coach-message.assistant').waitFor();
      assert.equal(await sheet.locator('.coach-message.assistant strong').first().innerText(), '原声透镜');
      assert.equal(await sheet.locator('.coach-markdown strong').last().innerText(), '失爆');
      assert.equal(await sheet.locator('.coach-markdown img').count(), 0);
      await sheet.getByLabel('关于这句，你想问什么？').fill('请再解释一次。');
      await sheet.getByRole('button', { name: '发送给原声透镜', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.coach-message.assistant').length === 2);
      assert.equal(requests.at(-1).messages.slice(-2)[0].role, 'assistant');
      assert.ok(requests.at(-1).messages.some(message => message.role === 'user' && message.content === '为什么听不到辅音尾音？'));
      const box = await sheet.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 1);
      assert.equal(await sheet.evaluate(el => el.scrollWidth > el.clientWidth), false);
      fs.mkdirSync(path.join(root, 'verification/listening-coach'), { recursive: true });
      await page.screenshot({ path: path.join(root, `verification/listening-coach/sheet-${viewport.width}.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      assert.equal(await page.locator('#app').evaluate(el => el.inert), false);
      assert.equal(await page.locator('.transcript-panel').count(), 1, 'Escape closes only the coach');
      const before = requests.length;
      await row(0).locator('.acoustic-lens-inline-btn').click();
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      assert.equal(requests.length, before, 'reopening must use the local report cache');
      await sheet.getByRole('button', { name: '听原句', exact: true }).click();
      assert.equal(await page.locator('audio').evaluate(el => el.paused), false);
      await sheet.getByRole('button', { name: '关闭原声透镜', exact: true }).click();
      await sheet.waitFor({ state: 'detached' });
      await toggle.click();
      assert.equal(await toggle.getAttribute('data-loop-mode'), 'none');
      await page.locator('audio').evaluate(el => el.pause());
      checks.push(`${viewport.width}: coach shows report and expandable IPA, supports safe Markdown follow-ups with history, cached reopen, original audio and modal focus restoration`);

      failReport = true;
      // This error scenario needs a new identity even if playback already warmed the original text.
      sentences[2].text = 'Listen to the final sentence and check the pronunciation again.';
      await call(`s.currentListeningUnit.transcript[2].text=${JSON.stringify(sentences[2].text)}`);
      await row(2).locator('.transcript-position').click();
      await page.locator('.play-main-btn').click();
      await row(2).locator('.acoustic-lens-inline-btn').click();
      await sheet.getByRole('button', { name: '重新分析', exact: true }).waitFor();
      failReport = false;
      await sheet.getByRole('button', { name: '重新分析', exact: true }).click();
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      assert.equal(await sheet.locator('.coach-sentence-card p').innerText(), sentences[2].text);
      holdReply = true;
      const held = new Promise(resolve => { replyReceived = resolve; });
      await sheet.getByRole('button', { name: '请标出这句的逻辑重音', exact: true }).click();
      await held;
      await call('s.setListeningUnit(0,1)');
      await sheet.waitFor({ state: 'detached' });
      releaseReply();
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.listening-coach-sheet').count(), 0);
      assert.equal(await page.locator('#app').evaluate(el => el.inert), false);
      checks.push(`${viewport.width}: malformed report has a working retry; switching units closes the coach and discards a late answer`);
      await context.close();
    }
    assert.deepEqual(errors, [], 'browser must have no runtime errors or Vue warnings');
    fs.writeFileSync(path.join(root, 'verification/listening-coach/results.json'), JSON.stringify({ checks, metrics, errors }, null, 2) + '\n');
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
