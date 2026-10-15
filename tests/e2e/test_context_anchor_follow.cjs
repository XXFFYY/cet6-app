// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:context:anchor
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
    for(const reducedMotion of ['no-preference','reduce']) {
      const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({reducedMotion,type:'pageerror',text:e.message}));
      page.on('console',m=>{if(m.type()==='error')errors.push({reducedMotion,type:'console',text:m.text()});});
      let clue;
      await page.route('**/v1/chat/completions',async route=>{
        const payload=route.request().postDataJSON(),input=payload.messages.at(-1).content;
        const content=payload.response_format?JSON.stringify({clue_sentence:clue?.text||'The evidence.',clue_sentence_zh:'题眼译文。',clue_paragraph:1,why_correct:'正确选项与原文同义替换。',why_wrong:{B:'不符。',C:'偷换概念。',D:'过度推断。'}}):[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n')||'验证译文。';
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();await page.locator('[data-section="sectionC"] button').click();
      clue=await call('return s.currentUnit.paragraphs.flatMap(p=>p.sentences).at(-1)');
      await page.locator('.option-item .option-label').first().click();await page.locator('.exp-content-box').waitFor();
      const clueSelector=`#sent-${clue.sentence_id}`;
      const measureReading=()=>page.locator(clueSelector).evaluate(el=>{
        const r=el.getBoundingClientRect(),pane=document.querySelector('.reading-pane'),p=pane.getBoundingClientRect(),sheet=document.querySelector('.question-bottom-sheet').getBoundingClientRect();
        return {top:r.top,bottom:r.bottom,screenRatio:r.top/innerHeight,visibleRatio:(r.top-p.top)/(sheet.top-p.top),sheetTop:sheet.top,scrollTop:pane.scrollTop,paddingBottom:getComputedStyle(pane).paddingBottom,mode:document.querySelector('.question-bottom-sheet').className};
      });
      for(const full of [false,true]) {
        if(full){await page.locator('.sentence-focus-dock .dock-close-btn').click();await page.locator('.sentence-focus-dock').waitFor({state:'detached'});await page.locator('.mode-toggle-btn').click();await page.locator('.question-bottom-sheet.mode-full').waitFor();await page.waitForTimeout(280);}
        await page.locator('.reading-pane').evaluate(el=>el.scrollTop=0);
        await page.locator('.locate-clue-link').click();
        assert.ok((await page.locator(clueSelector).getAttribute('class')).includes('clue-highlight-pulse'));
        await page.waitForFunction(selector=>{
          const el=document.querySelector(selector),r=el.getBoundingClientRect(),sheet=document.querySelector('.question-bottom-sheet');
          return sheet.classList.contains('mode-half')&&Math.abs(sheet.getBoundingClientRect().height-innerHeight*.5)<1&&r.top/innerHeight>=.15&&r.top/innerHeight<=.35&&r.bottom<=sheet.getBoundingClientRect().top-1;
        },clueSelector);
        await page.waitForTimeout(reducedMotion==='reduce'?30:500);
        const result=await measureReading();assert.ok(result.screenRatio>=.15&&result.screenRatio<=.35);assert.ok(result.bottom<result.sheetTop);assert.ok(Math.abs(result.visibleRatio-.22)<.04);
        metrics.push({reducedMotion,reading:full?'full-to-half':'half',...result});
      }
      await page.screenshot({path:path.join(root,`verification/context-anchor-reading-${reducedMotion}.png`),fullPage:true});
      checks.push(`${reducedMotion}: final reading evidence sentence anchors in screen 15–35%, visible area ~22%; full sheet collapses, clue pulse survives`);
      await page.locator('.sentence-focus-dock .dock-close-btn').click();await page.locator('.sentence-focus-dock').waitFor({state:'detached'});
      await page.locator('.back-action-btn').click();await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-panel').waitFor();
      await page.waitForTimeout(350);
      const sentences=await call('return s.currentListeningUnit.transcript');
      const list=page.locator('.transcript-list');
      const candidates=await list.locator('.transcript-sentence').evaluateAll(els=>els.map(el=>({id:Number(el.dataset.sentenceId),height:el.getBoundingClientRect().height,listHeight:el.parentElement.clientHeight})));
      const candidate=candidates.slice(2,-2).find(x=>x.height<x.listHeight*.3&&sentences.find(s=>s.sentence_id===x.id).end_ms-sentences.find(s=>s.sentence_id===x.id).start_ms>=5000)||candidates[4];
      const target=sentences.find(s=>s.sentence_id===candidate.id);
      const row=page.locator(`.transcript-sentence[data-sentence-id="${target.sentence_id}"]`);
      const play=async sentence=>{
        await page.locator('audio').evaluate(async(el,s)=>{el.currentTime=(s.start_ms+150)/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));await el.play();},sentence);
        await page.waitForFunction(()=>!document.querySelector('audio').paused);
      };
      const atAnchor=()=>page.waitForFunction(()=>{
        const list=document.querySelector('.transcript-list'),row=list?.querySelector('.transcript-sentence.active');if(!row)return false;
        const ratio=(row.getBoundingClientRect().top-list.getBoundingClientRect().top)/list.clientHeight;
        return Math.abs(ratio-.36)<.025;
      });
      const measureListening=()=>list.evaluate(el=>{const row=el.querySelector('.active'),r=row.getBoundingClientRect(),b=el.getBoundingClientRect();return {sentenceId:Number(row.dataset.sentenceId),listHeight:el.clientHeight,ratio:(r.top-b.top)/el.clientHeight,top:r.top,bottom:r.bottom,listTop:b.top,listBottom:b.bottom,scrollTop:el.scrollTop};});
      await play(target);await atAnchor();
      const initial=await measureListening();assert.ok(initial.ratio>=.3&&initial.ratio<=.45);metrics.push({reducedMotion,listening:'automatic',...initial});
      // A user scroll away releases follow. Returning inside the central band restores it after idle.
      await list.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:180}));el.scrollTop=el.scrollHeight;});
      await page.getByRole('button',{name:'继续跟随',exact:true}).waitFor();await page.waitForTimeout(400);assert.equal(await page.locator('.transcript-follow-btn.is-following').count(),0);
      await play(target);
      await list.evaluate(el=>{const row=el.querySelector('.active'),b=el.getBoundingClientRect(),r=row.getBoundingClientRect();el.scrollTo({top:el.scrollTop+r.top-b.top-el.clientHeight*.46,behavior:'instant'});});
      await page.locator('.transcript-follow-btn.is-following').waitFor();await atAnchor();metrics.push({reducedMotion,listening:'automatic-recovery',...await measureListening()});
      checks.push(`${reducedMotion}: native audio follows at 36%; scroll-away stays free, scroll-back automatically resumes and snaps`);
      // Keep hands-on dragging free, even when the current sentence is already centered.
      await list.evaluate(el=>{
        const touch=new Touch({identifier:8,target:el,clientX:200,clientY:400});
        el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[touch],changedTouches:[touch]}));
        el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,touches:[touch],changedTouches:[touch]}));
        const row=el.querySelector('.active');el.scrollTop+=row.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight*.46;
      });
      await page.waitForTimeout(400);assert.equal(await page.locator('.transcript-follow-btn.is-following').count(),0);
      await list.evaluate(el=>{const touch=new Touch({identifier:8,target:el,clientX:200,clientY:400});el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[touch]}));});
      await page.locator('.transcript-follow-btn.is-following').waitFor();await atAnchor();
      // Paused playback cannot steal the user's scroll position.
      await page.locator('audio').evaluate(el=>el.pause());
      await list.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:10}));el.scrollTop+=25;});
      await page.waitForTimeout(400);assert.equal(await page.locator('.transcript-follow-btn.is-following').count(),0);
      await page.getByRole('button',{name:'继续跟随',exact:true}).click();await atAnchor();
      checks.push(`${reducedMotion}: held touch blocks reattachment; touch end resumes; paused playback stays free, manual resume still works`);
      // Edges clamp naturally: first sentence at 8px, last sentence with 24px trailing room.
      for(const sentence of [sentences[0],sentences.at(-1)]) {
        await play(sentence);
        await page.waitForFunction(id=>{const el=document.querySelector('.transcript-list'),row=el.querySelector('.active');if(Number(row?.dataset.sentenceId)!==id)return false;return id===Number(el.querySelector('.transcript-sentence').dataset.sentenceId)?Math.abs(el.scrollTop)<2:Math.abs(el.scrollTop-(el.scrollHeight-el.clientHeight))<2;},sentence.sentence_id);
        const result=await measureListening();assert.equal(result.sentenceId,sentence.sentence_id);assert.ok(result.top>=result.listTop&&result.bottom<=result.listBottom);metrics.push({reducedMotion,listening:'edge-sentence',...result});
      }
      await play(target);await atAnchor();await page.screenshot({path:path.join(root,`verification/context-anchor-listening-${reducedMotion}.png`),fullPage:true});
      checks.push(`${reducedMotion}: first/last sentence clamp to natural 8px/24px padding; sheet layout remains stable`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,viewport:{width:390,height:844},sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,audio:'native HTMLMediaElement with seekable PCM fixture',ai:'deterministic explanation fixture, real article and transcript DOM'};
    fs.writeFileSync(path.join(root,'verification/context-anchor-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/context-anchor-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/context-anchor-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
