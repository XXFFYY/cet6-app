const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {buildSync} = require('esbuild');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname, '../..');
const url = process.env.TEST_URL || 'http://127.0.0.1:4173';
const out = path.join(root, 'verification/profile-auth'); fs.mkdirSync(out, {recursive:true});
const fixture = buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export {getDB} from './src/services/storage'"},bundle:true,write:false,platform:'browser',format:'iife',globalName:'profileFixture'}).outputFiles[0].text;
const user = {id:'profile-browser-fixture',email:'learner@example.com',created_at:1700000000};
async function ready(page) { await page.goto(url); await page.locator('#splash-screen').waitFor({state:'detached'}); }
async function cleanUI(page) {
 assert.equal(await page.locator('.cloud-card,.sync-button,.auth-sync-card,.user-sync-spin,.user-sync-dot').count(),0);
 for(const selector of ['.global-nav','.profile-view','.auth-sheet']) {
  for(const text of await page.locator(selector).allTextContents()) assert.equal(text.includes('同步'),false,selector);
 }
 assert.equal(await page.getByTestId('user-center').getAttribute('data-state'),null);
}
async function open(page) { await page.getByTestId('user-center').click(); await page.getByTestId('user-auth-modal').waitFor(); }
async function dismissGuest(page) { await page.getByRole('button',{name:'关闭用户中心'}).click(); await page.getByRole('heading',{name:'确定暂不登录吗？'}).waitFor(); await page.getByRole('button',{name:'暂不登录',exact:true}).click(); await page.getByTestId('user-auth-modal').waitFor({state:'detached'}); }
(async()=>{
 let browser, safari;
 const errors=[],checks=[];
 const record = message => { checks.push(message); console.log('PASS: '+message) };
 let lastPage; 
 try {
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
  const page=await context.newPage();lastPage=page;page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  await ready(page);const auth=page.getByTestId('user-auth-modal');await auth.waitFor();
  await cleanUI(page);assert.equal(await page.getByTestId('user-center').getAttribute('aria-label'),'登录');
  assert.equal(await page.locator('.auth-footnote').innerText(),'离线也能正常学习背词');
  assert.equal(await page.locator('#app').evaluate(el=>el.inert),true);
  await page.getByRole('button',{name:'关闭用户中心'}).click();
  await page.getByRole('heading',{name:'确定暂不登录吗？'}).waitFor();
  await page.getByRole('button',{name:'继续登录',exact:true}).click();await page.getByRole('tab',{name:'账号登录',exact:true}).waitFor();
  await page.keyboard.press('Escape');await page.getByRole('heading',{name:'确定暂不登录吗？'}).waitFor();
  await page.keyboard.press('Escape');assert.equal(await auth.count(),1);
  await page.getByRole('button',{name:'暂不登录',exact:true}).click();await auth.waitFor({state:'detached'});
  assert.equal(await page.locator('#app').evaluate(el=>el.inert),false);
  await open(page);await page.locator('.auth-overlay').click({position:{x:1,y:1}});await page.getByRole('heading',{name:'确定暂不登录吗？'}).waitFor();
  await page.getByRole('button',{name:'继续登录',exact:true}).click();
  await page.getByRole('tab',{name:'注册账号',exact:true}).click();
  await page.getByLabel('邮箱地址',{exact:true}).fill('learner@example.com');await page.getByLabel('邮箱验证码',{exact:true}).fill('123456');
  await page.getByLabel('密码',{exact:true}).fill('aaaaaaaa');await page.getByRole('button',{name:'创建账号',exact:true}).click();
  await page.locator('.auth-error').filter({hasText:'8–24'}).waitFor();
  await page.getByLabel('密码',{exact:true}).fill('a'.repeat(24)+'1');await page.getByRole('button',{name:'创建账号',exact:true}).click();await page.locator('.auth-error').filter({hasText:'8–24'}).waitFor();
  await page.getByLabel('密码',{exact:true}).fill('Abcdefg1');await page.locator('.auth-password-hint.valid').waitFor();
  await dismissGuest(page);record('Guest startup interception, close/overlay/Escape warnings, focus restoration and live/submit password validation');
  const nav=page.getByRole('navigation',{name:'底部主导航'});assert.deepEqual(await nav.locator('.tab-label').allTextContents(),['首页','阅读','听力','词汇','我的']);
  await nav.getByRole('button',{name:'我的'}).click();const profile=page.getByTestId('profile-view');await profile.waitFor();
  assert.deepEqual(await profile.locator('.metrics dd').allTextContents(),['- -天','- -天','- -词','- -词','- -题','- -题']);
  await page.getByLabel('英音 UK').check();await page.waitForFunction(()=>JSON.parse(localStorage.getItem('cet6-study-presentation')).accent==='uk');
  await page.getByLabel('每日背词目标',{exact:true}).selectOption('60');await page.getByRole('status').filter({hasText:'每日目标已保存'}).waitFor();
  const download=page.waitForEvent('download');await page.getByRole('button',{name:/导出本地学习数据/}).click();const file=await download;const json=JSON.parse(fs.readFileSync(await file.path(),'utf8'));assert.equal(json.data.settings['dashboard:daily-word-goal'],60);assert.equal(JSON.stringify(json).includes('cet6_auth_token'),false);
  await profile.getByRole('button',{name:'点击登录 / 注册'}).click();await auth.waitFor();await dismissGuest(page);
  for(const name of ['首页','阅读','听力','词汇','我的']) {await nav.getByRole('button',{name,exact:false}).click();await page.waitForTimeout(450)}
  await profile.waitFor();assert.equal(await page.getByLabel('英音 UK').isChecked(),true);assert.equal(await page.getByLabel('每日背词目标',{exact:true}).inputValue(),'60');
  await page.screenshot({path:path.join(out,'profile-guest-mobile.png')});record('Five Dock tabs, guest placeholders, real profile navigation, persisted pronunciation/goal and credential-free JSON download');
  const now=Date.now(),date=new Date(now).toLocaleDateString('en-CA');
  const data={vocabulary:[{word:'persist',stage:6,review_count:5,added_at:now,last_reviewed_at:now}],attempts:[{attempt_id:'profile-practice',paper_id:'cet6_2025-12_01',mode:'practice',start_time:now,answers:{secA_26:{question_id:'secA_26',selected_option_id:'A',is_correct:true,timestamp:now}}}],settings:{'dashboard:checkedInDates':[date],'dashboard:daily-word-goal':60},settings_updated_at:{}};
  let syncFail=false,pushes=0,releasePull;
  await page.route('**/api/**',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   const result=pathname==='/api/auth/me'?{ok:true,user}:pathname==='/api/auth/login'?{ok:true,user,token:'profile-browser-token'}:pathname==='/api/sync/pull'?{ok:true,data}: {ok:true};
   if(pathname==='/api/sync/push')pushes++;
   if(pathname==='/api/sync/pull' && releasePull)await new Promise(resolve=>releasePull=resolve);
   if(pathname.startsWith('/api/sync/')&&syncFail)return route.fulfill({status:503,json:{ok:false,error:'同步测试离线，请稍后重试'}});
   await route.fulfill({json:result});
  });
  await page.addScriptTag({content:fixture});
  await profile.getByRole('button',{name:'点击登录 / 注册'}).click();
  const loginPush=page.waitForResponse(r=>r.url().endsWith('/api/sync/push') && r.ok());
  await page.getByRole('tab',{name:'账号登录',exact:true}).click();await page.getByLabel('邮箱地址',{exact:true}).fill(user.email);await page.getByLabel('密码',{exact:true}).fill('Abcdefg1');await page.getByTestId('user-auth-modal').getByRole('button',{name:'登录',exact:true}).click();await auth.waitFor({state:'detached'});
  await loginPush;await cleanUI(page);
  assert.equal(await profile.locator('.identity').innerText().then(t=>t.includes(user.email)),true);
  await page.waitForFunction(()=>document.querySelectorAll('.metrics dd')[4]?.textContent==='1题');
  const metrics = await profile.locator('.metrics dd').allTextContents();
  assert.equal(metrics[0],'1天');assert.equal(metrics[1],'1天');assert.ok(parseInt(metrics[2])>=1);assert.equal(metrics[4],'1题');assert.equal(metrics[5],'0题');
  const before=pushes,navMarkup=await page.getByTestId('user-center').innerHTML();
  const goalPush=page.waitForResponse(r=>r.url().endsWith('/api/sync/push') && r.ok());
  await page.getByLabel('每日背词目标',{exact:true}).selectOption('80');
  await goalPush;assert.ok(pushes>before);await cleanUI(page);
  assert.equal(await page.getByTestId('user-center').innerHTML(),navMarkup);
  await open(page);await cleanUI(page);
  assert.equal(await page.locator('.auth-account-card strong').innerText(),user.email);
  assert.deepEqual(await page.locator('.auth-account-card dt').allTextContents(),['用户 ID','注册日期']);
  assert.equal(await page.locator('.auth-sheet .auth-primary').count(),0);
  await page.screenshot({path:path.join(out,'account-silent-mobile.png')});
  await page.keyboard.press('Escape');await auth.waitFor({state:'detached'});
  await open(page);await page.keyboard.press('Escape');await auth.waitFor({state:'detached'});assert.equal(await page.getByText('确定暂不登录吗？').count(),0);
  const reloadPush=page.waitForResponse(r=>r.url().endsWith('/api/sync/push') && r.ok());
  await page.reload();await page.locator('#splash-screen').waitFor({state:'detached'});await page.getByTestId('user-center').getByText('L',{exact:true}).waitFor();assert.equal(await auth.count(),0);
  await page.getByRole('navigation',{name:'底部主导航'}).getByRole('button',{name:'我的'}).click();await profile.waitFor();await reloadPush;await cleanUI(page);
  assert.equal(await page.locator('.logout-dialog').count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('cet6_auth_token')),'profile-browser-token');
  await page.addScriptTag({content:fixture});
  const failedPull=page.waitForResponse(r=>r.url().endsWith('/api/sync/pull') && r.status()===503);
  syncFail=true;await page.getByLabel('每日背词目标',{exact:true}).selectOption('40');await failedPull;
  await cleanUI(page);await open(page);await cleanUI(page);
  assert.equal(await page.locator('.auth-sheet .auth-error').count(),0);
  assert.equal(await page.getByTestId('user-center').innerHTML(),navMarkup);
  const retryPush=page.waitForResponse(r=>r.url().endsWith('/api/sync/push') && r.ok());
  syncFail=false;await retryPush;await cleanUI(page);
  await page.keyboard.press('Escape');await auth.waitFor({state:'detached'});
  // Keep a real background request pending while checking the account surfaces.
  releasePull=true;const pendingPull=page.waitForRequest(r=>r.url().endsWith('/api/sync/pull'));
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await pendingPull;
  await cleanUI(page);await open(page);await cleanUI(page);
  assert.equal(await page.locator('.auth-sheet .auth-spin').count(),0);
  assert.equal(await page.getByTestId('user-center').innerHTML(),navMarkup);
  const visiblePush=page.waitForResponse(r=>r.url().endsWith('/api/sync/push') && r.ok());
  const release=releasePull;releasePull=null;release();await visiblePush;
  await page.keyboard.press('Escape');await auth.waitFor({state:'detached'});
  await page.screenshot({path:path.join(out,'profile-authenticated-mobile.png')});
  await page.setViewportSize({width:320,height:740});await page.screenshot({path:path.join(out,'profile-small-mobile.png')});assert.ok(await profile.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.getByRole('button',{name:'退出登录',exact:true}).click();await profile.getByRole('button',{name:'点击登录 / 注册'}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('cet6_auth_token')),null);
  await page.addScriptTag({content:fixture});
  assert.equal(await page.evaluate(async()=>!!(await (await window.profileFixture.getDB()).get('vocabulary','persist'))),false);
  assert.equal(await page.getByLabel('每日背词目标',{exact:true}).inputValue(),'60','Guest goal is restored independently');
  assert.equal(await auth.count(),0,'Logout does not reopen authentication or confirmation dialogs');
  record('Authenticated profile, cloud import/stats, silent goal auto-save, invisible failure/retry and pending visibility reconciliation, restored-session startup, direct authenticated close, silent logout restoring the independent guest archive');
  safari=await webkit.launch({headless:true});const dark=await safari.newPage({viewport:{width:390,height:844},colorScheme:'dark',reducedMotion:'reduce',serviceWorkers:'block'});dark.on('pageerror',e=>errors.push(e.message));await ready(dark);await dark.getByTestId('user-auth-modal').waitFor();
  assert.equal(await dark.locator('.auth-sheet').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(28, 26, 23)');await dark.screenshot({path:path.join(out,'login-safari-dark.png')});await dismissGuest(dark);await dark.getByRole('navigation',{name:'底部主导航'}).getByRole('button',{name:'我的'}).click();await dark.getByTestId('profile-view').waitFor();await cleanUI(dark);await dark.screenshot({path:path.join(out,'profile-safari-dark.png')});record('WebKit mobile warm Dark Mode login and profile');
  assert.deepEqual(errors,[]);const report={url,checks,pageErrors:errors};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 } catch(error) { if(lastPage) { console.error(await lastPage.locator('.metrics dd').allTextContents()); await lastPage.screenshot({path:path.join(out,'failure.png')}).catch(()=>{}) } throw error } finally {await safari?.close();await browser?.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
