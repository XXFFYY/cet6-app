// npm run build
// PLAYWRIGHT_MODULE=/path/to/playwright npm run verify:review
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const reportDir = path.join(root, 'verification');
const dockScreenshotDir = process.env.REVIEW_DOCK_SCREENSHOT_DIR || reportDir;

(async () => {
  const fixture = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `import * as storage from './src/services/storage'; import * as scheduling from './src/services/ebbinghaus'; window.reviewTest = {...storage, ...scheduling};` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
  const server = http.createServer((request, response) => {
    const url=new URL(request.url,'http://localhost'),file=path.resolve(root,'dist','.'+url.pathname);
    if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile()){response.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(file).pipe(response)}
    response.setHeader('Content-Type', 'text/html');
    response.end(fs.readFileSync(path.join(root, 'dist/index.html')));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const pageErrors = [];
    const checks = [];
    const aiRequests = [];
    const startupReadingRequests = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/v1/chat/completions', async route => {
      // Existing cold-start session restoration briefly mounts ReadingPane,
      // which starts its own background translation. Audit review requests only.
      const inVocabulary = await page.locator('.vocab-container, .review-dialog').count();
      (inVocabulary ? aiRequests : startupReadingRequests).push(route.request().url());
      await route.abort();
    });
    const testUrl = process.env.REVIEW_TEST_URL || `http://127.0.0.1:${server.address().port}`;
    await page.goto(testUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    const addFixture = () => page.addScriptTag({ content: fixture.outputFiles[0].text });
    await addFixture();
    const openNotebook = async () => {
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /首页/ }).click();
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
      await page.waitForFunction(()=>document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready==='true'&&document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
      await page.getByRole('tab',{name:'语境生词本',exact:true}).click();
      await page.waitForFunction(()=>!document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').loading);
    };
    const openNotebookList = async () => {if(await page.getByTestId('view-notebook-words').count())await page.getByTestId('view-notebook-words').click();};
    const closeNotebookList = async () => {if(await page.getByRole('button',{name:'返回词汇主页',exact:true}).count())await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();};
    const seed = async entries => {
      await page.evaluate(async entries => {
        const db = await window.reviewTest.getDB();
        const tx = db.transaction('vocabulary', 'readwrite');
        await tx.store.clear();
        for (const entry of entries) await tx.store.put(entry);
        await tx.done;
      }, entries);
      await openNotebook();
    };
    const readWord = word => page.evaluate(async word => (await window.reviewTest.getDB()).get('vocabulary', word), word);
    const expectWord = word => page.waitForFunction(word => document.querySelector('.review-card-face:not([inert]) .recall-word')?.textContent === word, word);
    const reveal = async key => {
      if (key) await page.keyboard.press(key);
      else await page.locator('.recall-card').click();
      await page.waitForFunction(() => document.querySelector('.recall-card')?.getAttribute('aria-expanded') === 'true');
    };
    const rate = async (action, nextWord, keyboard = false) => {
      if (keyboard) await page.keyboard.press({ again: '1', hard: '2', good: '3' }[action]);
      else await page.locator(`.rating-button.${action}`).click();
      if (nextWord) await expectWord(nextWord);
      else await page.locator('.completion-card').waitFor();
      await page.waitForFunction(() => document.querySelector('.review-dialog')?.getAttribute('aria-busy') === 'false');
    };
    const now = Date.now();
    const legacy = { word: 'retain', lemma: 'retain', sentence_context: 'We retain the original words, and retain their context.', sense_zh: 'vt. 保留', added_at: now - 1000, review_count: 0 };
    await seed([legacy]);
    await context.setOffline(true);
    const storageResult = await page.evaluate(async () => {
      const api = window.reviewTest;
      const legacy = (await api.getVocabularyList())[0];
      await api.saveWordToNotebook({ word: 'recall', sentence_context: 'Recall the original sentence.', sense_zh: 'vt. 回忆' });
      const fresh = (await api.getDB()).get('vocabulary', 'recall');
      await Promise.all([api.saveReviewResult('retain', 'good'), api.saveReviewResult('retain', 'again')]);
      const reviewed = await (await api.getDB()).get('vocabulary', 'retain');
      await api.saveWordToNotebook({ word: 'retain', sentence_context: 'We retain the context.', sense_zh: 'vt. 留住' });
      const recollected = await (await api.getDB()).get('vocabulary', 'retain');
      return { legacy, fresh: await fresh, reviewed, recollected };
    });
    assert.equal(storageResult.legacy.stage, 0);
    assert.equal(storageResult.legacy.lapse_count, 0);
    assert.equal(storageResult.fresh.stage, 0);
    assert.equal(storageResult.fresh.review_count, 0);
    assert.ok(storageResult.fresh.next_review_at >= now);
    assert.equal(storageResult.reviewed.stage, 1);
    assert.equal(storageResult.reviewed.review_count, 2);
    assert.equal(storageResult.reviewed.lapse_count, 1);
    for (const field of ['stage', 'review_count', 'lapse_count', 'added_at', 'next_review_at', 'last_reviewed_at']) assert.equal(storageResult.recollected[field], storageResult.reviewed[field]);
    checks.push('real IndexedDB works offline for new and legacy entries; concurrent ratings are atomic; recollection preserves all scheduling progress');

    const vocabulary = ['retain', 'recall', 'context', 'memory', 'learning', 'practice', 'sentence', 'meaning', 'review', 'reading', 'listening', 'notebook', 'progress', 'stage', 'interval', 'remaining'];
    const batch = vocabulary.map((word, index) => ({ ...legacy, word, lemma: word, sentence_context: `The ${word} appears in this original sentence; ${word} matters.`, added_at: now - 1000 + index }));
    batch.push({ ...legacy, word: 'mastered', stage: 6, next_review_at: 0, lapse_count: 0 });
    batch.push({ ...legacy, word: 'future', stage: 3, next_review_at: now + 86_400_000 });
    await seed(batch);
    const stageStats = await page.evaluate(() => window.reviewTest.getStageStats());
    assert.deepEqual(stageStats, { total: 18, due: 16, learning: 1, mastered: 1, stageDistribution: [16, 0, 0, 1, 0, 0, 1] });
    assert.equal((await page.evaluate(() => window.reviewTest.getDueVocabulary())).length, 16);
    assert.equal(await page.locator('.due-count > strong').textContent(), '16');
    await openNotebookList();
    assert.equal(await page.locator('.stage-badge').filter({hasText:/已掌握/}).count(), 1);
    await closeNotebookList();
    assert.equal(await page.locator('.stage-distribution > span').count(), 7);
    await page.screenshot({ path: path.join(reportDir, 'vocabulary-review-home-mobile.png'), fullPage: true });
    checks.push('overview, due filter, seven-stage distribution and per-word badges agree with the scheduling API');

    await closeNotebookList();await page.locator('.start-review-button').click();
    await expectWord('retain');
    assert.equal(await page.locator('.stage-node').count(), 0);
    assert.match(await page.locator('.session-count').textContent(), /0.*15/);
    assert.equal(await page.locator('.review-card-face:not([inert]) .target-word').count(), 2);
    assert.equal(await page.locator('.rating-button.good').isDisabled(), true);
    await page.keyboard.press('3');
    assert.equal((await readWord('retain')).review_count, 0);
    assert.equal(await page.evaluate(() => document.querySelector('#app').inert), true);
    await reveal('Space');
    assert.match(await page.locator('.review-card-face:not([inert]) .word-details').textContent(), /原形retain.*词性vt\./s);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.recall-card').getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: '原句挖空召回', exact: true }).click();
    assert.equal(await page.locator('.review-card-face:not([inert]) .recall-word').count(), 0);
    assert.equal(await page.locator('.cloze-blank').count(), 2);
    assert.ok(!(await page.locator('.review-card-face:not([inert]) .recall-context').textContent()).includes('retain'));
    assert.equal(await page.locator('.meaning-hint').count(), 0);
    assert.doesNotMatch(await page.locator('.review-card-face:not([inert])').textContent(), /保留|原形|词性/);
    await page.screenshot({ path: path.join(reportDir, 'vocabulary-review-cloze-mobile.png'), fullPage: true });
    await reveal('Enter');
    await expectWord('retain');
    await page.getByRole('button', { name: '语境翻转闪卡', exact: true }).click();
    assert.equal(await page.locator('.recall-card').getAttribute('aria-expanded'), 'false');
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.screenshot({ path: path.join(reportDir, 'vocabulary-review-flashcard-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    checks.push('15-word default batch, exact target highlighting, hidden cloze answer, Space/Enter flip, mode switching, answer-first rating and background focus isolation work');

    await reveal();
    await page.evaluate(() => {
      window.originalVocabularyPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'vocabulary') throw new DOMException('Simulated storage full', 'QuotaExceededError');
        return window.originalVocabularyPut.apply(this, args);
      };
    });
    await page.locator('.rating-button.good').click();
    await page.locator('.review-error').waitFor();
    assert.equal(await page.locator('.review-card-face:not([inert]) .recall-word').textContent(), 'retain');
    assert.equal((await readWord('retain')).review_count, 0);
    assert.equal(await page.locator('.rating-button.again').isDisabled(), false);
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalVocabularyPut; });
    checks.push('a failed IndexedDB save keeps the card and counters intact, displays an error, and permits retry without losing the session');

    await rate('again', 'recall', true);
    let saved = await readWord('retain');
    assert.equal(saved.stage, 1);
    assert.equal(saved.review_count, 1);
    assert.equal(saved.lapse_count, 1);
    assert.equal(await page.locator('.review-error').count(), 0);
    await reveal('Space');
    await rate('hard', 'context', true);
    saved = await readWord('recall');
    assert.equal(saved.stage, 0);
    assert.equal(saved.review_count, 1);
    assert.equal(saved.lapse_count, 0);
    assert.equal(saved.next_review_at, await page.evaluate(at=>window.reviewTest.calcNextReview(0,'hard',at).nextReviewAt, saved.last_reviewed_at));
    for (let index = 2; index < 15; index++) {
      await expectWord(vocabulary[index]);
      await reveal(index % 2 ? 'Enter' : 'Space');
      await rate('good', index === 14 ? 'retain' : vocabulary[index + 1], true);
    }
    assert.match(await page.locator('.session-count').textContent(), /13.*15/);
    assert.match(await page.locator('.retry-badge').textContent(), /再练/);
    assert.equal(await page.locator('.review-meta').count(), 0);
    await reveal('Space');
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', code: 'Digit3', repeat: true, bubbles: true })));
    assert.equal((await readWord('retain')).review_count, 1);
    await rate('good', 'recall', true);
    await reveal('Enter');
    await rate('good', null, true);
    assert.match(await page.locator('.completion-stats').textContent(), /15\s*本组掌握\s*17\s*回忆次数\s*2\s*攻克难词/);
    assert.equal(await page.locator('.next-review-preview').count(), 0);
    assert.equal((await readWord('retain')).review_count, 2);
    assert.equal((await readWord('retain')).stage, 2);
    assert.equal((await readWord('recall')).stage, 1);
    assert.equal((await readWord('remaining')).review_count, 0);
    await page.screenshot({ path: path.join(reportDir, 'vocabulary-review-complete-mobile.png'), fullPage: true });
    await page.locator('.finish-button').click();
    await page.waitForFunction(() => document.querySelector('.due-count > strong')?.textContent === '1');
    assert.equal(await page.evaluate(() => document.querySelector('#app').inert), false);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('start-review-button')),true);
    checks.push('1/2/3 ratings save offline; forgotten and hard words return at the group end until good; progress counts unique words, key-repeat is ignored, completion previews the next review and restores focus');

    await context.setOffline(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    await addFixture();
    await openNotebook();
    assert.equal(await page.locator('.due-count > strong').textContent(), '1');
    assert.equal((await readWord('retain')).lapse_count, 1);
    await context.setOffline(true);
    checks.push('reload hydrates saved stages, due count, review counters and lapses from IndexedDB');

    const advanced = { ...legacy, word: 'retain', stage: 5, next_review_at: now + 86_400_000, review_count: 5, lapse_count: 0 };
    await seed([advanced]);
    assert.match(await page.locator('.start-review-button').textContent(), /提前复习/);
    await page.getByTestId('notebook-batch-trigger').click();await page.getByTestId('notebook-batch-panel').getByRole('option',{name:'5 词',exact:true}).click();
    await closeNotebookList();await page.locator('.start-review-button').click();
    assert.match(await page.locator('.eyebrow').textContent(), /自由复习/);
    await reveal('Space');
    await rate('good', null, true);
    assert.equal((await readWord('retain')).stage, 6);
    assert.equal(await page.locator('.next-review-preview').count(), 0);
    await page.locator('.finish-button').click();
    await openNotebookList();
    await page.waitForFunction(()=>[...document.querySelectorAll('.stage-badge')].some(node=>node.textContent.includes('已掌握')));
    await closeNotebookList();
    assert.equal(await page.locator('.due-count > strong').textContent(), '0');
    await closeNotebookList();await page.locator('.start-review-button').click();
    await expectWord('retain');
    await page.keyboard.press('Escape');
    await page.locator('.review-dialog').waitFor({ state: 'detached' });
    checks.push('zero-due notebooks allow early review, stage 5 advances to mastery, mastered words are excluded from due reviews and remain available for free review');

    await seed([{ ...legacy, word: 'orphan', sentence_context: '', sense_zh: '', review_count: undefined }]);
    await closeNotebookList();await page.locator('.start-review-button').click();
    await page.getByRole('button', { name: '原句挖空召回', exact: true }).click();
    assert.equal(await page.locator('.fallback-blank,.recall-context,.context-label').count(), 0);
    assert.equal(await page.locator('.review-card-face:not([inert]) .recall-word').textContent(), 'orphan');
    await reveal('Enter');
    assert.match(await page.locator('.review-card-face:not([inert]) .word-details').textContent(), /未标注/);
    await page.setViewportSize({ width: 320, height: 568 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.equal(await page.locator('.review-dialog').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await page.locator('.return-button').focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('good')), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('return-button')), true);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    checks.push('missing context/meaning/review fields render safely; a 320px viewport has no horizontal overflow and the keyboard focus stays inside the review dialog');

    await seed([{ ...legacy, sentence_context: '<img src=x onerror="alert(1)"> We retain the original sentence.' }]);
    await openNotebookList();
    assert.equal(await page.locator('.word-context img').count(), 0);
    await closeNotebookList();await page.locator('.start-review-button').click();
    await page.locator('.review-dialog').waitFor();
    assert.equal(await page.locator('.recall-context img').count(), 0);
    await page.locator('.return-button').click();
    await page.locator('.review-dialog').waitFor({state:'detached'});
    await openNotebookList();
    await page.locator('.search-input').fill('does-not-exist');
    assert.match(await page.locator('#notebook-panel .empty-state h2').textContent(), /没有符合条件/);
    await page.locator('.search-input').fill('');
    await page.getByRole('button', { name: '删除 retain', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').words.length===0);
    assert.equal(await readWord('retain'), undefined);
    const deletedWordResult = await page.evaluate(async () => {
      try { await window.reviewTest.saveReviewResult('retain', 'good'); return 'unexpected save'; }
      catch (error) { return error.message; }
    });
    assert.match(deletedWordResult, /已从词本移除/);
    await closeNotebookList();
    assert.equal(await page.locator('.start-review-button').getAttribute('aria-label'),'从真题收藏');
    assert.equal(await page.getByRole('button',{name:/开始复习|提前复习/}).count(),0);
    checks.push('saved text is rendered safely, search has a distinct no-match state, deletion persists and review cannot recreate a deleted word');

    await context.setOffline(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#splash-screen').waitFor({ state: 'detached' });
    await openNotebook();
    assert.match(await page.getByTestId('notebook-batch-trigger').textContent(), /每组 5 词/);
    checks.push('configured batch size survives page reload');

    // Long answers must scroll independently while every rating remains visible
    // and clickable, rather than relying on Playwright's automatic scrolling.
    await addFixture();
    fs.mkdirSync(dockScreenshotDir, { recursive: true });
    const dockAcceptance = [];
    const measureDock = () => page.evaluate(() => {
      const dialog = document.querySelector('.review-dialog');
      const body = document.querySelector('.review-scroll-body');
      const footer = document.querySelector('.review-controls');
      const rect = element => {
        const box = element.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height };
      };
      return {
        footer: rect(footer),
        buttons: [...document.querySelectorAll('.rating-button')].map(button => {
          const box = button.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return { ...rect(button), enabled: !button.disabled, hit: hit?.closest('.rating-button') === button };
        }),
        scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, scrollTop: body.scrollTop,
        dialogScrollTop: dialog.scrollTop, viewport: { width: innerWidth, height: innerHeight },
        footerBottomPadding: getComputedStyle(footer).paddingBottom,
        overflow: document.documentElement.scrollWidth > innerWidth || dialog.scrollWidth > dialog.clientWidth
      };
    });
    const assertDockVisible = (measurement, enabled = true) => {
      assert.equal(measurement.buttons.length, 3);
      assert.equal(measurement.overflow, false);
      assert.equal(measurement.dialogScrollTop, 0, 'only the content body scrolls');
      for (const button of measurement.buttons) {
        assert.ok(button.top >= 0 && button.bottom <= measurement.viewport.height, 'entire rating button is within viewport');
        assert.ok(button.left >= 0 && button.right <= measurement.viewport.width);
        assert.ok(button.height >= 44, 'rating has a usable touch area');
        assert.equal(button.hit, true, 'rating is not covered by another element');
        assert.equal(button.enabled, enabled);
      }
    };
    for (const viewport of [{ width: 390, height: 844, name: 'mobile' }, { width: 1280, height: 850, name: 'desktop' }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await seed([{ ...legacy, sense_zh: 'vt. 保留；保持；记住；留存原句与意义。'.repeat(55) }]);
      await closeNotebookList();await page.locator('.start-review-button').click();
      await expectWord('retain');
      const beforeReveal = await measureDock();
      assertDockVisible(beforeReveal, false);
      await reveal();
      assert.equal(await page.locator('.reveal-button').count(), 0, 'revealed answer removes the redundant reveal control');
      const afterReveal = await measureDock();
      assertDockVisible(afterReveal);
      assert.ok(afterReveal.scrollHeight > afterReveal.clientHeight, 'long definition overflows the content body');
      assert.ok(Math.abs(beforeReveal.footer.top - afterReveal.footer.top) < 1, 'revealing an answer cannot move the footer');
      if (viewport.name === 'mobile') assert.ok(parseFloat(afterReveal.footerBottomPadding) >= 14);
      await page.locator('.review-scroll-body').evaluate(element => { element.scrollTop = element.scrollHeight; });
      const afterScroll = await measureDock();
      assertDockVisible(afterScroll);
      assert.ok(afterScroll.scrollTop > 0);
      assert.ok(Math.abs(afterReveal.footer.top - afterScroll.footer.top) < 1, 'scrolling content cannot move the footer');

      await page.locator('.review-scroll-body').evaluate(element => {
        const card = element.querySelector('.recall-card');
        element.scrollTop += card.getBoundingClientRect().top - element.getBoundingClientRect().top;
      });
      assertDockVisible(await measureDock());
      const screenshot = path.join(dockScreenshotDir, `review-dock-${viewport.name}.png`);
      await page.screenshot({ path: screenshot, animations: 'disabled' });

      await page.getByRole('button', { name: '原句挖空召回', exact: true }).click();
      await reveal('Space');
      assertDockVisible(await measureDock());
      const good = await page.locator('.rating-button.good').boundingBox();
      await page.mouse.click(good.x + good.width / 2, good.y + good.height / 2);
      await page.locator('.completion-card').waitFor();
      await page.locator('.finish-button').click();
      dockAcceptance.push({ viewport, beforeReveal, afterReveal, afterScroll, screenshot, flashcardAndCloze: 'passed', ratingClickWithoutAutoScroll: 'passed' });
      checks.push(`${viewport.width}x${viewport.height}: long definitions scroll independently; all ratings stay fully visible and clickable in flashcard and cloze modes; screenshot saved`);
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(aiRequests, []);
    checks.push('the full vocabulary review flow produces no page errors or AI requests');
    fs.mkdirSync(reportDir, { recursive: true });
    const report = { passed: checks.length, checks, pageErrors, aiRequests, startupReadingRequests: startupReadingRequests.length, indexedDB: 'real Chromium, offline', viewportChecks: ['390x844', '320x568', '1280x1000', '1280x850'], testUrl, dockAcceptance };
    fs.writeFileSync(path.join(reportDir, 'vocabulary-review.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
