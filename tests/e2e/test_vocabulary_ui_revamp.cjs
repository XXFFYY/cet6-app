const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {buildSync} = require('esbuild');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const folder = path.join(root, 'verification/cet6-vocab-ui-revamp-20261016');
const fixture = buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as storage from './src/services/storage';window.revampFixture=storage;"},bundle:true,write:false,platform:'browser',format:'iife'}).outputFiles[0].text;

(async () => {
  let server, browser;
  const checks = [], errors = [];
  try {
    fs.mkdirSync(folder, {recursive:true});
    server=http.createServer((req,res)=>{
      const file=path.resolve(root,'dist','.'+new URL(req.url,'http://localhost').pathname);
      if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile())return fs.createReadStream(file).pipe(res);
      res.setHeader('Content-Type','text/html;charset=utf-8');res.end(fs.readFileSync(path.join(root,'dist/index.html')));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    for(const width of [320,390,1280]){
      const context=await browser.newContext({viewport:{width,height:844}});
      await require('../helpers/confusing_words_fixture.cjs').mockConfusingWords(context);
      const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.locator('#splash-screen').waitFor({state:'detached'});
      await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();
      await page.waitForFunction(()=>{
        const core=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
        return core.book&&!core.loading&&document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready==='true'&&document.querySelector('.workspace-layout').dataset.transitionLocked==='false';
      });
      await page.addScriptTag({content:fixture});
      const hub=page.getByTestId('vocabulary-hub'),scroller=page.getByTestId('vocabulary-scroller');
      assert.equal(await hub.getByTestId('vocabulary-list').count(),0);
      assert.match(await page.getByTestId('book-completion-estimate').textContent(),/约 \d+ 天.*完成/);
      assert.equal(await page.getByTestId('book-completion-estimate').evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('[data-testid="vocabulary-scroller"]').getBoundingClientRect().bottom),true,'Completion is visible without opening or scrolling at each tested width');
      assert.doesNotMatch(await hub.textContent(),/本机|当前到期可复习|复习优先，再学高频新词/);
      const noOverflow=async()=>assert.equal(await scroller.evaluate(el=>el.scrollWidth>el.clientWidth),false);
      await noOverflow();
      await page.screenshot({path:path.join(folder,`core-overview-${width}.png`)});
      await page.getByTestId('batch-setting-trigger').click();
      await page.getByTestId('batch-setting-panel').getByRole('radio',{name:'新学与复习 1:2',exact:true}).click();
      assert.equal(await page.getByTestId('batch-setting-trigger').getAttribute('aria-expanded'),'true');
      await page.keyboard.press('Escape');
      await page.getByTestId('view-core-words').click();
      await scroller.evaluate(el=>{el.scrollTop=250;});
      await page.locator('.word-filters button').filter({hasText:'未学'}).evaluate(el=>el.click());
      assert.equal(await scroller.evaluate(el=>el.scrollTop),250);
      const snapshot=()=>page.evaluate(async()=>{
        const db=await window.revampFixture.getDB();return JSON.stringify((await db.getAllKeys('settings')).map((key,index)=>[key,index]).filter(([key])=>String(key).startsWith('shanbay:')))+'\n'+JSON.stringify(await db.getAll('settings'));
      });
      const before=await snapshot();
      await hub.getByTestId('vocabulary-list').locator('[data-word-id]').nth(2).click();
      const detail=page.getByTestId('vocabulary-word-detail');await detail.waitFor();
      assert.equal(await page.getByTestId('study-dialog').count(),0);
      assert.equal(await detail.getByRole('button',{name:/下一|认识|加入|收藏/}).count(),0);
      assert.equal(await snapshot(),before);
      await page.screenshot({path:path.join(folder,`word-detail-${width}.png`)});
      await page.keyboard.press('Escape');
      await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
      await page.getByTestId('core-action-card').locator('.book-start').click();
      const study=page.getByTestId('study-dialog');await study.waitFor();
      assert.deepEqual(await study.locator('.shanbay-rating-buttons .study-button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().height)),[56,56]);
      await page.keyboard.press('Escape');await study.waitFor({state:'detached'});
      await page.evaluate(async()=>{const f=window.revampFixture;await f.saveWordToNotebook({word:'flattering',sense_zh:'奉承',sentence_context:'A flattering remark.'});await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').refresh();});
      await page.getByRole('tab',{name:'语境生词本',exact:true}).click();
      assert.equal(await hub.getByTestId('vocabulary-list').count(),0);
      assert.equal(await hub.locator('select').count(),0);
      await page.getByTestId('notebook-batch-trigger').click();
      await page.getByTestId('notebook-batch-panel').getByRole('option',{name:'5 词',exact:true}).click();
      await noOverflow();
      await page.screenshot({path:path.join(folder,`notebook-overview-${width}.png`)});
      await page.getByTestId('view-notebook-words').click();
      await hub.locator('[data-word-id="flattering"]').waitFor();
      await noOverflow();
      await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
      checks.push(`${width}px: clean overviews, visible completion, open ratio switch, list/filter navigation, read-only progress isolation, custom notebook batch and 56px ratings`);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={passed:true,checks,errors};fs.writeFileSync(path.join(folder,'browser-checks.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  } finally {await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})().catch(error=>{console.error(error);process.exitCode=1;});
