const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {buildSync} = require('esbuild');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const folder = path.join(root, 'verification/listening-selection-phrase-20261014');
const storeExpression = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')";
const fixture = buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as storage from './src/services/storage';window.fixture=storage;"},bundle:true,write:false,platform:'browser',format:'iife'}).outputFiles[0].text;
const rate=8000,audio=Buffer.alloc(44+1800*rate,128);
audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(rate,24);audio.writeUInt32LE(rate,28);audio.writeUInt16LE(1,32);audio.writeUInt16LE(8,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
const checks=[],metrics=[],errors=[];
(async()=>{
 let server,browser,activePage;
 try{
  fs.mkdirSync(folder,{recursive:true});
  server=http.createServer((req,res)=>{
   if(req.url.startsWith('/audio/')){
    const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range||''),start=range?Number(range[1]):0,end=range?.[2]?Math.min(audio.length-1,Number(range[2])):audio.length-1;
    if(start>=audio.length){res.writeHead(416);return res.end()}
    res.setHeader('Content-Type','audio/wav');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',end-start+1);
    if(range)res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${audio.length}`});return res.end(audio.subarray(start,end+1));
   }
   const file=path.resolve(root,'dist','.'+new URL(req.url,'http://localhost').pathname);
   if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile())return fs.createReadStream(file).pipe(res);
   res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(root,'dist/index.html')));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
   const context=await browser.newContext({viewport,hasTouch:true,isMobile:viewport.width<600});
   await context.addInitScript(()=>{
    window.AudioContext=undefined;window.webkitAudioContext=undefined;
    window.pronunciationProbe=[];
    window.Audio=class{constructor(url){this.url=url;this.paused=true;window.pronunciationProbe.push(this)}play(){this.paused=false;queueMicrotask(()=>this.onplaying?.());return Promise.resolve()}pause(){this.paused=true}removeAttribute(){}load(){}};
   });
   const page=await context.newPage();activePage=page;page.setDefaultTimeout(18000);
   page.on('pageerror',e=>errors.push({viewport,text:e.message}));page.on('dialog',d=>d.accept());
   await page.route('**/v1/chat/completions',async route=>route.fulfill({json:{choices:[{message:{content:JSON.stringify({definitions:[{pos:'n.',meaning:'验收词义'}],currentIndex:0})}}]}}));
   const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
   await page.goto(`http://127.0.0.1:${server.address().port}`);await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);await page.addScriptTag({content:fixture});
   await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
   await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
   const unit=await call('return s.currentListeningUnit'),second=unit.transcript[1],third=unit.transcript[2];
   await call(`s.seekAudioToMs(${second.start_ms});s.audioPlaying=true`);
   await page.waitForFunction(()=>!document.querySelector('audio').paused);
   await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-panel').waitFor();
   await page.waitForTimeout(420);
   const list=page.locator('.transcript-list');
   const geometry=()=>page.locator('.transcript-header-actions').evaluate(el=>{
    const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}};
    const button=el.querySelector('.transcript-follow-btn'),style=getComputedStyle(button);
    return{toolbar:rect(el),button:rect(button),listHeight:document.querySelector('.transcript-list').clientHeight,fontSize:style.fontSize,padding:style.padding,height:style.height};
   });
   const following=await geometry();
   await list.dispatchEvent('wheel',{deltaY:40});await page.getByRole('button',{name:'继续跟随',exact:true}).waitFor();const paused=await geometry();
   assert.deepEqual(paused,following,'Follow status must cause exactly zero layout movement');assert.equal(paused.fontSize,'11px');assert.equal(paused.height,'44px');
   await page.getByRole('button',{name:'继续跟随',exact:true}).click();assert.deepEqual(await geometry(),following);
   metrics.push({viewport,following,paused});checks.push(`${viewport.width}: fixed follow button/toolbar/list geometry and typography are identical in both states`);

   const row=id=>page.locator(`#transcript-sentence-${id}`),tap=async locator=>viewport.width<600?locator.tap():locator.click();
   await row(third.sentence_id).scrollIntoViewIfNeeded();
   await page.locator('audio').evaluate((el,oldMs)=>{
    const descriptor=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');window.nativeTime=descriptor;window.staleTime=oldMs/1000;
    Object.defineProperty(el,'currentTime',{configurable:true,get:()=>window.staleTime,set:value=>descriptor.set.call(el,value)});
    window.staleTimer=setInterval(()=>el.dispatchEvent(new Event('timeupdate')),15);
   },second.start_ms);
   // A native click during a pending smooth follow scroll must still select the requested row.
   await list.evaluate(el=>el.scrollTo({top:Math.max(0,el.scrollTop-24),behavior:'smooth'}));
   await tap(row(third.sentence_id).locator('.word-token').first());
   const samples=await page.evaluate(async({storeExpression,id,target})=>{
    const values=[];
    for(let i=0;i<10;i++){await new Promise(requestAnimationFrame);const s=eval(storeExpression);values.push({active:Number(document.querySelector('.transcript-sentence.active')?.dataset.sentenceId),time:s.audioCurrentTimeMs,focused:s.focusedListeningSentenceId});}
    clearInterval(window.staleTimer);delete document.querySelector('audio').currentTime;document.querySelector('audio').dispatchEvent(new Event('seeked'));return values;
   },{storeExpression,id:third.sentence_id,target:third.start_ms});
   assert.ok(samples.every(value=>value.active===third.sentence_id&&value.focused===third.sentence_id&&value.time>=third.start_ms),'Stale decoder timeupdate must never flash back to sentence two');
   assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
   metrics.push({viewport,staleTimeUpdates:samples});
   // Rapid backward/forward taps are not blocked by the previous gesture or seek.
   await tap(row(second.sentence_id).locator('.transcript-position'));assert.equal(await call('return s.focusedListeningSentenceId'),second.sentence_id);
   await tap(row(third.sentence_id).locator('.transcript-position'));assert.equal(await call('return s.focusedListeningSentenceId'),third.sentence_id);
   const swipeThenTap=await list.evaluate((el,{id})=>{
    const make=y=>new Touch({identifier:81,target:el,clientX:150,clientY:y});const start=make(350),end=make(290);
    el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[start],changedTouches:[start]}));el.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,touches:[end],changedTouches:[end]}));el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[end]}));
    el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
    const target=el.querySelector(`#transcript-sentence-${id} .transcript-position`);
    target.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:91,isPrimary:true}));target.click();return true;
   },{id:second.sentence_id});
   assert.equal(swipeThenTap,true);assert.equal(await call('return s.focusedListeningSentenceId'),second.sentence_id);
   checks.push(`${viewport.width}: playing row taps interrupt smooth scrolling; ten injected stale decoder frames never rebound; rapid forward/backward and immediate post-scroll taps seek accurately`);
   await call('s.audioPlaying=false');await page.waitForFunction(()=>document.querySelector('audio').paused);
   const hold=async locator=>{
    await locator.scrollIntoViewIfNeeded();await locator.dispatchEvent('pointerdown',{button:0,isPrimary:true,pointerId:1});await page.locator('.custom-selection-popover').waitFor();await locator.dispatchEvent('pointerup',{pointerId:1});
   };
   const closeAndCheck=async action=>{
    await action();await page.locator('.custom-selection-popover').waitFor({state:'detached'});assert.equal(await page.locator('.selection-handle,.handle-pin').count(),0);
   };
   const word=row(second.sentence_id).locator('.word-token').first();
   await hold(word);assert.equal(await page.locator('.handle-pin').count(),2);
   await closeAndCheck(()=>page.locator('.popover-close-btn').click());
   await hold(word);await closeAndCheck(()=>row(second.sentence_id).locator('.sep-token').first().dispatchEvent('pointerdown',{button:0,isPrimary:true,pointerId:2}));
   await hold(word);await closeAndCheck(()=>row(third.sentence_id).locator('.transcript-position').dispatchEvent('click'));
   await call('s.audioPlaying=false');await page.waitForFunction(()=>document.querySelector('audio').paused);
   await hold(row(third.sentence_id).locator('.word-token').first());
   await closeAndCheck(()=>page.locator('.dock-scrubber-row').dispatchEvent('pointerdown',{button:0,isPrimary:true,pointerId:4,clientX:100}));
   await page.locator('.dock-scrubber-row').dispatchEvent('pointercancel',{pointerId:4});
   await hold(row(third.sentence_id).locator('.word-token').first());
   await closeAndCheck(()=>call(`s.setListeningQuestionNumber(${unit.questions.at(-1).number})`));
   checks.push(`${viewport.width}: close button, punctuation inside text, row seek, progress drag and active question change all remove popover, handles and orange pins`);
   await page.screenshot({path:path.join(folder,`listening-clean-${viewport.width}.png`),animations:'disabled'});

   await call("s.exitWorkspace();await s.startReading('sectionA',false,'cet6_2023-12_01',0);s.selectedBlankId=26");await page.locator('.banked-cloze-workspace').waitFor();
   await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
   const distractor=await call('return s.currentSectionA.word_bank.find(word=>!s.currentSectionA.blanks.some(blank=>blank.answer===word.letter))');
   await hold(page.locator(`.word-pill-btn[data-letter="${distractor.letter}"]`));
   await page.waitForFunction(()=>!document.querySelector('.custom-selection-popover .save-btn').disabled);await page.locator('.save-btn').dispatchEvent('click');await page.locator('.save-btn.is-saved').waitFor();
   const savedDistractor=await page.evaluate(async word=>(await window.fixture.getDB()).get('vocabulary',word),distractor.word);
   assert.equal(savedDistractor.sentence_context,'');assert.equal(savedDistractor.contextSource,undefined);
   await page.locator('.detail-btn').click();await page.locator('.global-lookup-card').waitFor();assert.equal(await call('return s.globalLookupContext'),'');assert.equal(await page.locator('.global-lookup-card .context-container').count(),0);await page.locator('.close-x-btn').click();
   await call("s.currentSectionA={...s.currentSectionA,passage:'We pay attention to detail every day.'}");
   await hold(page.locator('.banked-cloze-workspace .word-token').filter({hasText:/^attention$/}));
   const popover=page.locator('.custom-selection-popover');
   await popover.locator('.range-btn').filter({hasText:'扩 ▶'}).click();await popover.locator('.range-btn').filter({hasText:'扩 ▶'}).click();
   await page.waitForFunction(()=>document.querySelector('.selection-text')?.textContent.trim()==='attention to detail');
   const pronounce=async(locator,text)=>{
    const before=await page.evaluate(()=>window.pronunciationProbe.length);await locator.click();
    await page.waitForFunction(before=>window.pronunciationProbe.length===before+1,before);
    const probe=await page.evaluate(()=>{const a=window.pronunciationProbe.at(-1);return{url:a.url,paused:a.paused}});
    assert.equal(new URL(probe.url).searchParams.get('audio'),text);assert.equal(probe.paused,false);
   };
   await pronounce(popover.locator('.word-audio-button'),'attention to detail');
   await popover.locator('.detail-btn').click();await pronounce(page.locator('.global-lookup-card .word-audio-button'),'attention to detail');await page.locator('.close-x-btn').click();assert.equal(await page.locator('.handle-pin').count(),0);
   await page.evaluate(async()=>{
    await window.fixture.saveWordToNotebook({word:'attention to detail',sentence_context:'We pay attention to detail every day.',sense_zh:'注意细节'});
    await window.fixture.saveWordToNotebook({word:'deal with',sentence_context:'A sentence about a flat field.',sense_zh:'处理'});
   });
   await call("s.exitWorkspace();s.pushNav('vocabulary')");
   await page.waitForFunction(()=>document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready==='true'&&document.querySelector('.workspace-layout').dataset.transitionLocked==='false');await page.getByRole('tab',{name:'语境生词本',exact:true}).click();
   await page.waitForFunction(()=>!document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').loading);
   const notebookCard=text=>page.locator('.word-card').filter({has:page.locator(`.word-text`,{hasText:new RegExp(`^${text}$`)})});
   assert.equal(await notebookCard(distractor.word).locator('.word-context').count(),0);assert.equal(await notebookCard('deal with').locator('.word-context').count(),0);assert.equal(await notebookCard('attention to detail').locator('.word-context').count(),1);
   await pronounce(notebookCard('attention to detail').locator('.word-audio-button'),'attention to detail');await pronounce(notebookCard('deal with').locator('.word-audio-button'),'deal with');
   await page.locator('.start-review-button').click();await page.locator('.review-dialog').waitFor();
   const active=page.locator('.review-card-face:not([inert])');
   for(let i=0;i<3;i++){
    const word=await active.locator('.recall-word').textContent();
    const hasContext=word==='attention to detail';assert.equal(await active.locator('.recall-context').count(),hasContext?1:0);assert.equal(await active.locator('.context-label').count(),hasContext?1:0);
    if(!hasContext)assert.equal(await active.locator('.answer-meaning').count(),1);
    if(word.includes(' '))await pronounce(active.locator('.word-audio-button'),word);
    await page.locator('.recall-card').click();await page.locator('.rating-button.good').click();
    if(i<2)await page.waitForFunction(old=>document.querySelector('.review-card-face:not([inert]) .recall-word')?.textContent!==old,word);
   }
   await page.locator('.completion-card').waitFor();
   checks.push(`${viewport.width}: distractor saves no borrowed context, including details; phrase speakers play in popover, full lookup, notebook and review; empty/unrelated contexts are hidden and matching phrases retained`);
   await context.close();
  }
  assert.deepEqual(errors,[]);const report={passed:checks.length,checks,metrics,errors};fs.writeFileSync(path.join(folder,'browser-checks.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:checks.length,checks,errors},null,2));
 }catch(error){await activePage?.screenshot({path:path.join(folder,'failure.png'),animations:'disabled'}).catch(()=>{});throw error}
 finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve())}
})().catch(error=>{console.error(error);process.exitCode=1});
