// Verify the built app's A/B sentence clicks, blank pills, highlighting and drawer.
// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_section_ab.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const normalize = text => text.replace(/\s+/g,' ').replace(/——/g,'—').replace(/\[\s*(\d+)\s*\]/g,'[$1]').replace(/\s+([.,?!;:])/g,'$1').trim();
const firstThree = [
  'Imagine you and a stranger are sitting on a couch.',
  'How close would you sit to them?',
  'It turns out that how much of a [26] zone you prefer may reveal a lot about your personality.'
];
const translations = new Map([
  [firstThree[0],'想象你和一位陌生人正坐在沙发上。'],
  [firstThree[1],'你会坐得离他们多近？'],
  [firstThree[2],'事实证明，你偏好的[26]区域大小可能透露出很多关于你性格的信息。']
]);

(async()=>{
  const server = http.createServer((request,response)=>{
    response.setHeader('Content-Type','text/html');
    response.end(fs.readFileSync(path.join(root,'dist/index.html')));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,args:['--no-sandbox']});
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const requests = [];
    const pageErrors = [];
    page.on('pageerror',error=>pageErrors.push(error.message));
    await page.route('**/v1/chat/completions',async route=>{
      const payload = route.request().postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      assert.ok(!route.request().headers().authorization||/^Bearer \S+$/.test(route.request().headers().authorization));
      const text = payload.messages.at(-1).content;
      const single = payload.messages[0].content.includes('英文单句');
      requests.push({single,text,model:payload.model});
      let content = single ? translations.get(text) || '这是所选完整单句的中文译文。' : '词汇释义。';
      if(payload.messages[0].content.includes('currentIndex')) content=JSON.stringify({definitions:[{pos:'n.',meaning:'词汇释义'}],currentIndex:0});
      if(text.startsWith('[ITEM_')) {
        content = [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match=>`[ITEM_${match[1]}] 整段参考译文（第${match[1]}条）。`).join('\n');
      }
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
    if(await page.locator('.bottom-tab-bar').count())await page.locator('.bottom-tab-bar').getByRole('button',{name:/真题/}).click();
    await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
    await page.locator('.mode-pill').filter({hasText:'选词 (A)'}).click();
    const checks = [];
    const sentence = index=>page.locator('.cloze-para-card').first().locator('.sentence-span').nth(index);
    const clickPunctuation = locator=>locator.locator('.sep-token').filter({hasText:/[.!?]/}).last().click();
    const expectDrawer = async (text,badge) => {
      await page.waitForFunction(()=>!!document.querySelector('.dock-zh-text'));
      assert.equal(normalize(await page.locator('.dock-en').textContent()),text);
      assert.equal(await page.locator('.dock-badge').textContent(),badge);
      assert.equal(await page.locator('.sentence-span.is-selected').count(),1);
      assert.equal(await page.locator('.dock-zh-error').count(),0);
    };
    assert.equal(normalize(await sentence(0).textContent()),firstThree[0]);
    assert.equal(normalize(await sentence(1).textContent()),firstThree[1]);
    assert.equal(await sentence(2).locator('.blank-pill').count(),1);
    assert.equal(await sentence(2).locator('.text-interactive-span').count(),2);
    assert.ok(normalize(await page.locator('.cloze-para-card').first().locator('.paragraph-text').textContent()).includes('couch. How close'));
    checks.push('Section A renders the first two sentences separately and keeps [26] within the third sentence');

    for(const index of [0,1]) {
      await clickPunctuation(sentence(index));
      await expectDrawer(firstThree[index],`🎯 精读句子 (Para 1_s${index+1})`);
      assert.equal(await page.locator('.dock-zh-text').textContent(),translations.get(firstThree[index]));
      assert.equal(await sentence(index).getAttribute('class'),'sentence-span is-selected');
      await page.locator('.dock-close-btn').click();
    }
    checks.push('Section A sentence 1 and sentence 2 each open only their own complete sentence');

    // Click a word before [26], then punctuation after [26]. Both select the same full sentence.
    await sentence(2).locator('.text-interactive-span').first().locator('.word-token').last().click();
    await expectDrawer(firstThree[2],'🎯 精读句子 (Para 1_s3)');
    assert.equal(await page.locator('.custom-selection-popover').count(),0);
    const beforeSecondHalf = requests.filter(request=>request.single&&request.text===firstThree[2]).length;
    await clickPunctuation(sentence(2));
    await expectDrawer(firstThree[2],'🎯 精读句子 (Para 1_s3)');
    assert.equal(requests.filter(request=>request.single&&request.text===firstThree[2]).length,beforeSecondHalf);
    assert.equal(beforeSecondHalf,1);
    assert.equal(await page.locator('.dock-zh-text').textContent(),translations.get(firstThree[2]));
    assert.ok(await sentence(2).getAttribute('data-sentence-id').then(id=>id.endsWith('_p1_s3')));
    assert.equal(await page.locator('.dock-content-scroll').evaluate(element=>getComputedStyle(element).overflowY),'auto');
    await page.screenshot({path:path.join(root,'verification/section-a-drawer.png'),animations:'disabled'});
    checks.push('clicking either side of [26] opens the same complete sentence and shares its translation cache');

    await page.locator('.dock-close-btn').click();
    assert.equal(await page.locator('.blank-pill').count(),10);
    await sentence(2).locator('.blank-pill').click();
    assert.equal(await page.locator('.sentence-focus-dock').count(),0);
    assert.equal(await sentence(2).locator('.blank-pill.selected').count(),1);
    await page.locator('.word-pill-btn').filter({hasText:'buffer'}).click();
    assert.match(await sentence(2).locator('.blank-val').textContent(),/buffer/);
    assert.equal(await sentence(2).locator('.blank-pill.filled').count(),1);
    await clickPunctuation(sentence(2));
    await expectDrawer(firstThree[2],'🎯 精读句子 (Para 1_s3)');
    assert.equal(requests.filter(request=>request.single&&request.text===firstThree[2]).length,1);
    checks.push('blank pills still select and fill answers; the sentence retains its full canonical placeholder text');

    // B receives its own sentence translation even when a paragraph translation is available.
    await page.locator('.dock-close-btn').click();
    await page.locator('.mode-pill').filter({hasText:'长篇 (B)'}).click();
    const b = page.locator('#para-A .sentence-span');
    assert.equal(await b.count(),3);
    const bundle = JSON.parse(fs.readFileSync(path.join(root,'src/assets/all_sections_ab_bundle.json'),'utf8'));
    const paragraph = bundle['cet6_2026-06_03'].sectionB.paragraphs[0].text;
    const expectedB = [
      'The cost of a mortgage or rents, meeting monthly utility bills, paying for a new car — all headaches most people get to worry about from their 20s.',
      'But while some may struggle to pay their bills after a few too many nights out at the start of the month, others will have a tightly followed plan for their repayments.',
      'So what is the difference between the shrewd saver and the more reckless spender?'
    ];
    for(const [index,text] of expectedB.entries()) assert.equal(normalize(await b.nth(index).textContent()),text);
    await page.locator('.long-reading-workspace .action-pill-btn').click();
    await page.waitForFunction(()=>document.querySelector('#para-A .para-trans-text')?.textContent.includes('整段参考译文'));
    checks.push('Section B splits paragraph [A] into three full sentences and keeps whole-paragraph translation outside the drawer');
    for(const index of [0,1]) {
      await clickPunctuation(b.nth(index));
      await expectDrawer(expectedB[index],`🎯 精读句子 ([A]_s${index+1})`);
      assert.notEqual(normalize(await page.locator('.dock-en').textContent()),paragraph);
      assert.equal(await page.locator('.dock-zh-text').textContent(),'这是所选完整单句的中文译文。');
      assert.ok(requests.some(request=>request.single&&request.text===expectedB[index]));
      assert.equal(await b.nth(index).getAttribute('class'),'sentence-span is-selected');
      await page.locator('.dock-close-btn').click();
    }
    checks.push('Section B clicks highlight exactly one sentence and send only that sentence for translation');
    await clickPunctuation(b.nth(2));
    await expectDrawer(expectedB[2],'🎯 精读句子 ([A]_s3)');
    await page.screenshot({path:path.join(root,'verification/section-b-drawer.png'),animations:'disabled'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    checks.push('drawer scrolling and mobile width remain correct for both sections');
    assert.deepEqual(pageErrors,[]);
    const report = {passed:checks.length,checks,singleSentenceRequests:requests.filter(request=>request.single),pageErrors};
    fs.writeFileSync(path.join(root,'verification/section-ab-interactions.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {
    if(browser)await browser.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
