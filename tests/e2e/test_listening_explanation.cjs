// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_listening_explanation.cjs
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
      const context=await browser.newContext({viewport,hasTouch:true,isMobile:viewport.width<600});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,text:e.message}));
      await page.addInitScript(()=>{
        const original=Element.prototype.scrollIntoView;
        window.__clueScrolls=[];
        Element.prototype.scrollIntoView=function(options){
          if(this.id?.startsWith('transcript-sentence-'))window.__clueScrolls.push({id:this.id,options});
          return original.call(this,options);
        };
      });
      const requests=[],clues=new Map();let failQuestion=null,failed=false;
      await page.route('**/v1/chat/completions',async route=>{
        const payload=route.request().postDataJSON(),prompt=payload.messages.at(-1).content;
        if(!prompt.includes('本单元完整听力原文')) {
          const content=[...prompt.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 测试译文。`).join('\n')||'测试译文。';
          return route.fulfill({json:{choices:[{message:{content}}]}});
        }
        const number=Number(prompt.match(/Question (\d+)/)[1]),correct=prompt.match(/【官方标准答案】：([ABCD])/)[1];
        const transcript=JSON.parse(prompt.split('【本单元完整听力原文（sentence_id 与起止时间均为真实数据）】：\n')[1].split('\n')[0]);
        const clue=transcript[Math.min(transcript.length-2,Math.floor(transcript.length*.6)+number-1)];
        clues.set(number,clue);requests.push({number,correct});
        await new Promise(r=>setTimeout(r,number===4?900:450));
        const malformed=number===failQuestion&&!failed;if(malformed)failed=true;
        const content=malformed?'{broken-json':JSON.stringify({clue_sentence:clue.text,clue_sentence_zh:`第 ${number} 题的中文题眼依据。`,clue_sentence_id:clue.sentence_id,why_correct:`第 ${number} 题正确项 ${correct} 将原文意思转述，属于同义替换与逻辑对应。`,why_wrong:Object.fromEntries(['A','B','C','D'].filter(x=>x!==correct).map(x=>[x,`${x} 项错因：无中生有或偷换时间地点，与原文证据不符。`]))});
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      const open=async()=>{
        await call("await s.startListening(false,0,0,'cet6_2023-12_01');s.setListeningQuestionNumber(1);s.listeningShowAnswer[1]=false");
        await page.locator('.listening-workbench').waitFor();
        await page.waitForFunction(()=>document.querySelector('.workspace-layout')?.dataset.transitionLocked==='false');
        await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      };
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);await open();
      const unit=await call('return s.currentListeningUnit');
      const wrong=['A','B','C','D'].find(x=>x!==unit.questions[0].official_answer);
      assert.equal(requests.length,0);
      await page.locator('.opt-label').getByText(wrong,{exact:true}).click();
      assert.equal(await call('return s.listeningAnswers[1]'),wrong);
      // Existing listening selection reveals the answer; hide/recheck exercises the explicit toggle too.
      await page.locator('.reveal-toggle-btn').click();
      await page.locator('.reveal-toggle-btn').click();
      await page.locator('.listening-explanation-loading').waitFor();
      await page.locator('.listening-clue-card').waitFor();
      assert.equal(await page.locator('.listening-clue-en').innerText(),clues.get(1).text);
      assert.match(await page.locator('.listening-clue-zh').innerText(),/第 1 题/);
      assert.match(await page.locator('.listening-correct-reason').innerText(),/同义替换/);
      assert.equal(await page.locator('.listening-distractor-row').count(),3);
      assert.equal(await page.locator('.listening-explanation-toggle').getAttribute('aria-expanded'),'true');
      await page.locator('.listening-explanation-toggle').click();assert.equal(await page.locator('.listening-explanation-content').isVisible(),false);
      await page.locator('.listening-explanation-toggle').click();assert.equal(await page.locator('.listening-explanation-content').isVisible(),true);
      const cached=await page.evaluate(()=>JSON.parse(localStorage.getItem('cet6_ai_listening_exp_cet6_2023-12_01_1')));
      assert.equal(cached.clue_sentence_id,clues.get(1).sentence_id);
      checks.push(`${viewport.width}: checking an answered question generates English/Chinese evidence, correct reasoning and three distractors; default expansion, collapse and persistent cache work`);

      async function locate(selector) {
        await page.locator(selector).click();
        await page.locator('.transcript-panel').waitFor();
        const clue=clues.get(1),target=page.locator(`#transcript-sentence-${clue.sentence_id}`);
        await target.waitFor();
        const motion=await page.locator('.transcript-list').evaluate(async(el,id)=>{
          const positions=[],until=performance.now()+850;
          while(performance.now()<until){positions.push(el.scrollTop);await new Promise(requestAnimationFrame)}
          const row=el.querySelector(`#transcript-sentence-${id}`),r=row.getBoundingClientRect(),b=el.getBoundingClientRect();
          return {positions,ratio:(r.top+r.height/2-b.top)/el.clientHeight,highlight:row.classList.contains('clue-pulse-highlight'),overflow:document.documentElement.scrollWidth>innerWidth};
        },clue.sentence_id);
        assert.ok(Math.abs(motion.ratio-.5)<.035,`Evidence centered at ${motion.ratio}`);assert.equal(motion.highlight,true);assert.equal(motion.overflow,false);
        const scrolls=await page.evaluate(()=>window.__clueScrolls);assert.ok(scrolls.some(x=>x.id===`transcript-sentence-${clue.sentence_id}`&&x.options.behavior==='smooth'&&x.options.block==='center'));
        assert.equal(await page.locator('.transcript-follow-btn').count(),1);metrics.push({viewport,motion});return target;
      }
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);
      const target=await locate('.locate-listening-clue-btn');
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);
      assert.ok(new Set(metrics.at(-1).motion.positions).size>3,'Locating uses actual smooth scrolling');
      await page.screenshot({path:path.join(root,`verification/listening-explanation-clue-${viewport.width}.png`),fullPage:true});
      await page.waitForTimeout(1850);assert.equal(await page.locator('.clue-pulse-highlight').count(),0);
      // Evidence retains its own click-to-play path.
      await target.locator('.word-token').first().click();
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
      assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-clues.get(1).start_ms)<1000);
      await page.locator('audio').evaluate(el=>el.pause());
      checks.push(`${viewport.width}: locate opens drawer, scrolls smoothly to centered evidence, pulses for 2.5s without playing; tapping evidence seeks and plays`);

      // Locating under playback must not be taken over by open alignment or active sentence following.
      await page.locator('.transcript-toggle-btn').click();
      await page.locator('audio').evaluate(async(el,ms)=>{el.currentTime=ms/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));await el.play()},unit.transcript[0].start_ms+100);
      await locate('.listening-clue-card');
      await page.waitForTimeout(700);
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
      assert.equal(await page.locator('.clue-pulse-highlight').getAttribute('id'),`transcript-sentence-${clues.get(1).sentence_id}`);
      const held=await page.locator('.transcript-list').evaluate((el,id)=>{const r=el.querySelector(`#transcript-sentence-${id}`).getBoundingClientRect(),b=el.getBoundingClientRect();return (r.top+r.height/2-b.top)/el.clientHeight},clues.get(1).sentence_id);
      assert.ok(Math.abs(held-.5)<.035);
      await page.locator('audio').evaluate(el=>el.pause());await page.locator('.transcript-toggle-btn').click();
      checks.push(`${viewport.width}: evidence card also locates during playback; native timeupdate cannot override the target`);

      // A cold component/page must render localStorage evidence on its first frame, with no API request.
      const before=requests.length;await call('s.saveSessionState()');await page.reload();
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);await open();
      const firstFrame=await page.locator('.reveal-toggle-btn').evaluate(async el=>{const start=performance.now();el.click();await new Promise(requestAnimationFrame);return {ms:performance.now()-start,text:document.querySelector('.listening-clue-zh')?.textContent,loading:!!document.querySelector('.listening-explanation-loading')}});
      assert.match(firstFrame.text,/第 1 题/);assert.equal(firstFrame.loading,false);assert.equal(requests.length,before);metrics.push({viewport,firstFrame});
      checks.push(`${viewport.width}: cached explanation reappears on first render after reload without a loading frame or another request`);

      failQuestion=3;await call('s.setListeningQuestionNumber(3)');await page.locator('.reveal-toggle-btn').click();
      await page.locator('.listening-explanation-error').waitFor();assert.equal(await page.locator('.listening-clue-card').count(),0);
      await page.getByRole('button',{name:'点击重试',exact:true}).click();await page.locator('.listening-clue-card').waitFor();
      assert.match(await page.locator('.listening-clue-zh').innerText(),/第 3 题/);
      await call('s.setListeningQuestionNumber(4)');await page.locator('.reveal-toggle-btn').click();await page.locator('.listening-explanation-loading').waitFor();
      await call('s.setListeningQuestionNumber(2)');await page.locator('.reveal-toggle-btn').click();await page.locator('.listening-clue-card').waitFor();
      await page.waitForTimeout(600);assert.match(await page.locator('.listening-clue-zh').innerText(),/第 2 题/);
      checks.push(`${viewport.width}: malformed generation has a working retry; slower previous question responses cannot replace current evidence`);
      await page.screenshot({path:path.join(root,`verification/listening-explanation-panel-${viewport.width}.png`),fullPage:true});
      // Clearing a clue by switching questions must release the temporary follow suspension.
      await page.locator('audio').evaluate(async(el,ms)=>{el.currentTime=ms/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));await el.play()},unit.transcript[0].start_ms+100);
      await page.locator('.locate-listening-clue-btn').click();await page.locator('.clue-pulse-highlight').waitFor();
      await call('s.setListeningQuestionNumber(3)');assert.equal(await page.locator('.clue-pulse-highlight').count(),0);
      await page.locator('.transcript-follow-btn').waitFor({state:'detached',timeout:6500});
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
      checks.push(`${viewport.width}: switching question cancels old highlighting and releases the temporary follow suspension`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,fixtures:'native seekable PCM audio; delayed structured AI responses and malformed JSON retry'};
    fs.writeFileSync(path.join(root,'verification/listening-explanation-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/listening-explanation-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/listening-explanation-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
