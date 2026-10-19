const {longPress}=require('../tests/helpers/long_press.cjs');
// PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_context_definitions.cjs
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');
const {build}=require('esbuild');
const {parse,compileScript,compileStyle}=require('@vue/compiler-sfc');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'..');
require('../tests/helpers/pack_fixture.cjs').installNodeFetch(); // 内容包分块经 /data/packs/* 按需加载：Node 下从 public/ 读取
(async()=>{
  const styles=[];
  const compiled=await build({stdin:{resolveDir:root,loader:'ts',contents:`
    import {createApp,h,reactive,nextTick} from 'vue';import {createPinia} from 'pinia';
    import InteractiveText from './src/components/InteractiveText.vue';
    import Popover from './src/components/CustomSelectionPopover.vue';
    import Modal from './src/components/GlobalLookupModal.vue';
    import * as selection from './src/services/customSelection';
    import * as dictionary from './src/services/dictionary';
    import * as storage from './src/services/storage';
    import {usePaperStore} from './src/stores/paperStore';
    const pinia=createPinia(),state=reactive({text:'We sat beside the river bank.'});
    const app=createApp({render:()=>h('main',[h('p',{class:'fixture-text'},[h(InteractiveText,{text:state.text,contextSentence:state.text})]),h(Popover),h(Modal)])});
    app.use(pinia);app.mount('#app');
    window.lookupTest={...selection,...dictionary,...storage,store:usePaperStore(pinia),async setText(text){state.text=text;await nextTick();},
      select(text,context){return selection.triggerCustomSelection({instanceId:'fixture',text,contextSentence:context,rect:{top:50,bottom:70,left:70,right:140,width:70,height:20},canExpandLeft:false,canExpandRight:false,canShrinkLeft:false,canShrinkRight:false,onExpandLeft(){},onExpandRight(){},onShrinkLeft(){},onShrinkRight(){},onClear(){}});}};
  `},bundle:true,write:false,format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"production"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'},plugins:[{name:'vue-source-and-styles',setup(builder){
    builder.onLoad({filter:/\.vue$/},async({path:filename})=>{
      const id='lookup-'+crypto.createHash('sha1').update(filename).digest('hex').slice(0,8);
      const {descriptor}=parse(await fs.promises.readFile(filename,'utf8'),{filename});
      for(const style of descriptor.styles){const result=compileStyle({source:style.content,filename,id:'data-v-'+id,scoped:style.scoped});if(result.errors.length)throw result.errors[0];styles.push(result.code);}
      const script=compileScript(descriptor,{id,inlineTemplate:true});
      return {contents:script.content.replace('export default','const __component =')+`\n__component.__scopeId='data-v-${id}';export default __component;`,loader:'ts',resolveDir:path.dirname(filename)};
    });
  }}]});
  const css=`:root{--surface-card:#fff;--surface-subtle:#f5f5f4;--surface-muted:#e7e5e4;--border-whisper:#d6d3d1;--ink-primary:#1c1917;--ink-secondary:#57534e;--ink-muted:#78716c;--accent-terracotta:#c25e40;}body{margin:0;background:#fafaf9;font-family:sans-serif}.fixture-text{margin:24px;padding:16px;font-size:20px;line-height:1.8} ${styles.join('\n')}`;
  const server=http.createServer((req,res)=>{
    const js=req.url==='/fixture.js';res.setHeader('Content-Type',js?'application/javascript; charset=utf-8':'text/html; charset=utf-8');
    res.end(js?compiled.outputFiles[0].text:`<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="app"></div><script src="/fixture.js"></script>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.on('dialog',dialog=>dialog.accept());
    const requests=[],errors=[],held=[];let mode='full';
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api.mymemory.translated.net/**',route=>route.fulfill({status:200,contentType:'application/json',body:'{"responseData":{"translatedText":""}}'}));
    await page.route('**/v1/chat/completions',async route=>{
      const payload=route.request().postDataJSON(),input=JSON.parse(payload.messages.at(-1).content);
      assert.equal(payload.model,'gemini-3.8-flash-high');assert.deepEqual(payload.thinking,{type:'disabled'});
      assert.equal(payload.thinking_budget,0);assert.equal(payload.reasoning_effort,'none');
      requests.push({...input,model:payload.model});
      if(mode==='fail')return route.fulfill({status:503,contentType:'application/json',body:'{"error":{"message":"fixture unavailable"}}'});
      if((input.contextSentence || '').includes('DELAY'))await new Promise(resolve=>held.push(resolve));
      let definitions,currentIndex=0;
      if(input.word.toLowerCase()==='bank'){
        definitions=[{pos:'n.',meaning:'银行'},{pos:'n.',meaning:'河岸'},...input.localDefinitions];
        currentIndex=/river/.test(input.contextSentence)?1:0;
      }else if(input.word==='river bank')definitions=[{pos:'n.',meaning:'河岸'}];
      else if(input.word==='manysenses'){definitions=Array.from({length:25},(_,i)=>({pos:'n.',meaning:`第${i+1}个常见含义`}));currentIndex=17;}
      else if(input.word==='SpectraNova')definitions=[{pos:'n.',meaning:'星谱公司'},{pos:'n.',meaning:'光谱新星'}];
      else {definitions=[{pos:'v.',meaning:'收费'},...input.localDefinitions];}
      const content=mode==='malformed'?'{not valid JSON':JSON.stringify({definitions,currentIndex});
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const checks=[];
    const pop=page.locator('.custom-selection-popover');
    const waitPop=()=>page.waitForFunction(()=>window.lookupTest.customSelectionState.active&&!window.lookupTest.customSelectionState.loading);
    const clickWord=word=>longPress(page,page.locator('.fixture-text .word-token').filter({hasText:new RegExp(`^\\s*${word}\\s*$`)}));
    await clickWord('bank');await waitPop();
    assert.equal(await pop.locator('.definition-item').count(),2);
    assert.equal(await pop.locator('.definition-item.is-current').count(),1);
    assert.match(await pop.locator('.definition-item.is-current').textContent(),/当前语境义.*河岸/);
    assert.equal(await pop.locator('.definition-item.is-current').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(254, 243, 199)');
    assert.equal(requests.length,1);
    await pop.locator('.save-btn').click();
    let notebook=await page.evaluate(()=>window.lookupTest.getVocabularyList());
    assert.equal(notebook.find(w=>w.word==='bank').sense_zh,'n. 河岸');
    checks.push('a real word click shows all local/AI senses, highlights the river sense and saves only that sense');
    await pop.locator('.detail-btn').click();
    await page.waitForFunction(()=>window.lookupTest.store.globalLookupModal&&!window.lookupTest.store.globalLookupLoading);
    const modal=page.locator('.global-lookup-card');
    assert.equal(await modal.locator('.definition-item').count(),2);
    assert.match(await modal.locator('.is-current').textContent(),/河岸/);
    assert.equal(await modal.locator('.trans-textarea').inputValue(),'n. 河岸');
    assert.equal(requests.length,1,'opening detail reuses the contextual result');
    await modal.locator('.trans-textarea').fill('n. 河岸（本句：坐在河边）');
    await modal.locator('.footer-btn.primary').click();
    notebook=await page.evaluate(()=>window.lookupTest.getVocabularyList());
    assert.equal(notebook.find(w=>w.word==='bank').sense_zh,'n. 河岸（本句：坐在河边）');
    checks.push('detail retains all senses and highlight; editable collection text persists to IndexedDB');

    await page.evaluate(()=>window.lookupTest.setText('I deposited money at the bank.'));
    await clickWord('bank');await waitPop();
    assert.match(await pop.locator('.is-current').textContent(),/银行/);
    assert.equal(requests.length,2,'a different sentence cannot reuse the river sense');
    await pop.locator('.popover-close-btn').click();
    await page.evaluate(()=>window.lookupTest.setText('We sat beside the river bank.'));
    await clickWord('bank');await waitPop();
    await pop.getByRole('button',{name:'◀ 扩',exact:true}).click();await waitPop();
    assert.equal(await pop.locator('.selection-text').textContent(),'river bank');
    await pop.getByRole('button',{name:'缩 ▶',exact:true}).click();await waitPop();
    assert.equal(await pop.locator('.selection-text').textContent(),'bank');
    assert.match(await pop.locator('.is-current').textContent(),/河岸/);
    checks.push('different contexts select different senses; expand/shrink selection still works');
    await pop.locator('.popover-close-btn').click();
    const beforeLocal=requests.length;
    await page.evaluate(()=>window.lookupTest.store.openGlobalLookup('abstract'));
    assert.match(await modal.locator('.current-sense-badge').textContent(),/默认义/);
    const localDefs=await page.evaluate(()=>window.lookupTest.store.globalLookupDefinitions);
    const expectedGroups=await page.evaluate(()=>window.lookupTest.groupDefinitionsByPos(window.lookupTest.store.globalLookupDefinitions).length);
    assert.equal(await modal.locator('.definition-item').count(),expectedGroups);
    assert.ok(localDefs.length>=3,JSON.stringify(localDefs));
    assert.equal(requests.length,beforeLocal);
    await modal.locator('.close-x-btn').click();
    checks.push('no-context local lookup parses every sense without a request and labels the default honestly');

    mode='malformed';
    await page.evaluate(()=>window.lookupTest.select('charge','They charge a fee for entry.'));
    await waitPop();
    assert.match(await pop.locator('.current-sense-badge').textContent(),/默认义/);
    const fallbackDefs=await page.evaluate(()=>window.lookupTest.customSelectionState.definitions);
    const fallbackGroups=await page.evaluate(()=>window.lookupTest.groupDefinitionsByPos(window.lookupTest.customSelectionState.definitions).length);
    assert.equal(await pop.locator('.definition-item').count(),fallbackGroups);
    assert.ok(fallbackDefs.length>5,JSON.stringify(fallbackDefs));
    assert.ok(!(await pop.textContent()).includes('{not valid JSON'));
    await pop.locator('.popover-close-btn').click();
    checks.push('malformed AI output keeps all available local senses and never renders JSON as a meaning');
    mode='fail';
    await page.evaluate(()=>window.lookupTest.select('SpectraNova','SpectraNova develops telescopes.'));
    await pop.locator('.body-error').waitFor();
    mode='full';await pop.locator('.retry-inline-btn').click();await waitPop();
    assert.equal(await pop.locator('.definition-item').count(),1);
    assert.equal(await pop.locator('.body-error').count(),0);
    await pop.locator('.popover-close-btn').click();
    checks.push('both-endpoint failure for an unknown word remains retryable and updates the structured list');

    await page.setViewportSize({width:390,height:360});
    await page.evaluate(()=>window.lookupTest.select('manysenses','This term has many meanings.'));
    await waitPop();
    assert.equal(await pop.locator('.definition-item').count(),1);
    assert.equal(await pop.locator('.definition-meaning').count(),25);
    await page.waitForTimeout(100);
    const bounds=await pop.boundingBox();assert.ok(bounds.y>=0&&bounds.y+bounds.height<=360);
    const bodyBounds=await pop.locator('.popover-body').boundingBox();
    const currentSenseBounds=await pop.locator('.current-meaning').boundingBox();
    assert.ok(currentSenseBounds.y>=bodyBounds.y&&currentSenseBounds.y<=bodyBounds.y+bodyBounds.height);
    await pop.locator('.popover-body').evaluate(el=>{el.scrollTop=80;});
    assert.equal(await pop.count(),1);
    assert.equal(await pop.locator('.save-btn').isVisible(),true);
    await pop.locator('.definition-item').last().scrollIntoViewIfNeeded();
    assert.equal(await pop.count(),1);
    await pop.screenshot({path:path.join(root,'verification/context-definitions-popover.png')});
    await pop.locator('.detail-btn').click();
    await page.waitForFunction(()=>!window.lookupTest.store.globalLookupLoading);
    const modalBounds=await modal.boundingBox();assert.ok(modalBounds.height<=328.5);
    assert.equal(await modal.locator('.definition-item').count(),1);
    assert.equal(await modal.locator('.definition-meaning').count(),25);
    await modal.locator('.footer-btn.primary').scrollIntoViewIfNeeded();assert.equal(await modal.locator('.footer-btn.primary').isVisible(),true);
    await modal.locator('.close-x-btn').click();
    checks.push('25 senses remain available in a scrollable popover and modal on a short mobile viewport');

    await page.evaluate(()=>{void window.lookupTest.store.openGlobalLookup('bank','DELAY river bank');});
    while(!held.length)await page.waitForTimeout(20);
    await page.evaluate(()=>window.lookupTest.store.openGlobalLookup('charge','They charge an admission fee.'));
    held.splice(0).forEach(resolve=>resolve());await page.waitForTimeout(50);
    assert.equal(await modal.locator('.word-heading').textContent(),'charge');
    assert.equal(await modal.locator('.trans-textarea').inputValue(),'v. 收费');
    await modal.locator('.close-x-btn').click();
    await page.evaluate(()=>{void window.lookupTest.select('bank','DELAY river bank selection');});
    while(!held.length)await page.waitForTimeout(20);
    await page.evaluate(()=>window.lookupTest.select('charge','They charge for admission.'));
    held.splice(0).forEach(resolve=>resolve());await page.waitForTimeout(50);
    assert.equal(await pop.locator('.selection-text').textContent(),'charge');
    assert.match(await pop.locator('.is-current').textContent(),/收费/);
    await pop.locator('.popover-close-btn').click();
    checks.push('late replies cannot overwrite another word, its current sense or its loading state in either surface');
    assert.deepEqual(errors,[]);
    const report={passed:checks.length,checks,model:'gemini-3.8-flash-high',pageErrors:errors};
    fs.writeFileSync(path.join(root,'verification/context-definitions-interactions.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
