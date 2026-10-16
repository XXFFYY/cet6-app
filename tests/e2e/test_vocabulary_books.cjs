// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_vocabulary_books.cjs
// TEST_URL=http://82.157.95.75:8080/files/cet6-app.html verifies the published preview.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {buildSync}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..'),html=fs.readFileSync(path.join(root,'dist/index.html'));
const fixture=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as books from './src/services/vocabularyBooks';import * as storage from './src/services/storage';window.booksFixture={...books,...storage};"},bundle:true,write:false,format:'iife',platform:'browser'}).outputFiles[0].text;
const store=name=>`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;
const metrics=[],errors=[];
const audio=Buffer.alloc(44+8000,128);audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(8000,24);audio.writeUInt32LE(8000,28);audio.writeUInt16LE(1,32);audio.writeUInt16LE(8,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
(async()=>{
let server,browser,page;
try{
  if(!process.env.TEST_URL){
    server=http.createServer((request,response)=>{
      const url=new URL(request.url,'http://localhost'),file=path.resolve(root,'dist','.'+url.pathname);
      if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end()}
      if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile()){
        response.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(file).pipe(response)
      }
      response.setHeader('Content-Type','text/html;charset=utf-8');response.end(html)
    });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  }
  const url=process.env.TEST_URL||`http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  for(const viewport of [{width:390,height:844},{width:1280,height:800}]){
    const context=await browser.newContext({viewport,isMobile:viewport.width<600,hasTouch:viewport.width<600});
    page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
    await require('../helpers/confusing_words_fixture.cjs').mockConfusingWords(page.context());
    const audioRequests=[];
    await page.route('**/api/audio-proxy?**',route=>{audioRequests.push(new URL(route.request().url()).searchParams.get('url'));return route.fulfill({contentType:'audio/wav',body:audio})});
    await page.route('https://dict.youdao.com/dictvoice**',route=>{audioRequests.push(route.request().url());return route.fulfill({contentType:'audio/wav',body:audio})});
    await page.route('https://*.baydn.com/**',route=>route.fulfill({contentType:'audio/wav',body:audio}));
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});assert.equal(response.status(),200);assert.ok((await response.body()).equals(html),'Published HTML must match the tested build');
    await page.locator('#splash-screen').waitFor({state:'detached'});
    const enter=async()=>{
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();
      await page.waitForFunction(`${store('shanbay')}.book && !${store('shanbay')}.loading`);
      await page.waitForFunction(()=>document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready==='true');
    };
    await enter();await page.addScriptTag({content:fixture});
    const call=(name,body)=>page.evaluate(`(async()=>{const s=${store(name)};${body}})()`);
    const selector=page.getByTestId('book-selector'),card=page.getByTestId('core-action-card'),study=page.getByTestId('study-dialog'),scroll=page.getByTestId('vocabulary-scroller');
    const open=async()=>{await card.getByRole('button',{name:'更换词书',exact:true}).click();await selector.waitFor();await selector.locator('[data-book-id="dxyqi"]').waitFor()};
    const select=async(id)=>{
      await open();await selector.locator(`[data-book-id="${id}"] .select-book`).click();await selector.waitFor({state:'detached'});
      assert.equal(await call('shanbay','return s.activeBookId'),id);assert.equal(await call('shanbay','return s.book.book_id'),id);assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
    };
    const snapshot=()=>call('shanbay','return JSON.parse(JSON.stringify({bookId:s.activeBookId,progress:s.progress,daily:s.daily,session:s.session,suspended:s.suspendedSession}))');
    const completeFirst=async()=>{
      await card.locator('.book-start').click();await study.waitFor();
      const id=await call('shanbay','return s.currentWord.vocabulary_id');
      await study.getByRole('button',{name:'认识',exact:true}).click();await study.getByTestId('study-primary-action').click();
      await page.keyboard.press('Escape');await study.waitFor({state:'detached'});return id
    };
    assert.equal(await call('shanbay','return s.stats.started'),464);
    await card.locator('.book-start').click();await study.waitFor();await page.keyboard.press('Escape');await study.waitFor({state:'detached'});
    const initial=await snapshot();assert.ok(initial.session.queueIds.length);
    await open();assert.equal(await selector.locator('[data-book-id]').count(),4);assert.equal(await selector.locator('[aria-current="true"]').count(),1);
    assert.match(await selector.locator('[data-book-id="dxyqi"]').innerText(),/464/);
    await page.keyboard.press('Escape');await selector.waitFor({state:'detached'});assert.equal(await card.getByRole('button',{name:'更换词书',exact:true}).evaluate(el=>el===document.activeElement),true);
    await open();await page.locator('.book-selector-overlay').click({position:{x:1,y:1}});await selector.waitFor({state:'detached'});

    const builtins=[['cet6_lianlian',6731],['cet6_xdf_luanxu',4264],['cet6_shanguo',5422]];
    let learnedId,lianlian;
    for(const [id,count]of builtins){
      await select(id);assert.equal(await call('shanbay','return s.stats.total'),count);assert.equal(await call('shanbay','return s.stats.started'),0);assert.equal(await call('shanbay','return s.session'),null);
      assert.ok(!(await card.locator('.book-subtitle').innerText()).includes('例句'));
      if(id==='cet6_lianlian'){
        learnedId=await completeFirst();assert.equal(await call('shanbay','return s.stats.started'),1);assert.equal(await call('shanbay','return s.todayDaily.newLearnedIds.length'),1);lianlian=await snapshot();
      }
    }
    assert.ok(audioRequests.some(url=>url.includes('dict.youdao.com/dictvoice')),'New books play Youdao recordings');
    await select('dxyqi');assert.deepEqual(await snapshot(),initial,'Default progress, daily checklist and unfinished main session survive all switches');
    await select('cet6_lianlian');assert.deepEqual(await snapshot(),lianlian,'New-book progress and unfinished study groups resume separately');
    await page.reload({waitUntil:'domcontentloaded'});await page.locator('#splash-screen').waitFor({state:'detached'});await enter();await page.addScriptTag({content:fixture});
    assert.equal(await call('shanbay','return s.activeBookId'),'cet6_lianlian');assert.deepEqual(await snapshot(),lianlian);
    await page.getByRole('tab',{name:'语境生词本',exact:true}).click();assert.match(await page.locator('[data-testid="notebook-panel"] .cross-track-link').innerText(),/1\/6731/);await page.getByRole('tab',{name:'核心词书',exact:true}).click();

    await open();await selector.getByRole('button',{name:'自定义词书 / 导入',exact:true}).click();
    await selector.getByLabel('词书名称',{exact:true}).fill('粘贴词书');await selector.getByLabel('或粘贴词汇内容',{exact:true}).fill('economy\nabandon 放弃\nEconomy 节约');
    await selector.getByRole('button',{name:'导入词书',exact:true}).click();await selector.getByRole('status').filter({hasText:/已导入/}).waitFor();
    const custom=await page.evaluate(async()=> (await window.booksFixture.listCustomBooks()).find(book=>book.title==='粘贴词书'));
    assert.equal(custom.wordCount,2);
    await selector.locator(`[data-book-id="${custom.id}"] .select-book`).click();await selector.waitFor({state:'detached'});
    assert.equal(await call('shanbay','return s.activeBookId'),custom.id);assert.equal(await call('shanbay','return s.stats.started'),0);assert.equal(await call('shanbay','return s.session'),null);
    const customWord=await completeFirst();const customState=await snapshot();assert.equal(customState.daily.newLearnedIds.length,1);
    // A selection while studying is rejected, preserving the active book and current session.
    await card.locator('.book-start').click();await study.waitFor();const activeTask=await call('shanbay','return s.session.id');
    assert.equal(await call('shanbay',"return await s.switchBook('dxyqi')"),false);assert.equal(await call('shanbay','return s.session.id'),activeTask);assert.equal(await call('shanbay','return s.activeBookId'),custom.id);
    await page.keyboard.press('Escape');await study.waitFor({state:'detached'});

    await open();await selector.getByRole('button',{name:'自定义词书 / 导入',exact:true}).click();
    await selector.getByLabel('上传 TXT / CSV / JSON',{exact:true}).setInputFiles({name:'文件词书.csv',mimeType:'text/csv',buffer:Buffer.from('word,meaning\nrun,奔跑\nbook,书本')});
    await selector.getByRole('status').filter({hasText:/已读取 文件词书.csv/}).waitFor();
    assert.equal(await selector.getByLabel('词书名称',{exact:true}).inputValue(),'文件词书');await selector.getByRole('button',{name:'导入词书',exact:true}).click();
    await selector.getByRole('status').filter({hasText:/已导入「文件词书」/}).waitFor();
    const csv=await page.evaluate(async()=> (await window.booksFixture.listCustomBooks()).find(book=>book.title==='文件词书'));
    await selector.locator(`[data-book-id="${csv.id}"] .select-book`).click();await selector.waitFor({state:'detached'});
    assert.equal(await call('shanbay','return s.stats.started'),0);assert.equal(await call('shanbay','return s.todayDaily.newLearnedIds.length'),0);
    await open();await selector.getByRole('button',{name:'自定义词书 / 导入',exact:true}).click();
    assert.match(await selector.locator(`[data-book-id="${custom.id}"]`).innerText(),/已学 1 \/ 2/);
    await selector.locator(`[data-book-id="${custom.id}"] .select-book`).click();await selector.waitFor({state:'detached'});
    const resumedCustom=await snapshot();assert.deepEqual(resumedCustom.progress,customState.progress);assert.deepEqual(resumedCustom.daily,customState.daily);
    await open();await selector.getByRole('button',{name:'自定义词书 / 导入',exact:true}).click();

    // JSON file upload covers the standard senses format, including a supplied phonetic.
    await selector.getByLabel('上传 TXT / CSV / JSON',{exact:true}).setInputFiles({name:'JSON词书.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify([{word:'customword',ipa_us:'test',senses:[{pos:'n.',definition_cn:'自定义词'}]}]))});
    await selector.getByRole('status').filter({hasText:/已读取 JSON词书.json/}).waitFor();
    await selector.getByRole('button',{name:'导入词书',exact:true}).click();await selector.getByRole('status').filter({hasText:/已导入「JSON词书」/}).waitFor();
    const json=await page.evaluate(async()=> (await window.booksFixture.listCustomBooks()).find(book=>book.title==='JSON词书'));
    assert.equal(json.wordCount,1);
    await selector.getByLabel('词书名称',{exact:true}).fill('无效词书');await selector.getByLabel('或粘贴词汇内容',{exact:true}).fill('[broken');await selector.getByRole('button',{name:'导入词书',exact:true}).click();
    await selector.getByRole('alert').filter({hasText:/JSON/}).waitFor();assert.equal(await page.evaluate(async()=> (await window.booksFixture.listCustomBooks()).length),3);

    // Narrow layout, large text and keyboard traversal include the import textarea.
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:844});assert.ok(await selector.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await page.evaluate(()=>document.documentElement.style.fontSize='32px');assert.ok(await selector.evaluate(el=>el.scrollWidth<=el.clientWidth+1));await page.evaluate(()=>document.documentElement.style.fontSize='');
    }
    await page.setViewportSize(viewport);await selector.getByLabel('或粘贴词汇内容',{exact:true}).focus();await page.keyboard.press('Tab');assert.ok(await selector.evaluate(el=>el.contains(document.activeElement)));
    await page.screenshot({path:path.join(root,`verification/vocabulary-books-import-${viewport.width}.png`),fullPage:true});
    // Delete an inactive book and an active book; only their own storage is removed.
    page.once('dialog',dialog=>dialog.accept());await selector.getByRole('button',{name:'删除词书 文件词书',exact:true}).click();await selector.locator(`[data-book-id="${csv.id}"]`).waitFor({state:'detached'});
    page.once('dialog',dialog=>dialog.accept());await selector.getByRole('button',{name:'删除词书 粘贴词书',exact:true}).click();await selector.locator(`[data-book-id="${custom.id}"]`).waitFor({state:'detached'});
    assert.equal(await call('shanbay','return s.activeBookId'),'dxyqi');assert.deepEqual(await snapshot(),initial);
    const deleted=await page.evaluate(async ids=>{
      const db=await window.booksFixture.getDB(),keys=await db.getAllKeys('settings');return ids.map(id=>({id,remaining:keys.filter(key=>String(key).startsWith(`shanbay:${id}:`)||key===`custom-book:${id}`||key===`custom-book-meta:${id}`)}))
    },[custom.id,csv.id]);assert.ok(deleted.every(item=>item.remaining.length===0));
    await page.keyboard.press('Escape');await selector.waitFor({state:'detached'});await open();await page.screenshot({path:path.join(root,`verification/vocabulary-books-selector-${viewport.width}.png`),fullPage:true});await page.keyboard.press('Escape');await selector.waitFor({state:'detached'});

    // A saved custom preference whose book was removed elsewhere safely falls back on reload.
    await page.evaluate(()=>localStorage.setItem('cet6-active-book-id','custom_deleted_elsewhere'));await page.reload({waitUntil:'domcontentloaded'});await page.locator('#splash-screen').waitFor({state:'detached'});await enter();
    assert.equal(await call('shanbay','return s.activeBookId'),'dxyqi');assert.equal(await page.evaluate(()=>localStorage.getItem('cet6-active-book-id')),'dxyqi');assert.deepEqual(await snapshot(),initial);
    metrics.push({viewport,builtinCounts:builtins.map(([id,count])=>({id,count})),learnedId,customWord,isolatedProgress:true,isolatedDaily:true,unfinishedSessionRetained:true,reloadRetainsBook:true,pasteImport:true,csvUpload:true,jsonUpload:true,invalidImportAtomic:true,activeDeletionScoped:true,missingCustomFallback:true,youdaoRecording:true,responsiveWidths:[320,390,1280]});
    await context.close()
  }
  // Failures and concurrent loads are tested on a new context, without cached assets.
  const context=await browser.newContext();page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});await page.locator('#splash-screen').waitFor({state:'detached'});await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();await page.waitForFunction(`${store('shanbay')}.book&&!${store('shanbay')}.loading`);
  await page.waitForFunction(()=>document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready==='true'&&document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
  await page.route('**/data/book_cet6_shanguo_5422.json',route=>route.fulfill({status:500,body:'Temporarily unavailable'}));
  const failed=await page.evaluate(async()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay'),before=s.activeBookId;return {ok:await s.switchBook('cet6_shanguo'),before,after:s.activeBookId,error:s.error,stored:localStorage.getItem('cet6-active-book-id')}});
  assert.equal(failed.ok,false);assert.equal(failed.before,failed.after);assert.match(failed.error,/词书/);assert.notEqual(failed.stored,'cet6_shanguo');
  await page.unroute('**/data/book_cet6_shanguo_5422.json');
  await page.route('**/data/book_cet6_lianlian_6731.json',async route=>{await new Promise(resolve=>setTimeout(resolve,400));await route.continue()});
  const race=await page.evaluate(async()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');const slow=s.switchBook('cet6_lianlian'),fast=s.switchBook('cet6_xdf_luanxu');return {results:await Promise.all([slow,fast]),active:s.activeBookId,book:s.book.book_id,stored:localStorage.getItem('cet6-active-book-id')}});
  assert.deepEqual(race.results,[false,true]);assert.equal(race.active,'cet6_xdf_luanxu');assert.equal(race.book,race.active);assert.equal(race.stored,race.active);metrics.push({loadFailureRollback:failed,latestSwitchWins:race});await context.close();
  assert.deepEqual(errors,[]);
  const report={passed:true,url,sha256:crypto.createHash('sha256').update(html).digest('hex'),metrics,errors};
  fs.writeFileSync(path.join(root,process.env.TEST_URL?'verification/vocabulary-books-public-acceptance.json':'verification/vocabulary-books-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2))
}catch(error){await page?.screenshot({path:path.join(root,'verification/vocabulary-books-failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(root,'verification/vocabulary-books-acceptance.json'),JSON.stringify({passed:false,metrics,errors,error:String(error)},null,2)+'\n');console.error(error);process.exitCode=1}
finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve))}
})();
