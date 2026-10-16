// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:listening:natural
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
    const metrics = [];
    for (const viewport of [{width:390,height:844},{width:1280,height:900}]) {
      const context = await browser.newContext({viewport,hasTouch:true,isMobile:viewport.width<600});
      const page = await context.newPage(); activePage=page; page.setDefaultTimeout(20000);
      page.on('pageerror', e=>errors.push(e.message));
      let requests=0;
      await page.route('**/v1/chat/completions', async route=>{
        requests++;
        const input=route.request().postDataJSON().messages.at(-1).content;
        await new Promise(r=>setTimeout(r,700));
        const content=[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(m=>`[ITEM_${m[1]}] 测试中文翻译。`).join('\n') || '单句精细中文翻译。';
        await route.fulfill({json:{choices:[{message:{content}}]}});
      });
      const call=body=>page.evaluate(`(async()=>{const s=${storeExpression};${body}})()`);
      const dashboard=body=>page.evaluate(`(async()=>{const d=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('dashboard');${body}})()`);
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`);
      await page.locator('#splash-screen').waitFor({state:'detached'});
      await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('[data-testid="dashboard-hero"][data-state="ready"]').waitFor();
      assert.equal(await page.getByRole('button',{name:'换个任务',exact:true}).count(),0);

      // Persist a nondefault paper, second passage and exact question, then cold reload.
      const resume=await call(`await s.loadPaperById('cet6_2022-12_01');
        s.readingSectionMode='sectionC';s.currentUnitIndex=1;s.currentQuestionIndex=2;
        s.activeNav='reading';s.isWorkspaceActive=true;s.saveSessionState();
        return {paperId:s.currentPaper.paper_id,question:s.currentQuestion.number,unit:s.currentUnitIndex};`);
      await page.reload(); await page.locator('#splash-screen').waitFor({state:'detached'});
      await page.waitForFunction(`${storeExpression}.sessionReady`);
      await page.locator('[data-testid="dashboard-primary-action"]').waitFor();
      await page.waitForFunction(`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('dashboard').heroTask?.paperId==='${resume.paperId}'`);
      await page.locator('[data-testid="dashboard-primary-action"]').click();
      await page.locator('.reading-pane').waitFor();
      assert.equal(await call('return s.currentPaper.paper_id'),resume.paperId);
      assert.equal(await call('return s.currentUnitIndex'),resume.unit);
      assert.equal(await call('return s.currentQuestion.number'),resume.question);
      // Complete the same passage in persisted attempts; reviewing remains launchable.
      await call(`for(const q of s.currentUnit.questions){await s.selectAnswer(q,q.answer_option_id)}
        s.captureTaskAnchor();s.exitWorkspace();`);
      await dashboard('d.heroSelection="reading";await d.refresh()');
      await page.locator('[data-testid="dashboard-hero"]').waitFor();
      assert.match(await page.locator('.dashboard-hero-meta').innerText(),/已完成全部题目/);
      assert.equal(await dashboard('return d.heroTask.status'),'completed');
      await page.locator('[data-testid="dashboard-primary-action"]').click();
      await page.locator('.reading-pane').waitFor();
      assert.equal(await call('return s.currentPaper.paper_id'),resume.paperId);
      assert.equal(await call('return s.currentUnitIndex'),resume.unit);
      checks.push(`${viewport.width}: no replacement button; persisted latest nondefault passage/question resumes after reload; completed passage can be reopened`);

      // Seed actual paragraph cache entries, leaving sentence entries absent.
      await call(`s.exitWorkspace();await s.loadPaperById('cet6_2023-12_01');s.showTranslation=false;`);
      const records=await call(`return [
        ...s.currentSectionB.paragraphs.map(p=>({sentence_id:'secB_para_'+s.currentPaper.paper_id+'_'+p.letter,text_en:p.text,translation_zh:'长篇阅读段落参考中文。'}))
      ];`);
      await page.evaluate(async records=>{
        const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('cet6_master_db_guest',2);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
        await new Promise((resolve,reject)=>{const tx=db.transaction('translations','readwrite');for(const r of records)tx.objectStore('translations').put({...r,updated_at:Date.now()});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
      },records);
      await call("await s.startReading('sectionA',false,'cet6_2023-12_01',0)");
      await page.locator('.banked-cloze-workspace').waitFor();
      await call('s.fillBlank(s.currentSectionA.blanks[0].id,s.currentSectionA.word_bank[0].letter)');
      await page.locator('.check-btn').waitFor();
      const button=await page.locator('.check-btn').evaluate(el=>({text:el.textContent.trim(),bg:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color}));
      assert.match(button.text,/核对与解析/);assert.equal(button.bg,'rgb(194, 94, 64)');assert.equal(button.color,'rgb(255, 255, 255)');metrics.push({viewport,button});
      checks.push(`${viewport.width}: cloze action has readable white text on terracotta`);
      await call('s.showTranslation=true');
      await page.waitForFunction(()=>document.querySelector('.banked-cloze-workspace .para-trans-text')?.textContent.includes('测试中文'));
      await call('s.showTranslation=false');
      async function firstFrameFallback(selector,expected) {
        await page.waitForFunction(()=>document.querySelector('.workspace-layout')?.dataset.transitionLocked==='false');
        const result=await page.locator(selector).first().evaluate(async(el,expected)=>{
          const start=performance.now();el.click();
          await new Promise(requestAnimationFrame);
          const dock=document.querySelector('.sentence-focus-dock');
          return {ms:performance.now()-start,text:dock?.querySelector('.dock-zh-text')?.textContent,badge:dock?.querySelector('.dock-paragraph-reference')?.textContent,expected};
        },expected);
        assert.equal(result.text,expected);assert.equal(result.badge,'段落参考译文');metrics.push({viewport,fallback:result});
        await page.waitForFunction(()=>document.querySelector('.sentence-focus-dock .dock-zh-text')?.textContent==='单句精细中文翻译。');
        assert.equal(await page.locator('.dock-paragraph-reference').count(),0);
        await page.getByRole('button',{name:'关闭精读',exact:true}).click();
      }
      await firstFrameFallback('.banked-cloze-workspace .sentence-span .word-token','测试中文翻译。');
      await call("s.exitWorkspace();await s.startReading('sectionB',false,'cet6_2023-12_01',0)");
      await page.locator('.long-reading-workspace').waitFor();await page.waitForTimeout(100);
      await firstFrameFallback('.long-reading-workspace .sentence-span .word-token','长篇阅读段落参考中文。');
      await call(`s.exitWorkspace();await s.startReading('sectionC',false,'cet6_2023-12_01',0);
        const p=s.currentUnit.paragraphs[0];p.translation_zh='仔细阅读段落参考中文。';
        p.sentences[0].translation_zh=null;p.sentences[0].text='An uncached sentence for paragraph fallback verification.';`);
      await page.locator('.reading-pane').waitFor();
      await firstFrameFallback('.reading-pane .sentence-span .word-token','仔细阅读段落参考中文。');
      checks.push(`${viewport.width}: all three reading modes display paragraph fallback in first animation frame and replace it with delayed sentence translation`);

      await call("s.exitWorkspace();s.showTranslation=false;await s.startListening(false,0,0,'cet6_2023-12_01')");
      await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
      const unit=await call('return s.currentListeningUnit');
      const middle=unit.transcript[Math.floor(unit.transcript.length/2)];
      const seek=async ms=>{
        await page.locator('audio').evaluate(async(el,ms)=>{el.currentTime=ms/1000;el.playbackRate=.25;el.dispatchEvent(new Event('timeupdate'));await el.play();},ms);
      };
      await seek(middle.start_ms+100);
      await page.locator('.transcript-toggle-btn').click();await page.locator('.transcript-list').waitFor();await page.waitForTimeout(500);
      const list=page.locator('.transcript-list');
      const browse=()=>list.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:500}));el.scrollTop=el.scrollHeight;});
      const aligned=()=>list.evaluate(el=>{const r=el.querySelector('.active');return r&&Math.abs((r.getBoundingClientRect().top-el.getBoundingClientRect().top)/el.clientHeight-.36)<.02});
      await browse();const browsed=await list.evaluate(el=>el.scrollTop);
      await page.waitForTimeout(2400);assert.equal(await list.evaluate(el=>el.scrollTop),browsed);assert.equal(await page.locator('.transcript-follow-btn').getAttribute('aria-pressed'),'false');
      // A fresh scroll must restart the entire countdown.
      await browse();await page.waitForTimeout(1500);assert.equal(await page.locator('.transcript-follow-btn').getAttribute('aria-pressed'),'false');
      await page.waitForTimeout(2050);assert.equal(await page.locator('.transcript-follow-btn').getAttribute('aria-pressed'),'true');assert.ok(await aligned());
      // Pause during countdown; no timer nor later audio timeupdate may pull back.
      await browse();await page.waitForTimeout(500);await page.locator('audio').evaluate(el=>el.pause());
      const pausedTop=await list.evaluate(el=>el.scrollTop);await page.waitForTimeout(3400);
      await page.locator('audio').evaluate((el,ms)=>{el.currentTime=ms/1000;el.dispatchEvent(new Event('timeupdate'));},middle.start_ms+1500);
      await page.waitForTimeout(400);assert.equal(await list.evaluate(el=>el.scrollTop),pausedTop);
      checks.push(`${viewport.width}: wheel inactivity resumes smoothly after 3s; new interaction resets countdown; pause cancels timer and preserves scroll through timeupdate`);

      // Word clicks seek and start native playback; synthetic touch scrolls block compatibility clicks.
      await list.evaluate(el=>el.scrollTop=0);
      const row=page.locator('.transcript-sentence').nth(1);
      await row.locator('.word-token').first().click();
      assert.ok(Math.abs(await page.locator('audio').evaluate(el=>el.currentTime*1000)-unit.transcript[1].start_ms)<800);
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),false);
      await page.locator('audio').evaluate(el=>el.pause());
      const gesture=await row.evaluate(async el=>{
        const target=el.querySelector('.word-token'),a=new Touch({identifier:7,target,clientX:100,clientY:200}),b=new Touch({identifier:7,target,clientX:100,clientY:240});
        target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[a],changedTouches:[a]}));
        target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,touches:[b],changedTouches:[b]}));
        target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[b]}));
        await new Promise(requestAnimationFrame);
        const scrollingBefore=el.closest('.transcript-list').classList.contains('gesture-scrolling');
        const clickCancelled=!target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
        await new Promise(requestAnimationFrame);
        return {tap:getComputedStyle(target).webkitTapHighlightColor,scrollingBefore,clickCancelled,scrolling:el.closest('.transcript-list').classList.contains('gesture-scrolling')};
      });
      assert.equal(await page.locator('audio').evaluate(el=>el.paused),true);assert.equal(gesture.tap,'rgba(0, 0, 0, 0)');assert.equal(gesture.scrollingBefore,true);assert.equal(gesture.clickCancelled,true);assert.equal(gesture.scrolling,false);
      checks.push(`${viewport.width}: word short click seeks/plays; >8px touch scroll suppresses click and native tap highlight`);

      await page.waitForTimeout(850);
      await seek(unit.audio_start_ms+500);
      const nextUnit=await call('return s.currentListeningPaper.sections[0].units[1]');
      assert.ok(nextUnit.audio_start_ms<nextUnit.questions[0].audio_start_ms);
      await seek(nextUnit.audio_start_ms+500);
      assert.equal(await call('return s.currentListeningUnitIndex'),1);
      assert.equal(await call('return s.currentListeningQuestionNumber'),nextUnit.questions[0].number);
      await page.locator('.transcript-toggle-btn').click();
      const beforeRequests=requests;
      await call('s.showTranslation=true');
      await page.waitForFunction(()=>[...document.querySelectorAll('.option-translation')].filter(e=>e.closest('.option-row')).length===4&&[...document.querySelectorAll('.option-row .option-translation')].every(e=>e.textContent.includes('测试中文')));
      assert.equal(await page.locator('.stem-translation').count(),0,'Hidden questions must never leak their translations');
      const stemToggle=page.getByRole('navigation',{name:'本单元题号',exact:true}).getByRole('button',{name:'题目',exact:true});
      await stemToggle.click();await page.locator('.q-stem-hint').waitFor();
      assert.equal(await page.locator('.stem-translation').count(),nextUnit.questions[0].audio_stem?1:0);
      await stemToggle.click();await page.locator('.q-stem-hint').waitFor({state:'detached'});
      const translatedRequests=requests;assert.ok(translatedRequests>beforeRequests);
      await call('s.showTranslation=false');await call('s.showTranslation=true');await page.waitForTimeout(100);
      assert.equal(requests,translatedRequests);
      await call("s.exitWorkspace();s.showTranslation=false;await s.startListening(false,0,1,'cet6_2023-12_01');s.showTranslation=true");
      await page.waitForFunction(()=>[...document.querySelectorAll('.option-row .option-translation')].length===4&&[...document.querySelectorAll('.option-row .option-translation')].every(e=>e.textContent.includes('测试中文')));
      assert.equal(requests,translatedRequests);
      assert.equal(await page.locator('.q-stem-hint').count(),0);
      checks.push(`${viewport.width}: crossing into next material selects its first question; translation shows all four options and the Chinese stem only while its question is open; repeat and remount use cache`);
      await page.screenshot({path:path.join(root,`verification/interaction-eight-${viewport.width}.png`),fullPage:true});
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,fixtures:'seekable native PCM audio and delayed deterministic AI responses'};
    fs.writeFileSync(path.join(root,'verification/interaction-eight-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  } catch(error) {
    if(activePage)await activePage.screenshot({path:path.join(root,'verification/interaction-eight-failure.png'),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,'verification/interaction-eight-acceptance.json'),JSON.stringify({passed:false,checks,errors,failure:String(error)},null,2)+'\n');console.error(error);process.exitCode=1;
  } finally {await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
