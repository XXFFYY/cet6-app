const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {buildSync} = require('esbuild');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname,'../..');
const out = path.join(root,'verification/theme');fs.mkdirSync(out,{recursive:true});
const store = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')";
const checks = [],errors = [];
const storageFixture = buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export {getDB} from './src/services/storage'"},bundle:true,write:false,platform:'browser',format:'iife',globalName:'themeStorageFixture'}).outputFiles[0].text;
async function theme(page,expected) {
  await page.waitForFunction(t=>document.documentElement.dataset.theme===t,expected);
  assert.equal(await page.locator('html').evaluate(el=>el.style.colorScheme),expected);
}
async function ready(page,url) {
  await page.goto(url);await page.locator('#splash-screen').waitFor({state:'detached'});
  await page.getByTestId('user-auth-modal').waitFor();
  if(await page.locator('html').getAttribute('data-theme')==='dark') await audit(page,'auth-dark');
  await page.getByRole('button',{name:'关闭用户中心'}).click();
  await page.getByRole('button',{name:'暂不登录',exact:true}).click();
  await page.getByTestId('user-auth-modal').waitFor({state:'detached'});
  await page.waitForFunction(`${store}.sessionReady`);
}
async function audit(page,name) {
  const findings = await page.evaluate(()=>{
    const bad=[];
    for(const el of document.body.querySelectorAll('*')){
      const rect=el.getBoundingClientRect(),css=getComputedStyle(el);
      if(!el.checkVisibility()||rect.width<120||rect.height<45||rect.bottom<0||rect.top>innerHeight||rect.right<0||rect.left>innerWidth)continue;
      const colors=[css.backgroundColor,...(css.backgroundImage.match(/rgba?\([^)]*\)/g)||[])];
      if(colors.some(value=>{const n=value.match(/[\d.]+/g)?.map(Number);return n&&n[0]>210&&n[1]>210&&n[2]>210&&(n.length<4||n[3]>.6)}))bad.push({selector:el.tagName+'.'+(typeof el.className==='string'?el.className:''),background:css.backgroundColor,image:css.backgroundImage});
    }
    return bad;
  });
  assert.deepEqual(findings,[],`${name}: visible light surface`);
  await page.screenshot({path:path.join(out,`${name}.png`)});
  checks.push(`${name}: no large light surfaces`);
}
(async()=>{
  let server,browser,safari;
  try {
    let url=process.env.TEST_URL;
    if(!url){
      server=http.createServer((req,res)=>{
        const name=new URL(req.url,'http://localhost').pathname;
        const asset=path.resolve(root,'dist','.'+name);
        if(asset.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(asset)&&fs.statSync(asset).isFile()){
          res.setHeader('Content-Type',name.endsWith('.json')?'application/json':name.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(asset).pipe(res);
        }
        if(name.startsWith('/audio/')){res.writeHead(204);return res.end()}
        res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(root,'dist/index.html')));
      });
      await new Promise(r=>server.listen(0,'127.0.0.1',r));url=`http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
    }
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1280,height:900},colorScheme:'dark',reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
    await ready(page,url);await theme(page,'dark');await audit(page,'home-dark');
    const nav=page.getByRole('navigation',{name:'底部主导航'});
    await nav.getByRole('button',{name:'阅读',exact:false}).click();await page.locator('.reading-home').waitFor();await audit(page,'reading-home-dark');
    await page.locator('.reading-home .task-primary').click();await page.locator('.reading-pane').waitFor();await audit(page,'reading-workspace-dark');
    // Exercise both other reading workspaces and the global context ribbon.
    await page.evaluate(`(async()=>{const s=${store};s.startReading('sectionA')})()`);await page.locator('.banked-cloze-workspace').waitFor();await audit(page,'reading-cloze-dark');
    await page.evaluate(`(async()=>{const s=${store};s.startReading('sectionB')})()`);await page.locator('.long-reading-workspace').waitFor();await audit(page,'reading-long-dark');
    await page.evaluate(`${store}.switchTab('listening')`);await page.locator('.listening-home').waitFor();await audit(page,'listening-home-dark');
    await page.locator('.listening-home .task-primary').click();await page.locator('.listening-workbench').waitFor();await audit(page,'listening-workspace-dark');
    await page.locator('.transcript-toggle-btn').click();await page.getByRole('region',{name:'听力原文逐句精听'}).waitFor();await audit(page,'listening-transcript-dark');
    await page.evaluate(`${store}.switchTab('vocabulary')`);await page.locator('.vocabulary-hub').waitFor();await audit(page,'vocabulary-dark');
    await page.evaluate(`${store}.switchTab('profile')`);await page.getByTestId('profile-view').waitFor();await audit(page,'profile-dark');
    await page.getByRole('radio',{name:'浅色',exact:true}).check();await theme(page,'light');
    assert.equal(await page.locator('.profile-card').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
    await page.getByTestId('user-center').click();await page.getByTestId('user-auth-modal').waitFor();
    assert.equal(await page.locator('.auth-sheet').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(250, 249, 245)');
    await page.getByRole('button',{name:'关闭用户中心'}).click();await page.getByRole('button',{name:'暂不登录',exact:true}).click();
    await page.getByRole('radio',{name:'深色',exact:true}).check();await theme(page,'dark');
    await page.waitForFunction(async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('cet6_master_db_guest',2);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});try{return await new Promise(r=>{const q=db.transaction('settings').objectStore('settings').get('app:theme-preference');q.onsuccess=()=>r(q.result==='dark')})}finally{db.close()}});
    await page.emulateMedia({colorScheme:'light'});await theme(page,'dark');
    await page.reload();await page.locator('#splash-screen').waitFor({state:'detached'});await theme(page,'dark');
    if(await page.getByTestId('user-auth-modal').count()){await page.getByRole('button',{name:'关闭用户中心'}).click();await page.getByRole('button',{name:'暂不登录',exact:true}).click()}
    await page.getByRole('navigation',{name:'底部主导航'}).getByRole('button',{name:'我的'}).click();
    await page.getByRole('radio',{name:'跟随系统',exact:true}).check();await theme(page,'light');await page.emulateMedia({colorScheme:'dark'});await theme(page,'dark');
    const sibling=await context.newPage();await ready(sibling,url);await theme(sibling,'dark');
    await page.getByRole('radio',{name:'浅色',exact:true}).check();await theme(sibling,'light');await sibling.close();
    await page.addScriptTag({content:storageFixture});
    await page.evaluate(async()=>{await (await window.themeStorageFixture.getDB()).put('settings','dark','app:theme-preference')});
    await theme(page,'dark');assert.equal(await page.evaluate(()=>localStorage.getItem('cet6_theme_preference')),'dark');
    checks.push('Committed IndexedDB setting change updates reactive UI, DOM and the fast localStorage cache');
    checks.push('Manual light on a dark OS includes auth; dual persistence, reload, live system changes and cross-tab changes');
    await page.setViewportSize({width:320,height:740});await page.getByRole('radio',{name:'深色',exact:true}).check();await audit(page,'profile-mobile-dark');
    assert.ok(await page.getByTestId('profile-view').evaluate(el=>el.scrollWidth<=el.clientWidth));
    // Assert the actual head/splash with the Vue module blocked, so app initialization cannot mask a flash.
    const html=process.env.TEST_URL?await (await page.request.get(url)).text():fs.readFileSync(path.join(root,'dist/index.html'),'utf8');
    const shell=html.replace(/<script\b[^>]*type="module"[^>]*>[\s\S]*?<\/script>/g,'');
    const boot=await context.newPage();await boot.route('**/theme-initial-paint',r=>r.fulfill({contentType:'text/html',body:shell}));
    await boot.goto(new URL('/theme-initial-paint',url).href);await theme(boot,'dark');
    assert.equal(await boot.locator('#splash-screen').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(24, 23, 21)');await boot.close();
    checks.push('Before Vue mounts, dark root and splash have the correct computed background');
    safari=await webkit.launch({headless:true});const mobile=await safari.newPage({viewport:{width:390,height:844},colorScheme:'dark',reducedMotion:'reduce',serviceWorkers:'block'});mobile.on('pageerror',e=>errors.push(e.message));
    await ready(mobile,url);await theme(mobile,'dark');await audit(mobile,'webkit-home-dark');
    await mobile.getByRole('navigation',{name:'底部主导航'}).getByRole('button',{name:'我的'}).click();await mobile.getByRole('radio',{name:'浅色',exact:true}).check();await theme(mobile,'light');
    checks.push('WebKit mobile follows system dark and honors explicit light');
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,process.env.TEST_URL?'published.json':'result.json'),JSON.stringify({url,checks,pageErrors:errors},null,2)+'\n');
    console.log(JSON.stringify({url,checks,pageErrors:errors},null,2));
  }finally{await safari?.close();await browser?.close();if(server)await new Promise(r=>server.close(r))}
})().catch(error=>{console.error(error);process.exitCode=1});
