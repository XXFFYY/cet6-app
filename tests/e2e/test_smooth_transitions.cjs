const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'/tmp/hermes-center-browser/node_modules/playwright');
const root=path.resolve(__dirname,'../..'),metrics=[],errors=[];
(async()=>{
 const server=spawn('python3',['-u','tests/helpers/profile_server.py'],{cwd:root,stdio:['ignore','pipe','pipe']});
 let chrome,safari;
 try{
  const port=await Promise.race([once(server.stdout,'data').then(([data])=>Number(data.toString().trim())),once(server,'exit').then(()=>{throw Error('Fixture server exited')})]);
  chrome=await chromium.launch({headless:true,args:['--no-sandbox']});safari=await webkit.launch({headless:true});
  for(const [engine,name] of [[chrome,'chromium'],[safari,'webkit']])for(const reducedMotion of ['no-preference','reduce']){
   const page=await engine.newPage({viewport:{width:390,height:844},reducedMotion,serviceWorkers:'block'});
   page.on('pageerror',error=>errors.push(`${name}: ${error.message}`));
   await page.goto(`http://127.0.0.1:${port}`);await page.locator('#splash-screen').waitFor({state:'detached'});
   await page.getByLabel('邮箱地址',{exact:true}).fill('profile@example.com');await page.getByLabel('密码',{exact:true}).fill('ProfileTest1!');
   await page.getByTestId('user-auth-modal').getByRole('button',{name:'登录',exact:true}).click();await page.getByTestId('user-auth-modal').waitFor({state:'detached'});
   await page.waitForFunction(()=>document.querySelector('.workspace-layout')?.dataset.transitionLocked==='false');
   await page.evaluate(()=>{const pinia=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;window.motionPaper=pinia._s.get('paper');window.motionDashboard=pinia._s.get('dashboard')});
   async function sample(selector,action,duration=280){
    await page.bringToFront();
    const data=await page.evaluate(async({selector,action,duration})=>{
     const frames=[],start=performance.now();new Function(action)();
     while((performance.now()-start<duration||frames.length<3)&&performance.now()-start<duration+2000){await new Promise(requestAnimationFrame);const el=document.querySelector(selector);if(el){const css=getComputedStyle(el);frames.push({opacity:Number(css.opacity),transform:css.transform,width:el.offsetWidth,height:el.offsetHeight,duration:css.transitionDuration,easing:css.transitionTimingFunction,willChange:css.willChange})}}
     return frames;
    },{selector,action,duration});
    assert.ok(data.length>2,`${name}: ${selector} has frames`);
    if(reducedMotion==='no-preference')assert.ok(data.some(frame=>frame.opacity>0&&frame.opacity<1),`${name}: ${selector} fades through intermediate opacity`);
    else assert.ok(data.every(frame=>frame.duration.split(',').every(value=>parseFloat(value)===0)),`${name}: reduced motion disables ${selector}`);
    const sizes=new Set(data.map(frame=>`${frame.width}x${frame.height}`));assert.equal(sizes.size,1,`${selector} keeps layout dimensions`);
    metrics.push({name,reducedMotion,selector,frames:data.length,intermediateOpacity:data.some(f=>f.opacity>0&&f.opacity<1),layoutSizes:[...sizes],activeEasing:data.find(f=>f.duration!=='0s')?.easing});
   }
   async function leave(selector,action){
    const leaving=await page.evaluate(async({selector,action})=>{new Function(action)();await Promise.resolve();const el=document.querySelector(selector);return el?{inert:el.inert,hidden:el.getAttribute('aria-hidden'),classes:el.className}:null},{selector,action});
    if(leaving){assert.equal(leaving.inert,true,selector);assert.equal(leaving.hidden,'true',selector)}
    if(reducedMotion==='no-preference')assert.ok(leaving,`${selector}: DOM remains for exit animation`);
    await page.locator(selector).waitFor({state:'detached'});
   }
   await sample('.workspace-page[data-page-key="profile:home"]',`window.motionPaper.switchTab('profile')`,600);
   await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
   await sample('.edit-profile-overlay',`document.querySelector('[aria-label="编辑个人信息"]').click()`);
   assert.equal(await page.locator('#app').evaluate(el=>el.inert),true);
   // Reopen during leave: the reused surface must regain input and accessibility.
   await page.evaluate(async()=>{document.querySelector('.edit-actions button[type=button]').click();await Promise.resolve();document.querySelector('[aria-label="编辑个人信息"]').click();await Promise.resolve()});
   await page.waitForFunction(()=>{const el=document.querySelector('.edit-profile-overlay');return el&&!el.inert&&!el.hasAttribute('aria-hidden')&&!el.classList.contains('profile-modal-enter-active')});
   assert.equal(await page.getByLabel('昵称',{exact:true}).isEditable(),true);
   await sample('.avatar-crop-overlay',`const canvas=document.createElement('canvas');canvas.width=canvas.height=80;canvas.getContext('2d').fillRect(0,0,80,80);const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],'avatar.png',{type:'image/png'}));const input=document.querySelector('.edit-profile-overlay input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))`,350);
   assert.match(await page.locator('.avatar-crop-overlay').evaluate(el=>getComputedStyle(el).backdropFilter||getComputedStyle(el).webkitBackdropFilter),/16px/);
   await leave('.avatar-crop-overlay',`document.querySelector('.avatar-crop-sheet footer button').click()`);
   assert.equal(await page.getByTestId('edit-profile-modal').evaluate(el=>el.inert),false);
   assert.equal(await page.locator('.upload-avatar').evaluate(el=>el===document.activeElement),true);
   await leave('.edit-profile-overlay',`document.querySelector('.edit-actions button[type=button]').click()`);
   assert.equal(await page.locator('#app').evaluate(el=>el.inert),false);
   await page.setViewportSize({width:900,height:900});
   await sample('.edit-profile-overlay',`document.querySelector('[aria-label="编辑个人信息"]').click()`);
   await leave('.edit-profile-overlay',`document.querySelector('.edit-actions button[type=button]').click()`);
   await page.setViewportSize({width:390,height:844});
   await sample('.wrong-questions-overlay',`window.motionPaper.showWrongQuestions=true`);
   await leave('.wrong-questions-overlay',`window.motionPaper.showWrongQuestions=false`);
   await sample('.weakness-analysis-overlay',`window.motionPaper.showWeaknessAnalysisModal=true`);
   await leave('.weakness-analysis-overlay',`window.motionPaper.showWeaknessAnalysisModal=false`);
   await sample('.global-lookup-mask',`window.motionPaper.globalLookupWord='smooth';window.motionPaper.globalLookupModal=true`);
   await leave('.global-lookup-mask',`window.motionPaper.closeGlobalLookup()`);
   await sample('.check-in-dialog',`window.motionDashboard.checkInOpen=true`);
   assert.equal(await page.getByTestId('check-in-dialog').evaluate(el=>el.matches(':modal')),true);
   await leave('.check-in-dialog',`window.motionDashboard.checkInOpen=false`);
   assert.equal(await page.locator('dialog[open]').count(),0);
   await page.evaluate(()=>window.motionPaper.switchTab('vocabulary'));await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
   const start=page.getByTestId('core-action-card').locator('.book-start');await start.waitFor();
   await sample('.shanbay-study-overlay',`document.querySelector('[data-testid=core-action-card] .book-start').click()`,600);
   await page.keyboard.press('Escape');
   await page.waitForFunction(()=>{const el=document.querySelector('.shanbay-study-overlay');return !el||el.inert});
   await page.getByTestId('study-dialog').waitFor({state:'detached'});
   assert.equal(await page.locator('#app').evaluate(el=>el.inert),false);
   await page.close();console.log(`PASS: ${name} ${reducedMotion}: pages, mobile/desktop editor, interrupted reopen, crop, reports, lookup, native dialog and study workspace`);
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(root,'verification/smooth-transitions.json'),JSON.stringify({passed:true,metrics,errors,limit:'Desktop Chromium/WebKit rendering; physical 60/120 Hz devices are not measured.'},null,2)+'\n');
 }finally{await chrome?.close();await safari?.close();if(server.exitCode===null&&server.signalCode===null){server.kill();await once(server,'exit').catch(()=>{})}}
})().catch(error=>{console.error(error);process.exitCode=1});
