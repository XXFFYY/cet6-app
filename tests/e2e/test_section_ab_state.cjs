// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:natural
// Tests the build before publication, or the synchronized artifact with TEST_PUBLISHED=1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const deployed = process.env.TEST_PUBLISHED ? '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html' : path.join(root, 'dist/index.html');
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const checks = [], errors = [];
const rate = 8000, audio = Buffer.alloc(44 + 1800 * rate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let browser, server, activePage;
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    assert.ok(html.equals(fs.readFileSync(deployed)), 'dist and deployment must match');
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
      if (/\.(png|svg|json)$/.test(req.url)) {
        const file = path.resolve(root, 'dist', '.' + req.url);
        if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file)) return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(deployed));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const metrics=[];
    for(const viewport of [{width:390,height:844},{width:1280,height:900}]) {
      const context=await browser.newContext({viewport,deviceScaleFactor:2});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,text:e.message}));
      await page.route('**/v1/chat/completions',async route=>{
        const p=route.request().postDataJSON();
        const content=p.response_format?'{}':[...p.messages.at(-1).content.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验收译文。`).join('\n')||'验收译文。';
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      const ready=async()=>{await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`)};
      const open=async(mode,paper='cet6_2023-12_01')=>{
        await call(`await s.startReading('${mode}',false,'${paper}',0)`);
        await page.locator(mode==='sectionA'?'.banked-cloze-workspace':'.long-reading-workspace').waitFor();
        await page.waitForFunction(()=>document.querySelector('.workspace-layout')?.dataset.transitionLocked==='false');
      };
      const reload=async()=>{await call('s.saveSessionState()');await page.reload();await ready()};
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);await ready();await open('sectionA');
      await page.locator('.banked-cloze-workspace .blank-pill').first().click();
      await page.locator('.word-pill-btn').first().click();
      await page.locator('.banked-cloze-workspace .check-btn').click();
      await page.waitForFunction(`${storeExpression}.sectionAShowResult===true`);await call('await s.persistSectionAB()');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cet6_sec_ab_cet6_2023-12_01')).sectionAShowResult),true);
      await page.screenshot({path:path.join(root,`verification/section-a-checked-${viewport.width}.png`),fullPage:true});
      await reload();await open('sectionA');assert.equal(await call('return s.sectionAShowResult'),true);
      assert.match(await page.locator('.banked-cloze-workspace .check-btn').innerText(),/收起解析/);
      await page.locator('.banked-cloze-workspace .check-btn').click();assert.equal(await call('return s.sectionAShowResult'),true);
      await call('s.goHome()');await open('sectionA');assert.equal(await call('return s.sectionAShowResult'),true);
      checks.push(`${viewport.width}: cloze checking, collapse, cold reload and workspace re-entry retain checked state`);

      await call('s.exitWorkspace()');await open('sectionB');
      if(viewport.width<900)await page.locator('.long-reading-workspace .tab-btn').getByText('🎯 匹配陈述句',{exact:true}).click();
      const qs=await call('return s.currentSectionB.questions.slice(0,2)'),letters=await call('return s.currentSectionB.paragraphs.map(p=>p.letter)');
      const wrong=letters.find(l=>l!==qs[1].answer);
      const choose=(q,l)=>page.locator(`#matching-q-${q.id} .letter-choice-btn`).getByText(l,{exact:true});
      await choose(qs[0],qs[0].answer).click();await choose(qs[1],wrong).click();
      await page.locator('.long-reading-workspace .check-btn').click();await call('await s.persistSectionAB()');
      assert.equal(await call('return s.sectionBShowResult'),true);
      const style=async locator=>locator.evaluate(el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,color:s.color,border:s.borderTopColor,width:s.borderTopWidth}});
      const correctCard=await style(page.locator(`#matching-q-${qs[0].id}`)),wrongCard=await style(page.locator(`#matching-q-${qs[1].id}`));
      const correctLetter=await style(choose(qs[0],qs[0].answer)),wrongLetter=await style(choose(qs[1],wrong)),correctOnWrong=await style(choose(qs[1],qs[1].answer));
      assert.equal(correctCard.background,'rgba(90, 115, 89, 0.08)');assert.equal(correctCard.border,'rgb(90, 115, 89)');assert.equal(correctCard.width,'2px');
      assert.equal(wrongCard.background,'rgba(194, 94, 64, 0.08)');assert.equal(wrongCard.border,'rgb(194, 94, 64)');assert.equal(wrongCard.width,'2px');
      for(const letter of [correctLetter,correctOnWrong]){assert.equal(letter.background,'rgb(90, 115, 89)');assert.equal(letter.color,'rgb(255, 255, 255)')}
      assert.equal(wrongLetter.background,'rgb(194, 94, 64)');assert.equal(wrongLetter.color,'rgb(255, 255, 255)');
      const answers=await call('return s.sectionBAnswers');await choose(qs[1],qs[1].answer).click({force:true});await choose(qs[0],wrong).evaluate(el=>el.click());
      assert.deepEqual(await call('return s.sectionBAnswers'),answers);
      await page.locator('.long-reading-workspace .check-btn').click();assert.equal(await call('return s.sectionBShowResult'),true);assert.equal(await page.locator('.q-analysis-box').count(),0);
      await choose(qs[1],qs[1].answer).evaluate(el=>el.click());assert.deepEqual(await call('return s.sectionBAnswers'),answers);
      const tabs=await page.locator('.long-reading-workspace .tab-btn').allTextContents();assert.deepEqual(tabs.map(t=>t.trim()),['📑 文章各段','🎯 匹配陈述句']);
      assert.equal(await page.locator('.long-reading-workspace .reset-btn').count(),0);assert.equal(await page.locator('.long-reading-workspace .tab-actions-right .action-pill-btn').count(),0);
      assert.equal(await page.locator('.long-reading-workspace').getByRole('button',{name:'整段译文',exact:true}).count(),0);
      await page.locator('.long-reading-workspace .check-btn').click();await page.locator(`#matching-q-${qs[0].id}`).scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(root,`verification/section-b-checked-${viewport.width}.png`),fullPage:true});
      metrics.push({viewport,correctCard,wrongCard,correctLetter,wrongLetter,correctOnWrong});
      checks.push(`${viewport.width}: matching cards have thick green/red borders and backgrounds; correct/wrong letters use white on green/red; checked and collapsed answers stay locked; tabs are concise with no duplicate translate/reset actions`);

      await reload();await open('sectionB');assert.equal(await call('return s.sectionBShowResult'),true);assert.deepEqual(await call('return s.sectionBAnswers'),answers);
      await call("await s.loadPaperById('cet6_2022-12_01')");assert.equal(await call('return s.sectionBShowResult'),false);
      await call("await s.loadPaperById('cet6_2023-12_01')");assert.equal(await call('return s.sectionAShowResult'),true);assert.equal(await call('return s.sectionBShowResult'),true);
      await call('s.goHome()');await open('sectionB');assert.equal(await call('return s.sectionBShowResult'),true);
      checks.push(`${viewport.width}: checked matching state and answers survive reload, paper switching and workspace exit; A and B are restored independently`);

      async function reset(confirm) {
        await page.locator('.context-ribbon .more-icon-btn').click();
        page.once('dialog',dialog=>{assert.equal(dialog.message(),'确认清空长篇阅读的作答记录重新开始吗？');void(confirm?dialog.accept():dialog.dismiss())});
        await page.locator('.context-ribbon').getByRole('button',{name:'清空重做本题',exact:true}).click();
      }
      await reset(false);assert.deepEqual(await call('return s.sectionBAnswers'),answers);assert.equal(await call('return s.sectionBShowResult'),true);
      await reset(true);await call('await s.persistSectionAB()');assert.deepEqual(await call('return s.sectionBAnswers'),{});assert.equal(await call('return s.sectionBShowResult'),false);assert.equal(await call('return s.sectionAShowResult'),true);
      await page.locator('.context-ribbon .more-icon-btn').click();assert.equal(await page.locator('.context-ribbon').getByRole('button',{name:'清空重做本题',exact:true}).isDisabled(),true);
      await page.screenshot({path:path.join(root,`verification/section-b-reset-menu-${viewport.width}.png`),fullPage:true});
      await reload();await open('sectionB');assert.deepEqual(await call('return s.sectionBAnswers'),{});assert.equal(await call('return s.sectionBShowResult'),false);assert.equal(await call('return s.sectionAShowResult'),true);
      checks.push(`${viewport.width}: three-dot reset requires confirmation; cancel preserves state, accept clears only B, empty reset is disabled and survives cold reload`);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await context.close();
    }
    assert.deepEqual(errors,[]);const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,fixtures:'structured analysis and translation replies mocked; production app with native localStorage/IndexedDB'};
    fs.writeFileSync(path.join(root,'verification/section-ab-state-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/section-ab-state-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/section-ab-state-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
