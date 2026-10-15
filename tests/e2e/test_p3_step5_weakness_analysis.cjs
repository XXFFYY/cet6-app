// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p3:weakness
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
    const fixture = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `import * as storage from './src/services/storage'; import * as metadata from './src/services/questionMetadata'; import * as analysis from './src/services/analysisService'; window.wrongTest = {...storage, ...metadata, ...analysis};` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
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
      const reportDialog=page.getByRole('dialog',{name:'备考学情与薄弱诊断'});
      const waitAnalysis=() => page.waitForFunction(`!${storeExpression}.weaknessAnalysisLoading && !!${storeExpression}.weaknessAnalysis`);
      const readReport=()=>call('return s.weaknessAnalysis');
      const openReport=async()=>{await call('s.showWeaknessAnalysisModal=true');await reportDialog.waitFor();await waitAnalysis();};
      const refresh=async()=>{await call('await s.loadWrongQuestions(); await s.loadWeaknessAnalysis()');await waitAnalysis();};
      await call('await s.loadWeaknessAnalysis()');await waitAnalysis();
      await page.locator('.dashboard-targeted').waitFor();
      assert.equal((await readReport()).totalAnswered,0);
      await openReport();
      assert.equal(await reportDialog.locator('.weakness-metric-card').count(),4);
      await reportDialog.getByText('当前已有 0 条已答记录。先完成一篇阅读或一段听力，逐步积累可供回看的学习线索。',{exact:true}).waitFor();
      assert.equal((await readReport()).primaryWeakness,null);
      await page.keyboard.press('Shift+Tab'); assert.equal(await reportDialog.evaluate(el=>el.contains(document.activeElement)),true);
      await page.keyboard.press('Tab'); assert.equal(await reportDialog.evaluate(el=>el.contains(document.activeElement)),true);
      await page.keyboard.press('Escape');await reportDialog.waitFor({state:'detached'});
      assert.equal(await call('return s.activeNav'),'dashboard');assert.equal(await page.locator('#app').getAttribute('inert'),null);
      await openReport();
      const listeningAdvice=reportDialog.locator('[data-advice-id="practice-listening"]');
      assert.ok((await listeningAdvice.locator('.advice-material').innerText()).includes('2023'));
      await listeningAdvice.getByRole('button',{name:'立即突破 →',exact:true}).click();
      await page.locator('.listening-workbench').waitFor();await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'),'返回学情报告');
      await back();await reportDialog.waitFor();await waitAnalysis();
      await reportDialog.getByRole('button',{name:'关闭',exact:true}).click();
      checks.push(`${viewport.width}: homepage overview, empty guidance, four metrics, keyboard focus/Escape, explicit listening material and safe report return`);
      // Four answers are still too few for a primary weakness even if one category has three samples.
      await page.evaluate(async()=>{
        const t=window.wrongTest;
        for(const id of ['q46','q47','q48','q49']){const q=t.questionMetadata('cet6_2023-12_01',id),option=q.options.find(o=>o.label!==t.optionLabel(q.correctOptionId));await t.saveAttemptAnswer('tiny','cet6_2023-12_01',{question_id:id,selected_option_id:option.id,is_correct:false,timestamp:1});}
      });
      await refresh();assert.equal((await readReport()).totalAnswered,4);assert.equal((await readReport()).primaryWeakness,null);
      await openReport();assert.equal((await readReport()).isBeginner,true);await reportDialog.getByRole('button',{name:'关闭',exact:true}).click();
      // Known counts plus historical placeholder flags; a second saved C attempt repeats one mistake.
      await page.evaluate(async()=>{
        const t=window.wrongTest,db=await t.getDB(),now=Date.now();
        const tx=db.transaction(['attempts','settings'],'readwrite');await tx.objectStore('attempts').clear();await tx.objectStore('settings').clear();await tx.done;
        const groups=[['attempt_cet6_2023_12_set1',[['q46',true],['q47',true],['q48',false],['q49',true]]],['ab_cet6_2023-12_01',[['secA_26',true],['secA_27',false],['secA_28',false],['secB_36',true],['secB_37',true],['secB_38',true]]],['listen_cet6_2023-12_01',[['listen_q_1',true],['listen_q_2',false],['listen_q_3',true]]],['second_C_attempt',[['q48',false]]]];
        let offset=0;
        for(const [attemptId,questions] of groups){const answers={};for(const [id,correct] of questions){const q=t.questionMetadata('cet6_2023-12_01',id),option=q.options.find(o=>(o.label===t.optionLabel(q.correctOptionId))===correct);answers[id]={question_id:id,selected_option_id:option.id,is_correct:attemptId.startsWith('ab_')||attemptId.startsWith('listen_')?false:correct,timestamp:now+offset++};}await db.put('attempts',{attempt_id:attemptId,paper_id:'cet6_2023-12_01',mode:'practice',start_time:now,answers});}
        await t.saveAttemptAnswer('attempt_cet6_2023_12_set1','cet6_2023-12_01',{question_id:'q50',selected_option_id:'',is_correct:false,timestamp:now+20});
        await t.markQuestionReviewed('cet6_2023-12_01:secA_28',true);
        const listen=(await t.getWrongQuestionsList()).find(q=>q.id==='cet6_2023-12_01:listen_q_2');
        await t.recordWrongQuestionRetest(listen.id,false,listen.selectedOptionId);
        const a=(await t.getWrongQuestionsList()).find(q=>q.id==='cet6_2023-12_01:secA_27');
        const retests=await db.get('settings','wrong_question_retests');retests[a.id]={retestCount:7,lastRetestCorrect:false,sourceTimestamp:a.timestamp-1,sourceSelectedOptionId:a.selectedOptionId};await db.put('settings',retests,'wrong_question_retests');
        await db.put('vocabulary',{word:'retain',lemma:'retain',sentence_context:'Preserve saved work.',sense_zh:'保留',added_at:1,review_count:8,stage:3,next_review_at:now+86400000});
      });
      await refresh();
      const before=await readReport();
      assert.equal(before.totalAnswered,14);assert.equal(before.correctCount,9);assert.ok(Math.abs(before.accuracyRate-900/14)<1e-10);
      assert.equal(before.primaryWeakness,'sectionA');assert.equal(before.advantageCategory,'sectionB');assert.equal(before.pendingWrongCount,3);assert.equal(before.repeatedWrongCount,2);
      assert.deepEqual(['sectionC','listening','sectionA','sectionB'].map(key=>[before.sections[key].totalAnswered,before.sections[key].correctCount,before.sections[key].pendingWrongCount,before.sections[key].repeatedWrongCount,before.sections[key].level]),[[5,3,1,1,'稳步提升'],[3,2,1,1,'稳步提升'],[3,1,1,0,'亟需强化'],[3,3,0,0,'表现良好']]);
      const originalAttempts=await allAttempts(), originalVocabulary=await vocabulary();
      const originalSettings=await page.evaluate(async()=> (await window.wrongTest.getDB()).getAll('settings'));
      await page.screenshot({path:path.join(root,`verification/p3-step5-home-${viewport.width}.png`)});
      await openReport();
      await reportDialog.getByRole('heading',{name:'当前核心薄弱：选词填空 A',exact:true}).waitFor();
      assert.match(await reportDialog.locator('.weakness-total').innerText(),/14.*64.3%/);
      assert.equal(await reportDialog.locator('.weakness-advice-card').count(),3);
      for(const [key,value] of [['sectionC','60%'],['listening','66.7%'],['sectionA','33.3%'],['sectionB','100%']])assert.equal(await reportDialog.locator(`[data-analysis-category="${key}"] .metric-accuracy strong`).innerText(),value);
      const rect=await reportDialog.boundingBox();assert.ok(rect.width<=600.5&&Math.abs(rect.x+rect.width/2-viewport.width/2)<2);assert.ok(rect.y>=0&&rect.y+rect.height<=viewport.height+1);
      await page.screenshot({path:path.join(root,`verification/p3-step5-report-${viewport.width}.png`)});
      assert.deepEqual(await allAttempts(),originalAttempts);assert.deepEqual(await vocabulary(),originalVocabulary);assert.deepEqual(await page.evaluate(async()=> (await window.wrongTest.getDB()).getAll('settings')),originalSettings,'Report generation is read-only');
      // A report action starts the named weak section; top back restores the report.
      await reportDialog.locator('[data-advice-id="practice-sectionA"]').getByRole('button',{name:'立即突破 →',exact:true}).click();
      await page.locator('.banked-cloze-workspace').waitFor();assert.equal(await call('return s.readingSectionMode'),'sectionA');assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'),'返回学情报告');
      await back();await reportDialog.waitFor();await waitAnalysis();
      assert.equal((await readReport()).accuracyRate,before.accuracyRate);
      checks.push(`${viewport.width}: 14 historical observations / 9 correct (64.3%); A primary at 33.3%, B advantage at 100%; legacy flags, blank exclusion, duplicate history and stale retests handled; three advice actions; weak-section practice and report return`);
      // The stubborn category gets a real pending-only batch. Its correct retest never changes historical accuracy.
      await reportDialog.locator('[data-advice-id="batch-sectionC"]').getByRole('button',{name:'立即突破 →',exact:true}).click();
      const batch=page.getByRole('dialog',{name:/专项批刷/});await batch.waitFor();assert.equal(await reportDialog.count(),0);
      assert.equal(await call('return s.batchRetestQueue.length'),1);assert.equal(await call('return s.batchRetestFilter'),'sectionC');
      const target=await call('return s.currentBatchRetestQuestion'),correctLabel=target.correctOptionId.split('_').pop().toUpperCase();
      await batch.getByRole('radio',{name:`选项 ${correctLabel}`,exact:true}).check();await batch.getByRole('button',{name:'提交核对',exact:true}).click();
      await batch.getByRole('region',{name:'本次闯关战报'}).waitFor();await batch.getByRole('button',{name:'返回错题大厅',exact:true}).click();
      await page.getByRole('dialog',{name:'错题大厅'}).getByRole('button',{name:'返回首页',exact:true}).click();
      await waitAnalysis();await openReport();
      const after=await readReport();assert.equal(after.totalAnswered,14);assert.equal(after.correctCount,9);assert.equal(after.accuracyRate,before.accuracyRate);assert.equal(after.pendingWrongCount,2);assert.equal(after.repeatedWrongCount,1);
      await page.screenshot({path:path.join(root,`verification/p3-step5-after-conquest-${viewport.width}.png`)});
      await reportDialog.locator('[data-advice-id="vocabulary"]').getByRole('button',{name:'立即突破 →',exact:true}).click();await page.locator('.vocab-container').waitFor();assert.equal(await call('return s.activeNav'),'vocabulary');
      assert.deepEqual(await allAttempts(),originalAttempts);assert.deepEqual(await vocabulary(),originalVocabulary);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/首页/}).click();await waitAnalysis();await openReport();
      // Simulated read failure remains retryable; no zeros or mutation are presented as a fresh diagnosis.
      await page.evaluate(()=>{const getAll=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=function(){if(this.name==='attempts'){IDBObjectStore.prototype.getAll=getAll;throw new DOMException('验收分析读取失败','UnknownError');}return getAll.apply(this,arguments);};});
      await call('await s.loadWeaknessAnalysis()');await reportDialog.getByRole('alert').filter({hasText:'读取失败'}).waitFor();await reportDialog.getByRole('button',{name:'重试',exact:true}).click();await waitAnalysis();
      assert.equal((await readReport()).correctCount,9);
      await page.keyboard.press('Escape');await reportDialog.waitFor({state:'detached'});assert.equal(await page.locator('#app').getAttribute('inert'),null);
      await page.reload();await ready();await page.addScriptTag({content:fixture.outputFiles[0].text});await call('await s.loadWeaknessAnalysis()');await waitAnalysis();await openReport();
      const persisted=await readReport();assert.equal(persisted.accuracyRate,before.accuracyRate);assert.equal(persisted.pendingWrongCount,2);assert.equal(persisted.repeatedWrongCount,1);assert.equal(persisted.primaryWeakness,'sectionA');
      await reportDialog.getByRole('button',{name:'关闭',exact:true}).click();assert.equal(await call('return s.activeNav'),'dashboard');assert.equal(await page.locator('#app').getAttribute('inert'),null);
      assert.deepEqual(await allAttempts(),originalAttempts);assert.deepEqual(await vocabulary(),originalVocabulary);
      checks.push(`${viewport.width}: stubborn batch updates pending 3→2 and repeated 2→1, original accuracy remains 64.3%; vocabulary shortcut; failed read retries safely; reload preserves report and conquest; historical attempts/notebook unchanged`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, checks, errors, storage: 'real Chromium IndexedDB, native write failure and reload persistence', audio: 'seekable PCM fixture with native HTMLMediaElement', sha256: crypto.createHash('sha256').update(html).digest('hex') };
    fs.writeFileSync(path.join(root,'verification/p3-step5-acceptance.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/p3-step5-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/p3-step5-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:error.stack},null,2)); console.error(error); process.exitCode=1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
