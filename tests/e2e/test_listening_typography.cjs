// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:typography
// Tests the build, or the synchronized artifact with TEST_PUBLISHED=1; audio is a seekable WAV fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const deployed = process.env.TEST_PUBLISHED ? '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html' : path.join(root,'dist/index.html');
const storeExpression = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const checks = [], errors = [];
const rate = 8000, audio = Buffer.alloc(44 + 1800 * rate, 128);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
(async () => {
  let browser, server, activePage;
  try {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'));
    assert.ok(html.equals(fs.readFileSync(deployed)), 'dist and deployment must match');
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/audio/')) {
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(audio.length - 1, Number(range[2])) : audio.length - 1;
        if (start >= audio.length) { res.writeHead(416); return res.end(); }
        res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${audio.length}` });
        return res.end(audio.subarray(start, end + 1));
      }
      if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (/\.(png|svg|json)$/.test(req.url)) {
        const file = path.resolve(root, 'dist', '.' + req.url);
        if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file)) return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(deployed));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const metrics=[];
    for(const viewport of [{width:320,height:568},{width:390,height:844},{width:1280,height:850}]) {
      const context=await browser.newContext({viewport,hasTouch:viewport.width<600,isMobile:viewport.width<600});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',error=>errors.push({viewport,type:'pageerror',text:error.message}));
      page.on('console',msg=>{if(msg.type()==='error')errors.push({viewport,type:'console',text:msg.text()});});
      await page.route('**/v1/chat/completions',async route=>{
        const payload=route.request().postDataJSON(),input=payload.messages.at(-1).content;
        const content=payload.response_format?JSON.stringify({definitions:[{pos:'v.',meaning:'验证词义'}],currentIndex:0}):[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n')||'验证译文。';
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();
      await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      await page.locator('.transcript-toggle-btn').click();
      await page.getByRole('region',{name:'听力原文逐句精听'}).waitFor();
      const expected=await call('return s.currentListeningUnit.transcript.map(x=>({id:String(x.sentence_id),text:x.text}))');
      const layout=await page.locator('.transcript-panel').evaluate((panel,expected)=>{
        const text=panel.querySelector('.transcript-text'),style=getComputedStyle(text),row=getComputedStyle(panel.querySelector('.transcript-sentence'));
        const gaps=[],broken=[];let checkedWords=0;
        const textRange=element=>{const node=[...element.childNodes].find(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());if(!node)return null;const range=document.createRange();range.selectNodeContents(node);return range;};
        for(const item of expected){const sentence=panel.querySelector(`[data-sentence-id="${item.id}"]`),wrapper=sentence.querySelector('.interactive-text-wrapper');if(wrapper.textContent!==item.text)throw new Error('Rendered text differs from source: '+item.id);
          for(const word of wrapper.querySelectorAll('.word-token')){const range=textRange(word);if(!range)continue;const rects=[...range.getClientRects()].filter(r=>r.width>0);
            if(/^[A-Za-z]+$/.test(word.textContent)){checkedWords++;if(rects.length!==1)broken.push(word.textContent);}
            const sep=word.nextElementSibling,next=sep?.nextElementSibling;if(sep?.classList.contains('sep-token')&&sep.textContent===' '&&next?.classList.contains('word-token')){const nextRange=textRange(next);if(nextRange){const a=range.getBoundingClientRect(),b=nextRange.getBoundingClientRect();if(Math.abs(a.y-b.y)<1)gaps.push(b.x-a.right);}}
          }
        }
        return {fontSize:style.fontSize,lineHeight:style.lineHeight,whiteSpace:style.whiteSpace,overflowWrap:style.overflowWrap,wordBreak:style.wordBreak,padding:row.padding,gap:row.gap,numberFont:getComputedStyle(panel.querySelector('.transcript-number')).fontSize,timeFont:getComputedStyle(panel.querySelector('.transcript-time')).fontSize,broken,checkedWords,maxWordGap:Math.max(...gaps),wordGapSamples:gaps.length,horizontalOverflow:panel.scrollWidth>panel.clientWidth};
      },expected);
      assert.equal(layout.fontSize,'14.5px');assert.equal(layout.whiteSpace,'normal');assert.equal(layout.overflowWrap,'break-word');assert.equal(layout.wordBreak,'normal');assert.ok(Math.abs(parseFloat(layout.lineHeight)-23.2)<.01);
      assert.equal(layout.padding,'8px 10px');assert.equal(layout.gap,'10px');assert.equal(layout.numberFont,'10px');assert.equal(layout.timeFont,'10px');assert.deepEqual(layout.broken,[]);assert.ok(layout.checkedWords>100&&layout.wordGapSamples>10);assert.ok(layout.maxWordGap<12);assert.equal(layout.horizontalOverflow,false);
      await page.locator('.transcript-panel').screenshot({path:path.join(root,`verification/listening-typography-panel-${viewport.width}.png`)});
      await page.locator('.transcript-translate-btn').click();
      await page.waitForFunction(()=>document.querySelector('.transcript-translation')?.textContent.includes('验证译文'));
      const translation=await page.locator('.transcript-translation').first().evaluate(el=>({font:getComputedStyle(el).fontSize,line:getComputedStyle(el).lineHeight}));assert.equal(translation.font,'12.5px');assert.ok(Math.abs(parseFloat(translation.line)-18.75)<.01);
      await page.locator('.transcript-translate-btn').click();
      const sentence=page.locator('.transcript-sentence[data-sentence-id="3"]'),token=sentence.locator('.word-token[data-word-idx="1"]');
      await sentence.scrollIntoViewIfNeeded();
      const timeBefore=await call('return s.audioCurrentTimeMs');
      {const r=await token.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.waitForTimeout(1050);await page.mouse.up();}
      const popover=page.locator('.custom-selection-popover');await popover.waitFor();
      assert.equal(await popover.locator('.selection-text').innerText(),'have');assert.equal(await sentence.locator('.word-token.is-selected').count(),1);
      await page.getByRole('button',{name:'继续跟随',exact:true}).waitFor();
      await popover.getByTitle('向右扩大选词',{exact:true}).click();assert.equal(await popover.locator('.selection-text').innerText(),'have your');
      await popover.getByTitle('向右收缩',{exact:true}).click();assert.equal(await popover.locator('.selection-text').innerText(),'have');
      // Dispatch genuine TouchEvents through the unchanged handle listeners.
      await sentence.evaluate(row=>{
        const handle=row.querySelector('.selection-handle.handle-right'),target=row.querySelector('.word-token[data-word-idx="3"]'),a=handle.getBoundingClientRect(),b=target.getBoundingClientRect();
        const start=new Touch({identifier:1,target:handle,clientX:a.x+a.width/2,clientY:a.y+a.height/2}),end=new Touch({identifier:1,target:handle,clientX:b.x+b.width/2,clientY:b.y+b.height/2});
        handle.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:[start],changedTouches:[start]}));
        handle.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[end],changedTouches:[end]}));
        handle.dispatchEvent(new TouchEvent('touchend',{bubbles:true,cancelable:true,touches:[],changedTouches:[end]}));
      });
      await page.waitForFunction(()=>document.querySelector('.selection-text')?.textContent==='have your test');assert.equal(await sentence.locator('.word-token.is-selected').count(),3);
      const sourceSentence=expected.find(x=>x.id==='3').text;
      assert.equal(await sentence.locator('.interactive-text-wrapper').textContent(),sourceSentence,'Handles add no text whitespace');
      assert.equal(await call('return s.audioCurrentTimeMs'),timeBefore);assert.equal(await page.locator('audio').evaluate(el=>el.paused),true,'Word click callback does not trigger parent playback');
      await popover.locator('.save-btn:enabled').click();await popover.locator('.save-btn.is-saved').waitFor();
      const saved=await page.evaluate(async()=>{const request=indexedDB.open('cet6_master_db_guest');const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});const tx=db.transaction('vocabulary'),read=tx.objectStore('vocabulary').get('have your test');const item=await new Promise((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);});db.close();return item;});
      assert.equal(saved.sentence_context,sourceSentence);assert.equal(saved.contextSource.sentenceId,'3');assert.equal(saved.contextSource.mode,'listening');
      await popover.locator('.popover-close-btn').click();
      await sentence.locator('.transcript-position').click();await page.waitForFunction(()=>!document.querySelector('audio').paused);
      await page.locator('audio').evaluate(el=>el.pause());
      metrics.push({viewport,...layout,translation});checks.push(`${viewport.width}: exact original English, 14.5px/normal/1.6 typography, natural spaces and whole words, compact bilingual sizing; lookup, expand/shrink, touch handles, highlight/save and sentence playback pass`);
      await context.close();
    }
    assert.deepEqual(errors, [], 'No console errors or uncaught JavaScript errors');
    const report = { passed: true, checks, errors, metrics, audio: '1800s seekable PCM fixture; native HTMLMediaElement', sha256: crypto.createHash('sha256').update(fs.readFileSync(deployed)).digest('hex') };
    fs.writeFileSync(path.join(root, 'verification/listening-typography-acceptance.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/listening-typography-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root, 'verification/listening-typography-acceptance.json'), JSON.stringify({ passed: false, checks, errors, failure: error.stack }, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
