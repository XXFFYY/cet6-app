// Real word-meaning API verification on the published page; unrelated AI calls are mocked.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const requests=[],responses=[],pageErrors=[];
    const isBank=payload=>payload?.messages?.[0]?.content.startsWith('你是大学英语六级词汇老师');
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('response',async response=>{
      if(!response.url().endsWith('/v1/chat/completions') || !isBank(response.request().postDataJSON()))return;
      try {const data=await response.json();responses.push({status:response.status(),model:data.model});}
      catch(error){responses.push({status:response.status(),error:String(error)});}
    });
    await page.route('**/v1/chat/completions',async route=>{
      const payload=route.request().postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      if(isBank(payload)) {
        assert.equal(payload.thinking.type,'disabled');
        assert.equal(payload.thinking_budget,0);assert.equal(payload.reasoning_effort,'none');
        requests.push({model:payload.model,words:JSON.parse(payload.messages.at(-1).content)});
        return route.continue();
      }
      const text=payload.messages.at(-1).content;
      const content=text.startsWith('[ITEM_')?[...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 参考译文。`).join('\n'):'参考译文。';
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    const url='http://127.0.0.1:8080/files/cet6-app.html';
    const response=await page.goto(url,{waitUntil:'domcontentloaded'});assert.equal(response.status(),200);
    const openBank=async()=>{
      await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
      await page.locator('.mode-pill').filter({hasText:'选词 (A)'}).click();
      await page.locator('.option-translation-btn').click();
      await page.waitForFunction(()=>document.querySelectorAll('.word-meaning:not(.is-pending)').length===15,null,{timeout:45000});
    };
    await openBank();
    const cards=await page.locator('.word-pill-btn').evaluateAll(elements=>elements.map(el=>({
      letter:el.querySelector('.word-letter').textContent.trim(),word:el.querySelector('.word-text').textContent.trim(),meaning:el.querySelector('.word-meaning').textContent.trim()
    })));
    assert.equal(cards.length,15);
    assert.equal(cards.map(c=>c.letter).join(''),'ABCDEFGHIJKLMNO');
    for(const card of cards){assert.match(card.meaning,/[\u3400-\u9fff]/);assert.match(card.meaning,/(?:n|v|vt|vi|adj|adv)\./);}
    assert.match(cards.find(c=>c.word==='buffer').meaning,/缓冲/);
    assert.match(cards.find(c=>c.word==='crave').meaning,/渴望|热望/);
    assert.match(cards.find(c=>c.word==='legitimately').meaning,/adv\./);
    assert.equal(requests.length,1);
    assert.equal(requests[0].words.length,7);
    assert.ok(!requests[0].words.includes('ascertain'));
    assert.equal(await page.locator('.bank-translation-status').count(),0);
    await page.locator('.word-bank-card').screenshot({path:path.join(root,'verification/word-bank-published-mobile.png'),animations:'disabled'});
    await page.setViewportSize({width:1280,height:1000});
    await page.locator('.word-bank-card').screenshot({path:path.join(root,'verification/word-bank-published-desktop.png'),animations:'disabled'});
    const button=page.locator('.option-translation-btn');await button.click();
    assert.equal(await page.locator('.word-meaning').count(),0);await button.click();
    assert.equal(await page.locator('.word-meaning:not(.is-pending)').count(),15);
    const blank=page.locator('.blank-pill').filter({hasText:'[26]'});await blank.click();
    await page.locator('.word-pill-btn').filter({hasText:'buffer'}).locator('.word-meaning').click();
    assert.match(await blank.locator('.blank-val').textContent(),/B\. buffer/);
    await page.reload({waitUntil:'domcontentloaded'});await openBank();
    assert.equal(requests.length,1,'reloading uses persisted word meanings');
    assert.deepEqual(pageErrors,[]);
    assert.ok(responses.some(r=>r.status===200));
    const report={url,status:200,options:cards,apiRequests:requests,responses,refreshCache:'passed',fillBlank:'passed',pageErrors};
    fs.writeFileSync(path.join(root,'verification/word-bank-published.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({...report,options:undefined},null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
