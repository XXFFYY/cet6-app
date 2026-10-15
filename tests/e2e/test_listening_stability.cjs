// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:stability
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
      let translationRequests=0;
      await page.route('**/v1/chat/completions',async route=>{
        translationRequests++;await new Promise(resolve=>setTimeout(resolve,220));
        const input=route.request().postDataJSON().messages.at(-1).content;
        const content=[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] ${'这是一段用于验证异步译文展开时原句位置保持稳定的中文对照说明。'.repeat(4)}`).join('\n');
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      const questions=await call('return s.currentListeningUnit.questions');
      const startPlayback=async(ms,rate=1)=>{
        await page.locator('audio').evaluate(async(el,{ms,rate})=>{el.currentTime=ms/1000;el.playbackRate=rate;el.dispatchEvent(new Event('timeupdate'));await el.play();},{ms,rate});
        await page.waitForFunction(()=>!document.querySelector('audio').paused);
      };
      const swipe=async(dx,bounce=false)=>page.locator('.listening-quiz-viewport').evaluate((el,{dx,bounce})=>{
        const perform=delta=>{
          const a=new Touch({identifier:1,target:el,clientX:240,clientY:330}),b=new Touch({identifier:1,target:el,clientX:240+delta,clientY:335});
          el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:[a],changedTouches:[a]}));
          el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[b],changedTouches:[b]}));
          el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,cancelable:true,touches:[],changedTouches:[b]}));
        };
        perform(dx);if(bounce){perform(-dx);perform(dx);}
      },{dx,bounce});
      const stableQuestion=async(number,duration=650)=>{
        await page.locator(`#q-card-${number}`).waitFor();
        const frames=await page.evaluate(`(async()=>{const s=${storeExpression};const end=performance.now()+${duration},frames=[];while(performance.now()<end){await new Promise(requestAnimationFrame);frames.push({number:s.currentListeningQuestionNumber,id:document.querySelector('.question-card')?.id});}return frames;})()`);
        assert.ok(frames.length>5);assert.ok(frames.every(x=>x.number===number&&x.id===`q-card-${number}`),'No frame may flash back to the audio question');return frames.length;
      };
      await startPlayback(questions[0].audio_start_ms+300);
      await page.locator('audio').evaluate(el=>{window.__timeUpdates=0;el.addEventListener('timeupdate',()=>window.__timeUpdates++);});
      await swipe(-100,true);const frameCount=await stableQuestion(questions[1].number);
      assert.ok(await page.evaluate(()=>window.__timeUpdates)>0,'Native player must keep sending timeupdate while browsing');
      assert.equal(await call('return Object.keys(s.listeningAnswers).length'),0);
      checks.push(`${viewport.width}: playing Q1 + rapid left/right/left gestures finish on Q2 on every animation frame; native timeupdate and audio continue`);
      await swipe(-100);await stableQuestion(questions[2].number,400);
      // Click browsing is protected too. A gap remains protected; naturally entering Q2 releases Q3.
      await page.locator('.q-pill-btn').filter({hasText:new RegExp(`^Q${questions[3].number}$`)}).click();await stableQuestion(questions[3].number,400);
      await page.locator('.q-pill-btn').filter({hasText:new RegExp(`^Q${questions[2].number}$`)}).click();
      await page.locator('audio').evaluate((el,ms)=>{el.currentTime=(ms-150)/1000;el.dispatchEvent(new Event('timeupdate'));},questions[1].audio_start_ms);
      assert.equal(await call('return s.currentListeningQuestionNumber'),questions[2].number);
      await page.waitForFunction(`(${storeExpression}).currentListeningQuestionNumber === ${questions[1].number}`);
      assert.ok(await page.locator('audio').evaluate(el=>el.currentTime*1000)>=questions[1].audio_start_ms);
      checks.push(`${viewport.width}: clicks protect browsing in the old interval/gap; native playback crossing Q2 releases the override`);
      await page.locator('.q-pill-btn').filter({hasText:new RegExp(`^Q${questions[3].number}$`)}).click();
      await page.locator('.audio-jump-btn').click();await page.waitForFunction(`(${storeExpression}).currentListeningQuestionNumber === ${questions[3].number}`);
      assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-questions[3].audio_start_ms)<1500);
      await page.locator('audio').evaluate((el,ms)=>{el.currentTime=(ms+100)/1000;el.dispatchEvent(new Event('timeupdate'));},questions[0].audio_start_ms);
      await page.waitForFunction(`(${storeExpression}).currentListeningQuestionNumber === ${questions[0].number}`);
      checks.push(`${viewport.width}: explicit question audio seek releases protection and subsequent audio intervals update normally`);
      // A real browser touch swipe under playback follows the same protected path.
      const cdp=await context.newCDPSession(page);
      const quizBounds=await page.locator('.listening-quiz-viewport').boundingBox(),touchX=quizBounds.x+quizBounds.width*.65,touchY=quizBounds.y+85;
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:touchX,y:touchY}]});
      for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touchX-i*20,y:touchY}]});await page.waitForTimeout(15);}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await stableQuestion(questions[1].number,500);
      checks.push(`${viewport.width}: native Chromium swipe remains stable while actual HTMLMediaElement plays`);
      await page.locator('audio').evaluate(el=>el.pause());
      await page.locator('.q-pill-btn').filter({hasText:new RegExp(`^Q${questions[0].number}$`)}).click();
      await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-panel').waitFor();await page.waitForTimeout(350);
      const sentences=await call('return s.currentListeningUnit.transcript');const target=sentences[Math.floor(sentences.length/2)];
      await startPlayback(target.start_ms+100,.25);
      const list=page.locator('.transcript-list');
      await page.waitForFunction(()=>{const list=document.querySelector('.transcript-list'),row=list.querySelector('.active');return row&&Math.abs((row.getBoundingClientRect().top-list.getBoundingClientRect().top)/list.clientHeight-.36)<.002;});
      await page.waitForTimeout(120);
      const capture=()=>list.evaluate(el=>{
        const b=el.getBoundingClientRect(),active=el.querySelector('.active'),playing=!document.querySelector('audio').paused;
        const visible=row=>{const r=row.getBoundingClientRect();return r.bottom>b.top&&r.top<b.bottom;};
        const rows=[...el.querySelectorAll('.transcript-sentence')].filter(visible).sort((a,c)=>Math.abs((a.getBoundingClientRect().top+a.getBoundingClientRect().bottom)/2-(b.top+el.clientHeight/2))-Math.abs((c.getBoundingClientRect().top+c.getBoundingClientRect().bottom)/2-(b.top+el.clientHeight/2)));
        const row=playing&&active&&visible(active)?active:rows[0];return {id:row.dataset.sentenceId,offset:row.getBoundingClientRect().top-b.top,playing};
      });
      const offset=id=>list.evaluate((el,id)=>el.querySelector(`[data-sentence-id="${id}"]`).getBoundingClientRect().top-el.getBoundingClientRect().top,id);
      const checkToggle=async(label,{waitForTranslations=false}={})=>{
        const before=await capture();await page.locator('.transcript-translate-btn').click();await page.waitForTimeout(40);
        const placeholderDelta=Math.abs(await offset(before.id)-before.offset);assert.ok(placeholderDelta<5,`${label}: immediate offset ${placeholderDelta}px`);
        if(waitForTranslations)await page.waitForFunction(()=>[...document.querySelectorAll('.transcript-translation')].every(el=>el.textContent.includes('中文对照')));
        await page.waitForTimeout(100);const delta=Math.abs(await offset(before.id)-before.offset);assert.ok(delta<5,`${label}: final offset ${delta}px`);
        metrics.push({viewport,label,anchorId:before.id,offset:before.offset,placeholderDelta,delta});
      };
      await checkToggle('playing-expand-async',{waitForTranslations:true});assert.ok(translationRequests>=2,'Multiple delayed batches must be tested');
      await checkToggle('playing-collapse');await checkToggle('playing-expand-cached');await checkToggle('playing-collapse-cached');
      await page.locator('audio').evaluate(el=>el.pause());
      await list.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:100}));const row=el.querySelector('.transcript-sentence[data-sentence-id="12"]');el.scrollTop+=row.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight*.43;});
      await page.getByRole('button',{name:'继续跟随',exact:true}).waitFor();
      await checkToggle('paused-center-expand');await checkToggle('paused-center-collapse');
      assert.equal(await page.locator('.transcript-follow-btn.is-following').count(),0,'Translation compensation must not enable follow during free browsing');
      await checkToggle('paused-center-expand-again');
      await page.screenshot({path:path.join(root,`verification/listening-stability-${viewport.width}.png`),fullPage:true});
      checks.push(`${viewport.width}: playing active sentence and paused center sentence retain <5px offset on expand/collapse, including delayed multi-batch translations and cached data`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,audio:'native playing HTMLMediaElement with seekable PCM fixture',translations:'delayed multi-batch CPA fixtures, real DOM measurements'};
    fs.writeFileSync(path.join(root,'verification/listening-stability-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/listening-stability-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/listening-stability-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
