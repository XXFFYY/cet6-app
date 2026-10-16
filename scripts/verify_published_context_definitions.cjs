const {longPress}=require('../tests/helpers/long_press.cjs');
// Actual published UI and dictionary CPA request; unrelated AI calls are mocked.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'..');
const normalize=text=>text.replace(/\s+/g,'').trim();
(async()=>{
  const digest=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'dist/index.html'))).digest('hex');
  const files=[];
  for(const name of ['cet6-app.html','cet6-master-workspace.html','cet6-master-demo.html']){
    const url=`http://127.0.0.1:8080/files/${name}`;
    const response=await new Promise((resolve,reject)=>{
      http.get(url,{headers:{'Cache-Control':'no-cache'}},res=>{
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks)}));
      }).on('error',reject);
    });
    assert.equal(response.status,200);
    assert.equal(crypto.createHash('sha256').update(response.body).digest('hex'),digest);
    files.push({url,status:response.status,sha256:digest});
  }
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const requests=[],responses=[],errors=[];
    page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
    const isDictionary=payload=>payload?.messages?.[0]?.content.includes('currentIndex');
    page.on('response',async response=>{
      if(!response.url().endsWith('/v1/chat/completions')||!isDictionary(response.request().postDataJSON()))return;
      try{const data=await response.json();responses.push({status:response.status(),model:data.model});}catch(error){responses.push({status:response.status(),error:String(error)});}
    });
    await page.route('**/v1/chat/completions',async route=>{
      const payload=route.request().postDataJSON();assert.equal(payload.model,'gemini-3.8-flash-high');
      if(isDictionary(payload)){
        assert.deepEqual(payload.thinking,{type:'disabled'});assert.equal(payload.thinking_budget,0);assert.equal(payload.reasoning_effort,'none');
        requests.push(JSON.parse(payload.messages.at(-1).content));return route.continue();
      }
      const text=payload.messages.at(-1).content;
      const content=text.startsWith('[ITEM_')?[...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 参考译文。`).join('\n'):'参考译文。';
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    await page.goto(files[0].url,{waitUntil:'domcontentloaded'});
    if(await page.locator('.bottom-tab-bar').count())await page.locator('.bottom-tab-bar').getByRole('button',{name:/真题/}).click();
    await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
    await longPress(page,page.locator('.reading-pane .word-token').filter({hasText:/^\s*rights\s*$/}).first());
    const pop=page.locator('.custom-selection-popover');
    await pop.locator('.current-sense-badge').filter({hasText:'当前语境义'}).waitFor({timeout:45000});
    const selectedGroupText=(await pop.locator('.is-current .definition-text').textContent()).trim();
    const currentMeaning=(await pop.locator('.is-current .current-meaning').textContent()).trim();
    const currentPos=(await pop.locator('.is-current .definition-pos').textContent()).trim();
    const selectedSense=[currentPos,currentMeaning].filter(Boolean).join(' ');
    assert.match(selectedGroupText,/权利|权益/);
    assert.equal(await pop.locator('.is-current').count(),1);
    const count=await pop.locator('.definition-item').count();assert.ok(count>=1);
    assert.equal(requests.length,1);
    assert.equal(requests[0].word,'rights');assert.match(requests[0].contextSentence,/artists/);
    await pop.screenshot({path:path.join(root,'verification/context-definitions-published-popover.png')});
    const savedWord=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
      const open=indexedDB.open('cet6_master_db_guest',2);open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{const db=open.result,read=db.transaction('vocabulary').objectStore('vocabulary').get('rights');read.onerror=()=>reject(read.error);read.onsuccess=()=>{resolve(read.result);db.close();};};
    }));
    await pop.locator('.save-btn').click();
    let entry=await savedWord();assert.equal(normalize(entry.sense_zh),normalize(selectedSense));
    await pop.locator('.detail-btn').click();
    const modal=page.locator('.global-lookup-card');
    await modal.locator('.is-current').waitFor();
    assert.equal(await modal.locator('.definition-item').count(),count);
    assert.equal(normalize(await modal.locator('.trans-textarea').inputValue()),normalize(selectedSense));
    assert.equal(requests.length,1,'detail reuses the same contextual result');
    await modal.screenshot({path:path.join(root,'verification/context-definitions-published-modal.png')});
    const edited='n. 权利（本句：艺术家的权益）';
    await modal.locator('.trans-textarea').fill(edited);await modal.locator('.footer-btn.primary').click();
    entry=await savedWord();assert.equal(entry.sense_zh,edited);
    assert.deepEqual(errors,[]);assert.ok(responses.some(r=>r.status===200));
    const report={files,definitions:count,highlighted:selectedSense,quickSave:'passed',editedSave:'passed',detailReusesResult:true,requestModel:'gemini-3.8-flash-high',responses,pageErrors:errors};
    fs.writeFileSync(path.join(root,'verification/context-definitions-published.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
