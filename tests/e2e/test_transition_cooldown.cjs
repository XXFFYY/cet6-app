// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_transition_cooldown.cjs
// TEST_URL=http://82.157.95.75:8080/files/cet6-app.html verifies the published artifact.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {buildSync}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..'),html=fs.readFileSync(path.join(root,'dist/index.html'));
const fixture=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as storage from './src/services/storage';import * as study from './src/services/shanbay';window.transitionFixture={...storage,...study};"},bundle:true,write:false,format:'iife',platform:'browser'}).outputFiles[0].text;
const core=`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay')`;
const metrics=[],errors=[];
const wav=Buffer.alloc(44+8000,128);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
(async()=>{let server,browser,page;
try{
  if(!process.env.TEST_URL){server=http.createServer((request,response)=>{
    const url=new URL(request.url,'http://localhost'),file=path.resolve(root,'dist','.'+url.pathname);
    if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end()}
    if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile()){response.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(file).pipe(response)}
    response.setHeader('Content-Type','text/html;charset=utf-8');response.end(html)
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))}
  const url=process.env.TEST_URL||`http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  for(const reducedMotion of ['no-preference','reduce']){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
    await require('../helpers/confusing_words_fixture.cjs').mockConfusingWords(context);await context.route('**/api/audio-proxy?**',route=>route.fulfill({contentType:'audio/wav',body:wav}));
    await context.route('https://*.baydn.com/**',route=>route.fulfill({contentType:'audio/wav',body:wav}));
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});assert.ok((await response.body()).equals(html));
    await page.locator('#splash-screen').waitFor({state:'detached'});
    const auth=page.getByTestId('user-auth-modal');await auth.waitFor();await auth.locator('.auth-close').click();
    await auth.getByRole('button',{name:'暂不登录',exact:true}).click();await auth.waitFor({state:'detached'});
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();
    await page.waitForFunction(`${core}.book && !${core}.loading && document.querySelector('.workspace-layout').dataset.transitionLocked==='false'`);await page.addScriptTag({content:fixture});
    const study=page.getByTestId('study-dialog');
    const seed=async(kind,weak=false)=>{
      const result=await page.evaluate(async({kind,weak})=>{
        const api=window.transitionFixture,c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
        if(c.showStudy)await c.close();
        const ids=c.book.words.filter(word=>!c.progress[word.vocabulary_id]).slice(0,12).map(word=>word.vocabulary_id),daily=api.normalizeShanbayDaily(null);
        let session={...api.createShanbaySession(c.book,c.progress,20),id:`cooldown-${Date.now()}-${Math.random()}`,wordIds:ids,queueIds:kind==='review'?[...ids.slice(10),...(weak?[ids[0]]:[])]:ids,
          completedIds:kind==='review'?ids.slice(weak?1:0,10):[],repeatedIds:weak?[ids[0]]:[],checkpointReview:kind==='review',checkpointBatchIds:kind==='review'?ids.slice(0,10):[],checkpointBatchIndex:1,
          revealed:kind==='revealed',rating:kind==='revealed'?'good':null,revision:4,attempts:10,wordKinds:Object.fromEntries(ids.map(id=>[id,'new'])),
          firstRounds:Object.fromEntries(ids.slice(0,10).map((id,index)=>[id,{rating:weak&&index===0?'again':'good',baseline:null,settlement:{vocabularyId:id,proficiency:1,status:'learning',reviewCount:1,lastRating:'good',lastStudiedAt:1,nextReviewAt:1},ratedAt:1}]))};
        session=api.normalizeShanbaySession(session,c.progress);
        const db=await api.getDB();await api.saveShanbayStudySession(session,null);await db.put('settings',daily,`shanbay:${c.activeBookId}:daily`);
        c.session=session;c.suspendedSession=null;c.daily=daily;c.error='';c.showStudy=true;
        return {ids,session,daily}
      },{kind,weak});
      await study.waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]').dataset.transitionCooldown==='false');return result
    };
    const holdWrites=()=>page.evaluate(async()=>{
      const db=await window.transitionFixture.getDB(),tx=db.transaction('settings','readwrite');window.__writeGate={open:true,tx,done:tx.done};
      const pump=()=>tx.store.get('cooldown-test-keepalive').then(()=>{if(window.__writeGate.open)return pump()});void pump().catch(()=>{});
    });
    const releaseWrites=()=>page.evaluate(async()=>{window.__writeGate.open=false;await window.__writeGate.done});
    const observe=()=>page.evaluate(()=>{
      const node=document.querySelector('[data-testid="study-dialog"]');window.__transitionTimes={start:0,hidden:0,released:0};
      window.__phaseObserver?.disconnect();window.__phaseObserver=new MutationObserver(()=>{
        if(node.dataset.phase==='hidden'&&!window.__transitionTimes.hidden)window.__transitionTimes.hidden=performance.now();
        if(window.__transitionTimes.hidden&&node.dataset.transitionCooldown==='false'&&!window.__transitionTimes.released)window.__transitionTimes.released=performance.now();
      });window.__phaseObserver.observe(node,{attributes:true});
    });
    const state=()=>page.evaluate(()=>{const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay'),button=document.querySelector('.study-actions .good');return {phase:document.querySelector('[data-testid="study-dialog"]').dataset.phase,cooldown:document.querySelector('[data-testid="study-dialog"]').dataset.transitionCooldown,saving:c.saving,id:c.currentWord?.vocabulary_id,revealed:c.session.revealed,rating:c.session.rating,attempts:c.session.attempts,disabled:button?.disabled,pointerEvents:button?getComputedStyle(button).pointerEvents:null,daily:JSON.parse(JSON.stringify(c.daily))}});
    const syntheticRating=()=>page.evaluate(()=>{const button=document.querySelector('.study-actions .good');if(button)button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))});
    const cases=[{name:'main',kind:'review',weak:false},{name:'direct',kind:'review',weak:true},{name:'weak',kind:'review',weak:true},{name:'advance',kind:'revealed',weak:false}];
    for(const item of cases){
      const initial=await seed(item.kind,item.weak);
      const button=item.name==='advance'?study.getByTestId('study-primary-action'):study.getByRole('button',{name:'进入下一组',exact:true});
      await button.scrollIntoViewIfNeeded();const bounds=await button.boundingBox();await observe();await holdWrites();
      await button.evaluate(el=>{window.__transitionTimes.start=performance.now();el.click()});
      await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]').dataset.phase==='hidden');
      const projected=await state(),expected=initial.ids[item.name==='advance'?1:10];
      assert.equal(projected.id,expected);assert.equal(projected.saving,true,'The next screen appears while IndexedDB writes are still blocked');assert.equal(projected.disabled,true);assert.equal(projected.pointerEvents,'none');
      if(item.name==='advance')assert.ok(projected.daily.newLearnedIds.includes(initial.ids[0]),'Daily counters project along with the queue');
      const elapsed=await page.evaluate(()=>window.__transitionTimes.hidden-window.__transitionTimes.start);assert.ok(elapsed<120,`Immediate render took ${elapsed}ms`);
      await page.waitForTimeout(50);await page.mouse.click(bounds.x+bounds.width*.75,bounds.y+bounds.height*.5);await syntheticRating();await page.keyboard.press('2');
      assert.equal((await state()).revealed,false);assert.equal((await state()).rating,null);assert.equal((await state()).attempts,initial.session.attempts);
      await releaseWrites();await page.waitForFunction(`!${core}.saving`);
      const beforeUnlock=await state();assert.equal(beforeUnlock.cooldown,'true','Cooldown outlasts a quick commit');assert.equal(beforeUnlock.disabled,true);await syntheticRating();
      await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]').dataset.transitionCooldown==='false');
      const times=await page.evaluate(()=>window.__transitionTimes),duration=times.released-times.hidden;assert.ok(duration>=300&&duration<650,JSON.stringify(times));assert.equal((await state()).disabled,false);
      const persisted=await page.evaluate(async id=>(await window.transitionFixture.getDB()).get('settings',`shanbay:dxyqi:progress:${id}`),expected);assert.equal(persisted,undefined,'Residual taps never persist a rating for the next word');
      // Two synthetic clicks in the same JS task also hit the synchronous action-button lock.
      const firstClick=await page.evaluate(()=>{const button=document.querySelector('.study-actions .good'),c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));return {saving:c.saving,mutation:c.mutation}});
      assert.equal(firstClick.saving,true);assert.equal(firstClick.mutation,'rating');await page.waitForFunction(`${core}.session.revealed&&!${core}.saving`);
      const rating=await page.evaluate(async id=>(await window.transitionFixture.getDB()).get('settings',`shanbay:dxyqi:progress:${id}`),expected);assert.equal(rating.reviewCount,1);assert.equal((await state()).attempts,initial.session.attempts+1);
      const revision=await page.evaluate(`${core}.session.revision`);await study.getByTestId('study-primary-action').dispatchEvent('click');assert.equal(await page.evaluate(`${core}.session.revision`),revision,'The new revealed view is shielded too');
      metrics.push({reducedMotion,action:item.name,optimisticRenderMs:elapsed,cooldownMs:duration,ghostClicksIgnored:true,synchronousDoubleRatingIgnored:true});
    }
    // Fail after a session write is queued: the queue and daily transaction both roll back.
    for(const action of ['advance','continue','weak']){
      const initial=await seed(action==='advance'?'revealed':'review',action==='weak');await holdWrites();await observe();
      await page.evaluate(action=>{
        const put=IDBObjectStore.prototype.put;window.__restorePut=()=>{IDBObjectStore.prototype.put=put};
        IDBObjectStore.prototype.put=function(value,key){if(action==='advance'?key==='shanbay:dxyqi:daily':key==='shanbay:dxyqi:session'&&value.checkpointReview===false)throw new DOMException('Injected write failure','QuotaExceededError');return put.call(this,value,key)};
        const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');window.__failedTransition=action==='advance'?c.advance():action==='weak'?c.checkpointReviewWeak():c.checkpointContinue();
      },action);
      await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]').dataset.phase==='hidden');assert.equal((await state()).saving,true);
      await releaseWrites();const failed=await page.evaluate(async()=>{const result=await window.__failedTransition;window.__restorePut();return result});assert.equal(failed.ok,false);
      const restored=await page.evaluate(async()=>{const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay'),db=await window.transitionFixture.getDB();return {session:JSON.parse(JSON.stringify(c.session)),daily:JSON.parse(JSON.stringify(c.daily)),storedSession:await db.get('settings','shanbay:dxyqi:session'),storedDaily:await db.get('settings','shanbay:dxyqi:daily')}});
      assert.deepEqual(restored.session,initial.session);assert.deepEqual(restored.daily,initial.daily);assert.deepEqual(restored.storedSession,initial.session);assert.deepEqual(restored.storedDaily,initial.daily);
      await study.getByRole('alert').filter({hasText:/返回/}).waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="study-dialog"]').dataset.transitionCooldown==='false');
      const result=await page.evaluate(async action=>{const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');return action==='advance'?await c.advance():action==='weak'?await c.checkpointReviewWeak():await c.checkpointContinue()},action);assert.equal(result.ok,true);
      metrics.push({reducedMotion,action,atomicSaveFailureRollback:true,retryAfterFailure:true});
    }
    // A newer stored checkpoint revision cannot be overwritten by an optimistic action.
    const stale=await seed('review',true),remote={...stale.session,revision:stale.session.revision+10};
    await page.evaluate(async remote=>{await (await window.transitionFixture.getDB()).put('settings',remote,'shanbay:dxyqi:session');const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');window.__staleTransition=c.checkpointContinue()},remote);
    const staleResult=await page.evaluate(async()=>await window.__staleTransition);assert.equal(staleResult.kind,'stale');
    assert.deepEqual(await page.evaluate(`${core}.session`),stale.session);assert.deepEqual(await page.evaluate(async()=> (await window.transitionFixture.getDB()).get('settings','shanbay:dxyqi:session')),remote);
    await page.keyboard.press('Escape');await study.waitFor({state:'detached'});
    // Normal and reduced-motion navigation both isolate leaving and incoming pages.
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();
    await page.waitForFunction(()=>document.querySelector('.workspace-page[data-page-key="vocabulary:home"]'));
    const incoming=await page.evaluate(()=>{
      const layout=document.querySelector('.workspace-layout'),body=document.querySelector('.workspace-body'),button=document.querySelector('.workspace-page[data-page-key="vocabulary:home"] .book-start');
      button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));return {locked:layout.dataset.transitionLocked,inert:body.inert,pointerEvents:getComputedStyle(layout).pointerEvents,showStudy:document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay').showStudy}
    });assert.equal(incoming.locked,'true');assert.equal(incoming.inert,true);assert.equal(incoming.pointerEvents,'none');assert.equal(incoming.showStudy,false);
    await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');await page.getByTestId('core-action-card').locator('.book-start').click();await study.waitFor();await page.keyboard.press('Escape');await study.waitFor({state:'detached'});
    metrics.push({reducedMotion,appIncomingClickIgnored:true,appLockReleases:true,staleRevisionPreserved:true});
    await page.screenshot({path:path.join(root,`verification/transition-cooldown-${reducedMotion}.png`),fullPage:true});await context.close();
  }
  assert.deepEqual(errors,[]);const report={passed:true,url,sha256:crypto.createHash('sha256').update(html).digest('hex'),metrics,errors};
  fs.writeFileSync(path.join(root,process.env.TEST_URL?'verification/transition-cooldown-public-acceptance.json':'verification/transition-cooldown-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}catch(error){await page?.screenshot({path:path.join(root,'verification/transition-cooldown-failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(root,'verification/transition-cooldown-acceptance.json'),JSON.stringify({passed:false,metrics,errors,error:String(error)},null,2)+'\n');console.error(error);process.exitCode=1}
finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve))}
})();
