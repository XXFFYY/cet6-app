// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:unit
// Tests the build before publication, or the synchronized artifact with TEST_PUBLISHED=1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const deployed = process.env.TEST_PUBLISHED ? '/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html' : path.join(root, 'dist/index.html');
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
    for(const viewport of [{width:390,height:844},{width:1280,height:900}]) {
      const context=await browser.newContext({viewport,hasTouch:true,isMobile:viewport.width<600});
      const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,type:'pageerror',text:e.message}));
      page.on('console',m=>{if(m.type()==='error')errors.push({viewport,type:'console',text:m.text()});});
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      const unit=await call('return s.currentListeningUnit'),timing=await call('return s.listeningUnitTiming');
      const third=unit.transcript[2];
      const position=async(sentence,playing)=>{
        await page.locator('audio').evaluate(async(el,{sentence,playing})=>{el.pause();el.currentTime=(sentence.start_ms+100)/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));if(playing)await el.play();},{sentence,playing});
      };
      async function measureOpening(trigger, playing, sentence=third) {
        await position(sentence,playing);
        await page.locator('.transcript-toggle-btn').evaluate((el,trigger)=>{window.__sheetOpenedAt=null;el.addEventListener(trigger==='drag'?'pointerup':'click',()=>window.__sheetOpenedAt=performance.now(),{once:true,capture:true});},trigger);
        if(trigger==='drag') {
          const r=await page.locator('.transcript-toggle-btn').boundingBox();
          await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(r.x+r.width/2,r.y+r.height/2-100,{steps:5});await page.mouse.up();
        } else await page.locator('.transcript-toggle-btn').click();
        // No waiting for the next sentence, or a final CSS frame: observe alignment immediately.
        const result=await page.waitForFunction(({id})=>{
          const start=window.__sheetOpenedAt;if(start===null)return false;
          const list=document.querySelector('.transcript-list'),row=list?.querySelector(`[data-sentence-id="${id}"]`);
          if(!row||list.clientHeight<80)return false;
          const bounds=list.getBoundingClientRect(),r=row.getBoundingClientRect(),sheet=document.querySelector('.listening-transcript-sheet').getBoundingClientRect();
          const ratio=(r.top-bounds.top)/list.clientHeight;
          if(ratio<.30||ratio>.45||r.top<sheet.top||r.bottom>sheet.bottom)return false;
          return {elapsedMs:performance.now()-start,ratio,sentenceId:Number(row.dataset.sentenceId),listHeight:list.clientHeight,top:r.top,bottom:r.bottom};
        },{id:sentence.sentence_id},{polling:'raf'});
        const immediate=await result.jsonValue();assert.ok(immediate.elapsedMs<=250,`${trigger} alignment took ${immediate.elapsedMs}ms`);assert.equal(immediate.sentenceId,sentence.sentence_id);
        await page.waitForTimeout(270);
        const settled=await page.locator('.transcript-list').evaluate((list,id)=>{const row=list.querySelector(`[data-sentence-id="${id}"]`);return {ratio:(row.getBoundingClientRect().top-list.getBoundingClientRect().top)/list.clientHeight,active:Number(list.querySelector('.active')?.dataset.sentenceId)};},sentence.sentence_id);
        assert.ok(Math.abs(settled.ratio-.36)<.015);assert.equal(settled.active,sentence.sentence_id,'The same sentence remains active, not the next sentence');
        metrics.push({viewport,trigger,playing,immediate,settled});
        await page.keyboard.press('Escape');await page.locator('.transcript-panel').waitFor({state:'detached'});await page.waitForTimeout(250);
      }
      await measureOpening('click',true);await measureOpening('click',false);await measureOpening('drag',false);
      checks.push(`${viewport.width}: click while playing/paused and upward grabber release align the current sentence within 250ms, then settle at 36% without waiting for the next sentence`);
      // A gap has no active timestamp match; the last focused sentence still aligns while paused.
      const gap=unit.transcript.find((s,i)=>unit.transcript[i+1]&&unit.transcript[i+1].start_ms-s.end_ms>300);
      if(gap) {
        await page.locator('audio').evaluate((el,s)=>{el.pause();el.currentTime=(s.end_ms+100)/1000;el.dispatchEvent(new Event('timeupdate'));},gap);
        await call(`s.focusedListeningSentenceId=${gap.sentence_id}`);
        await page.locator('.transcript-toggle-btn').click();await page.waitForTimeout(245);
        const ratio=await page.locator('.transcript-list').evaluate((el,id)=>(el.querySelector(`[data-sentence-id="${id}"]`).getBoundingClientRect().top-el.getBoundingClientRect().top)/el.clientHeight,gap.sentence_id);
        const fallback=await page.locator('.transcript-list').evaluate((el,id)=>{const row=el.querySelector(`[data-sentence-id="${id}"]`),top=el.scrollTop+row.getBoundingClientRect().top-el.getBoundingClientRect().top;return {actual:el.scrollTop,expected:Math.min(el.scrollHeight-el.clientHeight,Math.max(0,top-el.clientHeight*.36))};},gap.sentence_id);assert.ok(Math.abs(fallback.actual-fallback.expected)<2);await page.keyboard.press('Escape');await page.locator('.transcript-panel').waitFor({state:'detached'});await page.waitForTimeout(250);
        checks.push(`${viewport.width}: paused gap falls back to the focused sentence`);
      }
      // Physical pointer drags address the selected unit, not the 1800-second media fixture.
      await page.locator('audio').evaluate(el=>el.pause());
      const seek=async(percent)=>{
        const r=await page.locator('.dock-scrubber-row').boundingBox(),x=r.x+r.width*percent,y=r.y+r.height/2;
        await page.mouse.move(r.x+r.width/2,y);await page.mouse.down();await page.mouse.move(x,y);await page.mouse.up();
        await page.waitForTimeout(60);
        return page.locator('audio').evaluate(el=>({ms:el.currentTime*1000,paused:el.paused}));
      };
      for(const percent of [0,.5,1]) {
        const actual=await seek(percent),expected=timing.startMs+timing.durationMs*percent;
        assert.ok(Math.abs(actual.ms-expected)<500);assert.equal(actual.paused,true);
        assert.equal(await call('return s.currentListeningUnit.unit_id'),unit.unit_id,'Paused end seek must not switch units');
        const fill=await page.locator('.scrub-fill').evaluate(el=>parseFloat(el.style.width));assert.ok(Math.abs(fill-percent*100)<.1);
        metrics.push({viewport,seekPercent:percent,expected,actualMs:actual.ms});
      }
      const format=ms=>`${String(Math.floor(ms/60000)).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}`;
      assert.equal(await page.locator('.time-total').innerText(),format(timing.durationMs));assert.notEqual(await page.locator('.time-total').innerText(),'30:00');
      assert.equal(await page.locator('.time-current').innerText(),format(timing.durationMs));
      await seek(0);assert.equal(await page.locator('.time-current').innerText(),'00:00');
      await page.getByTitle('快退 5 秒',{exact:true}).click();assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-timing.startMs)<50);
      await seek(1);await page.getByTitle('快进 5 秒',{exact:true}).click();assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-timing.endMs)<50);
      checks.push(`${viewport.width}: 0/50/100% map to unit start/middle/end; unit-relative codes and five-second skip limits match, paused playback remains paused`);
      // Cancelling a drag must keep the existing playback checkpoint.
      await seek(.5);const before=await page.locator('audio').evaluate(el=>el.currentTime);
      await page.locator('.dock-scrubber-row').evaluate(el=>{const r=el.getBoundingClientRect();el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:99,button:0,clientX:r.right,clientY:r.top+10}));el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:99,clientX:r.right,clientY:r.top+10}));});
      assert.equal(await page.locator('audio').evaluate(el=>el.currentTime),before);
      await page.locator('.unit-picker-toggle').click();await page.locator('.picker-section').first().locator('.unit-pill').nth(1).click();await page.locator('audio').evaluate(el=>el.pause());
      const second=await call('return s.currentListeningUnit'),secondTiming=await call('return s.listeningUnitTiming');
      await seek(0);assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-second.audio_start_ms)<500);assert.equal(await page.locator('.time-total').innerText(),format(secondTiming.durationMs));
      // Missing range metadata falls back to transcript boundaries; real native media duration stays global.
      await call('s.currentListeningUnit.audio_start_ms=null;s.currentListeningUnit.audio_end_ms=null');
      const fallback=await call('return s.listeningUnitTiming');assert.equal(fallback.startMs,second.transcript[0].start_ms);assert.equal(fallback.endMs,second.transcript.at(-1).end_ms);
      await seek(0);assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-fallback.startMs)<500);assert.equal(await page.locator('.time-total').innerText(),format(fallback.durationMs));
      assert.equal(await call('return s.audioDurationMs'),1800000);
      checks.push(`${viewport.width}: cancelled drag preserves time; unit picker updates scrubber scope; missing unit metadata uses transcript range without changing global media duration`);
      await page.screenshot({path:path.join(root,`verification/listening-unit-scrubber-${viewport.width}.png`),fullPage:true});
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,audio:'native HTMLMediaElement with seekable 1800s PCM fixture, real pointer drags and sheet transition'};
    fs.writeFileSync(path.join(root,'verification/listening-unit-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }catch(error){
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/listening-unit-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/listening-unit-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  }finally{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
