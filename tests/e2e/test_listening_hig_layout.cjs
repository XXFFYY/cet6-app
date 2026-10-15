const {longPress}=require('../helpers/long_press.cjs');
// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:hig
// Serves the synchronized deployment artifact; audio is a seekable WAV fixture, not a mocked player.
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
    for(const viewport of [{width:390,height:844},{width:1280,height:900}]) {
      const context=await browser.newContext({viewport});const page=await context.newPage();activePage=page;page.setDefaultTimeout(20000);
      page.on('pageerror',e=>errors.push({viewport,type:'pageerror',text:e.message}));page.on('console',m=>{if(m.type()==='error')errors.push({viewport,type:'console',text:m.text()});});
      await page.route('**/v1/chat/completions',async route=>{const payload=route.request().postDataJSON(),input=payload.messages.at(-1).content;const content=payload.response_format?JSON.stringify({definitions:[{pos:'v.',meaning:'验证词义'}],currentIndex:0}):[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 验证译文。`).join('\n')||'验证译文。';await route.fulfill({json:{choices:[{message:{content}}]}});});
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      const folded=()=>page.waitForFunction(()=>document.querySelector('.listening-transcript-sheet')?.getBoundingClientRect().height<=63);
      const expanded=()=>page.waitForFunction(()=>document.querySelector('.listening-transcript-sheet.expanded')?.getBoundingClientRect().height>=innerHeight*.50);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);await page.locator('#splash-screen').waitFor({state:'detached'});await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);await folded();
      assert.equal(await page.locator('.global-nav').count(),0,'No second global navigation row');assert.equal(await page.locator('.question-card').count(),1);assert.equal(await page.locator('.transcript-panel').count(),0);
      assert.equal(await page.locator('.back-action-btn').getAttribute('aria-label'),'返回听力专区');
      const layout=await page.evaluate(()=>{
        const root=document.querySelector('.listening-workbench'),header=root.querySelector('.listening-slim-header'),title=root.querySelector('.compact-unit-title'),sheet=root.querySelector('.listening-transcript-sheet'),options=[...root.querySelectorAll('.option-row')];
        const sr=sheet.getBoundingClientRect();
        return {title:title.textContent,font:getComputedStyle(title).fontSize,titleOverflow:title.scrollWidth>title.clientWidth+1,headerHeight:header.getBoundingClientRect().height,sheetHeight:sr.height,options:options.map(el=>{const r=el.getBoundingClientRect(),style=getComputedStyle(el);return {height:r.height,top:r.top,bottom:r.bottom,padding:style.padding,radius:style.borderRadius,fullyVisible:r.top>=header.getBoundingClientRect().bottom&&r.bottom<=sr.top+1};}),optionGap:getComputedStyle(root.querySelector('.options-group')).gap,palette:{canvas:getComputedStyle(root).backgroundColor,card:getComputedStyle(root.querySelector('.question-card')).backgroundColor,ink:getComputedStyle(root).color},controls:[...root.querySelectorAll('.dock-controls-row button,.listening-slim-header button,.q-pill-btn')].map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})),overflow:root.scrollWidth>root.clientWidth};
      });
      assert.equal(layout.titleOverflow,false);assert.equal(layout.font,'15.5px');assert.ok(layout.headerHeight<=80);assert.ok(layout.sheetHeight<=63);assert.equal(layout.options.length,4);assert.ok(layout.options.every(x=>x.height>=44&&x.fullyVisible&&x.padding==='13px 16px'&&x.radius==='12px'));assert.equal(layout.optionGap,'10px');assert.ok(layout.controls.every(x=>x.height>=43.99&&x.width>=43.99),JSON.stringify(layout.controls));assert.equal(layout.overflow,false);assert.equal(layout.palette.card,'rgb(255, 255, 255)');assert.equal(layout.palette.ink,'rgb(28, 25, 23)');
      await page.screenshot({path:path.join(root,`verification/listening-hig-question-${viewport.width}.png`)});
      // The capsule focuses Q2 without unexpectedly starting playback; active styling stays visible.
      const time=await page.locator('audio').evaluate(el=>el.currentTime);await page.locator('.q-pill-btn').filter({hasText:/^Q2$/}).click();assert.equal(await call('return s.currentListeningQuestionNumber'),2);assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime)-time)<.02);assert.equal(await page.locator('#q-card-2').count(),1);assert.equal(await page.locator('.q-pill-btn[aria-current="step"]').innerText(),'Q2');
      assert.notEqual(await page.locator('.q-pill-btn.active').evaluate(el=>getComputedStyle(el).boxShadow),'none');
      await page.locator('.q-pill-btn').filter({hasText:/^Q1$/}).click();
      const correct=await call('return s.currentListeningQuestion.official_answer');await page.locator('.option-row').filter({has:page.locator('.opt-label',{hasText:new RegExp(`^${correct}$`)})}).locator('.opt-label').click();await page.locator('.official-answer-panel').waitFor();assert.equal(await page.locator('.q-pill-btn .q-status-dot.correct').count(),1);assert.ok((await page.locator('.answer-explain').innerText()).includes('重播本题'));await page.locator('.replay-question-btn').click();await page.waitForFunction(()=>!document.querySelector('audio').paused);await page.locator('.play-main-btn').click();
      // Expanded sheet uses 50-60vh; full detent and grabber gestures are alternatives.
      await page.locator('.transcript-toggle-btn').click();await expanded();
      const half=await page.locator('.listening-transcript-sheet').boundingBox();assert.ok(half.height>=viewport.height*.50&&half.height<=viewport.height*.60);assert.equal(await page.locator('.listening-quiz-viewport').getAttribute('inert'),'');
      const grabber=await page.locator('.transcript-grabber').boundingBox();assert.equal(grabber.width,36);assert.equal(grabber.height,4);
      assert.equal(await page.locator('.transcript-text').first().evaluate(el=>getComputedStyle(el).fontSize),'14.5px');
      await page.getByRole('button',{name:'全屏精听',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.listening-transcript-sheet.is-full')?.getBoundingClientRect().height>innerHeight*.65);const full=await page.locator('.listening-transcript-sheet').boundingBox();assert.ok(full.height>half.height);
      assert.equal(await page.locator('.listening-workbench').evaluate(el=>el.scrollTop),0,'Replay must not move the outer workspace');
      const headerRect=await page.locator('.listening-slim-header').boundingBox();assert.ok(headerRect.y>=0,'Navigation stays fully on screen after replay and sheet expansion');
      await page.screenshot({path:path.join(root,`verification/listening-hig-transcript-${viewport.width}.png`)});
      await page.getByRole('button',{name:'半屏精听',exact:true}).click();await expanded();await page.keyboard.press('Escape');await folded();assert.equal(await page.locator('.transcript-panel').count(),0);assert.equal(await page.locator('.listening-quiz-viewport').getAttribute('inert'),null);
      const handle=await page.locator('.transcript-toggle-btn').boundingBox();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2-90,{steps:8});await page.mouse.up();await expanded();assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);
      const row=page.locator('.transcript-sentence[data-sentence-id="3"]');await row.scrollIntoViewIfNeeded();await longPress(page,row.locator('.word-token[data-word-idx="1"]'));await page.locator('.custom-selection-popover').waitFor();assert.equal(await page.locator('.selection-text').innerText(),'have');await page.locator('.custom-selection-popover .popover-close-btn').click();await page.keyboard.press('Escape');await folded();
      // The long data-defined Section names are available in one readable picker, not clipped pills.
      await page.locator('.unit-picker-toggle').click();const picker=page.getByRole('dialog',{name:'选择听力单元',exact:true});await picker.waitFor();
      assert.equal(await picker.locator('.picker-section').count(),3);assert.ok((await picker.locator('.picker-section h3').allTextContents()).some(t=>t.includes('Listening Passages')));
      assert.equal(await picker.locator('h3').evaluateAll(nodes=>nodes.some(el=>el.scrollWidth>el.clientWidth+1||getComputedStyle(el).textOverflow==='ellipsis')),false);
      await page.screenshot({path:path.join(root,`verification/listening-hig-picker-${viewport.width}.png`)});
      await picker.locator('.picker-section').nth(0).locator('.unit-pill').nth(1).click();await page.locator('#q-card-5').waitFor();assert.match(await page.locator('.compact-unit-title').innerText(),/对话 2/);await page.locator('audio').evaluate(el=>el.pause());
      await page.locator('.tips-toggle-btn').click();await page.getByRole('dialog',{name:/考场指南/}).waitFor();await page.keyboard.press('Tab');assert.equal(await page.locator('.tips-drawer-card').evaluate(el=>el.contains(document.activeElement)),true);await page.keyboard.press('Escape');
      await page.locator('.more-actions-toggle').click();await page.getByRole('button',{name:'重做本卷',exact:true}).waitFor();await page.keyboard.press('Escape');
      const beforeSeek=await page.locator('audio').evaluate(el=>el.currentTime);await page.getByTitle('快进 5 秒',{exact:true}).click();assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime)-beforeSeek-5)<.02);await page.getByTitle('快退 5 秒',{exact:true}).click();assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime)-beforeSeek)<.02);
      await page.locator('.speed-trigger-btn').click();await page.locator('.speed-option-item').filter({hasText:'1.25x'}).click();assert.equal(await page.locator('audio').evaluate(el=>el.playbackRate),1.25);await page.getByRole('button',{name:'本篇循环精听',exact:true}).click();assert.equal(await page.getByRole('button',{name:'本篇循环精听',exact:true}).getAttribute('aria-pressed'),'true');await page.locator('.mute-btn').click();assert.equal(await page.locator('audio').evaluate(el=>el.muted),true);await page.locator('.mute-btn').click();
      await page.locator('.back-action-btn').click();await page.locator('.listening-home').waitFor();assert.equal(await call('return s.activeNav'),'listening');
      metrics.push({viewport,...layout,halfSheetHeight:half.height,fullSheetHeight:full.height});checks.push(`${viewport.width}: one readable navigation bar, all four roomy options visible with >=44px targets, retained palette, active question/status dots, half/full/drag/Escape transcript sheet, readable unit picker, lookup and intact player/back flow`);
      await context.close();
    }
    assert.deepEqual(errors, [], 'No console errors or uncaught JavaScript errors');
    const report = { passed: true, checks, errors, metrics, audio: '1800s seekable PCM fixture; native HTMLMediaElement', sha256: crypto.createHash('sha256').update(fs.readFileSync(deployed)).digest('hex') };
    fs.writeFileSync(path.join(root, 'verification/listening-hig-acceptance.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await activePage?.screenshot({path:path.join(root,'verification/listening-hig-failure.png')}).catch(()=>{});
    fs.writeFileSync(path.join(root, 'verification/listening-hig-acceptance.json'), JSON.stringify({ passed: false, checks, errors, failure: error.stack }, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
