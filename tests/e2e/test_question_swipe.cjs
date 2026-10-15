const {longPress}=require('../helpers/long_press.cjs');
// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:question:swipe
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
    const context = await browser.newContext({viewport: {width:390,height:844},hasTouch:true,isMobile:true});
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push({type:'pageerror',text:e.message}));
    page.on('console', m => {if(m.type()==='error')errors.push({type:'console',text:m.text()});});
    await page.route('**/v1/chat/completions', async route => {
      const payload = route.request().postDataJSON(), input = payload.messages.at(-1).content;
      const content = payload.response_format ? JSON.stringify({definitions:[{pos:'v.',meaning:'验证词义'}],currentIndex:0}) : [...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n') || '验证译文。';
      await route.fulfill({json:{choices:[{message:{content}}]}});
    });
    const call = body => page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
    // TouchEvents exercise the same Vue listeners, including cancellation, multi-touch and long gestures.
    async function swipe(selector, dx, dy=0, {slow=false,cancel=false,multi=false,click=false}={}) {
      await page.locator(selector).first().evaluate((el,{dx,dy,multi}) => {
        const r=el.getBoundingClientRect(), x=Math.max(70,Math.min(300,r.x+r.width/2)), y=Math.max(120,Math.min(innerHeight-200,r.y+Math.min(70,r.height/2)));
        const start=new Touch({identifier:42,target:el,clientX:x,clientY:y});
        const other=new Touch({identifier:43,target:el,clientX:x+10,clientY:y+10});
        el.__testTouch={x,y};
        el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:multi?[start,other]:[start],changedTouches:[start]}));
        const moved=new Touch({identifier:42,target:el,clientX:x+dx,clientY:y+dy});
        el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:multi?[moved,other]:[moved],changedTouches:[moved]}));
      },{dx,dy,multi});
      if(slow)await page.waitForTimeout(650);
      await page.locator(selector).first().evaluate((el,{dx,dy,cancel,click}) => {
        const {x,y}=el.__testTouch;
        const end=new Touch({identifier:42,target:el,clientX:x+dx,clientY:y+dy});
        el.dispatchEvent(new TouchEvent(cancel?'touchcancel':'touchend',{bubbles:true,cancelable:true,touches:[],changedTouches:[end]}));
        if(click)el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
        delete el.__testTouch;
      },{dx,dy,cancel,click});
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
    await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();
    await page.locator('[data-section="sectionC"] button').click();
    const readingPosition=()=>call('return [s.currentUnitIndex,s.currentQuestionIndex]');
    assert.deepEqual(await readingPosition(),[0,0]);
    await swipe('.sheet-scroll-viewport',-90,8);assert.deepEqual(await readingPosition(),[0,1]);
    await swipe('.sheet-scroll-viewport',90,8);assert.deepEqual(await readingPosition(),[0,0]);
    await swipe('.sheet-scroll-viewport',90);assert.deepEqual(await readingPosition(),[0,0]);
    checks.push('Reading: left/right moves next/previous, first boundary stays safe');
    for(const [dx,dy,opts] of [[10,-130,{}],[-44,0,{}],[-65,60,{}],[-90,0,{slow:true}],[-90,0,{cancel:true}],[-90,0,{multi:true}]]) {
      await swipe('.sheet-scroll-viewport',dx,dy,opts);assert.deepEqual(await readingPosition(),[0,0]);
    }
    checks.push('Reading: vertical, short, diagonal, long, cancelled and multi-touch gestures do not navigate');
    await swipe('.option-item',-90,0,{click:true});assert.deepEqual(await readingPosition(),[0,1]);
    assert.equal(await call('return Object.keys(s.userAnswers).length'),0,'Swipe must not also answer an option');
    await longPress(page,page.locator('.stem-text .word-token').first());
    await page.locator('.custom-selection-popover').waitFor();
    await swipe('.sheet-scroll-viewport',-90);assert.deepEqual(await readingPosition(),[0,1]);
    await page.locator('.custom-selection-popover').getByTitle('关闭').click();await page.locator('.custom-selection-popover').waitFor({state:'detached'});
    checks.push('Reading: swiping an option never answers it; dictionary selection owns its gesture');
    await page.locator('.sheet-scroll-viewport').evaluate(el=>{const text=document.createElement('p');text.className='selectable-text swipe-native-selection-fixture';text.textContent='Selected explanation';el.appendChild(text);const range=document.createRange();range.selectNodeContents(text);const s=window.getSelection();s.removeAllRanges();s.addRange(range)});
    assert.ok(await page.evaluate(()=>getSelection().toString()), 'Native selection fixture contains text');
    await swipe('.sheet-scroll-viewport',-90);assert.deepEqual(await readingPosition(),[0,1]);
    await page.evaluate(()=>{getSelection().removeAllRanges();document.querySelector('.swipe-native-selection-fixture')?.remove()});
    await call('s.globalLookupModal=true');await swipe('.sheet-scroll-viewport',-90);assert.deepEqual(await readingPosition(),[0,1]);await call('s.closeGlobalLookup()');
    const last=await call('return s.currentUnit.questions.length-1');await call(`s.currentQuestionIndex=${last}`);
    await swipe('.sheet-scroll-viewport',-90);assert.deepEqual(await readingPosition(),[1,0]);
    await swipe('.sheet-scroll-viewport',90);assert.deepEqual(await readingPosition(),[0,last]);
    await call('s.currentUnitIndex=s.currentPaper.units.length-1;s.currentQuestionIndex=s.currentUnit.questions.length-1');
    const finalReading=await readingPosition();await swipe('.sheet-scroll-viewport',-90);assert.deepEqual(await readingPosition(),finalReading);
    checks.push('Reading: native selection/lookup blocks swipes; cross-passage navigation and final boundary are safe');
    await page.locator('.mode-toggle-btn').click();await page.locator('.question-bottom-sheet.mode-full').waitFor();
    await page.locator('.sheet-scroll-viewport').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await page.waitForTimeout(280);
    const footer=await page.evaluate(()=>{
      const bar=document.querySelector('.bottom-action-bar'), viewport=document.querySelector('.sheet-scroll-viewport'), r=bar.getBoundingClientRect(),style=getComputedStyle(bar);
      return {viewportBottom:innerHeight,barBottom:r.bottom,barHeight:r.height,paddingBottom:parseFloat(style.paddingBottom),contentPaddingBottom:parseFloat(getComputedStyle(viewport).paddingBottom),contentBottom:viewport.getBoundingClientRect().bottom,buttons:[...bar.querySelectorAll('.nav-step-btn')].map(el=>({height:el.getBoundingClientRect().height,gapToScreenBottom:innerHeight-el.getBoundingClientRect().bottom})),contentEnd:viewport.querySelector('.panel-content').getBoundingClientRect().bottom};
    });
    assert.ok(footer.paddingBottom>=14);assert.ok(footer.barHeight>=58);assert.ok(footer.contentPaddingBottom>=80);
    assert.ok(footer.buttons.every(b=>b.height>=44&&b.gapToScreenBottom>=14));
    assert.ok(footer.contentBottom<=footer.barBottom-footer.barHeight+1);assert.ok(footer.contentEnd<=footer.contentBottom-79);
    await page.screenshot({path:path.join(root,'verification/question-swipe-reading-390.png'),fullPage:true});
    checks.push('Reading: buttons ≥44px; ≥14px safe bottom gap; scroll content ≥80px end padding, never behind footer');
    // Chromium's native touch input verifies browser scroll arbitration, beyond synthetic event dispatch.
    const cdp=await context.newCDPSession(page);
    const nativeSwipe=async (selector,dx,dy)=>{
      const r=await page.locator(selector).boundingBox(),x=r.x+r.width*.65,y=r.y+Math.min(85,r.height*.4);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/5,y:y+dy*i/5}]});await page.waitForTimeout(20);}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await call('s.currentUnitIndex=0;s.currentQuestionIndex=0');
    await page.locator('.sheet-scroll-viewport').evaluate(el=>el.scrollTop=0);
    await nativeSwipe('.sheet-scroll-viewport',-100,0);assert.deepEqual(await readingPosition(),[0,1]);
    await nativeSwipe('.sheet-scroll-viewport',100,0);assert.deepEqual(await readingPosition(),[0,0]);
    await page.locator('.mode-toggle-btn').click();await page.locator('.question-bottom-sheet.mode-half').waitFor();await page.waitForTimeout(280);
    await nativeSwipe('.sheet-scroll-viewport',5,-120);assert.deepEqual(await readingPosition(),[0,0]);
    assert.ok(await page.locator('.sheet-scroll-viewport').evaluate(el=>el.scrollTop)>0);
    checks.push('Reading: native Chromium touch swipes navigate; native vertical gesture scrolls without switching');
    await page.locator('.back-action-btn').click();
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
    await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
    await page.locator('audio').evaluate(el=>el.pause());
    await call('s.setListeningUnit(0,0)');
    const listeningPosition=()=>call('return [s.currentListeningSectionIndex,s.currentListeningUnitIndex,s.currentListeningQuestionNumber]');
    const first=await listeningPosition();const nums=await call('return s.currentListeningUnit.questions.map(q=>q.number)');
    await swipe('.listening-quiz-viewport',-90,8);assert.deepEqual(await listeningPosition(),[0,0,nums[1]]);
    await swipe('.listening-quiz-viewport',90,8);assert.deepEqual(await listeningPosition(),first);
    await swipe('.listening-quiz-viewport',90);assert.deepEqual(await listeningPosition(),first);
    for(const [dx,dy,opts] of [[10,-130,{}],[-44,0,{}],[-65,60,{}],[-90,0,{slow:true}],[-90,0,{cancel:true}],[-90,0,{multi:true}]]) {
      await swipe('.listening-quiz-viewport',dx,dy,opts);assert.deepEqual(await listeningPosition(),first);
    }
    await swipe('.option-row',-90,0,{click:true});assert.deepEqual(await listeningPosition(),[0,0,nums[1]]);assert.equal(await call('return Object.keys(s.listeningAnswers).length'),0);
    checks.push('Listening: left/right and first boundary; vertical/short/diagonal/long/cancel/multi-touch excluded, no accidental option answer');
    await call(`s.setListeningQuestionNumber(${nums.at(-1)})`);await swipe('.listening-quiz-viewport',-90);
    const nextUnitFirst=await call('return s.currentListeningPaper.sections[0].units[1].questions[0].number');
    assert.deepEqual(await listeningPosition(),[0,1,nextUnitFirst]);await swipe('.listening-quiz-viewport',90);assert.deepEqual(await listeningPosition(),[0,0,nums.at(-1)]);
    await call('s.setListeningQuestionNumber(s.currentListeningPaper.sections[0].units.at(-1).questions.at(-1).number)');const sectionBoundary=await listeningPosition();
    await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),[1,0,await call('return s.currentListeningPaper.sections[1].units[0].questions[0].number')]);
    await swipe('.listening-quiz-viewport',90);assert.deepEqual(await listeningPosition(),sectionBoundary);
    await call('s.setListeningQuestionNumber(s.allListeningQuestions.at(-1).number)');const finalListening=await listeningPosition();await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),finalListening);
    checks.push('Listening: forward first/backward last across units and sections; final boundary safe');
    await call('s.setListeningUnit(0,0)');
    await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-panel').waitFor();
    await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),first);
    await swipe('.transcript-text',-90);assert.deepEqual(await listeningPosition(),first);
    await page.keyboard.press('Escape');await page.locator('.transcript-panel').waitFor({state:'detached'});
    await page.locator('.unit-picker-toggle').click();await page.locator('.listening-unit-picker').waitFor();await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),first);await page.keyboard.press('Escape');
    await call('s.globalLookupModal=true');await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),first);await call('s.closeGlobalLookup()');
    await longPress(page,page.locator('.option-row .word-token').first());await page.locator('.custom-selection-popover').waitFor();await swipe('.listening-quiz-viewport',-90);assert.deepEqual(await listeningPosition(),first);await page.locator('.custom-selection-popover').getByTitle('关闭').click();await page.locator('.custom-selection-popover').waitFor({state:'detached'});
    checks.push('Listening: expanded transcript, unit picker, lookup and custom selection block question swipes');
    await nativeSwipe('.listening-quiz-viewport',-100,0);assert.deepEqual(await listeningPosition(),[0,0,nums[1]]);
    await nativeSwipe('.listening-quiz-viewport',100,0);assert.deepEqual(await listeningPosition(),first);
    await nativeSwipe('.listening-quiz-viewport',5,-120);assert.deepEqual(await listeningPosition(),first);
    await page.screenshot({path:path.join(root,'verification/question-swipe-listening-390.png'),fullPage:true});
    checks.push('Listening: native Chromium left/right swipes work; native vertical gesture keeps question focus');
    assert.deepEqual(errors,[]);
    const report={passed:true,viewport:{width:390,height:844},sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,footer,errors};
    fs.writeFileSync(path.join(root,'verification/question-swipe-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
    await context.close();
  } catch(error) {
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/question-swipe-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/question-swipe-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  } finally {await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
