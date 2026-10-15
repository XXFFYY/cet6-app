// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_section_c.cjs
// SECTION_C_URL=http://127.0.0.1:8080/files/cet6-app.html verifies a published copy.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname,'..');
const sources=JSON.parse(fs.readFileSync(path.join(root,'verification/section-c-paragraph-sources.json')));
const expected=new Map(sources.passage_sources.map(p=>[`${p.paper_id}:${p.passage_index-1}`,p.paragraphs]));
const normalize=text=>text.replace(/\s+/g,' ').replace(/\s+([.,?!;:])/g,'$1').trim();
(async()=>{
  let server,browser;
  try {
    let url=process.env.SECTION_C_URL;
    if (!url) {
      server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(fs.readFileSync(path.join(root,'dist/index.html')));});
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      url=`http://127.0.0.1:${server.address().port}/`;
    }
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const pageErrors=[],requests=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    await page.route('**/v1/chat/completions',async route=>{
      const payload=route.request().postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      const text=payload.messages.at(-1).content;
      const single=payload.messages[0].content.includes('英文单句');
      requests.push({single,text,model:payload.model});
      const content=text.startsWith('[ITEM_')
        ? [...text.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 完整句子的参考译文。`).join('\n')
        : '完整句子的参考译文。';
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.locator('.paper-card').filter({hasText:'2026-06'}).filter({hasText:/第\s*3\s*套/}).locator('.reading-btn').click();
    await page.waitForFunction(()=>!!document.querySelector('.paragraph-block'));
    const papers=[...new Set(sources.passage_sources.map(p=>p.paper_id))];
    const results=[];
    for (const paperId of papers) {
      await page.evaluate(async id=>{
        const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
        store.selectedSentenceId=null;
        await store.loadPaperById(id);
        store.readingSectionMode='sectionC';
      },paperId);
      for (const unit of [0,1]) {
        await page.locator('.unit-tab-btn').nth(unit).click();
        await page.evaluate(()=>{document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper').selectedSentenceId=null;});
        await page.waitForFunction(()=>{
          const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          const blocks=[...document.querySelectorAll('.paragraph-block')];
          return blocks.length===store.currentUnit.paragraphs.length && blocks.every((b,i)=>b.dataset.paragraphId===store.currentUnit.paragraphs[i].paragraph_id);
        });
        const actual=await page.evaluate(()=>{
          const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          const blocks=[...document.querySelectorAll('.paragraph-block')];
          const gaps=blocks.slice(1).map((el,i)=>el.getBoundingClientRect().top-blocks[i].getBoundingClientRect().bottom);
          return {paragraphs:blocks.length,sentences:blocks.map(b=>b.querySelectorAll('.sentence-span').length),
            expectedSentences:store.currentUnit.paragraphs.map(p=>p.sentences.length),
            minimumGap:Math.min(...gaps),
            sourceText:store.currentUnit.paragraphs.map(p=>p.sentences.map(s=>s.text).join(' ')),
            renderedText:blocks.map(b=>b.querySelector('.paragraph-text').textContent)};
        });
        assert.equal(actual.paragraphs,expected.get(`${paperId}:${unit}`));
        assert.deepEqual(actual.sentences,actual.expectedSentences);
        assert.deepEqual(actual.renderedText.map(t=>t.replace(/\s/g,'')),actual.sourceText.map(t=>t.replace(/\s/g,'')),`${paperId} passage ${unit+1} preserves every character`);
        assert.ok(actual.minimumGap>=19.5,`${paperId} unit ${unit} paragraph gaps`);
        results.push({paperId,passage:unit+1,paragraphs:actual.paragraphs,minimumGap:actual.minimumGap});
      }
    }
    // Use actual UI for passage switching and punctuation clicks across paragraphs.
    await page.evaluate(async()=>{
      const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
      await store.loadPaperById('cet6_2026-06_03');store.selectedSentenceId=null;
    });
    for (const unit of [0,1]) {
      await page.locator('.unit-tab-btn').nth(unit).click();
      for (const paragraph of [0,1]) {
        const sentence=page.locator('.paragraph-block').nth(paragraph).locator('.sentence-span').first();
        const source=await sentence.evaluate(el=>{
          const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');
          return store.currentUnit.paragraphs.flatMap(p=>p.sentences).find(s=>'sent-'+s.sentence_id===el.id).text;
        });
        await sentence.locator('.sep-token').last().click();
        await page.waitForFunction(()=>!!document.querySelector('.dock-zh-text'));
        assert.equal((await page.locator('.dock-en').textContent()).replace(/\s/g,''),source.replace(/\s/g,''));
        assert.ok(requests.some(r=>r.text===source || r.text.includes(`] ${source}\n`) || r.text.endsWith(`] ${source}`)), 'AI receives the exact source sentence');
        assert.equal(await page.locator('.sentence-span.is-selected').count(),1);
        assert.equal(await page.locator('.dock-zh-error').count(),0);
        assert.equal(await page.locator('.dock-content-scroll').evaluate(el=>getComputedStyle(el).overflowY),'auto');
        await page.locator('.dock-close-btn').click();
      }
    }
    assert.ok(requests.some(r=>r.single));
    await page.screenshot({path:path.join(root,'verification/section-c-mobile.png'),animations:'disabled'});
    await page.setViewportSize({width:1280,height:1000});
    await page.locator('.unit-tab-btn').first().click();
    assert.equal(await page.locator('.paragraph-block').count(),9);
    await page.screenshot({path:path.join(root,'verification/section-c-desktop.png'),animations:'disabled'});
    assert.deepEqual(pageErrors,[]);
    const report={url,papers:papers.length,passages:results.length,paragraphs:results.reduce((n,r)=>n+r.paragraphs,0),
      minimumGap:Math.min(...results.map(r=>r.minimumGap)),sentenceClicks:4,translationModel:'gemini-3.8-flash-high',pageErrors,results};
    const suffix=process.env.SECTION_C_URL?'published-browser':'browser';
    fs.writeFileSync(path.join(root,`verification/section-c-${suffix}.json`),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({...report,results:undefined},null,2));
  } finally { if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
