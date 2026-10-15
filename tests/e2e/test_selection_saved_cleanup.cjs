// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_selection_saved_cleanup.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const storeExpression = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')";
const fixture = buildSync({ stdin: { resolveDir: root, loader: 'ts', contents: "import * as storage from './src/services/storage';window.fixture=storage;" }, bundle: true, write: false, platform: 'browser', format: 'iife' }).outputFiles[0].text;
const rate = 8000, audio = Buffer.alloc(44 + 1800 * rate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let server, browser, activePage;
  const checks = [], errors = [];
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
      if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) return fs.createReadStream(file).pipe(res);
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(path.join(root, 'dist/index.html')));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const mobile = viewport.width < 600;
      const context = await browser.newContext({ viewport, hasTouch: true, isMobile: mobile });
      const page = await context.newPage(); page.setDefaultTimeout(18000);
      activePage = page;
      console.log(`Checking selection at ${viewport.width}px`);
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/v1/chat/completions', route => route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ definitions: [{ pos: 'n.', meaning: '测试释义' }], currentIndex: 0 }) } }] } }));
      const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' }); await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.addScriptTag({ content: fixture });
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
      await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
      await page.locator('.transcript-toggle-btn').click(); await page.waitForTimeout(320);
      const list = page.locator('.transcript-list');
      const rowIndex = await list.locator('.transcript-sentence').evaluateAll(rows => rows.findIndex(row => row.querySelectorAll('.word-token').length >= 7));
      assert.ok(rowIndex >= 0, 'Need a sentence with enough words to expand twice');
      const firstRow = list.locator('.transcript-sentence').nth(rowIndex);
      const otherRow = list.locator('.transcript-sentence').nth(rowIndex === 0 ? 1 : 0);
      const word = firstRow.locator('.word-token').nth(2), nextWord = firstRow.locator('.word-token').nth(3);
      const text = (await word.innerText()).trim(), phrase = `${text} ${(await nextWord.innerText()).trim()}`;
      await page.evaluate(async ({ text, phrase }) => {
        await window.fixture.saveWordToNotebook({ word: `  ${text.toUpperCase()}  `, sentence_context: 'Original context', sense_zh: 'Original meaning' });
        await window.fixture.saveWordToNotebook({ word: phrase.toUpperCase(), sentence_context: 'Phrase context', sense_zh: 'Phrase meaning' });
      }, { text, phrase });
      const notebookBefore = await page.evaluate(() => window.fixture.getVocabularyList());
      const cdp = mobile ? await context.newCDPSession(page) : null;
      const hold = async locator => {
        await locator.scrollIntoViewIfNeeded();
        const expected = (await locator.innerText()).trim();
        const box = await locator.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
        if (mobile) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          await page.waitForTimeout(750);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(750); await page.mouse.up();
        }
        await page.locator('.custom-selection-popover').waitFor();
        assert.equal(await page.locator('.selection-text').innerText(), expected, 'Native long press must select the requested word');
        assert.equal(await page.locator('.selection-handle').count(), 2);
      };
      const saved = async expected => {
        await page.waitForFunction(expected => {
          const button = document.querySelector('.custom-selection-popover .save-btn');
          return button && button.classList.contains('is-saved') === expected;
        }, expected);
        assert.equal((await page.locator('.save-btn').innerText()).trim(), expected ? '✓ 已收藏' : '★ 收藏');
      };
      const clear = async action => {
        await page.evaluate(() => {
          const range = document.createRange(); range.selectNodeContents(document.querySelector('.selection-text'));
          getSelection().removeAllRanges(); getSelection().addRange(range);
        });
        await action(); await page.locator('.custom-selection-popover').waitFor({ state: 'detached' });
        assert.equal(await page.locator('.selection-handle,.handle-pin,.word-token.is-selected').count(), 0);
        assert.equal(await page.evaluate(() => getSelection().rangeCount), 0);
      };
      await hold(word); await saved(true);
      await page.locator('.save-btn').click();
      assert.equal(await page.locator('.save-status').innerText(), '已在生词本中');
      assert.deepEqual(await page.evaluate(() => window.fixture.getVocabularyList()), notebookBefore, 'An already saved click must preserve notebook content and review metadata');
      await page.getByTitle('向右扩大选词', { exact: true }).click(); await saved(true);
      assert.equal(await page.locator('.selection-text').innerText(), phrase);
      await page.getByTitle('向右扩大选词', { exact: true }).click(); await saved(false);
      await page.getByTitle('向右收缩', { exact: true }).click(); await saved(true);
      checks.push(`${viewport.width}: normalized saved word and phrase are recognized on open/expand/shrink; saved click gives feedback without rewriting records`);
      await clear(() => page.locator('.popover-close-btn').click());

      // Keep the popover open while notebook writes/deletes happen elsewhere.
      await hold(word); await saved(true);
      await page.evaluate(async text => {
        const entries = await window.fixture.getVocabularyList();
        for (const entry of entries.filter(entry => entry.word.trim().toLowerCase() === text.toLowerCase())) await window.fixture.removeWordFromNotebook(entry.word);
      }, text);
      await saved(false);
      await page.locator('.save-btn').click(); await saved(true);
      await clear(() => page.locator('.popover-close-btn').click());
      await hold(word); await saved(true);
      checks.push(`${viewport.width}: open popover follows external deletion; saving and reopening preserve saved state`);
      await clear(() => page.locator('.transcript-panel-header h3').click());

      await hold(word);
      await clear(() => list.dispatchEvent('wheel', { deltaY: 60 }));
      await hold(word);
      await clear(() => otherRow.locator('.transcript-position').dispatchEvent('click'));
      await call('s.audioPlaying=false'); await page.waitForFunction(() => document.querySelector('audio').paused);
      await list.evaluate(el => { el.scrollTop = 0; });
      await hold(word);
      await clear(() => page.locator('.selection-handle.handle-right').dispatchEvent('touchcancel'));
      checks.push(`${viewport.width}: close, background, wheel, sentence switch and handle cancellation remove every handle, highlight and native range`);

      await page.locator('.full-transcript-btn').click(); await page.waitForTimeout(280);
      await hold(word);
      const candidate = await list.locator('.transcript-sentence').evaluateAll((rows, selected) => {
        for (let index = 0; index < rows.length; index++) {
          if (index === selected) continue;
          const words = rows[index].querySelectorAll('.word-token');
          for (let word = 0; word < words.length; word++) {
            const rect = words[word].getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            if (document.elementFromPoint(x, y)?.closest('.word-token') === words[word]) return { row: index, word };
          }
        }
      }, rowIndex);
      assert.ok(candidate, 'Need an unobscured word in another sentence for native ownership transfer');
      const replacement = list.locator('.transcript-sentence').nth(candidate.row).locator('.word-token').nth(candidate.word);
      await hold(replacement);
      assert.equal(await firstRow.locator('.selection-handle').count(), 0);
      assert.equal(await page.locator('.selection-handle').count(), 2);
      await clear(() => page.locator('.transcript-toggle-btn').click());
      checks.push(`${viewport.width}: native long press transfers ownership; closing the transcript unmounts all handles`);

      // A cold page load hydrates membership without visiting the notebook screen.
      await page.reload(); await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.waitForFunction(`${storeExpression}.sessionReady`);
      if (!(await page.locator('.transcript-list').count())) {
        if (await page.locator('.listening-home').count()) await page.locator('.listening-home .task-primary:enabled').click();
        else {
          await page.locator('.bottom-tab-bar').getByRole('button', { name: /听力/ }).click();
          await page.locator('.listening-home .task-primary:enabled').click();
        }
        await page.locator('.transcript-toggle-btn').click();
      }
      await page.waitForTimeout(320); await hold(word); await saved(true);
      checks.push(`${viewport.width}: cold reload recognizes notebook membership before a notebook visit`);
      console.log(`PASS ${viewport.width}px: saved membership, live updates, cleanup, ownership transfer and cold reload`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, checks }, null, 2));
  } catch (error) {
    await activePage?.screenshot({ path: '/tmp/cet6-selection-failure.png' }).catch(() => {});
    console.error(JSON.stringify({ completedChecks: checks, errors }, null, 2));
    throw error;
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
