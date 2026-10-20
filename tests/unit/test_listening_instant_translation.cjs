const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { parse, compileScript, compileStyle } = require('@vue/compiler-sfc');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const workspace = path.join(root, 'src/components/ListeningWorkspace.vue');
const scope = 'data-v-listening-instant-trans';
const descriptor = parse(fs.readFileSync(workspace, 'utf8'), { filename: workspace }).descriptor;
const styles = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8') + '\n'
  + compileStyle({ source: descriptor.styles[0].content, id: scope, scoped: true }).code
  + '\n#app { height:100dvh; display:flex; }';

(async () => {
  // 1. Verify bundle data integrity for static listening translations
  const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_listening_bundle.json'), 'utf8'));
  let totalQuestions = 0;
  let totalSentences = 0;
  for (const [pid, paper] of Object.entries(bundle)) {
    for (const section of paper.sections) {
      for (const unit of section.units) {
        for (const sent of (unit.transcript || [])) {
          totalSentences++;
          assert.ok(typeof sent.translation_zh === 'string' && sent.translation_zh.trim().length > 0,
            `${pid}#${unit.unit_id} S${sent.sentence_id} missing translation_zh`);
        }
        for (const q of (unit.questions || [])) {
          totalQuestions++;
          assert.ok(q.options_zh && typeof q.options_zh === 'object',
            `${pid}#${unit.unit_id} Q${q.number} missing options_zh`);
          for (const optKey of ['A', 'B', 'C', 'D']) {
            assert.ok(typeof q.options_zh[optKey] === 'string' && q.options_zh[optKey].trim().length > 0,
              `${pid}#${unit.unit_id} Q${q.number} option ${optKey} missing translation`);
          }
        }
      }
    }
  }
  assert.ok(totalQuestions > 1000, `Expected > 1000 questions, got ${totalQuestions}`);
  assert.ok(totalSentences > 9000, `Expected > 9000 sentences, got ${totalSentences}`);

  // 2. Headless browser test: ensure instant 0ms rendering of static translations
  const fixture = await build({
    stdin: {
      resolveDir: root,
      loader: 'ts',
      contents: `
        import { createApp, nextTick } from 'vue';
        import { createPinia, setActivePinia } from 'pinia';
        import { usePaperStore } from './src/stores/paperStore';
        import Workspace from './src/components/ListeningWorkspace.vue';

        const pinia = createPinia();
        setActivePinia(pinia);
        const store = usePaperStore();

        // Unit with static translations (production content pack scenario)
        const staticQuestions = [
          {
            number: 1,
            audio_stem: 'What is the main topic of the conversation?',
            stem_zh: '对话的主题是什么？',
            options: {
              A: 'Job interview preparation.',
              B: 'Market research techniques.',
              C: 'Salary negotiation.',
              D: 'Company reorganization.'
            },
            options_zh: {
              A: '求职面试准备。',
              B: '市场调研技巧。',
              C: '薪资谈判。',
              D: '公司重组。'
            },
            official_answer: 'B',
            audio_start_ms: 0,
            audio_end_ms: 10000
          }
        ];

        const staticTranscript = [
          { sentence_id: 1, start_ms: 0, end_ms: 3000, text: 'Hello, welcome to our podcast.', translation_zh: '你好，欢迎来到我们的播客节目。' },
          { sentence_id: 2, start_ms: 3000, end_ms: 6000, text: 'Today we discuss market research.', translation_zh: '今天我们讨论市场调研。' }
        ];

        store.currentListeningPaper = {
          paper_id: 'instant-trans-test',
          meta: { title: 'Instant Translation Test', exam_session: '2026-10' },
          audio_url: '',
          sections: [{
            section_id: 'A',
            title: 'Section A',
            units: [{
              unit_id: 'unit_instant',
              title: 'Conversation 1',
              audio_start_ms: 0,
              audio_end_ms: 10000,
              questions: staticQuestions,
              transcript: staticTranscript
            }]
          }]
        };
        store.currentListeningQuestionNumber = 1;

        let app;
        const mount = () => {
          app = createApp(Workspace);
          app.use(pinia);
          app.mount('#app');
        };
        mount();
        window.instantFixture = {
          store,
          nextTick,
          setMissingUnit: () => {
            // Unit with no static translation and provider offline
            store.currentListeningPaper.sections[0].units.push({
              unit_id: 'unit_missing',
              title: 'Conversation 2',
              audio_start_ms: 10000,
              audio_end_ms: 20000,
              questions: [{
                number: 2,
                audio_stem: 'Why did the man miss the train?',
                // no stem_zh
                options: { A: 'Overlept.', B: 'Traffic.', C: 'Flat tire.', D: 'Lost keys.' },
                // no options_zh
                official_answer: 'A',
                audio_start_ms: 10000,
                audio_end_ms: 20000
              }],
              transcript: [
                { sentence_id: 10, start_ms: 10000, end_ms: 15000, text: 'I arrived too late at the station.' }
                // no translation_zh
              ]
            });
            store.setListeningUnit(0, 1);
          }
        };
      `
    },
    plugins: [{
      name: 'workspace-sfc',
      setup(builder) {
        builder.onLoad({ filter: /\.vue$/ }, args => {
          if (args.path !== workspace) {
            return { loader: 'js', contents: "import {h} from 'vue';export default {props:['text'],render(){return h('span',this.text||'')}}" };
          }
          const script = compileScript(descriptor, { id: scope, inlineTemplate: true, genDefaultAs: 'WorkspaceComponent' });
          return { contents: script.content + `\nWorkspaceComponent.__scopeId='${scope}';export default WorkspaceComponent;`, loader: 'ts', resolveDir: path.dirname(workspace) };
        });
      }
    }],
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }
  });

  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(fixture.outputFiles[0].text);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + styles + '</style><div id="app"></div><script src="/fixture.js"></script>');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

  try {
    const page = await browser.newPage();
    let networkTranslationRequests = 0;
    await page.route('**/v1/chat/completions', route => {
      networkTranslationRequests++;
      route.abort();
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => !!window.instantFixture);

    const bar = page.getByRole('navigation', { name: '本单元题号', exact: true });
    const stemBtn = bar.getByRole('button', { name: '题目', exact: true });
    const transBtn = bar.getByRole('button', { name: '翻译', exact: true });

    // Step 1: Open question stem and translation toggle
    await stemBtn.click();
    await transBtn.click();

    // Verify question stem translation rendered IMMEDIATELY
    const stemTrans = page.locator('.stem-translation');
    await stemTrans.waitFor({ state: 'visible' });
    const stemText = await stemTrans.innerText();
    assert.equal(stemText.trim(), '对话的主题是什么？', 'Stem static translation must render instantly');
    assert.ok(!stemText.includes('⏳'), 'Stem must not show loading spinner when static translation exists');

    // Verify option translations rendered IMMEDIATELY
    const optTrans = page.locator('.option-row .option-translation');
    assert.equal(await optTrans.count(), 4);
    const optTexts = await optTrans.allInnerTexts();
    assert.deepEqual(optTexts.map(t => t.trim()), [
      '求职面试准备。',
      '市场调研技巧。',
      '薪资谈判。',
      '公司重组。'
    ], 'Option static translations must render instantly');

    for (const text of optTexts) {
      assert.ok(!text.includes('⏳'), 'Options must not show loading spinner when static translation exists');
    }

    // Zero network requests made for static questions
    assert.equal(networkTranslationRequests, 0, 'No network requests should be made for static questions');

    // Step 2: Open transcript drawer and click translation
    const transcriptToggle = page.locator('.transcript-toggle-btn');
    await transcriptToggle.click();
    await page.locator('.transcript-panel').waitFor({ state: 'visible' });

    const transScriptBtn = page.locator('.transcript-translate-btn');
    await transScriptBtn.click();

    // Verify transcript translations rendered IMMEDIATELY
    const sentenceTrans = page.locator('.transcript-sentence .transcript-translation');
    assert.equal(await sentenceTrans.count(), 2);
    const sentenceTexts = await sentenceTrans.allInnerTexts();
    assert.deepEqual(sentenceTexts.map(t => t.trim()), [
      '你好，欢迎来到我们的播客节目。',
      '今天我们讨论市场调研。'
    ], 'Transcript sentence static translations must render instantly');

    for (const text of sentenceTexts) {
      assert.ok(!text.includes('获取译文中'), 'Transcript must not show loading text when static translation exists');
    }

    // Still zero network requests
    assert.equal(networkTranslationRequests, 0, 'No network requests should be made for static transcript');

    // Step 3: Switch to unit with missing translations when offline / NullAIProvider
    await page.evaluate(() => window.instantFixture.setMissingUnit());
    await page.waitForTimeout(50);

    // Verify graceful fallback without hanging in loading state
    const missingStem = page.locator('.stem-translation');
    if (await missingStem.count() > 0) {
      const missingStemText = await missingStem.innerText();
      assert.ok(!missingStemText.includes('⏳'), 'Missing stem must not hang in loading state when offline');
    }

    const missingOptTrans = page.locator('.option-row .option-translation');
    const missingOptTexts = await missingOptTrans.allInnerTexts();
    for (const text of missingOptTexts) {
      assert.ok(!text.includes('⏳'), 'Missing options must not hang in loading state when offline');
    }

    console.log('Listening instant translation acceptance tests PASSED');
  } finally {
    await browser.close();
    server.close();
  }
})();
