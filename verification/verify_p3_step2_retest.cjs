// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p3:retest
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
      const ids = ['cet6_2023-12_01:q46','cet6_2023-12_01:secA_26','cet6_2023-12_01:secB_36','cet6_2023-12_01:listen_q_1'];
      await page.evaluate(async () => {
        const t=window.wrongTest, db=await t.getDB(), now=Date.now();
        for (const [index, questionId] of ['q46','secA_26','secB_36','listen_q_1'].entries()) {
          const item=t.questionMetadata('cet6_2023-12_01',questionId);
          const wrong=item.options.find(o => o.label !== t.optionLabel(item.correctOptionId));
          const attemptId=questionId.startsWith('sec') ? 'ab_cet6_2023-12_01' : questionId.startsWith('listen') ? 'listen_cet6_2023-12_01' : 'attempt_cet6_2023_12_set1';
          await t.saveAttemptAnswer(attemptId,'cet6_2023-12_01',{question_id:questionId,selected_option_id:wrong.id,is_correct:false,timestamp:now+40-index});
        }
        await db.put('vocabulary',{word:'retain',lemma:'retain',sentence_context:'We retain the original context.',sense_zh:'保留',added_at:1,review_count:8,stage:3,next_review_at:now+86400000});
      });
      await call('await s.loadWrongQuestions()'); await waitPending(4);
      const attemptsBefore=await allAttempts(), vocabularyBefore=await vocabulary();
      const readItems=() => page.evaluate(() => window.wrongTest.getWrongQuestionsList());
      const readItem=async id => (await readItems()).find(item => item.id===id);
      const settings=() => page.evaluate(async () => {const db=await window.wrongTest.getDB();return [await db.get('settings','wrong_question_retests'),await db.get('settings','reviewed_questions')];});
      const expectRetest=async (id,count,correct) => {
        await page.waitForFunction(({expr,id,count,correct}) => {const s=eval(expr),item=s.wrongQuestions.find(x=>x.id===id);return !s.wrongRetestSaving && !s.wrongQuestionsLoading && item?.retestCount===count && item.lastRetestCorrect===correct;},{expr:storeExpression,id,count,correct});
        const item=await readItem(id); assert.equal(item.retestCount,count); assert.equal(item.lastRetestCorrect,correct); assert.equal(item.reviewed,correct); assert.ok(Number.isFinite(item.lastRetestAt));
      };
      const stateFilter=name => page.getByRole('navigation',{name:'错题攻克状态筛选'}).getByRole('button',{name,exact:true}).click();
      const hallStart=async id => {
        const item=await readItem(id); await cardById(id).getByRole('button',{name:'重新挑战',exact:true}).click();
        await cardById(id).locator('.hall-retest-form').waitFor();
        assert.equal(await cardById(id).locator('.answer-comparison').count(),0);
        assert.equal(await cardById(id).locator('input:checked').count(),0);
        assert.equal(await cardById(id).locator('.retest-option.correct, .retest-option.wrong').count(),0);
        assert.ok(!(await cardById(id).locator('.hall-retest-form').innerText()).includes('标准答案'));
        return item;
      };
      const hallPick=async (id,item,correct) => {
        const option=item.options.find(o => (o.label===windowLabel(item.correctOptionId))===correct);
        await cardById(id).getByRole('radio',{name:`选项 ${option.label}`,exact:true}).check();
        assert.equal(await cardById(id).locator('.retest-option.correct, .retest-option.wrong').count(),0,'Selection must not reveal correctness');
        return option;
      };
      function windowLabel(id) { return id.split('_').pop().toUpperCase(); }
      const hallSubmit=id => cardById(id).getByRole('button',{name:'确认重做',exact:true}).click();
      await openList(); await stateFilter('待攻克');
      const c=await hallStart(ids[0]); assert.equal(c.options.length,4);
      await hallPick(ids[0],c,true);
      await page.screenshot({path:path.join(root,`verification/p3-step2-hall-blind-${viewport.width}.png`)});
      await hallSubmit(ids[0]); await expectRetest(ids[0],1,true); await waitPending(3);
      await page.locator('.retest-success').waitFor();
      assert.equal(await cardById(ids[0]).count(),0,'Passed card leaves pending filter');
      await stateFilter('已攻克'); assert.equal(await page.locator('.wrong-question-card').count(),1);
      assert.equal(await cardById(ids[0]).locator('.hall-retest-form').count(),0);
      await stateFilter('全部状态');
      const a=await hallStart(ids[1]); assert.ok(a.options.length>4,'A uses the real word bank');
      await hallPick(ids[1],a,false); await hallSubmit(ids[1]); await expectRetest(ids[1],1,false); await waitPending(3);
      assert.equal(await cardById(ids[1]).locator('.retest-option.correct').count(),1);
      await cardById(ids[1]).getByRole('status').filter({hasText:'仍待攻克'}).waitFor();
      await page.screenshot({path:path.join(root,`verification/p3-step2-hall-failed-${viewport.width}.png`)});
      const b=await hallStart(ids[2]); assert.ok(b.options.length>4,'B uses all data-defined paragraphs');
      await hallPick(ids[2],b,true); await hallSubmit(ids[2]); await expectRetest(ids[2],1,true); await waitPending(2);
      checks.push(`${viewport.width}: hall blind selection hides historical answers and grading hints; C correct collapses/removes pending card; A wrong shows correct answer; B retains its full matching choices; status filters work`);
      // Force failure on the second state write; the first write must roll back too.
      const hearing=await hallStart(ids[3]); await hallPick(ids[3],hearing,true);
      const stateBeforeFailure=await settings();
      await page.evaluate(() => {
        const original=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(value,key) {
          if (this.name==='settings' && key==='reviewed_questions') {IDBObjectStore.prototype.put=original;throw new DOMException('验收原子保存失败','UnknownError');}
          return original.apply(this,arguments);
        };
      });
      await hallSubmit(ids[3]); await cardById(ids[3]).getByRole('alert').waitFor();
      assert.deepEqual(await settings(),stateBeforeFailure,'Marker and retest state must roll back together');
      assert.equal((await readItem(ids[3])).retestCount,0); await waitPending(2);
      assert.equal(await cardById(ids[3]).locator('input:checked').count(),1,'Failed save retains draft choice');
      assert.equal(await cardById(ids[3]).locator('.retest-option.correct, .retest-option.wrong').count(),0);
      await cardById(ids[3]).locator('.submit-hall-retest').evaluate(el => {el.click();el.click();});
      await expectRetest(ids[3],1,true); await waitPending(1);
      await stateFilter('已攻克');
      const cAgain=await hallStart(ids[0]); await hallPick(ids[0],cAgain,false); await hallSubmit(ids[0]); await expectRetest(ids[0],2,false); await waitPending(2);
      assert.equal(await page.getByRole('navigation',{name:'错题攻克状态筛选'}).getByRole('button',{name:'待攻克',exact:true}).getAttribute('aria-pressed'),'true');
      await cardById(ids[0]).locator('.retest-feedback.failed').waitFor();
      assert.deepEqual(await allAttempts(),attemptsBefore); assert.deepEqual(await vocabulary(),vocabularyBefore);
      await page.getByRole('button',{name:'返回首页',exact:true}).click();
      assert.equal(await page.locator('[data-testid="pending-review-count"]').innerText(),'2');
      await page.reload(); await ready(); await page.addScriptTag({content:fixture.outputFiles[0].text}); await waitPending(2);
      for (const [id,count,correct] of [[ids[0],2,false],[ids[1],1,false],[ids[2],1,true],[ids[3],1,true]]) await expectRetest(id,count,correct);
      checks.push(`${viewport.width}: hall results/counts/options/timestamps persist after reload; correct-to-wrong reopens pending; second-write failure is atomic and retryable; duplicate click records once; attempts/vocabulary unchanged`);
      // Full-workspace challenge uses the existing question controls and context.
      await openList();
      const original=await snapshot();
      const beginWorkspace=async id => {
        const item=await readItem(id);
        await cardById(id).getByRole('button',{name:'原位复盘 ›',exact:true}).click();
        await page.locator('.wrong-review-toolbar').waitFor();
        await page.locator('.bottom-tab-bar').waitFor({state:'detached'});
        await page.getByRole('button',{name:'重新挑战本题',exact:true}).click();
        await page.locator('.workspace-retest-controls').waitFor();
        assert.equal(await call('return s.workspaceWrongChallenge.selectedOptionId'),'');
        assert.equal(await call('return s.isWrongChallengeAnswering'),true);
        assert.equal(await page.locator('.wrong-review-clue, .sentence-span.is-clue').count(),0);
        assert.equal(await page.locator('.submit-workspace-retest').isDisabled(),true);
        return item;
      };
      const nativePick=async (item,correct) => {
        const option=item.options.find(o => (o.label===windowLabel(item.correctOptionId))===correct);
        if (item.mode==='listening') await page.locator(`#q-card-${item.questionNumber} .option-row`).filter({has:page.locator('.opt-label',{hasText:new RegExp(`^${option.label}$`)})}).locator('.opt-label').click();
        else if (item.sectionMode==='sectionA') await page.locator('.word-pill-btn').filter({has:page.locator('.word-letter',{hasText:new RegExp(`^${option.label}$`)})}).click();
        else if (item.sectionMode==='sectionB') await page.locator(`#matching-q-${item.questionNumber}`).getByRole('button',{name:option.label,exact:true}).click();
        else await page.locator('.option-item').filter({has:page.locator('.option-label',{hasText:new RegExp(`^${option.label}$`)})}).locator('.option-label').click();
        assert.equal(await call('return s.workspaceWrongChallenge.selectedOptionId'),option.id);
        return option;
      };
      const nativeSubmit=() => page.getByRole('button',{name:'确认重做',exact:true}).click();
      const returnList=async () => {
        await back(); await page.getByRole('dialog',{name:'错题大厅'}).waitFor();
        assert.deepEqual(await snapshot(),original,'Return preserves original practice state');
        assert.deepEqual(await allAttempts(),attemptsBefore);
      };
      const wc=await beginWorkspace(ids[0]);
      assert.equal(await page.locator('.analysis-card, .option-item.is-selected, .option-item.is-correct, .option-item.is-wrong').count(),0);
      const blindColors = await page.evaluate(() => {
        const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
        return {
          clues:s.workspaceWrongChallenge.item.clueSentenceIds.map(id=>getComputedStyle(document.getElementById('sent-'+id)).backgroundColor),
          options:[...document.querySelectorAll('.option-item')].map(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).borderColor])
        };
      });
      assert.ok(blindColors.clues.every(color=>color==='rgba(0, 0, 0, 0)'), 'Clue colors vanish immediately without a fading hint');
      assert.ok(blindColors.options.every(colors=>JSON.stringify(colors)===JSON.stringify(blindColors.options[0])), 'All choices start with neutral colors');
      await nativePick(wc,true);
      assert.equal(await page.locator('.analysis-card, .option-item.is-correct, .option-item.is-wrong').count(),0);
      assert.equal(await call('return s.highlightClueSentences'),false);
      await page.screenshot({path:path.join(root,`verification/p3-step2-workspace-C-blind-${viewport.width}.png`)});
      await nativeSubmit(); await expectRetest(ids[0],3,true); await waitPending(1);
      await page.locator('.workspace-retest-feedback').filter({hasText:'攻克成功'}).waitFor();
      await page.getByRole('button',{name:'再挑战一次',exact:true}).click();
      assert.equal(await page.locator('.analysis-card, .option-item.is-selected, .option-item.is-correct, .option-item.is-wrong').count(),0);
      await nativePick(wc,false); await nativeSubmit(); await expectRetest(ids[0],4,false); await waitPending(2);
      await page.locator('.analysis-card').waitFor();
      assert.equal(await call('return s.highlightClueSentences'),true);
      assert.ok(await page.locator('.sentence-span.is-clue').count()>0);
      await page.screenshot({path:path.join(root,`verification/p3-step2-workspace-C-failed-${viewport.width}.png`)});
      await page.getByRole('button',{name:'返回复盘',exact:true}).click();
      assert.equal(await page.locator('.workspace-retest-controls').count(),0);
      await returnList();
      const wa=await beginWorkspace(ids[1]);
      assert.equal(await page.locator('.analysis-container-card, .correct-tag, .word-pill-btn.selected').count(),0);
      await nativePick(wa,true);
      assert.equal(await call('return s.sectionAShowResult'),false);
      assert.equal(await page.locator('.bank-header-actions .check-btn').count(),0);
      await nativeSubmit(); await expectRetest(ids[1],2,true); await waitPending(1);
      await page.locator('#analysis-blank-26').waitFor(); await returnList();
      const wb=await beginWorkspace(ids[2]);
      assert.equal(await page.locator('.q-analysis-box, .letter-choice-btn.correct_ans, .q-result-row').count(),0);
      assert.equal(await call('return s.highlightParagraphLetter'),null);
      await nativePick(wb,false);
      assert.equal(await page.locator('.letter-choice-btn.correct_ans').count(),0);
      await nativeSubmit(); await expectRetest(ids[2],2,false); await waitPending(2);
      await page.locator('#matching-q-36 .q-analysis-box').waitFor();
      assert.equal(await page.locator('.letter-choice-btn.correct_ans').count(),1); await returnList();
      const wl=await beginWorkspace(ids[3]);
      await page.waitForFunction(() => document.querySelector('audio')?.readyState>=1);
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);
      const hiddenListening=() => page.locator('.official-answer-panel, .answer-status-pill, .opt-mark, .q-pill-btn.correct, .q-pill-btn.wrong, .reveal-toggle-btn').count();
      assert.equal(await hiddenListening(),0);
      await nativePick(wl,false); assert.equal(await hiddenListening(),0);
      await nativeSubmit(); await expectRetest(ids[3],2,false); await waitPending(3);
      await page.locator('#q-card-1 .official-answer-panel').waitFor();
      await page.screenshot({path:path.join(root,`verification/p3-step2-workspace-listening-failed-${viewport.width}.png`)});
      await returnList();
      assert.deepEqual(await vocabulary(),vocabularyBefore);
      checks.push(`${viewport.width}: C/A/B/listening native controls support blind drafts and explicit submission, prior hints/answers are hidden, wrong answers reveal analysis/clues, repeated challenges start blank, and safe return preserves all original data`);
      for (const id of [ids[0],ids[2],ids[3]]) {
        const item=await hallStart(id); await hallPick(id,item,true); await hallSubmit(id); await expectRetest(id,item.retestCount+1,true);
      }
      await waitPending(0);
      await stateFilter('已攻克'); assert.equal(await page.locator('.wrong-question-card').count(),4);
      await page.getByRole('button',{name:'返回首页',exact:true}).click();
      await page.getByText('✓ 当前错题已全部复盘',{exact:false}).waitFor();
      // Concurrent service writes are serialized; invalid/stale submissions cannot corrupt state.
      const storedA=await readItem(ids[1]);
      await page.evaluate(async item => {
        const t=window.wrongTest;
        await Promise.all([t.recordWrongQuestionRetest(item.id,true,item.correctOptionId),t.recordWrongQuestionRetest(item.id,true,item.correctOptionId)]);
      },storedA);
      await call('await s.loadWrongQuestions()'); await expectRetest(ids[1],storedA.retestCount+2,true);
      const stateBeforeInvalid=await settings();
      const rejected=await page.evaluate(async item => {
        const t=window.wrongTest, reasons=[];
        for (const [correct,option] of [[true,'Z'],[false,item.correctOptionId]]) {
          try {await t.recordWrongQuestionRetest(item.id,correct,option);} catch (error) {reasons.push(error.message);}
        }
        return reasons;
      },await readItem(ids[1]));
      assert.equal(rejected.length,2);
      const staleError=await call(`try { const item=s.wrongQuestions.find(x=>x.id===${JSON.stringify(ids[1])}); await s.submitWrongQuestionRetest({...item,timestamp:item.timestamp+1},item.correctOptionId); return ''; } catch(error) { return error.message; }`);
      assert.ok(staleError.includes('原作答已更新'));
      assert.deepEqual(await settings(),stateBeforeInvalid);
      await page.reload(); await ready(); await page.addScriptTag({content:fixture.outputFiles[0].text}); await waitPending(0);
      assert.deepEqual(await allAttempts(),attemptsBefore); assert.deepEqual(await vocabulary(),vocabularyBefore);
      assert.equal((await readItem(ids[1])).retestCount,storedA.retestCount+2);
      await page.screenshot({path:path.join(root,`verification/p3-step2-completed-home-${viewport.width}.png`)});
      checks.push(`${viewport.width}: all-conquered homepage and counts persist, concurrent record updates retain every count, invalid/mismatched/stale submissions are rejected atomically, and historical attempts/vocabulary remain byte-equivalent`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, checks, errors, storage: 'real Chromium IndexedDB, native write failure and reload persistence', audio: 'seekable PCM fixture with native HTMLMediaElement', sha256: crypto.createHash('sha256').update(html).digest('hex') };
    fs.writeFileSync(path.join(root,'verification/p3-step2-acceptance.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/p3-step2-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/p3-step2-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:error.stack},null,2)); console.error(error); process.exitCode=1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
