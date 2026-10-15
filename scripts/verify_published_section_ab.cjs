// Real A/B single-sentence translation on the published mobile app.
// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_published_section_ab.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname,'..');
const base = process.env.CET6_BASE || 'http://127.0.0.1:8080';
const normalize = text=>text.replace(/\s+/g,' ').replace(/\[\s*(\d+)\s*\]/g,'[$1]').replace(/\s+([.,?!;:])/g,'$1').trim();

(async()=>{
  const expectedHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'dist/index.html'))).digest('hex');
  const published=[];
  for(const name of ['cet6-app.html','cet6-master-workspace.html','cet6-master-demo.html']) {
    const response=await fetch(`${base}/files/${name}`);
    assert.equal(response.status,200);
    const sha256=crypto.createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
    assert.equal(sha256,expectedHash);
    published.push({name,status:response.status,sha256});
  }
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const requests=[];
    const pendingResponses=[];
    const responses=[];
    const pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('request',request=>{
      if(!request.url().endsWith('/v1/chat/completions')||request.method()!=='POST')return;
      const payload=request.postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      if(payload.messages[0].content.includes('英文单句'))requests.push({endpoint:request.url(),model:payload.model,text_en:payload.messages.at(-1).content});
    });
    page.on('response',response=>{
      const request=response.request();
      if(!request.url().endsWith('/v1/chat/completions')||request.method()!=='POST')return;
      const payload=request.postDataJSON();
      if(!payload.messages[0].content.includes('英文单句'))return;
      pendingResponses.push((async()=>{
        const data=await response.json();
        responses.push({status:response.status(),requested_model:payload.model,response_model:data.model,text_en:payload.messages.at(-1).content,translation_zh:data.choices?.[0]?.message?.content});
      })());
    });
    await page.goto(`${base}/files/cet6-app.html`,{waitUntil:'domcontentloaded'});
    await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
    await page.locator('.mode-pill').filter({hasText:'选词 (A)'}).click();
    const aSentence='It turns out that how much of a [26] zone you prefer may reveal a lot about your personality.';
    await page.locator('.cloze-para-card').first().locator('.sentence-span').nth(2).locator('.text-interactive-span').first().locator('.word-token').first().click();
    await page.locator('.dock-zh-text').waitFor({timeout:45000});
    assert.equal(normalize(await page.locator('.dock-en').textContent()),aSentence);
    const aTranslation=await page.locator('.dock-zh-text').textContent();
    assert.match(aTranslation,/(性格|个性)/);
    assert.equal(await page.locator('.dock-badge').textContent(),'🎯 精读句子 (Para 1_s3)');
    assert.equal(await page.locator('.custom-selection-popover').count(),0);
    await page.screenshot({path:path.join(root,'verification/section-a-published-drawer.png'),animations:'disabled'});
    await page.locator('.dock-close-btn').click();
    await page.locator('.mode-pill').filter({hasText:'长篇 (B)'}).click();
    const bSentence='But while some may struggle to pay their bills after a few too many nights out at the start of the month, others will have a tightly followed plan for their repayments.';
    await page.locator('#para-A .sentence-span').nth(1).locator('.sep-token').filter({hasText:/[.!?]/}).last().click();
    await page.locator('.dock-zh-text').waitFor({timeout:45000});
    assert.equal(normalize(await page.locator('.dock-en').textContent()),bSentence);
    const bTranslation=await page.locator('.dock-zh-text').textContent();
    assert.match(bTranslation,/[\u4e00-\u9fff]/);
    assert.equal(await page.locator('.dock-badge').textContent(),'🎯 精读句子 ([A]_s2)');
    await page.screenshot({path:path.join(root,'verification/section-b-published-drawer.png'),animations:'disabled'});
    await Promise.all(pendingResponses);
    assert.ok(responses.some(response=>response.status===200&&response.text_en===aSentence));
    assert.ok(responses.some(response=>response.status===200&&response.text_en===bSentence));
    assert.deepEqual(pageErrors,[]);
    const report={published,requests,responses,drawerTranslations:{sectionA:aTranslation,sectionB:bTranslation},pageErrors};
    fs.writeFileSync(path.join(root,'verification/section-ab-published.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
