// Verify the deployed HTML bytes and real drawer requests (no mocked responses).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const base = process.env.CET6_BASE || 'http://127.0.0.1:8080';

(async()=>{
  const expected = crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'dist/index.html'))).digest('hex');
  const published = [];
  for(const name of ['cet6-app.html','cet6-master-workspace.html','cet6-master-demo.html']) {
    const response = await fetch(`${base}/files/${name}`);
    assert.equal(response.status,200);
    const sha256 = crypto.createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
    assert.equal(sha256,expected);
    published.push({name,status:response.status,sha256});
  }
  const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const singleRequests = [];
    const pageErrors = [];
    const failures = [];
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('requestfailed',request=>failures.push({url:request.url(),reason:request.failure()?.errorText}));
    page.on('request',request=>{
      if(!request.url().endsWith('/v1/chat/completions') || request.method()!=='POST')return;
      const payload=request.postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      assert.ok(!request.headers().authorization||/^Bearer \S+$/.test(request.headers().authorization));
      if(payload.messages[0].content.includes('英文单句')) {
        singleRequests.push({endpoint:request.url(),model:payload.model,text_en:payload.messages.at(-1).content});
      }
    });
    await page.goto(`${base}/files/cet6-app.html`,{waitUntil:'domcontentloaded'});
    await page.locator('.paper-card').filter({hasText:'2017-06'}).first().locator('.reading-btn').click();
    await page.locator('.mobile-tab-pill').first().click();
    await page.locator('.sentence-span').first().locator('.sep-token').filter({hasText:/[.,?!;:"“”]/}).first().click();
    await page.locator('.dock-zh-text').waitFor({timeout:45000});
    const first = {
      text_en:await page.locator('.sentence-focus-dock .dock-en').textContent(),
      translation_zh:await page.locator('.dock-zh-text').textContent()
    };
    assert.match(first.translation_zh,/[\u4e00-\u9fff]/);
    assert.equal(await page.locator('.dock-zh-error').count(),0);
    await page.locator('.dock-close-btn').click();
    await page.locator('.sentence-span').nth(1).locator('.sep-token').filter({hasText:/[.,?!;:"“”]/}).first().click();
    await page.locator('.dock-zh-text').waitFor({timeout:45000});
    const second = {
      text_en:await page.locator('.sentence-focus-dock .dock-en').textContent(),
      translation_zh:await page.locator('.dock-zh-text').textContent()
    };
    assert.match(second.translation_zh,/[\u4e00-\u9fff]/);
    assert.notEqual(second.text_en,first.text_en);
    assert.ok(singleRequests.length>=1,'Expected at least one real single-sentence request');
    assert.deepEqual(pageErrors,[]);
    fs.mkdirSync(path.join(root,'verification'),{recursive:true});
    await page.screenshot({path:path.join(root,'verification/published-drawer.png'),animations:'disabled'});
    const report={published,realDrawerTranslations:[first,second],singleRequests,pageErrors,failures};
    fs.writeFileSync(path.join(root,'verification/published-drawer.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
