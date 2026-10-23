const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { parse, compileScript, compileStyle } = require('@vue/compiler-sfc');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const workspace = path.join(root, 'src/components/ListeningWorkspace.vue');
const scope = 'data-v-question-controls';
const descriptor = parse(fs.readFileSync(workspace, 'utf8'), { filename: workspace }).descriptor;
const styles = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8') + '\n'
  + compileStyle({ source: descriptor.styles[0].content, id: scope, scoped: true }).code
  + '\n#app { height:100dvh; display:flex; }';

(async () => {
  // Compile the real workspace, including its setup, template, transition and styles.
  // Only its unrelated child components are stubbed; Pinia and translation services are real.
  const fixture = await build({
    stdin: { resolveDir: root, loader: 'ts', contents: `
      import {createApp,nextTick} from 'vue';
      import {createPinia,setActivePinia} from 'pinia';
      import {usePaperStore} from './src/stores/paperStore';
      import Workspace from './src/components/ListeningWorkspace.vue';
      const pinia=createPinia();setActivePinia(pinia);
      const store=usePaperStore();
      const questions=Array.from({length:6},(_,index)=>({number:index+1,audio_stem:index===1||index===2?null:'What does speaker '+(index+1)+' mean?',options:{A:'First option '+index,B:'Second option '+index,C:'Third option '+index,D:'Fourth option '+index},official_answer:'A',audio_start_ms:index*1000,audio_end_ms:(index+1)*1000}));
      const transcript=[{sentence_id:1,start_ms:0,end_ms:1000,text:'A short conversation.'},{sentence_id:2,start_ms:1000,end_ms:2000,text:'Question 3.'},{sentence_id:3,start_ms:2000,end_ms:3000,text:'What does speaker 3 mean?'}];
      store.currentListeningPaper={paper_id:'question-controls',meta:{title:'Question controls',exam_session:'2026-10'},audio_url:'',sections:[{section_id:'A',title:'Section A',units:[{unit_id:'controls',title:'Conversation 1',audio_start_ms:0,audio_end_ms:9000,questions,transcript}]}]};
      store.currentListeningQuestionNumber=1;
      let app;
      const mount=()=>{app=createApp(Workspace);app.use(pinia);app.mount('#app')};
      mount();window.controlsFixture={store,nextTick,remount:async()=>{app.unmount();await nextTick();mount();await nextTick()}};
    ` },
    plugins: [{ name: 'workspace-sfc', setup(builder) {
      builder.onLoad({ filter: /\.vue$/ }, args => {
        if (args.path !== workspace) return { loader: 'js', contents: "import {h} from 'vue';export default {props:['text'],render(){return h('span',this.text||'')}}" };
        const script = compileScript(descriptor, { id: scope, inlineTemplate: true, genDefaultAs: 'WorkspaceComponent' });
        return { contents: script.content + `\nWorkspaceComponent.__scopeId='${scope}';export default WorkspaceComponent;`, loader: 'ts', resolveDir: path.dirname(workspace) };
      });
    } }],
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }
  });
  const audio = Buffer.alloc(44 + 8000 * 10, 128);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(8000, 28); audio.writeUInt16LE(1, 32); audio.writeUInt16LE(8, 34);
  audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
  let browser, server;
  const checks = [], errors = [], metrics = [];
  try {
    server = http.createServer((req, res) => {
      if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fixture.outputFiles[0].text); }
      if (req.url.startsWith('/audio/')) { res.setHeader('Content-Type', 'audio/wav'); return res.end(audio); }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Listening question controls</title><style>' + styles + '</style><div id="app"></div><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const width of [320, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      const requests = [];
      let releaseTranslation, reportRequest;
      const pendingRequest = new Promise(resolve => { reportRequest = resolve; });
      await page.route('**/v1/chat/completions', async route => {
        const body = route.request().postDataJSON(); requests.push(body);
        if (requests.length === 1) await new Promise(resolve => { releaseTranslation = resolve; reportRequest(); });
        const content = body.messages.at(-1).content.split('\n').map(line => line.replace(/^(\[ITEM_\d+\]) /, '$1 译文：')).join('\n');
        await route.fulfill({ json: { choices: [{ message: { content } }] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => !!window.controlsFixture);
      const bar = page.getByRole('navigation', { name: '本单元题号', exact: true });
      const stem = bar.getByRole('button', { name: '题目', exact: true });
      const translate = bar.getByRole('button', { name: '翻译', exact: true });
      async function state(showStem, showTranslation, hasStem = true) {
        const expectedStem = showStem ? 1 : 0;
        await page.waitForFunction(expected => document.querySelectorAll('.q-stem-hint').length === expected, expectedStem);
        assert.equal(await page.locator('.q-stem-hint').count(), expectedStem);
        assert.equal(await page.locator('.asr-stem').count(), showStem && hasStem ? 1 : 0);
        assert.equal(await page.locator('.stem-translation').count(), showStem && showTranslation && hasStem ? 1 : 0);
        assert.equal(await page.locator('.option-row .option-translation').count(), showTranslation ? 4 : 0);
        assert.equal(await stem.getAttribute('aria-pressed'), String(showStem));
        assert.equal(await translate.getAttribute('aria-pressed'), String(showTranslation));
        assert.equal(await stem.getAttribute('aria-expanded'), String(showStem));
        if (showStem) assert.equal(await page.locator('.q-stem-hint').getAttribute('id'), await stem.getAttribute('aria-controls'));
      }
      await state(false, false); // D: blind listening; no question region or translations.
      assert.equal(requests.length, 0);
      const closedOptionsTop = await page.locator('.options-group').evaluate(el => el.getBoundingClientRect().top);
      await stem.click(); await state(true, false); // C: English question only.
      assert.ok(await page.locator('.options-group').evaluate(el => el.getBoundingClientRect().top) > closedOptionsTop);
      await stem.click(); await state(false, false);
      assert.equal(await page.locator('.options-group').evaluate(el => el.getBoundingClientRect().top), closedOptionsTop, 'closed question must occupy no layout space');
      await translate.click(); await state(false, true); // B: only option translations.
      await pendingRequest;
      await stem.click(); await state(true, true); // A: reveal English + pending Chinese together.
      assert.match(await page.locator('.stem-translation').innerText(), /(?:解析中|speaker 1)/);
      releaseTranslation();
      await page.waitForFunction(() => [...document.querySelectorAll('.option-row .option-translation,.stem-translation')].every(el => el.textContent.includes('译文：')));
      assert.match(await page.locator('.stem-translation').innerText(), /speaker 1/);
      await translate.click(); await state(true, false);
      await translate.click(); await state(true, true);
      await stem.click(); await state(false, true);
      await stem.click(); await state(true, true);
      assert.equal(requests.length, 2, 'question toggles reuse translations, including the existing 20-item batch split');
      checks.push(`${width}: all four DOM combinations, no collapsed layout space, pending-to-ready translation, and cached independent toggles`);

      await bar.getByRole('button', { name: 'Q2', exact: true }).click();
      await state(true, true, false);
      assert.match(await page.locator('.asr-empty').innerText(), /Question 2.*录音提问在音频中播报，结合下方选项作答/);
      await bar.getByRole('button', { name: 'Q3', exact: true }).click();
      await state(true, true);
      assert.match(await page.locator('.asr-stem').innerText(), /speaker 3/);
      assert.match(await page.locator('.stem-translation').innerText(), /speaker 3/);
      const requestCount = requests.length;
      await page.evaluate(() => window.controlsFixture.remount());
      await state(false, true);
      assert.equal(requests.length, requestCount);
      await page.locator('.transcript-toggle-btn').click();
      await page.locator('.transcript-panel').waitFor();
      assert.equal(await page.locator('.listening-quiz-viewport').evaluate(el => el.inert), true);
      await page.locator('.full-transcript-btn').click();
      await stem.click(); await state(true, true);
      assert.equal(await page.locator('.transcript-panel').count(), 0, 'Question button must dismiss full transcript');
      assert.equal(await page.locator('.listening-quiz-viewport').evaluate(el => el.inert), false);
      await stem.click(); await state(false, true);
      await page.locator('.transcript-toggle-btn').click();
      await page.locator('.transcript-panel').waitFor();
      await stem.click(); await state(true, true);
      assert.equal(await page.locator('.transcript-panel').count(), 0, 'Question button must also dismiss half transcript');
      await stem.click(); await state(false, true);
      const layout = await bar.evaluate(el => {
        const b = el.getBoundingClientRect(), actions = el.querySelector('.bar-actions-right').getBoundingClientRect();
        const buttons = [...el.querySelectorAll('.bar-toggle-btn')].map(button => { const r = button.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, height:r.height }; });
        const pills = el.querySelector('.unit-question-pills');
        return { width:b.width, actionsRight:actions.right, viewport:innerWidth, buttons, overflow:el.scrollWidth > el.clientWidth, scrollable:pills.scrollWidth > pills.clientWidth };
      });
      assert.equal(layout.overflow, false);
      assert.ok(layout.actionsRight <= width);
      assert.equal(layout.buttons[0].top, layout.buttons[1].top);
      assert.ok(layout.buttons.every(button => button.height >= 36 && button.left >= 0 && button.right <= width));
      if (width < 600) assert.equal(layout.scrollable, true, 'only the question pills scroll on narrow screens');
      metrics.push({ width, ...layout });
      if (width === 390) {
        await page.evaluate(() => {
          const root = document.documentElement.style;
          root.setProperty('--surface-subtle', '#20251f'); root.setProperty('--accent-olive', '#b4c9a6');
          root.setProperty('--ink-muted', '#b5beb0'); root.setProperty('--border-whisper', 'rgba(255,255,255,.15)');
        });
        assert.equal(await translate.evaluate(el => getComputedStyle(el).color), 'rgb(180, 201, 166)', 'active control must follow the theme accent');
        assert.equal(await stem.evaluate(el => getComputedStyle(el).color), 'rgb(181, 190, 176)', 'inactive control must follow the theme secondary color');
      }
      checks.push(`${width}: missing-stem placeholder, question navigation, remount defaults, translation cache, and fixed right controls with scrollable question pills`);
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: checks.length, checks, metrics }, null, 2));
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
