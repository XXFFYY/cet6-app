// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_text_selection_whitelist.cjs
// TEST_URL=http://82.157.95.75:8080/files/cet6-app.html verifies the published single-file build.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {buildSync}=require('esbuild'),{chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..'),html=fs.readFileSync(path.join(root,'dist/index.html'));
const fixture=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"import * as storage from './src/services/storage';window.selectionFixture=storage;"},bundle:true,write:false,format:'iife',platform:'browser'}).outputFiles[0].text;
const store=name=>`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;
const controls='button,[role="button"],[role="tab"],[role="radio"],[role="option"],[role="slider"],summary,a,select,.btn,.clickable,.unit-pill,.word-chip,.option-item,.option-row,.retest-option,.blank-pill,.dock-scrubber-row,.interactive-text-wrapper,svg';
const errors=[],metrics=[];
const wav=Buffer.alloc(44+8000,128);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
(async()=>{let server,browser,page;
try{
  if(!process.env.TEST_URL){server=http.createServer((request,response)=>{
    const url=new URL(request.url,'http://localhost'),file=path.resolve(root,'dist','.'+url.pathname);
    if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end()}
    if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile()){response.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(file).pipe(response)}
    response.setHeader('Content-Type','text/html;charset=utf-8');response.end(html)
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))}
  const url=process.env.TEST_URL||`http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
  assert.ok(html.toString().includes('-webkit-touch-callout:none'));assert.ok(html.toString().includes('-webkit-touch-callout:default'));
  for(const [engineName,engine]of [['chromium',chromium],['webkit',webkit]]){
    browser=await engine.launch({headless:true,...(engineName==='chromium'?{args:['--no-sandbox']}: {})});
    const context=await browser.newContext({viewport:{width:390,height:844}});page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push({engine:engineName,message:error.message}));
    await context.route('**/audio/*.mp3',route=>route.fulfill({contentType:'audio/wav',body:wav}));
    await context.route('https://*.baydn.com/**',route=>route.fulfill({contentType:'audio/wav',body:wav}));await context.route('https://dict.youdao.com/dictvoice**',route=>route.fulfill({contentType:'audio/wav',body:wav}));
    await context.route('**/v1/chat/completions',route=>{
      const body=route.request().postDataJSON();let content;
      if(body.reasoning_effort==='low')content='**复制笔记**\n\n保留这段 AI 回答，方便以后复习。\n\n- 记住语境。\n- 核对释义。';
      else if(body.response_format)content=JSON.stringify({clue_sentence:'The evidence sentence.',clue_sentence_zh:'可复制的题眼译文。',clue_paragraph:1,why_correct:'可复制的正确答案解析。',why_wrong:{B:'可复制的干扰项分析。'},analyses:[],definitions:[{pos:'n.',meaning:'可复制的词义'}],currentIndex:0});
      else {const input=body.messages.at(-1).content;content=[...input.matchAll(/^\[ITEM_(\d+)\]/gm)].map(match=>`[ITEM_${match[1]}] 可复制的译文。`).join('\n')||'可复制的译文。'}
      return route.fulfill({json:{choices:[{message:{content}}]}})
    });
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});assert.ok((await response.body()).equals(html));await page.locator('#splash-screen').waitFor({state:'detached'});
    const stages=[];
    const audit=async(name)=>{
      const result=await page.evaluate(controls=>{
        const visible=node=>node.getClientRects().length>0,editable=node=>node.matches('textarea,[contenteditable="true"],[contenteditable="plaintext-only"],input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]):not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="color"])');
        const roots=[...document.querySelectorAll(controls)].filter(visible),nodes=[...new Set(roots.flatMap(node=>[node,...node.querySelectorAll('*')]))].filter(node=>visible(node)&&!editable(node));
        const calloutSupported=CSS.supports('-webkit-touch-callout','none'),webkitSelectSupported=CSS.supports('-webkit-user-select','none');
        const blocked=nodes.map(node=>{const style=getComputedStyle(node);return {tag:node.tagName,className:node.className?.baseVal||node.className,userSelect:style.userSelect,webkitUserSelect:style.getPropertyValue('-webkit-user-select'),callout:style.getPropertyValue('-webkit-touch-callout')}}).filter(style=>style.userSelect!=='none'||webkitSelectSupported&&style.webkitUserSelect!=='none'||calloutSupported&&style.callout!=='none');
        const whites=[...document.querySelectorAll('.selectable-text,.allow-user-select,textarea,input,[contenteditable="true"]')].filter(node=>visible(node)&&!node.closest(controls)||visible(node)&&editable(node));
        const denied=whites.map(node=>{const style=getComputedStyle(node);return {className:node.className,userSelect:style.userSelect,webkitUserSelect:style.getPropertyValue('-webkit-user-select'),callout:style.getPropertyValue('-webkit-touch-callout')}}).filter(style=>style.userSelect!=='text'||webkitSelectSupported&&style.webkitUserSelect!=='text'||calloutSupported&&style.callout!=='default');
        return {controlNodes:nodes.length,whiteNodes:whites.length,calloutSupported,webkitSelectSupported,blocked,denied}
      },controls);
      assert.deepEqual(result.blocked,[],`${engineName}/${name}: ${JSON.stringify(result.blocked)}`);assert.deepEqual(result.denied,[],`${engineName}/${name}: ${JSON.stringify(result.denied)}`);stages.push({name,...result})
    };
    const clearSelection=()=>page.evaluate(()=>window.getSelection()?.removeAllRanges());
    const dragText=async(locator,expected)=>{
      await clearSelection();await locator.scrollIntoViewIfNeeded();
      const bounds=await locator.evaluate(el=>{
        const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node;
        while(node=walker.nextNode()){if(node.textContent.trim().length>3){const range=document.createRange();range.setStart(node,0);range.setEnd(node,Math.min(node.textContent.length,24));const r=range.getClientRects()[0];if(r&&r.width>5)return {x:r.left,y:r.top,width:r.width,height:r.height}}}
        throw new Error('No visible text for native drag')
      });
      await page.mouse.move(bounds.x+1,bounds.y+bounds.height/2);await page.mouse.down();await page.mouse.move(bounds.x+bounds.width-1,bounds.y+bounds.height/2,{steps:12});await page.mouse.up();
      const selected=await page.evaluate(()=>window.getSelection()?.toString()||'');if(expected)assert.ok(selected.trim(),`Native selection failed on ${engineName}: ${await locator.getAttribute('class')}`);else assert.equal(selected.trim(),'');await clearSelection();return selected
    };
    await audit('dashboard/navigation');
    // A probe exercises inheritance and hostile nested whitelist classes, plus rich-text editors.
    await page.evaluate(()=>{
      const probe=document.createElement('div');probe.id='selection-policy-probe';probe.style.cssText='position:fixed;inset:100px 20px auto;z-index:9999;background:white;padding:15px';
      probe.innerHTML='<p id="default-ui">Default UI text must be locked.</p><div class="allow-user-select"><p id="allowed-copy">Whitelist text can be copied.</p><button class="selectable-text" id="nested-button"><span class="allow-user-select">Button text stays locked</span><svg><text>Icon</text></svg></button><a href="#" class="selectable-text">Link stays locked</a></div><input id="policy-input" value="Editable input"><textarea id="policy-textarea">Editable notes</textarea><div contenteditable="true"><span>Editable rich notes</span></div>';
      document.body.appendChild(probe)
    });
    await audit('nested whitelist/inputs/icons');await dragText(page.locator('#allowed-copy'),true);await dragText(page.locator('#default-ui'),false);await dragText(page.locator('#nested-button span'),false);
    await page.locator('#policy-input').fill('可输入、选择和粘贴');await page.locator('#policy-input').selectText();assert.equal(await page.locator('#policy-input').evaluate(el=>el.selectionEnd-el.selectionStart===el.value.length),true);
    await page.evaluate(()=>document.querySelector('#selection-policy-probe').remove());

    await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();await page.waitForFunction(`${store('shanbay')}.book&&!${store('shanbay')}.loading`);await audit('vocabulary hub');await page.getByTestId('view-core-words').click();await page.getByTestId('vocabulary-search').fill('');await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
    await page.getByTestId('core-action-card').locator('.book-start').click();const study=page.getByTestId('study-dialog');await study.waitFor();await audit('recall word and rating controls');await dragText(study.getByTestId('study-hero-word'),true);
    await study.getByRole('button',{name:'认识',exact:true}).click();await study.locator('.shanbay-meanings').waitFor();await audit('revealed senses/examples');await dragText(study.locator('.shanbay-meanings p').first(),true);await dragText(study.getByTestId('study-example-english').first(),true);
    await page.evaluate(async()=>{
      const c=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
      c.session={...c.session,checkpointReview:true,checkpointBatchIds:c.session.wordIds.slice(0,3),checkpointBatchIndex:1,revealed:false,rating:null};
    });await study.locator('.shanbay-batch-review').waitFor();await study.locator('.batch-review-row summary').first().click();await audit('batch summary/expanded meaning');await dragText(study.locator('.batch-review-meaning').first(),true);await page.keyboard.press('Escape');await study.waitFor({state:'detached'});

    await page.addScriptTag({content:fixture});await page.evaluate(async()=>{
      await window.selectionFixture.saveWordToNotebook({word:'copyable',lemma:'copyable',sense_zh:'可复制的生词释义',sentence_context:'This sentence can be copied without activating a button.'});
      await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').refresh()
    });
    await page.getByRole('tab',{name:'语境生词本',exact:true}).click();await page.getByTestId('view-notebook-words').click();await audit('notebook word/definition/context');await dragText(page.locator('[data-word-id="copyable"] .word-sense'),true);await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
    await page.locator('.start-review-button').click();const review=page.locator('.review-dialog');await review.waitFor();await audit('hidden review card stays a control');await review.locator('.recall-card').click();await review.locator('.answer-meaning').waitFor();await audit('revealed review copy body');
    await dragText(review.locator('.answer-meaning'),true);assert.equal(await review.locator('.recall-card').getAttribute('aria-expanded'),'true','Copying must not flip the card');await review.getByRole('button',{name:'翻回单词正面',exact:true}).click();assert.equal(await review.locator('.recall-card').getAttribute('aria-expanded'),'false');await page.keyboard.press('Escape');await review.waitFor({state:'detached'});

    await page.locator('.bottom-tab-bar').getByRole('button',{name:/阅读/}).click();await page.locator('[data-section="sectionC"] button').click();await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');await audit('reading text/custom lookup and option cards');
    await page.locator('.option-item .option-label').first().click();await page.locator('.exp-content-box').waitFor();await page.locator('.mode-toggle-btn').click();await page.locator('.question-bottom-sheet.mode-full').waitFor();await audit('reading explanation');await dragText(page.locator('.block-text').first(),true);
    await page.locator('.qa-input').fill('给我一段复制笔记。');await page.locator('.qa-send-btn').click();await page.locator('.qa-msg-row.is-ai .md-rendered').waitFor();await audit('AI answer and editable notes');await dragText(page.locator('.qa-msg-row.is-ai .md-rendered p').first(),true);
    // Custom word handles continue to function without native selection.
    await page.locator('.mode-toggle-btn').click();{const word=page.locator('.reading-pane .interactive-text-wrapper .word-token').first();await word.scrollIntoViewIfNeeded();const r=await word.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.waitForTimeout(1050);await page.mouse.up();}await page.locator('.custom-selection-popover').waitFor();await audit('custom word selection popover');assert.ok(await page.locator('.selection-handle').count()>=2);const selectedWord=await page.locator('.custom-selection-popover .selection-text').innerText();await page.locator('.custom-selection-popover').getByTitle('向右扩大选词',{exact:true}).click();await page.locator('.custom-selection-popover').getByTitle('向右收缩',{exact:true}).click();assert.equal(await page.locator('.custom-selection-popover .selection-text').innerText(),selectedWord);
    await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper').goBack());await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');
    await page.locator('[data-section="sectionA"] button').click();await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');await audit('Section A blanks/word bank');await page.locator('.back-action-btn').first().click();await page.locator('[data-section="sectionB"] button').click();await page.waitForFunction(()=>document.querySelector('.workspace-layout').dataset.transitionLocked==='false');await audit('Section B tabs/matching choices');
    await page.locator('.back-action-btn').first().click();await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();await page.locator('.listening-workbench').waitFor();await audit('listening navigation/player/scrubber');await page.locator('.transcript-toggle-btn').click();await page.locator('#listening-transcript-panel').waitFor();await audit('listening transcript custom lookup');await page.locator('.transcript-translate-btn').click();await page.locator('.transcript-translation').filter({hasText:'可复制的译文。'}).first().waitFor();await audit('listening translation outside playback button');await dragText(page.locator('.transcript-translation').filter({hasText:'可复制的译文。'}).first(),true);
    await page.screenshot({path:path.join(root,`verification/text-whitelist-${engineName}.png`),fullPage:true});
    for(const width of [320,1280]){await page.setViewportSize({width,height:900});await audit(`${width}px responsive controls`)}
    metrics.push({engine:engineName,stages,nativeCopyWorks:true,controlSelectionBlocked:true,reviewCopyDoesNotFlip:true,customLookupHandlesPreserved:true});await context.close();await browser.close();browser=null;
  }
  assert.deepEqual(errors,[]);const report={passed:true,url,sha256:crypto.createHash('sha256').update(html).digest('hex'),metrics,errors,calloutLimit:'Desktop Chromium/WebKit do not expose -webkit-touch-callout. Both engines validate native selection and prefixed user-select; the built CSS includes callout:none/default. iPhone system menus are not hardware-tested.'};
  fs.writeFileSync(path.join(root,process.env.TEST_URL?'verification/text-whitelist-public-acceptance.json':'verification/text-whitelist-acceptance.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:true,engines:metrics.map(m=>m.engine),stages:metrics.map(m=>m.stages.length),errors},null,2));
}catch(error){await page?.screenshot({path:path.join(root,'verification/text-whitelist-failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(root,'verification/text-whitelist-acceptance.json'),JSON.stringify({passed:false,metrics,errors,error:String(error)},null,2)+'\n');console.error(error);process.exitCode=1}
finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve))}
})();
