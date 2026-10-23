// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_word_bank_translations.cjs
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'..');
const known=Object.keys(JSON.parse(fs.readFileSync(path.join(root,'src/assets/cet6_dict_compact.json')))).slice(0,15);
const definitions={buffer:'n. 缓冲物；v. 缓冲',correlated:'adj. 相关的；v. 相互关联',crave:'vt. 渴望；迫切需要',demographics:'n. 人口统计资料',legitimately:'adv. 合法地；正当地',mandated:'v. 命令；强制要求',substantially:'adv. 大量地；实质上',underlie:'vt. 构成基础；是……的原因'};

(async()=>{
  const fixture=await build({stdin:{resolveDir:root,loader:'ts',contents:`import * as meanings from './src/services/wordBankTranslations'; import { getDB } from './src/services/storage'; window.meaningTest={...meanings,getDB};`},bundle:true,write:false,format:'iife',platform:'browser'});
  const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(fs.readFileSync(path.join(root,'dist/index.html')));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const requests=[],pageErrors=[],held=[];
    let mode='held';
    page.on('pageerror',error=>pageErrors.push(error.message));
    await page.route('**/v1/chat/completions',async route=>{
      const payload=route.request().postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      assert.deepEqual(payload.thinking,{type:'disabled'});
      assert.equal(payload.thinking_budget,0);
      assert.equal(payload.reasoning_effort,'none');
      assert.ok(!route.request().headers().authorization||/^Bearer \S+$/.test(route.request().headers().authorization));
      const isBank=payload.messages[0].content.startsWith('你是大学英语六级词汇老师');
      let content='参考译文。';
      if(isBank) {
        const words=JSON.parse(payload.messages.at(-1).content);
        requests.push({words,model:payload.model,mode});
        assert.deepEqual(payload.response_format,{type:'json_object'});
        if(mode==='fail') return route.fulfill({status:503,contentType:'application/json',body:'{"error":{"message":"simulated unavailable"}}'});
        if(mode==='held') await new Promise(resolve=>held.push(resolve));
        content=JSON.stringify({meanings:Object.fromEntries(words.map((word,index)=>[word,mode==='partial'&&index>0?'没有词性，不应缓存':definitions[word] || 'n. 可靠的中文释义']))});
      } else if(payload.messages.at(-1).content.startsWith('[ITEM_')) {
        content=[...payload.messages.at(-1).content.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 参考译文。`).join('\n');
      }
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    const openBank=async()=>{
      if(await page.locator('.bottom-tab-bar').count())await page.locator('.bottom-tab-bar').getByRole('button',{name:/真题/}).click();
      await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
      await page.locator('.mode-pill').filter({hasText:/选词/}).click();
      await page.locator('.option-translation-btn').scrollIntoViewIfNeeded();
    };
    const complete=()=>page.waitForFunction(()=>document.querySelectorAll('.word-meaning:not(.is-pending)').length===15);
    const replaceBank=words=>page.evaluate(words=>{
      const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      store.currentSectionA={...store.currentSectionA,word_bank:words.map((word,index)=>({letter:String.fromCharCode(65+index),word}))};
    },words);
    const checks=[];
    await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
    await page.addScriptTag({content:fixture.outputFiles[0].text});
    await openBank();
    const toggle=page.locator('.option-translation-btn');
    assert.equal(await page.locator('.word-pill-btn').count(),15);
    assert.equal(await page.locator('.word-meaning').count(),0);
    await toggle.click();
    await page.waitForFunction(()=>document.querySelectorAll('.word-meaning:not(.is-pending)').length>=7);
    while(!held.length)await page.waitForTimeout(20);
    assert.match(await page.locator('.word-pill-btn').filter({hasText:'ascertain'}).locator('.word-meaning').textContent(),/vt\..*查明/);
    assert.equal(requests.length,1);
    assert.ok(!requests[0].words.includes('ascertain'));
    assert.ok(requests[0].words.includes('buffer'));
    assert.ok(requests[0].words.includes('legitimately'),'derived adverbs retain their own POS');
    assert.equal(await toggle.getAttribute('aria-busy'),'true');
    await toggle.click();
    assert.equal(await page.locator('.word-meaning').count(),0);
    await toggle.click();
    assert.equal(requests.length,1);
    mode='full';held.splice(0).forEach(resolve=>resolve());
    await complete();
    for(const text of await page.locator('.word-meaning').allTextContents())assert.match(text,/(?:n|v|vt|vi|adj|adv)\..*[\u3400-\u9fff]/);
    assert.equal(await toggle.textContent(),'收起词义');
    checks.push('15 cards show POS and Chinese meanings; dictionary hits render while one missing-word batch is pending');
    await toggle.click();await toggle.click();await complete();
    assert.equal(requests.length,1);
    checks.push('hide/show during and after loading does not duplicate queries');

    // Click the definition itself; it remains part of the original fill button.
    const blank=page.locator('.blank-pill').filter({hasText:'[26]'});
    await blank.click();
    await page.locator('.word-pill-btn').filter({hasText:'buffer'}).locator('.word-meaning').click();
    assert.match(await blank.locator('.blank-val').textContent(),/B\. buffer/);
    assert.equal(await page.locator('.word-pill-btn.used').count(),1);
    assert.match(await page.locator('.blank-pill.selected').textContent(),/\[27\]/);
    await blank.click();
    assert.equal(await page.locator('.word-pill-btn.selected').count(),1);
    assert.equal(await page.locator('.sentence-focus-dock').count(),0);
    checks.push('clicking a translated word card still fills [26] and preserves selected/used states');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.locator('.word-bank-card').screenshot({path:path.join(root,'verification/word-bank-mobile.png'),animations:'disabled'});
    await page.setViewportSize({width:1280,height:1000});
    await page.locator('.word-bank-card').scrollIntoViewIfNeeded();
    await page.locator('.word-bank-card').screenshot({path:path.join(root,'verification/word-bank-desktop.png'),animations:'disabled'});
    const cached=await page.evaluate(async()=>{
      const db=await window.meaningTest.getDB();return (await db.getAll('translations')).filter(r=>r.sentence_id.startsWith('word-bank-meaning-v1:'));
    });
    assert.equal(cached.length,requests[0].words.length);
    await page.reload({waitUntil:'domcontentloaded'});await openBank();await toggle.click();await complete();
    assert.equal(requests.length,1);
    checks.push('fresh page reload reads IndexedDB; successful missing-word results are persisted without repeat requests');
    await replaceBank(known);await toggle.click();await complete();
    assert.equal(requests.length,1);
    checks.push('a fully local 15-word bank makes no network request');

    await replaceBank([...known.slice(0,14),'microplastics']);
    mode='held';await toggle.click();
    while(!held.length)await page.waitForTimeout(20);
    await replaceBank(known);await toggle.click();await complete();
    mode='full';held.splice(0).forEach(resolve=>resolve());
    await page.waitForFunction(()=>document.querySelector('.option-translation-btn')?.textContent==='收起词义');
    assert.equal(await page.locator('.word-text').filter({hasText:'microplastics'}).count(),0);
    assert.equal(await page.locator('.bank-translation-status').count(),0);
    checks.push('switching banks while a response is pending cannot overwrite the active bank or its loading state');

    await replaceBank([...known.slice(0,13),'neuroplasticity','interoperability']);
    mode='partial';await toggle.click();
    await page.locator('.bank-translation-status').waitFor();
    assert.equal(await page.locator('.word-meaning:not(.is-pending)').count(),14);
    const beforeRetry=requests.length;
    mode='fail';await page.getByRole('button',{name:'重试词义'}).click();
    await page.locator('.bank-translation-status').waitFor();
    assert.equal(requests.length,beforeRetry+2,'both CPA endpoints are tried using the same model');
    assert.deepEqual(requests.at(-1).words,['interoperability']);
    mode='full';await page.getByRole('button',{name:'重试词义'}).click();await complete();
    assert.equal(await page.locator('.bank-translation-status').count(),0);
    assert.deepEqual(requests.at(-1).words,['interoperability']);
    checks.push('partial/invalid results retain successful meanings; endpoint failure is retryable and only remaining words are queried');
    await page.addScriptTag({content:fixture.outputFiles[0].text});
    const beforeConcurrent=requests.length;
    const results=await page.evaluate(()=>Promise.all([
      window.meaningTest.getWordBankMeanings(['bioinformatics','blockchain']),
      window.meaningTest.getWordBankMeanings(['blockchain','BLOCKCHAIN'])
    ]));
    assert.ok(results.every(r=>r.missing.length===0));
    const queried=requests.slice(beforeConcurrent).flatMap(r=>r.words);
    assert.equal(queried.filter(w=>w==='blockchain').length,1);
    assert.equal(queried.filter(w=>w==='bioinformatics').length,1);
    checks.push('concurrent overlapping requests and duplicate word forms share each pending word query');
    assert.deepEqual(pageErrors,[]);
    const report={passed:checks.length,checks,initialMissingWords:requests[0].words,cacheEntries:cached.length,translationModel:'gemini-3.8-flash-high',pageErrors};
    fs.writeFileSync(path.join(root,'verification/word-bank-interactions.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
