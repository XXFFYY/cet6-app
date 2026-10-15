// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { build } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const deployed = '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html';
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const checks = [], errors = [];
const sampleRate = 8000, audio = Buffer.alloc(44 + 1800 * sampleRate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(sampleRate, 24); audio.writeUInt32LE(sampleRate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let browser, server, activePage;
  try {
    const html = fs.readFileSync(deployed);
    assert.ok(html.equals(fs.readFileSync(path.join(root, 'dist/index.html'))));
    const fixture = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `import * as storage from './src/services/storage'; import * as metadata from './src/services/questionMetadata'; window.wrongTest = {...storage, ...metadata};` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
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
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage(); activePage = page; page.setDefaultTimeout(20000);
      page.on('pageerror', error => errors.push({ viewport, type: 'pageerror', message: error.message }));
      page.on('console', message => { if (message.type() === 'error') errors.push({ viewport, type: 'console', message: message.text() }); });
      await page.route('**/v1/chat/completions', async route => {
        const payload = route.request().postDataJSON(); const input = payload.messages.at(-1).content;
        const content = payload.response_format ? JSON.stringify({ clue_sentence: 'Existing evidence only.', clue_paragraph: 1, why_correct: '验收解析', why_wrong: { A: '验收干扰项' } })
          : [...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m => `[ITEM_${m[1]}] 验收译文。`).join('\n') || '验收译文。';
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      const call = body => page.evaluate(`(async () => { const s = ${storeExpression}; ${body} })()`);
      const ready = async () => { await page.locator('#splash-screen').waitFor({ state: 'detached' }); await page.waitForFunction(`${storeExpression}.sessionReady && !${storeExpression}.wrongQuestionsLoading`); };
      const back = () => page.locator('.back-action-btn').click();
      const waitPending = count => page.waitForFunction(({ expression, count }) => { const s = eval(expression); return !s.wrongQuestionsLoading && s.pendingReviewCount === count; }, { expression: storeExpression, count });
      const snapshot = () => call(`return {paper:s.currentPaper.paper_id, unit:s.currentUnitIndex, question:s.currentQuestionIndex, mode:s.readingSectionMode, answers:s.userAnswers, a:s.sectionAAnswers, b:s.sectionBAnswers, aResult:s.sectionAShowResult, bResult:s.sectionBShowResult, selectedBlank:s.selectedBlankId, focusedB:s.focusedSectionBQuestion, highlighted:s.highlightClueSentences, sentence:s.selectedSentenceId, listening:s.currentListeningPaper?.paper_id, time:s.audioCurrentTimeMs, readingAnchor:s.readingTaskAnchor, listeningAnchor:s.listeningTaskAnchor}`);
      const allAttempts = () => page.evaluate(async () => (await window.wrongTest.getDB()).getAll('attempts'));
      const vocabulary = () => page.evaluate(async () => (await window.wrongTest.getDB()).getAll('vocabulary'));
      const openList = async () => { await page.getByRole('button', { name: '查看全部错题列表' }).click(); await page.getByRole('dialog', { name: '错题大厅' }).waitFor(); };
      const cardById = id => page.locator(`.wrong-question-card[data-question-id="${id}"]`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`); await ready();
      await page.addScriptTag({ content: fixture.outputFiles[0].text });
      assert.equal(await call('return s.pendingReviewCount'), 0);
      await page.getByText('暂无待复盘错题，继续保持。', { exact: false }).waitFor();
      const seeded = await page.evaluate(async () => {
        const t = window.wrongTest, db = await t.getDB(), now = Date.now();
        const ids = [['cet6_2023-12_01','q46',100], ['cet6_2024-06_01','q_cet6_2024-06_01_51',90], ['cet6_2023-12_01','secA_26',80], ['cet6_2023-12_01','secB_36',70], ['cet6_2023-12_01','listen_q_1',60], ['cet6_2024-06_01','secA_26',50]];
        for (const [paperId, questionId, offset] of ids) {
          const info = t.questionMetadata(paperId, questionId);
          const correct = t.optionLabel(info.correctOptionId), wrong = ['A','B','C','D'].find(x => x !== correct);
          const attemptId = questionId.startsWith('sec') ? `ab_${paperId}` : questionId.startsWith('listen') ? `listen_${paperId}` : paperId === 'cet6_2023-12_01' ? 'attempt_cet6_2023_12_set1' : `attempt_${paperId}`;
          await t.saveAttemptAnswer(attemptId, paperId, { question_id: questionId, selected_option_id: questionId === 'q46' ? 'q46_opt_a' : wrong, is_correct: false, timestamp: now + offset });
        }
        // Historical placeholder false records that were actually correct, plus an unanswered entry.
        for (const [questionId, attemptId] of [['q47','attempt_cet6_2023_12_set1'], ['secA_27','ab_cet6_2023-12_01'], ['secB_37','ab_cet6_2023-12_01'], ['listen_q_2','listen_cet6_2023-12_01']]) {
          const info = t.questionMetadata('cet6_2023-12_01', questionId);
          await t.saveAttemptAnswer(attemptId, 'cet6_2023-12_01', { question_id: questionId, selected_option_id: info.correctOptionId, is_correct: false, timestamp: now + 30 });
        }
        await t.saveAttemptAnswer('attempt_cet6_2023_12_set1', 'cet6_2023-12_01', { question_id: 'q48', selected_option_id: '', is_correct: false, timestamp: now });
        await db.put('vocabulary', { word: 'retain', lemma: 'retain', sentence_context: 'We retain the original context.', sense_zh: '保留', added_at: 1, review_count: 8, stage: 3, next_review_at: now + 86400000, contextSource: { paperId: 'cet6_2023-12_01', paperTitle: '2023年12月第1套', mode: 'reading', readingSectionMode: 'sectionC', passageIndex: 0, sentenceId: 'p1_s2', snippet: 'We retain the original context.' } });
        return (await t.getWrongQuestionsList()).map(x => x.id);
      });
      assert.equal(seeded.length, 6);
      assert.ok(seeded.includes('cet6_2023-12_01:secA_26') && seeded.includes('cet6_2024-06_01:secA_26'));
      const attemptsBefore = await allAttempts();
      await page.evaluate(() => window.wrongTest.getWrongQuestionsList());
      assert.deepEqual(await allAttempts(), attemptsBefore, 'Derivation is read-only');
      const vocabularyBefore = await vocabulary();
      await call("s.currentUnitIndex=1; s.currentQuestionIndex=2; s.selectedBlankId=31; s.focusedSectionBQuestion=39; s.highlightClueSentences=false; s.sectionAShowResult=false; s.sectionBShowResult=false; await s.loadWrongQuestions()");
      const original = await snapshot();
      await waitPending(6);
      assert.equal(await page.locator('[data-testid="pending-review-count"]').innerText(), '6');
      assert.match(await page.getByRole('region', { name: '待复盘错题推荐' }).innerText(), /有 4 道错题待复盘/);
      await page.screenshot({ path: path.join(root, `verification/p3-home-${viewport.width}.png`) });
      checks.push(`${viewport.width}: six real wrong answers, legacy-correct/empty records excluded, pure read enrichment, scoped IDs and explainable per-paper recommendation`);
      await openList();
      assert.equal(await page.locator('.wrong-question-card').count(), 6);
      await page.getByRole('navigation', { name: '错题题型筛选' }).getByRole('button', { name: '仔细阅读', exact: true }).click();
      assert.equal(await page.locator('.wrong-question-card').count(), 2);
      const firstId = 'cet6_2023-12_01:q46';
      await cardById(firstId).getByRole('button', { name: '原位复盘 ›' }).click();
      await page.locator('.wrong-review-toolbar').waitFor();
      await page.locator('.bottom-tab-bar').waitFor({ state: 'detached' });
      assert.deepEqual(await call('return [s.currentPaper.paper_id, s.readingSectionMode, s.currentUnitIndex, s.currentQuestionIndex, s.currentQuestion.number]'), ['cet6_2023-12_01','sectionC',0,0,46]);
      assert.equal(await call('return s.highlightClueSentences'), true);
      assert.ok(await page.locator('.wrong-review-clue').count() >= 2);
      await page.locator('.analysis-card').waitFor();
      assert.equal(await page.locator('.question-bottom-sheet').getAttribute('class').then(x => x.includes('mode-half')), true);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回错题列表');
      assert.equal(await page.locator('#app').getAttribute('inert'), null);
      await page.screenshot({ path: path.join(root, `verification/p3-reading-review-${viewport.width}.png`) });
      await page.getByRole('button', { name: '标记为已复盘', exact: true }).click(); await waitPending(5);
      await page.getByRole('button', { name: '✓ 已复盘 · 撤销', exact: true }).waitFor();
      await back(); await page.getByRole('dialog', { name: '错题大厅' }).waitFor();
      assert.equal(await page.getByRole('button', { name: '仔细阅读', exact: true }).getAttribute('aria-pressed'), 'true');
      await cardById(firstId).getByRole('button', { name: '✓ 已攻克 · 撤销' }).click(); await waitPending(6);
      await cardById(firstId).getByRole('button', { name: '标为已攻克' }).click(); await waitPending(5);
      await page.screenshot({ path: path.join(root, `verification/p3-list-${viewport.width}.png`) });
      assert.deepEqual(await snapshot(), original, 'Return restores original paper, answers, modes and positions');
      assert.deepEqual(await allAttempts(), attemptsBefore);
      assert.deepEqual(await vocabulary(), vocabularyBefore);
      await page.getByRole('button', { name: '返回首页', exact: true }).click();
      await page.reload(); await ready(); await page.addScriptTag({ content: fixture.outputFiles[0].text }); await waitPending(5);
      assert.equal((await page.evaluate(() => window.wrongTest.getWrongQuestionsList())).find(x => x.id === firstId).reviewed, true);
      checks.push(`${viewport.width}: C question/evidence/analysis jump, persistent mark and undo, list/filter return, original work and vocabulary preserved`);
      // The primary recommendation now opens the next pending question in another paper/Passage 2.
      const beforePrimary = await snapshot();
      await page.getByRole('button', { name: '立即复盘最近错题 ›' }).click();
      await page.locator('.wrong-review-toolbar').waitFor();
      assert.deepEqual(await call('return [s.currentPaper.paper_id,s.currentUnitIndex,s.currentQuestion.number]'), ['cet6_2024-06_01',1,51]);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'), '返回首页');
      await back(); await page.locator('.dashboard-view').waitFor();
      assert.deepEqual(await snapshot(), beforePrimary);
      await openList(); await page.getByRole('button', { name: '全部', exact: true }).click();
      const beforeVariants = await snapshot();
      for (const id of ['cet6_2023-12_01:secA_26','cet6_2023-12_01:secB_36','cet6_2023-12_01:listen_q_1','cet6_2024-06_01:secA_26']) {
        await cardById(id).getByRole('button', { name: '原位复盘 ›' }).click();
        await page.locator('.wrong-review-toolbar').waitFor();
        const savedScroll = await call('return s.wrongQuestionsScrollTop');
        if (id.includes('secA_')) {
          assert.deepEqual(await call('return [s.readingSectionMode,s.selectedBlankId,s.sectionAShowResult]'), ['sectionA',26,true]);
          await page.locator('#analysis-blank-26').waitFor();
          await call("s.fillBlank(26,'Z'); await s.persistSectionAB()");
        } else if (id.includes('secB_')) {
          assert.deepEqual(await call('return [s.readingSectionMode,s.focusedSectionBQuestion,s.sectionBShowResult]'), ['sectionB',36,true]);
          await page.locator('#matching-q-36 .q-analysis-box').waitFor();
          assert.ok(await call('return !!s.highlightParagraphLetter'));
          await call("s.selectSectionBAnswer(36,'Z'); await s.persistSectionAB()");
        } else {
          await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
          assert.equal(await call('return s.currentListeningQuestionNumber'), 1);
          await page.locator('#q-card-1 .official-answer-panel').waitFor();
          assert.equal(await page.locator('audio').evaluate(el => el.paused), true);
          const expected = await call('return s.currentListeningQuestion.audio_start_ms ?? s.currentListeningUnit.audio_start_ms ?? 0');
          assert.ok(Math.abs(await page.locator('audio').evaluate(el => el.currentTime * 1000) - expected) < 20);
          await call("await s.selectListeningOption(1,'Z')");
          await page.screenshot({ path: path.join(root, `verification/p3-listening-review-${viewport.width}.png`) });
        }
        assert.deepEqual(await allAttempts(), attemptsBefore, 'Review interactions never overwrite answers');
        await back(); await page.getByRole('dialog', { name: '错题大厅' }).waitFor();
        await page.waitForFunction(scroll => Math.abs(document.querySelector('.wrong-questions-list').scrollTop - scroll) < 2, savedScroll);
        assert.deepEqual(await snapshot(), beforeVariants);
      }
      checks.push(`${viewport.width}: homepage returns safely; A/B/listening/cross-paper review selects exact question and opens analysis; paused audio seek; list scroll and original state restored`);
      // A failed marker write must leave the count and status unchanged.
      await page.evaluate(() => {
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          if (this.name === 'settings' && key === 'reviewed_questions') { IDBObjectStore.prototype.put = original; throw new DOMException('验收保存失败', 'UnknownError'); }
          return original.apply(this, arguments);
        };
      });
      const aId = 'cet6_2023-12_01:secA_26';
      await cardById(aId).getByRole('button', { name: '标为已攻克' }).click();
      await page.locator('.wrong-error').waitFor(); await waitPending(5);
      assert.equal(await cardById(aId).getByRole('button', { name: '标为已攻克' }).getAttribute('aria-pressed'), 'false');
      await cardById(aId).getByRole('button', { name: '标为已攻克' }).click(); await waitPending(4);
      await page.getByRole('button', { name: '返回首页', exact: true }).click();
      await page.evaluate(async () => {
        const t = window.wrongTest, db = await t.getDB(), a = await db.get('attempts','ab_cet6_2023-12_01');
        const answer = a.answers.secA_26.selected_option_id;
        await t.saveSectionABAnswers('cet6_2023-12_01', {26:answer,27:t.questionMetadata('cet6_2023-12_01','secA_27').correctOptionId}, {36:a.answers.secB_36.selected_option_id,37:t.questionMetadata('cet6_2023-12_01','secB_37').correctOptionId});
        const updated = await db.get('attempts','ab_cet6_2023-12_01');
        if (!updated.answers.secA_27.is_correct || !updated.answers.secB_37.is_correct) throw new Error('A/B correctness must be persisted');
        if (updated.answers.secA_26.timestamp !== a.answers.secA_26.timestamp) throw new Error('Unchanged answer time must be preserved');
        const hearing = await db.get('attempts','listen_cet6_2023-12_01');
        await t.saveListeningAnswers('cet6_2023-12_01', {1:hearing.answers.listen_q_1.selected_option_id,2:t.questionMetadata('cet6_2023-12_01','listen_q_2').correctOptionId});
        if (!(await db.get('attempts','listen_cet6_2023-12_01')).answers.listen_q_2.is_correct) throw new Error('Listening correctness must be persisted');
      });
      await call('await s.loadWrongQuestions()'); await waitPending(4);
      assert.equal((await page.evaluate(() => window.wrongTest.getWrongQuestionsList())).find(x => x.id === aId).reviewed, true);
      // A new error for the same question starts a fresh pending review.
      await page.evaluate(async () => {
        const t=window.wrongTest, db=await t.getDB(), attempt=await db.get('attempts','ab_cet6_2023-12_01');
        const old=attempt.answers.secA_26;
        await t.saveAttemptAnswer(attempt.attempt_id, attempt.paper_id, {...old,timestamp:old.timestamp+10000});
      });
      await call('await s.loadWrongQuestions()'); await waitPending(5);
      for (const item of await page.evaluate(() => window.wrongTest.getWrongQuestionsList())) await page.evaluate(id => window.wrongTest.markQuestionReviewed(id,true), item.id);
      await call('await s.loadWrongQuestions()'); await waitPending(0);
      await page.getByText('✓ 当前错题已全部复盘', { exact: false }).waitFor();
      await page.reload(); await ready(); await page.addScriptTag({ content: fixture.outputFiles[0].text }); await waitPending(0);
      assert.deepEqual(await vocabulary(), vocabularyBefore);
      checks.push(`${viewport.width}: failed mark is recoverable, writes persist true correctness and original timestamps, new error reopens review, all-reviewed state survives reload, vocabulary unchanged`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, checks, errors, storage: 'real Chromium IndexedDB, native write failure and reload persistence', audio: 'seekable PCM fixture with native HTMLMediaElement', sha256: crypto.createHash('sha256').update(html).digest('hex') };
    fs.writeFileSync(path.join(root,'verification/p3-acceptance.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/p3-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/p3-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:error.stack},null,2)); console.error(error); process.exitCode=1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
