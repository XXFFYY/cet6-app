// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_acoustic_lens.cjs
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
  let server, browser, activePage;
  const results = [], errors = [];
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
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(process.env.LENS_TEST_HTML || path.join(root, 'dist/index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const width of [320, 390, 1280]) for (const reducedMotion of ['no-preference', 'reduce']) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 600, isMobile: width < 600, reducedMotion });
      const page = await context.newPage(); activePage = page; page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (['warning', 'error'].includes(message.type())) errors.push(message.text()); });
      const requests = [];
      await page.route('**/v1/chat/completions', async route => {
        const body = route.request().postDataJSON(); requests.push(body);
        let content;
        if (body.response_format) {
          const sentence = JSON.parse(body.messages.at(-1).content);
          assert.equal(body.model, 'gemini-3.8-flash-high'); assert.equal(body.max_tokens, 800);
          content = JSON.stringify({ sentence_id: sentence.sentence_id, sentence_text: sentence.text,
            phonetics: [], listening_key_tips: '抓重读词，听弱读。', chunk_breakdown: [{ en: sentence.text, zh: '原声意群。' }] });
        } else content = [...body.messages.at(-1).content.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match => `[ITEM_${match[1]}] 已验证译文。`).join('\n');
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' }); await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
      await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      const source = await call(`
        const unit=s.currentListeningUnit,start=unit.audio_start_ms+1000;
        const numbers=unit.questions.map(q=>q.number);unit.questions.forEach(q=>q.audio_stem=null);
        const texts=['We need to listen carefully to the rhythm of this conversation.','The last few words carry the most important information.',
          'Question '+numbers[0]+'. What do we learn about the speaker?','What do we learn about the speaker?',
          'Question '+numbers[1]+'.','What does the woman suggest?'];
        unit.transcript=texts.map((text,i)=>({sentence_id:i+1,start_ms:start+i*30000,end_ms:start+(i+1)*30000,text}));
        s.seekAudioToMs(start);return {numbers,texts};
      `);
      await page.waitForFunction(() => document.querySelector('audio')?.paused === false);
      await page.locator('audio').evaluate(el => el.pause()); await page.waitForFunction(`${storeExpression}.audioPlaying === false`);
      const bar = page.getByRole('navigation', { name: '本单元题号', exact: true });
      const stem = bar.getByRole('button', { name: '题目', exact: true });
      await page.locator('.transcript-toggle-btn').click(); await page.locator('.full-transcript-btn').click();
      await page.waitForTimeout(280);
      const boundary = await page.locator('.listening-transcript-sheet').evaluate(el => ({ top: el.getBoundingClientRect().top, barBottom: document.querySelector('.unit-questions-bar').getBoundingClientRect().bottom }));
      assert.ok(boundary.top >= boundary.barBottom - 1, 'Full transcript must leave the entire question bar accessible');
      await stem.click(); await page.locator('.asr-stem').waitFor();
      assert.equal(await page.locator('.transcript-panel').count(), 0);
      assert.equal(await page.locator('.listening-quiz-viewport').evaluate(el => el.inert), false);
      assert.equal(await page.locator('.asr-stem').innerText(), 'What do we learn about the speaker?');
      const stemStyle = await page.locator('.asr-stem').evaluate(el => {
        const style = getComputedStyle(el), primary = document.createElement('span');
        primary.style.color = 'var(--ink-primary)'; el.append(primary);
        const primaryColor = getComputedStyle(primary).color; primary.remove();
        return { fontSize: style.fontSize, fontWeight: style.fontWeight, lineHeight: parseFloat(style.lineHeight), color: style.color, primaryColor, overflow: el.scrollWidth > el.clientWidth };
      });
      assert.equal(stemStyle.fontSize, '15.5px'); assert.equal(stemStyle.fontWeight, '600');
      assert.ok(Math.abs(stemStyle.lineHeight - 15.5 * 1.55) < .01);
      assert.equal(stemStyle.color, stemStyle.primaryColor); assert.equal(stemStyle.overflow, false);
      assert.equal((await page.locator('.asr-stem').innerText()).match(/What do we learn/g).length, 1);
      await bar.getByRole('button', { name: '翻译', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.stem-translation')?.textContent.includes('已验证译文'));
      assert.equal(await page.locator('.stem-translation').evaluate(el => getComputedStyle(el).fontSize), '13.5px');
      assert.equal(await page.locator('.q-stem-content').evaluate(el => el.scrollWidth > el.clientWidth), false);
      await bar.getByRole('button', { name: `Q${source.numbers[1]}`, exact: true }).click();
      assert.match(await page.locator('.asr-stem').innerText(), /What does the woman suggest\?/);
      await bar.getByRole('button', { name: `Q${source.numbers[2]}`, exact: true }).click();
      assert.match(await page.locator('.asr-empty').innerText(), /结合下方选项作答/);
      assert.equal(await page.locator('.stem-translation').count(), 0);
      await stem.click();
      await page.locator('.transcript-toggle-btn').click(); await page.waitForTimeout(280);

      const buttons = page.locator('.acoustic-lens-inline-btn');
      assert.equal(await buttons.count(), source.texts.length);
      assert.equal(await page.locator('.listening-coach-trigger,.transcript-sentence-tools').count(), 0);
      const inactive = buttons.nth(1);
      const icon = await inactive.evaluate(el => { const style = getComputedStyle(el); return { display: style.display, width: el.offsetWidth, height: el.offsetHeight, opacity: style.opacity, margin: style.marginLeft, parent: el.parentElement.className }; });
      assert.deepEqual(icon, { display: 'inline-flex', width: 22, height: 22, opacity: '0.45', margin: '6px', parent: 'transcript-text' });
      const active = buttons.first();
      const animation = await active.evaluate(el => getComputedStyle(el).animationName);
      if (reducedMotion === 'reduce') assert.equal(animation, 'none');
      else assert.match(animation, /^acousticLensGlow(?:-|$)/);
      const time = await call('return s.audioCurrentTimeMs');
      await inactive.click();
      const sheet = page.getByRole('dialog', { name: '原声透镜', exact: true });
      await sheet.getByText('按意群拆开', { exact: true }).waitFor();
      assert.equal(await sheet.locator('.coach-sentence-card p').innerText(), source.texts[1]);
      assert.equal(await sheet.getByText('深入追问', { exact: true }).count(), 1);
      assert.ok(!(await sheet.innerText()).includes('教练'));
      assert.equal(await sheet.getByRole('button', { name: '发送给原声透镜', exact: true }).count(), 1);
      assert.equal(await call('return s.audioCurrentTimeMs'), time, 'Lens icon must not bubble into row playback');
      assert.equal(await page.locator('audio').evaluate(el => el.paused), true);
      if (reducedMotion === 'no-preference' && width !== 320) await page.screenshot({ path: `/tmp/cet6-acoustic-lens-drawer-${width}.png` });
      await sheet.getByRole('button', { name: '关闭原声透镜', exact: true }).click(); await sheet.waitFor({ state: 'detached' });
      if (width === 1280) {
        await inactive.hover(); await page.waitForTimeout(250);
        assert.equal(await inactive.evaluate(el => getComputedStyle(el).opacity), '1');
        const transform = await inactive.evaluate(el => getComputedStyle(el).transform);
        assert.equal(transform === 'none', reducedMotion === 'reduce');
      }
      assert.equal(await page.locator('.transcript-panel').evaluate(el => el.scrollWidth > el.clientWidth), false);
      if (reducedMotion === 'no-preference' && width !== 320) await page.screenshot({ path: `/tmp/cet6-acoustic-lens-inline-${width}.png` });
      await page.locator('.loop-toggle-btn').click(); await page.locator('.loop-toggle-btn').click();
      assert.equal(await page.locator('.transcript-sentence-tools').count(), 1);
      assert.equal(await page.locator('.transcript-sentence-tools .sentence-loop-badge').count(), 1);
      results.push({ width, reducedMotion, questionButton: true, inferredTranslation: true, inlineLens: true, noPlaybackBubbling: true, reducedMotionRespected: true });
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, results, errors }, null, 2));
  } catch (error) {
    await activePage?.screenshot({ path: '/tmp/cet6-acoustic-lens-failure.png' }).catch(() => {});
    throw error;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})().catch(error => { console.error(error); process.exitCode = 1; });
