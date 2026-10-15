// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:ai:followup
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
    const metrics=[],requests=[];
    const reply='**state 与 status：看语境选词**\n\n`state` 强调当时的内在状况。\n`status` 强调身份、地位或事务进展。\n\n1. mental **state**：精神状态。\n2. social **status**：社会地位。\n\n* 看身心状况，用 `state`。\n- 看身份或进度，用 `status`。\n\n> 口诀：**内在 state，身份 status**。';
    for(const viewport of [{width:390,height:844},{width:1280,height:900}]) {
      const context=await browser.newContext({viewport,hasTouch:viewport.width<600,isMobile:viewport.width<600});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,type:'pageerror',text:e.message}));
      page.on('console',m=>{if(m.type()==='error')errors.push({viewport,type:'console',text:m.text()});});
      await page.route('**/v1/chat/completions',async route=>{
        const payload=route.request().postDataJSON(),input=payload.messages.at(-1).content;
        requests.push({viewport,effort:payload.reasoning_effort,json:!!payload.response_format,disabledThinking:payload.thinking,budget:payload.thinking_budget,messages:payload.messages});
        let content;
        if(payload.reasoning_effort==='low'){
          await new Promise(resolve=>setTimeout(resolve,200));
          content=payload.messages.some(m=>m.role==='assistant'&&m.content===reply)?'**补充例句**\n\n* She is in a happy `state`.\n* Check the application `status`.\n\n<img src=x onerror="window.__aiXss=1"><script>window.__aiXss=1</script>':reply;
        } else if(payload.response_format){
          content=JSON.stringify({clue_sentence:'The evidence.',clue_sentence_zh:'题眼译文。',clue_paragraph:1,why_correct:'正确选项与原文同义替换。',why_wrong:{B:'与原文不符。',C:'概念偷换。',D:'过度推断。'}});
        } else {
          content=[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n')||'验证译文。';
        }
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();await page.locator('[data-section="sectionC"] button').click();
      await page.locator('.option-item .option-label').first().click();
      await page.locator('.exp-content-box').waitFor();await page.locator('.ai-qa-section').waitFor();
      await page.locator('.mode-toggle-btn').click();await page.locator('.question-bottom-sheet.mode-full').waitFor();
      await page.locator('.qa-input').fill('state vs status：有区别吗？请给口诀。');await page.locator('.qa-send-btn').click();
      await page.locator('.qa-thinking-row').waitFor();
      const bubble=page.locator('.qa-msg-row.is-ai .md-rendered').first();await bubble.waitFor();
      assert.ok(await bubble.locator('strong').count()>=3);assert.ok(await bubble.locator('code.md-code').count()>=4);
      assert.equal(await bubble.locator('ol > li').count(),2);assert.equal(await bubble.locator('ul > li').count(),2);assert.equal(await bubble.locator('blockquote.md-quote').count(),1);
      const text=await bubble.innerText();assert.ok(!text.includes('**'));assert.ok(!text.includes('`'));
      assert.equal(await bubble.locator('script,img,iframe,svg').count(),0);assert.equal(await page.evaluate(()=>window.__aiXss),undefined);
      const layout=await bubble.evaluate(el=>{
        const style=getComputedStyle(el),r=el.getBoundingClientRect(),p=[...el.querySelectorAll('p')],quote=el.querySelector('blockquote'),list=el.querySelector('ul');
        return {font:style.fontSize,lineHeight:style.lineHeight,whiteSpace:style.whiteSpace,wordBreak:style.wordBreak,bubbleWidth:r.width,bubbleHeight:r.height,paragraphs:p.length,paragraphTops:p.map(x=>x.getBoundingClientRect().top),quoteBackground:getComputedStyle(quote).backgroundColor,quoteBorder:getComputedStyle(quote).borderLeftWidth,listStyle:getComputedStyle(list).listStyleType,horizontalOverflow:el.scrollWidth>el.clientWidth+1};
      });
      assert.equal(layout.font,'13px');assert.equal(layout.whiteSpace,'pre-wrap');assert.equal(layout.lineHeight,'20.8px');assert.equal(layout.wordBreak,'break-word');assert.equal(layout.horizontalOverflow,false);assert.equal(layout.listStyle,'disc');assert.equal(layout.quoteBorder,'3px');assert.ok(layout.paragraphs>=2);assert.ok(layout.paragraphTops[1]>layout.paragraphTops[0]+20);
      await bubble.screenshot({path:path.join(root,`verification/ai-followup-markdown-bubble-${viewport.width}.png`)});
      await page.locator('.sheet-scroll-viewport').evaluate(el=>{el.scrollTop=el.scrollHeight;});
      await page.screenshot({path:path.join(root,`verification/ai-followup-markdown-${viewport.width}.png`),fullPage:true});
      const firstRequest=requests.filter(r=>r.viewport.width===viewport.width&&r.effort==='low').at(-1);
      assert.ok(!firstRequest.disabledThinking&&firstRequest.budget===undefined&&!firstRequest.json);
      const base=requests.find(r=>r.viewport.width===viewport.width&&r.json);assert.ok(base);assert.equal(base.effort,'none');assert.deepEqual(base.disabledThinking,{type:'disabled'});assert.equal(base.budget,0);
      // User messages remain escaped plain text; a second turn retains the original Markdown reply as context.
      await page.locator('.qa-input').fill('**我理解了**，再举一个例子。');await page.locator('.qa-input').press('Enter');
      await page.locator('.qa-msg-row.is-ai').nth(1).waitFor();
      const secondBubble=page.locator('.qa-msg-row.is-ai .md-rendered').nth(1);assert.ok((await secondBubble.innerText()).includes('<img src=x onerror='));assert.equal(await secondBubble.locator('script,img,iframe,svg').count(),0);assert.equal(await page.evaluate(()=>window.__aiXss),undefined);
      const user=page.locator('.qa-msg-row.is-user .msg-text').last();assert.ok((await user.innerText()).includes('**我理解了**'));assert.equal(await user.locator('strong').count(),0);
      const secondRequest=requests.filter(r=>r.viewport.width===viewport.width&&r.effort==='low').at(-1);
      assert.deepEqual(secondRequest.messages.slice(-3),[{role:'user',content:'state vs status：有区别吗？请给口诀。'},{role:'assistant',content:reply},{role:'user',content:'**我理解了**，再举一个例子。'}]);
      // Replies stay attached to their question while navigating away and back.
      const index=await call('return s.currentQuestionIndex');await call(`s.currentQuestionIndex=${index+1}`);assert.equal(await page.locator('.qa-msg-row').count(),0);await call(`s.currentQuestionIndex=${index}`);assert.equal(await page.locator('.qa-msg-row.is-ai').count(),2);
      metrics.push({viewport,...layout,followUpRequests:2});checks.push(`${viewport.width}: send/Enter, low reasoning request, none JSON base, rich safe Markdown, plain user messages, multi-turn and per-question history`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,network:'CPA responses use deterministic fixtures; outgoing production request parameters are inspected'};
    fs.writeFileSync(path.join(root,'verification/ai-followup-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/ai-followup-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/ai-followup-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
