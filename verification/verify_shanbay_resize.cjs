// Real UI, Pinia and IndexedDB acceptance against the built single-file application.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dist/index.html'));
const expression = name => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;
const fixture = buildSync({ stdin: { resolveDir: root, loader: 'ts', contents: "import * as api from './src/services/storage';window.resizeFixture=api;" }, bundle: true, write: false, format: 'iife', platform: 'browser' }).outputFiles[0].text;
const errors = [], metrics = [];

(async () => {
  let browser, server, page;
  try {
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const file = path.resolve(root, 'dist', '.' + url.pathname.replace(/^\/files(?=\/)/, ''));
      if (file.startsWith(path.join(root, 'dist') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : file.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
        return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html;charset=utf-8'); res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const context = await browser.newContext({ viewport, timezoneId: 'Asia/Shanghai', isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
      page = await context.newPage(); page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      const call = (name, body) => page.evaluate(`(async()=>{const s=${expression(name)};${body}})()`);
      const state = () => call('shanbay', 'return JSON.parse(JSON.stringify({session:s.session,progress:s.progress,daily:s.todayDaily}));');
      const readSession = () => page.evaluate(async () => { const saved = await (await window.resizeFixture.getDB()).get('settings', 'shanbay:dxyqi:session'); return saved ? JSON.parse(JSON.stringify(saved)) : saved; });
      const ready = async target => {
        await target.locator('#splash-screen').waitFor({ state: 'detached' });
        await target.waitForFunction(`${expression('paper')}.sessionReady`);
        await target.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
        await target.waitForFunction(`${expression('shanbay')}.book && !${expression('shanbay')}.loading`);
      };
      await page.goto(`http://127.0.0.1:${server.address().port}/files/cet6-app.html`); await ready(page);
      await page.addScriptTag({ content: fixture });
      const card = page.getByTestId('core-action-card'), select = card.getByLabel('词书每组词数');
      const dialog = page.getByTestId('study-dialog');
      const chooseSize=async size=>{await select.click();await page.getByRole('dialog',{name:'学习批次设置',exact:true}).getByRole('option',{name:new RegExp(`^${size} 词`)}).click();};
      const popover=page.getByRole('dialog',{name:'学习批次设置',exact:true});
      const waitRatio=async ratio=>page.waitForFunction(({expression,ratio})=>eval(expression).studyRatio===ratio&&!eval(expression).saving,{expression:expression('shanbay'),ratio});
      const chooseRatio=async ratio=>{await popover.getByRole('radio',{name:new RegExp(` ${ratio.replace(':','\\:')}`)}).click();await waitRatio(ratio);await popover.waitFor({state:'detached'});assert.equal(await select.evaluate(el=>el===document.activeElement),true);await select.click();await popover.waitFor();};
      assert.equal(await page.evaluate(()=>localStorage.getItem('cet6-shanbay-study-ratio')),'1:3');assert.equal(await card.locator('select').count(),0);assert.ok((await select.innerText()).includes('新学 20 词 · 1:3'));
      await select.click();await popover.waitFor();
      assert.equal(await popover.getByRole('radio',{name:/1:3 推荐/}).getAttribute('aria-checked'),'true');
      for(const [size,review,newWords] of [[10,30,10],[15,45,15],[20,60,20],[30,90,30],[40,120,40]])assert.ok((await popover.getByRole('option',{name:new RegExp(`^${size} 词`)}).innerText()).includes(`新 ${newWords} · 复 ${review}`));
      assert.equal(await popover.locator('header,h3,.panel-close,.panel-note').count(),0);assert.ok(Math.abs((await select.boundingBox()).height-40)<1);const geometry=await popover.boundingBox();assert.ok(geometry.width>=240&&geometry.width<=260&&geometry.height>=200&&geometry.height<=230,JSON.stringify(geometry));assert.ok(geometry.x>=0&&geometry.y>=0&&geometry.x+geometry.width<=viewport.width+1&&geometry.y+geometry.height<=viewport.height+1);
      assert.equal(await popover.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(250, 249, 245)');
      assert.ok(await popover.locator('button').evaluateAll(nodes=>nodes.every(el=>el.getBoundingClientRect().height>=(el.getAttribute('role')==='radio'?28:34))));
      await page.screenshot({path:path.join(root,`verification/shanbay-batch-popover-${viewport.width}.png`),fullPage:true});
      const responsive=[];
      for(const size of [{width:320,height:568},{width:390,height:844},{width:1280,height:800}])for(const scale of ['16px','32px']){
        await page.setViewportSize(size);await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale);await page.waitForTimeout(100);
        const bounds=await popover.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=size.width+1&&bounds.y+bounds.height<=size.height+1,JSON.stringify({size,scale,bounds}));
        assert.ok(await popover.evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert.ok(await popover.locator('button').evaluateAll(nodes=>nodes.every(el=>el.getBoundingClientRect().height>=(el.getAttribute('role')==='radio'?28:34))));
        responsive.push({viewport:size,textScale:scale==='32px'?200:100,withinViewport:true});
      }
      await page.evaluate(()=>document.documentElement.style.fontSize='');await page.setViewportSize(viewport);await page.waitForTimeout(100);
      await chooseRatio('1:2');assert.ok((await popover.getByRole('option',{name:/^40 词/}).innerText()).includes('新 40 · 复 80'));
      assert.equal(await page.evaluate(()=>localStorage.getItem('cet6-shanbay-study-ratio')),'1:2');
      await page.keyboard.press('Escape');await popover.waitFor({state:'detached'});assert.equal(await select.evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press('Enter');await popover.waitFor();await page.keyboard.press('ArrowLeft');await waitRatio('1:4');
      assert.ok((await popover.getByRole('option',{name:/^40 词/}).innerText()).includes('新 40 · 复 160'));
      await card.getByRole('heading',{name:'六级真题核心词汇书',exact:true}).click();await popover.waitFor({state:'detached'});
      await select.click();await chooseRatio('1:3');await page.keyboard.press('Escape');await popover.waitFor({state:'detached'});
      await chooseSize('30'); assert.equal(await call('shanbay', 'return s.session'), null);
      await card.locator('.book-start').click(); await dialog.waitFor();
      const initial = await state(); assert.equal(initial.session.wordIds.length, 120);
      assert.equal(Object.values(initial.session.wordKinds).filter(kind=>kind==='review').length,90);assert.equal(Object.values(initial.session.wordKinds).filter(kind=>kind==='new').length,30);
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
      await chooseSize('40');
      await page.waitForFunction(`${expression('shanbay')}.session.wordIds.length===160 && !${expression('shanbay')}.saving`);
      const expanded = await state();
      assert.equal(expanded.session.queueIds.length, 160);
      assert.equal(new Set(expanded.session.wordIds).size, 160);
      assert.deepEqual(expanded.session.wordIds.slice(0, 120), initial.session.wordIds);
      assert.equal(expanded.session.id, initial.session.id);
      assert.deepEqual(expanded.progress, initial.progress); assert.deepEqual(expanded.daily, initial.daily);
      assert.equal(Object.values(expanded.session.wordKinds).filter(kind=>kind==='review').length,120);assert.equal(Object.values(expanded.session.wordKinds).filter(kind=>kind==='new').length,40);
      assert.deepEqual(await readSession(), expanded.session);
      assert.ok((await card.innerText()).includes('本组已完成 0 / 160 词'));
      assert.ok(!(await card.innerText()).includes('批次设置用于下一组'));
      assert.ok((await card.locator('.book-batch').innerText()).startsWith('新学'));
      await page.screenshot({ path: path.join(root, `verification/shanbay-resize-card-${viewport.width}.png`), fullPage: true });

      // Simulate the previous total-count model: preference 40, saved group only 40.
      await page.evaluate(async()=>{const db=await window.resizeFixture.getDB(),saved=await db.get('settings','shanbay:dxyqi:session'),ids=saved.wordIds.slice(0,40);await db.put('settings',{...saved,wordIds:ids,queueIds:ids,wordKinds:Object.fromEntries(ids.map(id=>[id,saved.wordKinds[id]])),newWordBase:undefined,batchSemantics:undefined},'shanbay:dxyqi:session');});
      assert.equal((await readSession()).wordIds.length,40);assert.equal(await call('vocabularyHub','return s.state.core.batchSize'),40);
      await page.reload(); await ready(page); await page.addScriptTag({ content: fixture });
      await page.waitForFunction(`${expression('shanbay')}.session.wordIds.length===160 && !${expression('shanbay')}.saving`);
      const recovered = await state();
      assert.ok((await select.innerText()).includes('新学 40 词')); assert.deepEqual([...recovered.session.wordIds].sort(),[...expanded.session.wordIds].sort());
      assert.deepEqual(recovered.session.queueIds, expanded.session.queueIds); assert.equal(recovered.session.id, expanded.session.id);
      assert.deepEqual(await readSession(), recovered.session); assert.deepEqual(recovered.progress, expanded.progress);
      await card.locator('.book-start').click(); await dialog.waitFor();
      assert.equal(await dialog.getByRole('progressbar', { name: '本组已完成词数', exact: true }).getAttribute('aria-valuemax'), '160');
      const failedId = await call('shanbay', 'return s.currentWord.vocabulary_id');
      await dialog.getByRole('button', { name: '不认识', exact: true }).click();
      await dialog.locator('.shanbay-meanings').waitFor(); await dialog.locator('.shanbay-next-button').click();
      await page.waitForFunction(`${expression('shanbay')}.session.repeatedIds.length===1 && !${expression('shanbay')}.saving`);
      await dialog.getByRole('button', { name: '认识', exact: true }).click();
      await dialog.locator('.shanbay-meanings').waitFor(); await dialog.locator('.shanbay-next-button').click();
      await page.waitForFunction(`${expression('shanbay')}.session.completedIds.length===1 && !${expression('shanbay')}.saving`);
      const learned = await state(), activeId = learned.session.queueIds[0];
      // While the sheet is open its progress responds immediately without rebuilding the active card.
      assert.equal((await call('shanbay', 'return s.resizeSession(30);')).ok, true);
      assert.equal(await dialog.getByRole('progressbar', { name: '本组已完成词数', exact: true }).getAttribute('aria-valuemax'), '120');
      assert.equal(await call('shanbay', 'return s.currentWord.vocabulary_id'), activeId);
      assert.equal((await call('shanbay', 'return s.resizeSession(40);')).ok, true);
      const regrown = await state(); assert.deepEqual(regrown.progress, learned.progress); assert.deepEqual(regrown.daily, learned.daily);
      assert.deepEqual(regrown.session.firstRounds, learned.session.firstRounds);
      assert.deepEqual(regrown.session.completedAtById, learned.session.completedAtById);
      await page.screenshot({ path: path.join(root, `verification/shanbay-resize-study-${viewport.width}.png`), fullPage: true });
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
      await select.click();await chooseRatio('1:4');
      const ratioChanged=await state();assert.equal(ratioChanged.session.wordIds.length,200);assert.equal(ratioChanged.session.newWordBase,40);assert.equal(Object.values(ratioChanged.session.wordKinds).filter(kind=>kind==='review').length,160);assert.equal(Object.values(ratioChanged.session.wordKinds).filter(kind=>kind==='new').length,40);
      assert.equal(ratioChanged.session.queueIds[0],activeId);assert.ok(ratioChanged.session.queueIds.includes(failedId));assert.deepEqual(ratioChanged.session.firstRounds,learned.session.firstRounds);assert.deepEqual(ratioChanged.progress,learned.progress);assert.deepEqual(ratioChanged.daily,learned.daily);
      await page.reload();await ready(page);await page.addScriptTag({content:fixture});await page.waitForFunction(`${expression('shanbay')}.studyRatio==='1:4'&&!${expression('shanbay')}.saving`);
      assert.equal(await call('vocabularyHub','return s.studyRatio'),'1:4');assert.deepEqual((await state()).session,ratioChanged.session);
      await select.click();await chooseRatio('1:3');await page.keyboard.press('Escape');await popover.waitFor({state:'detached'});
      await chooseSize('10'); await page.waitForFunction(`${expression('shanbay')}.session.wordIds.length===40 && !${expression('shanbay')}.saving`);
      const reduced = await state(); assert.equal(reduced.session.queueIds.length, 39);
      assert.equal(reduced.session.queueIds[0], activeId); assert.ok(reduced.session.queueIds.includes(failedId));
      assert.deepEqual(reduced.session.completedIds, learned.session.completedIds);
      assert.deepEqual(reduced.session.firstRounds, learned.session.firstRounds);
      assert.deepEqual(reduced.progress, learned.progress); assert.deepEqual(reduced.daily, learned.daily);

      // A failed transaction must retain the group and roll the visible preference back.
      await page.evaluate(() => {
        window.originalResizePut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          if (window.failResize && String(key) === 'shanbay:dxyqi:session') throw new DOMException('Injected resize failure', 'QuotaExceededError');
          return window.originalResizePut.call(this, value, key);
        }; window.failResize = true;
      });
      await select.click();await popover.getByRole('radio',{name:/1:2/}).click();await page.waitForFunction(`${expression('shanbay')}.error && !${expression('shanbay')}.saving`);
      assert.equal(await call('shanbay','return s.studyRatio'),'1:3');assert.equal(await page.evaluate(()=>localStorage.getItem('cet6-shanbay-study-ratio')),'1:3');assert.deepEqual(await state(),reduced);assert.deepEqual(await readSession(),reduced.session);
      await page.keyboard.press('Escape');await popover.waitFor({state:'detached'});
      await chooseSize('20'); await card.locator('.study-error').waitFor();
      assert.ok((await select.innerText()).includes('新学 10 词')); assert.deepEqual(await state(), reduced); assert.deepEqual(await readSession(), reduced.session);
      await page.evaluate(() => { window.failResize = false; IDBObjectStore.prototype.put = window.originalResizePut; });
      await chooseSize('20'); await page.waitForFunction(`${expression('shanbay')}.session.wordIds.length===80 && !${expression('shanbay')}.saving`);

      // A second tab's newer revision must not be overwritten by the stale first tab.
      const peer = await context.newPage(); await peer.goto(page.url()); await ready(peer);
      assert.equal((await peer.evaluate(`(${expression('shanbay')}).resizeSession(30)`)).ok, true);
      await chooseSize('40'); await card.locator('.study-error').waitFor();
      assert.ok((await card.locator('.study-error').innerText()).includes('其他页面更新'));
      assert.ok((await select.innerText()).includes('新学 20 词')); assert.equal((await readSession()).wordIds.length, 120);
      await peer.close(); await call('shanbay', 'await s.hydrate();');
      await chooseSize('40'); await page.waitForFunction(`${expression('shanbay')}.session.wordIds.length===160 && !${expression('shanbay')}.saving`);
      assert.deepEqual((await state()).progress, learned.progress);

      // The notebook accepts and retains its newly supported 40-word setting as well.
      await page.evaluate(async () => {
        const db = await window.resizeFixture.getDB(), tx = db.transaction('vocabulary', 'readwrite');
        for (let i = 0; i < 41; i++) await tx.store.put({ word: `resize-notebook-${i}`, lemma: `resize-notebook-${i}`, sense_zh: '复习词数验收', sentence_context: '', added_at: 1, next_review_at: 1, stage: 0, review_count: 0, lapse_count: 0 });
        await tx.done;
      });
      await call('vocabularyNotebook', 'await s.refresh();');
      await page.getByRole('tab', { name: '语境生词本', exact: true }).click();
      await page.getByLabel('每组复习词数').selectOption('40');
      await page.locator('.start-review-button').click();
      const review = page.getByRole('dialog', { name: '让原句唤醒记忆', exact: true }); await review.waitFor();
      assert.equal(await review.getByRole('progressbar', { name: '本组掌握进度', exact: true }).getAttribute('aria-valuemax'), '40');
      await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      await page.reload(); await ready(page);
      assert.equal(await call('vocabularyHub', 'return s.state.notebook.batchSize'), 40);
      assert.equal((await state()).session.wordIds.length,160);assert.equal((await state()).session.queueIds.length,159);
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      metrics.push({ viewport, responsive, popoverGeometry:geometry, defaultRatio:'1:3', ratios:['1:2','1:3','1:4'], default40Split:{review:120,newWords:40,total:160}, ratioPersistence:true, sameSizeRebalance:true, outsideAndEscClose:true, keyboardNavigation:true, expansion:'base 30 → 40; total 120 → 160',expansionQueue:160,shrunk:40, completedPreserved: 1, repeatedPreserved: 1, persistence: true, legacyPreferenceRecovery: true, liveSheetProgress: true, failedWriteRollback: true, crossTabStaleGuard: true, notebookBatch: 40 });
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, sha256: crypto.createHash('sha256').update(html).digest('hex'), metrics, errors };
    fs.writeFileSync(path.join(root, 'verification/shanbay-resize-acceptance.json'), JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(path.join(root, 'verification/shanbay-ratio-acceptance.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await page?.screenshot({ path: path.join(root, 'verification/shanbay-resize-failure.png'), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(root, 'verification/shanbay-resize-acceptance.json'), JSON.stringify({ passed: false, metrics, errors, error: String(error) }, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); }
})();
