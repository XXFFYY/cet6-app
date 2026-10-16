const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {build} = require('esbuild');
const {parse, compileScript} = require('@vue/compiler-sfc');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');

(async () => {
  const code = (await build({
    stdin: {resolveDir: root, loader: 'ts', contents: `
      import {createApp} from 'vue';
      import {createPinia, setActivePinia} from 'pinia';
      import Review from './src/components/VocabularyReviewModal.vue';
      import Bank from './src/components/SectionABankedCloze.vue';
      import Lookup from './src/components/GlobalLookupModal.vue';
      import {usePaperStore} from './src/stores/paperStore';
      import * as storage from './src/services/storage';
      import * as selection from './src/services/customSelection';
      const pinia = createPinia(); setActivePinia(pinia);
      let app;
      window.fixture = {...storage, ...selection, store: usePaperStore(),
        mount(kind, props = {}) { app?.unmount(); app = createApp({review: Review, bank: Bank, lookup: Lookup}[kind], props); app.use(pinia); app.mount('#fixture'); },
        unmount() { app?.unmount(); app = undefined; }
      };`},
    bundle: true, write: false, platform: 'browser', format: 'iife',
    plugins: [{name: 'sfc-fixtures', setup(build) {
      build.onLoad({filter: /\.vue$/}, args => {
        if (!['VocabularyReviewModal.vue', 'SectionABankedCloze.vue', 'GlobalLookupModal.vue', 'DefinitionList.vue'].includes(path.basename(args.path))) return {contents: 'export default {render: () => null}'};
        const {descriptor} = parse(fs.readFileSync(args.path, 'utf8'), {filename: args.path});
        return {contents: compileScript(descriptor, {id: args.path, inlineTemplate: true}).content, loader: 'ts'};
      });
      build.onResolve({filter: /\/(?:aiTranslate|aiSectionABAnalysis|speech|studyDuration|cpa)$/}, args => ({path: path.basename(args.path), namespace: 'test-services'}));
      build.onLoad({filter: /.*/, namespace: 'test-services'}, args => ({contents: {
        aiTranslate: 'export const preloadTranslations = async () => {}; export const getSyncTranslation = () => null; export const translateTextItems = async () => ({});',
        aiSectionABAnalysis: 'export const getOrGenerateSectionAAnalysis = async () => ({});',
        speech: 'export const isSingleWord = () => true; export const isSpeakableText = () => true; export const playWordAudio = () => {}; export const stopWordAudio = () => {};',
        studyDuration: 'export const createStudyDurationTracker = () => ({start(){}, sync(){}, async stop(){}});',
        cpa: 'export class CPARequestError extends Error {} export const requestCPA = options => window.lemmaAI(options);'
      }[args.path]}));
    }}]
  })).outputFiles[0].text;
  let server, browser;
  try {
    server = http.createServer((_req, res) => {res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><div id="fixture"></div>');});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.addScriptTag({content: code});
    await page.evaluate(() => { window.lemmaAI = async () => JSON.stringify({definitions: [{pos: 'vt.', meaning: '奉承'}], currentIndex: 0, lemma: 'flatter'}); window.alert = () => {}; });

    // Inspect the actual front subtree: hidden back-face text must never be counted as front content.
    for (const context of ['', 'An unrelated sentence.', 'A flattering remark.']) {
      for (const mode of ['flashcard', 'cloze']) {
        await page.evaluate(({context, mode}) => window.fixture.mount('review', {
          words: [{word: 'flattering', lemma: 'flattering', sentence_context: context, sense_zh: 'vt. 奉承', added_at: 1}],
          resumeState: {mode}
        }), {context, mode});
        const front = page.locator('.review-card-face:not(.review-card-back)');
        assert.equal(await front.locator('.answer-panel,.answer-meaning,.word-details,.meaning-hint').count(), 0);
        assert.doesNotMatch(await front.textContent(), /奉承|原形|词性|vt\./);
        assert.equal(await page.locator('.rating-button.good').isDisabled(), true);
        const hasTarget = context === 'A flattering remark.';
        assert.equal(await front.locator('.recall-context').count(), hasTarget ? 1 : 0);
        assert.equal(await front.locator('.recall-word').count(), hasTarget && mode === 'cloze' ? 0 : 1);
        if (!hasTarget) assert.equal(await front.locator('.word-audio-button').count(), 1);
        if (hasTarget && mode === 'cloze') assert.doesNotMatch(await front.locator('.recall-context').textContent(), /flattering/);
        await page.locator('.recall-card').click();
        const back = page.locator('.review-card-face:not([inert])');
        assert.match(await back.locator('.answer-panel').textContent(), /奉承.*原形flatter.*词性vt\./s);
        if (hasTarget) assert.equal(await back.locator('.recall-context').textContent(), context);
        assert.equal(await page.locator('.rating-button.good').isDisabled(), false);
      }
    }

    await page.evaluate(() => {
      const s = window.fixture.store;
      s.currentPaper = {paper_id: 'fixture-bank', meta: {title: 'Fixture'}, units: []};
      s.currentSectionA = {passage: 'A [26] remark can [27] someone. Another [28] example.',
        word_bank: [{letter: 'A', word: 'flattering'}, {letter: 'B', word: 'delight'}, {letter: 'C', word: 'spare'}, {letter: 'D', word: 'ordinary'}, {letter: 'E', word: 'missing'}],
        blanks: [{id: 26, answer: 'A', correct_word: 'flattering'}, {id: 27, answer: 'B'}, {id: 28, answer: 'X', correct_word: 'ordinary'}, {id: 29, answer: 'E', correct_word: 'missing'}]};
      s.activeNav = 'reading'; s.isWorkspaceActive = true; s.readingSectionMode = 'sectionA';
      s.selectedBlankId = 27; s.sectionAAnswers = {27: 'C'};
      window.fixture.mount('bank');
    });
    for (const [letter, expected] of [['A', 'A flattering remark can delight someone.'], ['C', ''], ['D', 'Another ordinary example.'], ['E', '']]) {
      await page.locator(`.word-pill-btn[data-letter="${letter}"]`).dispatchEvent('pointerdown', {button: 0, pointerId: 1, isPrimary: true});
      await page.waitForFunction(() => window.fixture.customSelectionState.active);
      await page.dispatchEvent('body', 'pointerup', {pointerId: 1});
      await page.waitForFunction(() => !window.fixture.customSelectionState.loading);
      const selection = await page.evaluate(() => ({...window.fixture.customSelectionState}));
      assert.equal(selection.contextSentence, expected, letter);
      if (expected) { assert.equal(selection.contextSource.snippet, expected); assert.ok(selection.contextSource.sentenceId); }
      else assert.equal(selection.contextSource, undefined, 'Distractors and missing sentences have no locator, even with a selected/filled blank');
      if (letter === 'A' || letter === 'C') {
        const entry = await page.evaluate(async () => {
          const f = window.fixture, word = f.customSelectionState.text;
          await f.saveCurrentSelectionToNotebook();
          return (await f.getDB()).get('vocabulary', word);
        });
        assert.equal(entry.sentence_context, expected);
        if (letter === 'A') assert.equal(entry.lemma, 'flatter');
        else assert.equal(entry.contextSource, undefined);
      }
      await page.evaluate(() => window.fixture.dismissCustomSelection());
    }
    // Fast collection remains available while contextual AI is still pending.
    const fast = await page.evaluate(async () => {
      const f = window.fixture;
      window.lemmaAI = () => new Promise(resolve => {window.finishLemmaAI = resolve;});
      f.store.globalLookupWord = '';
      const pending = f.store.openGlobalLookup('flattering', 'Fast lookup context.');
      const initial = {lemma: f.store.globalLookupLemma, loading: f.store.globalLookupLoading};
      f.mount('lookup');
      document.querySelector('.footer-btn.primary').click();
      await new Promise(resolve => setTimeout(resolve, 20));
      window.finishLemmaAI(JSON.stringify({definitions: [{meaning: '奉承'}], currentIndex: 0, lemma: 'flatter'}));
      await pending;
      return {...initial, saved: await (await f.getDB()).get('vocabulary', 'flattering')};
    });
    assert.equal(fast.lemma, 'flatter'); assert.equal(fast.loading, false); assert.equal(fast.saved.lemma, 'flatter');

    // An AI-only lemma must survive both the popover and full lookup save paths.
    const saved = await page.evaluate(async () => {
      const f = window.fixture;
      window.lemmaAI = async options => JSON.stringify({definitions: [{pos: 'n.', meaning: '呈现'}], currentIndex: 0, lemma: JSON.parse(options.messages[1].content).word === 'geese' ? 'goose' : 'render'});
      await f.triggerCustomSelection({instanceId: 'ai-lemma', text: 'renderings', contextSentence: '', rect: {}, onClear() {}});
      await f.saveCurrentSelectionToNotebook();
      f.dismissCustomSelection();
      await f.store.openGlobalLookup('geese', '');
      f.mount('lookup');
      document.querySelector('.footer-btn.primary').click();
      await new Promise(resolve => setTimeout(resolve, 20));
      const db = await f.getDB();
      return {popover: await db.get('vocabulary', 'renderings'), full: await db.get('vocabulary', 'geese')};
    });
    assert.equal(saved.popover.lemma, 'render'); assert.equal(saved.full.lemma, 'goose');
    for (const entry of Object.values(saved)) {assert.equal(entry.sentence_context, ''); assert.equal(entry.contextSource, undefined);}
    await page.evaluate(() => window.fixture.unmount());
    assert.deepEqual(errors, []);
    console.log('PASS: real review faces in both modes with missing/unrelated/valid context; correct and distractor bank long presses; completed source snapshots; fast and AI lemma persistence through both save paths');
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
