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
      const context=await browser.newContext({viewport,hasTouch:true,isMobile:viewport.width<600});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,type:'pageerror',text:e.message}));
      page.on('console',m=>{if(m.type()==='error')errors.push({viewport,type:'console',text:m.text()});});
      await page.route('**/v1/chat/completions',async route=>{const input=route.request().postDataJSON().messages.at(-1).content,content=[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n')||'验证译文。';await route.fulfill({json:{choices:[{message:{content}}]}});});
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();await page.locator('[data-section="sectionC"] button').click();
      async function fastSeries(mode,interval) {
        await page.locator(mode==='reading'?'.sheet-scroll-viewport':'.listening-quiz-viewport').waitFor();
        await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
        const result=await page.evaluate(async({mode,interval})=>{
          const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          const el=document.querySelector(mode==='reading'?'.sheet-scroll-viewport':'.listening-quiz-viewport');
          const value=()=>mode==='reading'?s.currentQuestionIndex:s.currentListeningQuestionNumber;
          const values=[value()],ended=[],frames=[];
          const swipe=dx=>{
            const a=new Touch({identifier:23,target:el,clientX:240,clientY:330}),b=new Touch({identifier:23,target:el,clientX:240+dx,clientY:335});
            el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:[a],changedTouches:[a]}));
            el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[b],changedTouches:[b]}));
            el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,cancelable:true,touches:[],changedTouches:[b]}));
            ended.push(performance.now());values.push(value());
            el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
          };
          swipe(-100);await new Promise(r=>setTimeout(r,interval));swipe(-100);
          const end=performance.now()+400;
          while(performance.now()<end){await new Promise(requestAnimationFrame);frames.push(value());}
          swipe(100);await new Promise(r=>setTimeout(r,interval));swipe(100);
          return {values,frames,gaps:[ended[1]-ended[0],ended[3]-ended[2]]};
        },{mode,interval});
        const start=mode==='reading'?0:1;
        assert.deepEqual(result.values,[start,start+1,start+2,start+1,start]);
        assert.ok(result.frames.every(n=>n===start+2),'Native audio must not pull the card back during browsing');
        assert.ok(result.gaps.every(n=>n>=interval-2&&n<350));
        metrics.push({viewport,mode,interval,...result,gaps:result.gaps});
      }
      for(const interval of [150,200,300]){await call('s.currentQuestionIndex=0');await fastSeries('reading',interval);}
      assert.equal(await call('return Object.keys(s.userAnswers).length'),0);assert.equal(await page.locator('.custom-selection-popover').count(),0);
      checks.push(`${viewport.width}: reading rapid left/left/right/right at 150/200/300ms all navigate; compatibility clicks never answer options or open lookup`);
      await page.locator('.back-action-btn').click();await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      const unit=await call('return s.currentListeningUnit');
      await page.locator('audio').evaluate(async(el,start)=>{el.currentTime=(start+150)/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));await el.play();},unit.questions[0].audio_start_ms);
      for(const interval of [150,200,300]){await call('s.setListeningQuestionNumber(s.currentListeningUnit.questions[0].number)');await fastSeries('listening',interval);}
      assert.equal(await call('return Object.keys(s.listeningAnswers).length'),0);assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
      checks.push(`${viewport.width}: listening rapid 150/200/300ms gestures all navigate under native playback; audio browsing protection holds and answers stay untouched`);
      await page.locator('audio').evaluate((el,sentence)=>{el.pause();el.currentTime=(sentence.start_ms+100)/1000;el.dispatchEvent(new Event('timeupdate'));},unit.transcript[0]);
      await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-panel').waitFor();await page.waitForTimeout(280);
      const list=page.locator('.transcript-list');
      const top=await list.evaluate(el=>{const b=el.getBoundingClientRect(),first=el.querySelector('.transcript-sentence'),r=first.getBoundingClientRect(),style=getComputedStyle(el);return {gap:r.top-b.top,scrollTop:el.scrollTop,paddingTop:style.paddingTop,paddingBottom:style.paddingBottom,headVariable:el.style.getPropertyValue('--transcript-head-space'),tailVariable:el.style.getPropertyValue('--transcript-tail-space'),height:el.clientHeight};});
      assert.ok(top.gap>=8&&top.gap<=16);assert.equal(top.paddingTop,'8px');assert.equal(top.paddingBottom,'24px');assert.equal(top.scrollTop,0);assert.equal(top.headVariable,'');assert.equal(top.tailVariable,'');
      metrics.push({viewport,edge:'first',...top});await page.screenshot({path:path.join(root,`verification/listening-natural-first-${viewport.width}.png`),fullPage:true});
      await list.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:100}));el.scrollTop=el.scrollHeight;});
      const bottom=await list.evaluate(el=>{const b=el.getBoundingClientRect(),rows=el.querySelectorAll('.transcript-sentence'),r=rows[rows.length-1].getBoundingClientRect();return {gap:b.bottom-r.bottom,maxScroll:el.scrollHeight-el.clientHeight,scrollTop:el.scrollTop,height:el.clientHeight};});
      assert.ok(Math.abs(bottom.gap-24)<2);assert.ok(Math.abs(bottom.scrollTop-bottom.maxScroll)<1);metrics.push({viewport,edge:'last',...bottom});
      await page.screenshot({path:path.join(root,`verification/listening-natural-last-${viewport.width}.png`),fullPage:true});
      checks.push(`${viewport.width}: first sentence has 8–16px top gap, last sentence ~24px tail, fixed CSS padding with no proportional spacers`);
      await page.getByRole('button',{name:'继续跟随',exact:true}).click();
      const middle=unit.transcript[Math.floor(unit.transcript.length/2)];
      await page.locator('audio').evaluate(async(el,sentence)=>{el.currentTime=(sentence.start_ms+100)/1000;el.dispatchEvent(new Event('timeupdate'));await el.play();},middle);
      const motion=await list.evaluate(async(el,id)=>{
        const frames=[],until=performance.now()+850;
        while(performance.now()<until){frames.push({scrollTop:el.scrollTop,height:el.clientHeight});await new Promise(requestAnimationFrame);}
        const row=el.querySelector(`[data-sentence-id="${id}"]`),r=row.getBoundingClientRect(),b=el.getBoundingClientRect();
        return {frames,ratio:(r.top-b.top)/el.clientHeight,active:Number(el.querySelector('.active')?.dataset.sentenceId),overflow:el.scrollWidth>el.clientWidth};
      },middle.sentence_id);
      assert.equal(motion.active,middle.sentence_id);assert.ok(motion.ratio>=.30&&motion.ratio<=.45);assert.equal(motion.overflow,false);
      assert.ok(new Set(motion.frames.map(f=>f.scrollTop)).size>=3,'Following must use smooth scrolling');assert.ok(Math.max(...motion.frames.map(f=>f.height))-Math.min(...motion.frames.map(f=>f.height))<=1,'No layout resize while following');
      metrics.push({viewport,follow:motion});await page.screenshot({path:path.join(root,`verification/listening-natural-follow-${viewport.width}.png`),fullPage:true});
      checks.push(`${viewport.width}: middle sentence still follows smoothly at 30–45%, stable list height and no horizontal overflow`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,audio:'native playing HTMLMediaElement with seekable PCM fixture',gestures:'real TouchEvents spaced 150/200/300ms'};
    fs.writeFileSync(path.join(root,'verification/listening-natural-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/listening-natural-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/listening-natural-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
