// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p3:batch
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { build } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const deployed = process.env.TEST_PUBLISHED ? '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html' : path.join(root,'dist/index.html');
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
      const openList = async () => { await call('s.showWrongQuestions=true'); await page.getByRole('dialog', { name: '错题大厅' }).waitFor(); };
      const cardById = id => page.locator(`.wrong-question-card[data-question-id="${id}"]`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`); await ready();
      await page.addScriptTag({ content: fixture.outputFiles[0].text });
      const batch=page.getByRole('dialog',{name:/专项批刷/});
      const storeWait=body => page.waitForFunction(`(() => { const s=${storeExpression}; return ${body}; })()`);
      await page.evaluate(async () => {
        const t=window.wrongTest,db=await t.getDB(),now=Date.now();
        const questions=['q46','q47','q48','q49','q50','q51','q52','listen_q_1','listen_q_2','secA_26','secB_36'];
        for (const [index,id] of questions.entries()) {
          const item=t.questionMetadata('cet6_2023-12_01',id),wrong=item.options.find(o=>o.label!==t.optionLabel(item.correctOptionId));
          const attempt=id.startsWith('sec')?'ab_cet6_2023-12_01':id.startsWith('listen')?'listen_cet6_2023-12_01':'attempt_cet6_2023_12_set1';
          await t.saveAttemptAnswer(attempt,'cet6_2023-12_01',{question_id:id,selected_option_id:wrong.id,is_correct:false,timestamp:now+100-index});
        }
        for (const id of ['q52','listen_q_2']) await t.markQuestionReviewed(`cet6_2023-12_01:${id}`,true);
        await db.put('vocabulary',{word:'retain',lemma:'retain',sentence_context:'Keep the original notebook.',sense_zh:'保留',added_at:1,review_count:7,stage:3,next_review_at:now+86400000});
      });
      await call('await s.loadWrongQuestions()'); await waitPending(9);
      const vocabBefore=await vocabulary(); let attemptsBefore=await allAttempts();
      await openList();
      const initial={sectionC:{pending:6,total:7,ratio:1/7},listening:{pending:1,total:2,ratio:.5},sectionA:{pending:1,total:1,ratio:0},sectionB:{pending:1,total:1,ratio:0}};
      assert.deepEqual(await call('return s.wrongQuestionsStats'),initial);
      for (const [key,value] of Object.entries(initial)) assert.equal(await page.locator(`[data-category="${key}"] .distribution-count`).innerText(),`${value.pending} / ${value.total}`);
      const chooseType=key=>page.locator(`[data-category="${key}"]`).click();
      const allTypes=()=>page.getByRole('navigation',{name:'错题题型筛选'}).getByRole('button',{name:'全部',exact:true}).click();
      const start=async size=>{
        await page.getByLabel('专项批刷批次').selectOption(String(size));
        await page.locator('.start-wrong-batch').click(); await batch.waitFor();
        assert.equal(await page.locator('.wrong-questions-dialog').count(),0,'Only one modal is active');
        assert.equal(await page.locator('#app').getAttribute('inert'),'');
        const rect=await batch.boundingBox(); assert.ok(rect.width<=600.5 && Math.abs(rect.x+rect.width/2-viewport.width/2)<2);
        assert.ok(rect.y>=0 && rect.y+rect.height<=viewport.height+1);
      };
      const queue=()=>call('return s.batchRetestQueue.map(x=>({id:x.id,mode:x.mode,section:x.sectionMode,reviewed:x.reviewed}))');
      const current=()=>call('return s.currentBatchRetestQuestion');
      const selectAnswer=async correct=>{
        const item=await current(),label=item.correctOptionId.split('_').pop().toUpperCase();
        const option=item.options.find(o=>(o.label===label)===correct);
        assert.equal(await batch.locator('input:checked').count(),0);
        assert.equal(await batch.locator('.batch-option.correct, .batch-option.wrong, .batch-analysis').count(),0);
        await batch.getByRole('radio',{name:`选项 ${option.label}`,exact:true}).check();
        assert.equal(await batch.locator('.batch-option.correct, .batch-option.wrong, .batch-analysis').count(),0,'Draft stays ungraded');
        return item;
      };
      const submit=async(correct,doubleClick=false)=>{
        const index=await call('return s.batchRetestIndex'),item=await selectAnswer(correct);
        if(doubleClick) await batch.locator('.submit-batch').evaluate(el=>{el.click();el.click();});
        else await batch.getByRole('button',{name:'提交核对',exact:true}).click();
        await storeWait(`!s.wrongRetestSaving && s.batchRetestOutcomes.length===${index+1}`);
        const stored=await page.evaluate(async id=>(await window.wrongTest.getWrongQuestionsList()).find(x=>x.id===id),item.id);
        assert.equal(stored.reviewed,correct); assert.equal(stored.lastRetestCorrect,correct);
        if(correct) await storeWait(`s.batchRetestIndex===${index+1}`);
        else {await batch.getByRole('region',{name:'本题解析'}).waitFor();assert.equal(await batch.locator('.batch-option.correct').count(),1);}
        return item;
      };
      const finish=async(n,m)=>{
        await batch.getByRole('region',{name:'本次闯关战报'}).waitFor();
        assert.match(await batch.locator('.batch-settlement h3').innerText(),new RegExp(`本次挑战 ${n} 题，成功攻克 ${m} 题`));
        assert.deepEqual(await batch.locator('.batch-settlement dd').allTextContents(),[String(n),String(m),String(n-m)]);
        const button=batch.getByRole('button',{name:'返回错题大厅',exact:true});const rect=await button.boundingBox();assert.ok(rect.y>=0 && rect.y+rect.height<=viewport.height+1,'Finish remains within the safe viewport');
        await button.click();await page.getByRole('dialog',{name:'错题大厅'}).waitFor();
      };
      await chooseType('sectionC');
      assert.equal(await page.getByRole('navigation',{name:'错题题型筛选'}).getByRole('button',{name:'仔细阅读',exact:true}).getAttribute('aria-pressed'),'true');
      await page.getByRole('navigation',{name:'错题攻克状态筛选'}).getByRole('button',{name:'已攻克',exact:true}).click();
      assert.equal(await page.locator('.wrong-question-card').count(),1);
      await page.screenshot({path:path.join(root,`verification/p3-step3-stats-${viewport.width}.png`)});
      await start(5);
      const originalQueue=await queue(); assert.equal(originalQueue.length,5);assert.ok(originalQueue.every(x=>x.section==='sectionC'&&!x.reviewed));
      assert.ok(!originalQueue.some(x=>x.id.endsWith(':q52')),'Reviewed questions stay outside the queue');
      await page.screenshot({path:path.join(root,`verification/p3-step3-batch-${viewport.width}.png`)});
      const first=await submit(true,true);await waitPending(8);
      assert.equal((await page.evaluate(()=>window.wrongTest.getWrongQuestionsList())).find(x=>x.id===first.id).retestCount,1,'Double click records once');
      assert.equal(await batch.locator('input:checked').count(),0,'Next card starts blank');
      // A newly wrong question is real data, but it must not change this fixed batch.
      await page.evaluate(async()=>{
        const t=window.wrongTest,item=t.questionMetadata('cet6_2023-12_01','q53'),wrong=item.options.find(o=>o.label!==t.optionLabel(item.correctOptionId));
        await t.saveAttemptAnswer('attempt_cet6_2023_12_set1','cet6_2023-12_01',{question_id:'q53',selected_option_id:wrong.id,is_correct:false,timestamp:Date.now()});
      });
      await call('await s.loadWrongQuestions()');await waitPending(9);attemptsBefore=await allAttempts();
      assert.deepEqual(await queue(),originalQueue);
      await submit(false);assert.equal(await call('return s.batchRetestIndex'),1);
      await page.screenshot({path:path.join(root,`verification/p3-step3-analysis-${viewport.width}.png`)});
      await batch.getByRole('button',{name:'查看原位解析 ›',exact:true}).click();
      await page.locator('.wrong-review-toolbar').waitFor();
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'),'返回专项批刷');
      await back();await batch.waitFor();
      assert.equal(await call('return s.batchRetestIndex'),1);assert.equal(await call('return s.batchRetestResult'),false);
      assert.deepEqual(await queue(),originalQueue);
      await batch.getByRole('button',{name:'看解析后下一题 ›',exact:true}).click();
      await submit(true);await submit(false);await batch.getByRole('button',{name:'看解析后下一题 ›',exact:true}).click();await submit(true);
      await page.screenshot({path:path.join(root,`verification/p3-step3-settlement-${viewport.width}.png`)});
      await finish(5,3);await waitPending(7);
      assert.deepEqual(await call('return s.wrongQuestionsStats.sectionC'),{pending:4,total:8,ratio:.5});
      assert.equal(await page.locator('[data-category="sectionC"] .distribution-count').innerText(),'4 / 8');
      checks.push(`${viewport.width}: truthful type statistics and filter linkage; 5-question pending-only fixed queue; blank answers, automatic correct advancement, wrong analysis and source round-trip; 5/3/2 settlement; live counts and double-click protection`);
      // 10 and all respect the actual pending count. Escape and focus trapping do not discard saves.
      await start(10);assert.equal((await queue()).length,4);
      await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');
      assert.equal(await batch.evaluate(el=>el.contains(document.activeElement)),true);
      await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'错题大厅'}).waitFor();await waitPending(7);
      await start(0);assert.equal((await queue()).length,4);await page.keyboard.press('Escape');
      await page.getByRole('dialog',{name:'错题大厅'}).waitFor();await allTypes();await start(0);assert.equal((await queue()).length,7);
      await submit(true);await waitPending(6);await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'错题大厅'}).waitFor();
      const stoppedIndex=await call('return s.batchRetestIndex');await page.waitForTimeout(750);assert.equal(await call('return s.batchRetestIndex'),stoppedIndex);
      await page.getByRole('button',{name:'返回首页',exact:true}).click();
      await waitPending(6);
      await page.reload();await ready();await page.addScriptTag({content:fixture.outputFiles[0].text});await waitPending(6);await openList();
      checks.push(`${viewport.width}: 10/all size limits, keyboard focus/Escape and partial exit retain submitted grades; stopped timers stay stopped; refreshed homepage reads persisted pending count`);
      // Failure on the second write rolls back the pair and keeps the active card/selection.
      await chooseType('listening');await start(0);assert.equal((await queue()).length,1);
      await selectAnswer(false);
      const stateBefore=await page.evaluate(async()=>{const db=await window.wrongTest.getDB();return [await db.get('settings','wrong_question_retests'),await db.get('settings','reviewed_questions')];});
      await page.evaluate(()=>{
        const put=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(value,key){if(this.name==='settings'&&key==='reviewed_questions'){IDBObjectStore.prototype.put=put;throw new DOMException('验收批刷保存失败','UnknownError');}return put.apply(this,arguments);};
      });
      await batch.getByRole('button',{name:'提交核对',exact:true}).click();await batch.getByRole('alert').waitFor();
      assert.equal(await call('return s.batchRetestIndex'),0);assert.equal(await call('return s.batchRetestOutcomes.length'),0);assert.equal(await call('return s.batchRetestResult'),null);
      assert.equal(await batch.locator('input:checked').count(),1);assert.equal(await batch.locator('.batch-option.correct, .batch-option.wrong').count(),0);
      assert.deepEqual(await page.evaluate(async()=>{const db=await window.wrongTest.getDB();return [await db.get('settings','wrong_question_retests'),await db.get('settings','reviewed_questions')];}),stateBefore);
      await batch.getByRole('button',{name:'提交核对',exact:true}).click();await storeWait('!s.wrongRetestSaving && s.batchRetestResult===false');
      await batch.getByRole('button',{name:'看解析后下一题 ›',exact:true}).click();await finish(1,0);await waitPending(6);
      await start(0);await submit(true);await finish(1,1);await waitPending(5);
      assert.equal(await page.locator('.start-wrong-batch').isDisabled(),true);
      assert.deepEqual(await call('return s.wrongQuestionsStats.listening'),{pending:0,total:2,ratio:1});
      await chooseType('sectionA');await start(0);assert.ok((await current()).options.length>4);await submit(true);await finish(1,1);await waitPending(4);
      await chooseType('sectionB');await start(0);assert.ok((await current()).options.length>4);await submit(false);await batch.getByRole('button',{name:'看解析后下一题 ›',exact:true}).click();await finish(1,0);await waitPending(4);
      checks.push(`${viewport.width}: failed atomic save preserves draft/index and retries once; listening/A/B use actual option ranges; zero-pending entry disabled and conquered ratios update`);
      await allTypes();await start(0);assert.equal((await queue()).length,4);
      for(let i=0;i<4;i++) await submit(true);
      await finish(4,4);await waitPending(0);
      assert.equal(await page.locator('.start-wrong-batch').isDisabled(),true);
      for(const stat of Object.values(await call('return s.wrongQuestionsStats'))) assert.equal(stat.ratio,1);
      assert.deepEqual(await allAttempts(),attemptsBefore);assert.deepEqual(await vocabulary(),vocabBefore);
      await page.getByRole('button',{name:'返回首页',exact:true}).click();await waitPending(0);await page.locator('.dashboard-targeted').waitFor();
      await page.reload();await ready();await page.addScriptTag({content:fixture.outputFiles[0].text});await waitPending(0);
      assert.deepEqual(await allAttempts(),attemptsBefore);assert.deepEqual(await vocabulary(),vocabBefore);
      checks.push(`${viewport.width}: all-correct batch settles 4/4/0; final zero pending and type completion persist after reload; original attempts and notebook remain unchanged`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, checks, errors, storage: 'real Chromium IndexedDB, native write failure and reload persistence', audio: 'seekable PCM fixture with native HTMLMediaElement', sha256: crypto.createHash('sha256').update(html).digest('hex') };
    fs.writeFileSync(path.join(root,'verification/p3-step3-acceptance.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/p3-step3-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/p3-step3-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:error.stack},null,2)); console.error(error); process.exitCode=1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
