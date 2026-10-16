const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),{buildSync}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),root=path.resolve(__dirname,'../..'),html=fs.readFileSync(path.join(root,'dist/index.html'));
const fixture=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as storage from './src/services/storage';import * as study from './src/services/shanbay';window.tenWordFixture={...storage,...study};"},bundle:true,write:false,format:'iife',platform:'browser'}).outputFiles[0].text;
const core="document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay')",checks=[],metrics=[],errors=[];
const wav=Buffer.alloc(44+8000,128);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
(async()=>{let server,browser,page;try{
  server=http.createServer((req,res)=>{const file=path.resolve(root,'dist','.'+new URL(req.url,'http://localhost').pathname);if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile())return fs.createReadStream(file).pipe(res);res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
    const context=await browser.newContext({viewport,timezoneId:'Asia/Shanghai'});
    await require('../helpers/confusing_words_fixture.cjs').mockConfusingWords(context);
    await context.route('**/api/audio-proxy?**',route=>route.fulfill({contentType:'audio/wav',body:wav}));await context.route('https://*.baydn.com/**',route=>route.fulfill({contentType:'audio/wav',body:wav}));
    page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);await page.locator('#splash-screen').waitFor({state:'detached'});
    async function overview(){await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();await page.waitForFunction(`${core}.book&&!${core}.loading&&document.querySelector('.workspace-layout').dataset.transitionLocked==='false'`);await page.addScriptTag({content:fixture})}
    await overview();
    const dialog=page.getByTestId('study-dialog'),state=()=>page.evaluate(`JSON.parse(JSON.stringify(${core}.session))`);
    const settled=()=>page.waitForFunction(()=>{const d=document.querySelector('[data-testid="study-dialog"]'),c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');return d?.dataset.transitionCooldown==='false'&&!c.saving});
    async function open(){await page.getByTestId('core-action-card').locator('.book-start').click();await dialog.waitFor();await settled()}
    async function close(){await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'})}
    async function seed(kind){
      const saved=await page.evaluate(async kind=>{
        const f=window.tenWordFixture,c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay'),db=await f.getDB(),now=Date.now();
        const n=kind==='duplicate'?2:kind==='short'?3:kind==='overlap'?21:20;
        const words=c.book.words.slice(0,n),prefix=`shanbay:${c.activeBookId}:progress:`,tx=db.transaction('settings','readwrite');await tx.store.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));await tx.store.delete(`shanbay:${c.activeBookId}:suspended-session`);await tx.done;
        const s=f.createShanbaySession({...c.book,words},{},n<=10?10:40,undefined,undefined,now),weak=kind==='short'?[]:kind==='overlap'?s.wordIds.slice(0,20):[...s.wordIds];
        Object.assign(s,{id:`shanbay_${now}_${kind}`,wordKinds:Object.fromEntries(s.wordIds.map(id=>[id,'new'])),introducedIds:[...weak],firstPassComplete:weak.length===s.wordIds.length,repeatedIds:[...weak],threePassTracker:Object.fromEntries(weak.map(id=>[id,{passCount:0,targetBatch:1}]))});
        if(kind==='legacy'){s.checkpointAdvanceCount=14;s.checkpointBatchIds=s.wordIds.slice(0,2);s.checkpointReview=false}
        await f.saveShanbayStudySession(s,null);await db.put('settings',f.normalizeShanbayDaily(null,now),`shanbay:${c.activeBookId}:daily`);await db.put('settings',true,`shanbay:${c.activeBookId}:seeded`);await c.hydrate();return JSON.parse(JSON.stringify(c.session));
      },kind);await open();return saved;
    }
    async function clickAdvance(rating='good'){
      await settled();await dialog.getByRole('button',{name:rating==='again'?'不认识':'认识',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]')?.dataset.phase==='revealed');await settled();
      await dialog.getByTestId('study-primary-action').click();await settled();return state();
    }
    async function ten(rating){
      const seen=[];let previous;
      for(let i=1;i<=10;i++){
        assert.equal((await state()).checkpointReview,false);seen.push((await state()).queueIds[0]);previous=await clickAdvance(rating);
        assert.equal(previous.checkpointAdvanceCount,i);assert.equal(previous.checkpointReview,i===10);
        assert.equal(await dialog.locator('.shanbay-batch-review').count(),i===10?1:0);
      }
      const blocked=await page.evaluate(async()=>{const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay'),before=JSON.stringify(c.session);const rated=await c.rate('good'),advanced=await c.advance();return {rated:rated.ok,advanced:advanced.ok,unchanged:JSON.stringify(c.session)===before}});
      assert.deepEqual(blocked,{rated:false,advanced:false,unchanged:true});return {seen,previous};
    }
    async function continueGroup(){
      const before=await state();await dialog.getByRole('button',{name:'进入下一组',exact:true}).click();await settled();const after=await state();
      assert.equal(after.checkpointAdvanceCount,0);assert.deepEqual(after.checkpointBatchIds,[]);assert.ok(after.checkpointBatchIndex>before.checkpointBatchIndex);
      assert.deepEqual(after.threePassTracker,before.threePassTracker);assert.deepEqual(new Set(after.queueIds),new Set(before.queueIds));return after;
    }
    async function verifyDock(){
      const board=dialog.locator('.shanbay-batch-review'),scroll=board.locator('.batch-review-scroll'),dock=board.locator('.batch-review-actions');
      await page.locator('.shanbay-study-overlay').evaluate(el=>el.style.setProperty('--study-safe-bottom','24px'));
      const measure=()=>dock.evaluate(el=>{const r=el.getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect(),d=el.closest('[data-testid="study-dialog"]').getBoundingClientRect(),s=getComputedStyle(el);return {top:r.top,bottom:r.bottom,dialogBottom:d.bottom,buttonWidth:b.width,buttonLeft:b.left,buttonRight:b.right,left:r.left,right:r.right,background:s.backgroundColor,separator:s.boxShadow,paddingBottom:s.paddingBottom}});
      await scroll.evaluate(el=>el.scrollTop=0);const before=await measure();
      assert.ok(Math.abs(before.bottom-before.dialogBottom)<2,'The action container stays at the dialog bottom');
      assert.ok(before.background!=='rgba(0, 0, 0, 0)'&&before.separator.includes('inset'),'Dock needs its own opaque surface and top separator');
      assert.equal(before.paddingBottom,'36px');assert.ok(before.buttonWidth<=360&&before.buttonLeft>=before.left&&before.buttonRight<=before.right);
      await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);await page.waitForTimeout(80);
      const after=await measure();assert.ok(Math.abs(after.top-before.top)<1&&Math.abs(after.bottom-before.bottom)<1,'Scrolling must not move the entire action container');
      const last=board.locator('.batch-review-row').last();await last.locator('summary').click();
      await last.locator('.batch-review-detail').waitFor();await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);await page.waitForTimeout(80);
      const detail=await last.locator('.batch-review-detail').boundingBox(),viewport=await scroll.boundingBox(),expanded=await measure();
      assert.ok(detail.y+detail.height<=expanded.top-1&&detail.y+detail.height>viewport.y,'The final expanded senses/example remain reachable above the dock');
      assert.equal(await board.locator('.batch-review-list').evaluate(el=>getComputedStyle(el).paddingBottom),'88px');
      await page.evaluate(()=>{document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay').error='保存失败，请重试';});
      await dock.getByRole('alert').waitFor();assert.equal(await dock.getByRole('alert').innerText(),'保存失败，请重试');
      assert.ok(Math.abs((await measure()).bottom-before.bottom)<1,'An error message must stay inside the anchored container');
      await page.evaluate(()=>{document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay').error='';});
      await page.locator('.shanbay-study-overlay').evaluate(el=>el.style.removeProperty('--study-safe-bottom'));
      metrics.push({viewport,dock:before,scrollAndExpandedDetail:true,errorInDock:true});
    }
    await seed('tail');const first=await ten('good');assert.equal(first.previous.queueIds.length,20);assert.equal(first.previous.completedIds.length,0);
    await verifyDock();checks.push(`${viewport.width}: dock surface/separator/safe area stay fixed while scrolling; final expanded word and errors remain visible`);
    await page.screenshot({path:path.join(root,`verification/ten-word-gate-tail-${viewport.width}.png`),fullPage:true});
    await close();await page.reload();await page.locator('#splash-screen').waitFor({state:'detached'});await overview();await open();
    const restored=await state();assert.equal(restored.checkpointReview,true);assert.equal(restored.checkpointAdvanceCount,10);assert.deepEqual(restored.threePassTracker,first.previous.threePassTracker);
    await continueGroup();await ten('good');await close();checks.push(`${viewport.width}: busy tail pauses exactly at ten, blocks an eleventh advance, restores summary after reload and preserves retries through the next ten`);

    await seed('duplicate');const repeated=await ten('again');assert.equal(new Set(repeated.seen).size,2);assert.equal(repeated.previous.checkpointBatchIds.length,2);assert.equal(repeated.previous.queueIds.length,2);assert.equal(repeated.previous.completedIds.length,0);
    await page.screenshot({path:path.join(root,`verification/ten-word-gate-repeated-${viewport.width}.png`),fullPage:true});
    await continueGroup();await ten('again');await close();checks.push(`${viewport.width}: only two words repeated ten times still trigger the checkpoint; next group resets the count and keeps both words`);

    const overlap=await seed('overlap');const booked=await ten('good');assert.equal(booked.previous.firstPassComplete,false);assert.equal(booked.previous.queueIds.length,21);
    await continueGroup();await ten('good');assert.deepEqual(new Set((await state()).queueIds),new Set(overlap.wordIds));await close();
    checks.push(`${viewport.width}: overlapping current-round reservations cannot extend a group beyond ten and no pending word is lost`);

    await seed('short');for(let i=1;i<=3;i++){const s=await clickAdvance();assert.equal(s.checkpointAdvanceCount,i);assert.equal(s.checkpointReview,i===3)}assert.equal((await state()).queueIds.length,0);
    await dialog.locator('.shanbay-batch-review').waitFor();assert.equal(await dialog.getByRole('button',{name:'进入下一组',exact:true}).count(),0);await close();checks.push(`${viewport.width}: a queue finishing after three advances immediately shows its final checkpoint`);

    const old=await seed('legacy');assert.equal(old.checkpointReview,true);assert.equal(old.checkpointAdvanceCount,14);assert.equal(await dialog.locator('.shanbay-batch-review').count(),1);await continueGroup();assert.equal((await state()).checkpointAdvanceCount,0);await close();
    checks.push(`${viewport.width}: legacy fourteen-advance state is gated immediately on hydration and resets only after continuing`);
    metrics.push({viewport,tailAdvanceCount:first.previous.checkpointAdvanceCount,repeatedAdvanceCount:repeated.previous.checkpointAdvanceCount,repeatedUniqueWords:repeated.previous.checkpointBatchIds.length});await context.close();
  }
  assert.deepEqual(errors,[]);const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,fixtures:'real production UI clicks and native IndexedDB; audio and unrelated confusing-word requests mocked'};
  fs.writeFileSync(path.join(root,'verification/ten-word-gate-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}catch(error){await page?.screenshot({path:path.join(root,'verification/ten-word-gate-failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(root,'verification/ten-word-gate-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1}
finally{await browser?.close();await new Promise(r=>server?server.close(r):r())}})();
