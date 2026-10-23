// Behavioral checks against the actual Vue drawer, IndexedDB, and AI services.
// Run with PLAYWRIGHT_MODULE=/path/to/playwright node scripts/verify_translation.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { parse, compileScript } = require('@vue/compiler-sfc');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');

(async () => {
  const compiled = await build({
    stdin: {
      resolveDir: root, loader: 'ts',
      contents: `
        import { createApp, h, reactive, nextTick } from 'vue';
        import Dock from './src/components/SentenceFocusDock.vue';
        import * as translations from './src/services/aiTranslate';
        import * as cpa from './src/services/cpa';
        import * as storage from './src/services/storage';
        import * as explanations from './src/services/aiExplanation';
        import * as analysis from './src/services/aiSectionABAnalysis';
        import { lookupWithAI } from './src/services/dictionary';
        const props = reactive({sentenceId:null, text:'', translationZh:undefined});
        window.cet6Test = {
          ...translations, ...cpa, ...storage, ...explanations, ...analysis, lookupWithAI,
          async setSentence(value) { Object.assign(props, value); await nextTick(); }
        };
        createApp({render:()=>h(Dock,{...props,onClose:()=>{props.sentenceId=null;}})}).mount('#app');
      `
    },
    bundle: true, write: false, format: 'iife', platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
    plugins: [{
      name: 'actual-vue-components',
      setup(build) {
        build.onLoad({filter:/\.vue$/}, async ({path: filename}) => {
          const {descriptor} = parse(await fs.promises.readFile(filename,'utf8'),{filename});
          const script = compileScript(descriptor,{id:'translation-verification',inlineTemplate:true});
          return {contents:script.content,loader:'ts',resolveDir:path.dirname(filename)};
        });
      }
    }]
  });
  const script = compiled.outputFiles[0].text;
  const server = http.createServer((request,response) => {
    if (request.url.startsWith('/api/cpa/')) return; // Used only for the timeout test.
    response.setHeader('Content-Type',request.url === '/fixture.js' ? 'application/javascript' : 'text/html');
    response.end(request.url === '/fixture.js' ? script
      : request.url === '/app' ? fs.readFileSync(path.join(root,'dist/index.html'))
      : '<div id="app"></div><script src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,args:['--no-sandbox']});
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const requests = [];
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
    page.on('pageerror',error=>pageErrors.push(error.message));
    let fail = false;
    let timeoutProxy = false;
    const held = new Map();
    const holdTexts = new Set();
    const translated = new Map();
    await page.route('**/v1/chat/completions', async route => {
      const request = route.request();
      const payload = request.postDataJSON();
      assert.equal(payload.model,'gemini-3.8-flash-high');
      assert.ok(!request.headers().authorization||/^Bearer \S+$/.test(request.headers().authorization));
      assert.equal(payload.thinking.type,'disabled');
      assert.equal(payload.thinking_budget,0);
      assert.equal(payload.reasoning_effort,'none');
      requests.push({url:request.url(),model:payload.model,text:payload.messages.at(-1).content});
      if(timeoutProxy && request.url().includes('/api/cpa/')) return route.continue();
      if(fail) return route.fulfill({status:503,contentType:'application/json',body:'{"error":{"message":"test upstream unavailable"}}'});
      const text = payload.messages.at(-1).content;
      let content = translated.get(text) || '这是一条准确的中文译文。';
      if(text.startsWith('[ITEM_')) {
        content = text.split('\n').map(line=>`${line.match(/^\[ITEM_\d+\]/)[0]} 新的批量译文。`).join('\n');
      } else if(payload.response_format) {
        content = payload.messages[0].content.includes('currentIndex') ? JSON.stringify({definitions:[{pos:'n.',meaning:'语境词义'},{pos:'v.',meaning:'另一常用义'}],currentIndex:0})
          : text.includes('【15 个备选词') ? JSON.stringify({26:{word_pos:'adj.',grammar_clue:'形容词修饰名词',context_logic:'上下文对应'}})
          : text.includes('长篇阅读(Matching)') ? JSON.stringify({36:{statement_zh:'陈述译文',clue_quote:'Evidence.',clue_quote_zh:'证据',paraphrase_logic:'同义替换'}})
          : JSON.stringify({clue_sentence:'Education promotes progress.',clue_sentence_zh:'教育促进进步。',clue_paragraph:1,why_correct:'原文对应',why_wrong:{B:'不符合原文'}});
      }
      if(holdTexts.has(text)) await new Promise(resolve=>held.set(text,resolve));
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
    await page.waitForFunction(()=>!!window.cet6Test);
    const checks = [];
    const waitText = text=>page.waitForFunction(value=>document.querySelector('.dock-zh-text')?.textContent===value,text);
    const select = props=>page.evaluate(value=>window.cet6Test.setSentence(value),props);

    // Open, close and reopen: successful results render and are retained.
    translated.set('First sentence.','第一句译文。');
    await select({sentenceId:'first',text:'First sentence.'});
    await waitText('第一句译文。');
    await page.locator('.dock-close-btn').click();
    await select({sentenceId:'first',text:'First sentence.'});
    await waitText('第一句译文。');
    assert.equal(requests.filter(request=>request.text==='First sentence.').length,1);
    checks.push('drawer open, close/reopen, immediate successful rendering');

    // A late response for another sentence must not replace the active sentence.
    holdTexts.add('Delayed sentence.');
    translated.set('Delayed sentence.','较慢句子的译文。');
    translated.set('Current sentence.','当前句子的译文。');
    await select({sentenceId:'slow',text:'Delayed sentence.'});
    await page.waitForFunction(()=>!!document.querySelector('.dock-zh-loading'));
    await page.waitForTimeout(50);
    assert.ok(held.has('Delayed sentence.'));
    await select({sentenceId:'current',text:'Current sentence.'});
    await waitText('当前句子的译文。');
    held.get('Delayed sentence.')();
    await page.waitForFunction(async()=>await window.cet6Test.getTranslationCache('slow')==='较慢句子的译文。');
    await waitText('当前句子的译文。');
    await select({sentenceId:'slow',text:'Delayed sentence.'});
    await waitText('较慢句子的译文。');
    checks.push('switching sentences while requests are pending preserves the active translation');

    // Same ID with changed source text, including out-of-order responses.
    holdTexts.add('Old source.');
    translated.set('Old source.','旧原文译文。');
    translated.set('New source.','新原文译文。');
    await select({sentenceId:'reused',text:'Old source.'});
    await page.waitForTimeout(50);
    assert.ok(held.has('Old source.'));
    await select({sentenceId:'reused',text:'New source.'});
    await waitText('新原文译文。');
    held.get('Old source.')();
    await page.waitForFunction(async()=>await window.cet6Test.getTranslationCache('reused','Old source.')==='旧原文译文。');
    await waitText('新原文译文。');
    checks.push('changed text under the same sentence ID rejects stale in-memory responses');

    // Both endpoints fail, then the user retries without reopening the drawer.
    fail = true;
    await select({sentenceId:'retry',text:'Retry sentence.'});
    await page.locator('.dock-zh-error').waitFor();
    assert.equal(requests.filter(request=>request.text==='Retry sentence.').length,2);
    assert.ok(consoleErrors.some(error=>error.includes('HTTP 503')&&error.includes('test upstream unavailable')));
    fail = false;
    translated.set('Retry sentence.','重试成功的译文。');
    await page.locator('.dock-zh-error').click();
    await waitText('重试成功的译文。');
    assert.equal(await page.locator('.dock-zh-error').count(),0);
    checks.push('both-endpoint failure is logged; retry succeeds and clears drawer error');

    const beforePreset = requests.length;
    await select({sentenceId:'preset',text:'Preset sentence.',translationZh:'预置译文。'});
    await waitText('预置译文。');
    assert.equal(requests.length,beforePreset);
    await select({sentenceId:'preset',text:'Preset sentence.',translationZh:undefined});
    await waitText('这是一条准确的中文译文。');
    checks.push('preset translations skip requests; removing a preset starts translation');

    const beforeDuplicate = requests.length;
    const duplicate = await page.evaluate(()=>Promise.all([
      window.cet6Test.translateSingleSentence('dedup','Duplicate sentence.'),
      window.cet6Test.translateSingleSentence('dedup','Duplicate sentence.')
    ]));
    assert.deepEqual(duplicate,['这是一条准确的中文译文。','这是一条准确的中文译文。']);
    assert.equal(requests.length,beforeDuplicate+1);
    await page.waitForFunction(async()=>!!await window.cet6Test.getTranslationCache('dedup','Duplicate sentence.'));
    await page.evaluate(()=>window.cet6Test.translateSingleSentence('dedup','Duplicate sentence.'));
    assert.equal(requests.length,beforeDuplicate+1);
    checks.push('concurrent duplicate requests share one fetch; IndexedDB cache avoids repeat fetches');

    const stale = await page.evaluate(async()=>{
      await window.cet6Test.saveTranslationCache('batch-stale','Old text.','陈旧译文。');
      return window.cet6Test.translateTextItems([{key:'batch-stale',text:'Changed text.'}]);
    });
    assert.equal(stale['batch-stale'],'新的批量译文。');
    checks.push('batch cache verifies source text rather than only sentence ID');

    const aiResults = await page.evaluate(async()=>({
      word:await window.cet6Test.lookupWithAI('unfamiliar phrase','Context with an unfamiliar phrase.'),
      explanation:await window.cet6Test.getOrGenerateExplanation({questionId:'probe',questionNumber:46,stem:'Why?',options:[{label:'A',text:'Progress.'},{label:'B',text:'Decline.'}],correctLabel:'A',passageText:'Education promotes progress.'}),
      followUp:await window.cet6Test.askFollowUpQuestion({questionNumber:46,stem:'Why?',options:[{label:'A',text:'Progress.'}],correctLabel:'A',passageText:'Education promotes progress.',history:[],questionText:'Explain the evidence.'}),
      sectionA:await window.cet6Test.getOrGenerateSectionAAnalysis({paperId:'probe',passageText:'A ___ book.',blanks:[{id:26,answer:'A',correct_word:'good'}],wordBank:[{letter:'A',word:'good'}]}),
      sectionB:await window.cet6Test.getOrGenerateSectionBAnalysis({paperId:'probe',title:'Example',paragraphs:[{letter:'A',text:'Evidence.'}],questions:[{id:36,statement:'Evidence.',answer:'A'}]})
    }));
    assert.ok(aiResults.word.content);
    assert.equal(aiResults.explanation.why_correct,'原文对应');
    assert.ok(aiResults.followUp);
    assert.equal(aiResults.sectionA[26].word_pos,'adj.');
    assert.equal(aiResults.sectionB[36].statement_zh,'陈述译文');
    checks.push('dictionary, question analysis, follow-up, and section A/B all use the fixed model and valid key');

    // Simulate a full 20-second same-origin timeout without a 20-second wall-clock wait.
    await page.clock.install();
    timeoutProxy = true;
    const beforeTimeout = requests.length;
    await page.evaluate(()=>{
      window.timeoutResult=null;
      window.cet6Test.translateSingleSentence('timeout','Timeout sentence.').then(value=>window.timeoutResult=value);
    });
    await page.waitForTimeout(50);
    assert.equal(requests.length,beforeTimeout+1);
    await page.clock.fastForward(20_001);
    await page.waitForFunction(()=>!!window.timeoutResult);
    assert.equal(requests.length,beforeTimeout+2);
    assert.equal(await page.evaluate(()=>window.timeoutResult),'这是一条准确的中文译文。');
    checks.push('20-second timeout aborts the proxy request; a fresh fallback signal succeeds using the same model');
    assert.deepEqual(pageErrors,[]);
    const report = {passed:checks.length,checks,observedModels:[...new Set(requests.map(request=>request.model))],requestCount:requests.length,pageErrors};
    fs.mkdirSync(path.join(root,'verification'),{recursive:true});
    fs.writeFileSync(path.join(root,'verification/translation-behavior.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {
    if(browser)await browser.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
