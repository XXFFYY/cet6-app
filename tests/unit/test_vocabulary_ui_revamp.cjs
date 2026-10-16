const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {build} = require('esbuild');
const {parse, compileScript, compileStyle} = require('@vue/compiler-sfc');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');

(async () => {
  const styles = [fs.readFileSync(path.join(root, 'src/style.css'), 'utf8')];
  const fixture = (await build({
    stdin: {resolveDir: root, loader: 'ts', contents: `
      import {createApp, h} from 'vue';
      import {createPinia, setActivePinia} from 'pinia';
      import View from './src/components/VocabularyView.vue';
      import ActionBar from './src/components/StudyActionBar.vue';
      import {usePaperStore} from './src/stores/paperStore';
      import {useShanbayStore} from './src/stores/shanbayStore';
      import {useVocabularyHubStore} from './src/stores/vocabularyHubStore';
      import {useVocabularyNotebookStore} from './src/stores/vocabularyNotebookStore';
      import * as storage from './src/services/storage';
      const pinia = createPinia();setActivePinia(pinia);
      const core = useShanbayStore(), hub = useVocabularyHubStore(), notebook = useVocabularyNotebookStore(), paper = usePaperStore();
      let app;
      window.fixture = {...storage, core, hub, notebook, paper, mount(rating = false) {
        app?.unmount(); app = createApp(rating ? {render: () => h('section', {class: 'shanbay-study-dialog study-theme'}, [h(ActionBar, {
          phase: 'hidden', context: {sessionId: 's', vocabularyId: 'v', revision: 0}, mutation: 'idle', pendingRating: null,
          error: null, isFinalCandidate: false, locked: false, hintShown: false
        })])} : View); app.use(pinia);app.mount('#app');
      }};`},
    bundle: true, write: false, format: 'iife', platform: 'browser',
    plugins: [{name: 'vocabulary-sfc', setup(build) {
      build.onLoad({filter: /\.vue$/}, args => {
        const {descriptor} = parse(fs.readFileSync(args.path, 'utf8'), {filename: args.path});
        const id = 'test-' + path.basename(args.path).replace(/[^a-z]/gi, '');
        styles.push(...descriptor.styles.map(style => compileStyle({id: 'data-v-' + id, source: style.content, scoped: style.scoped}).code));
        const script = compileScript(descriptor, {id, inlineTemplate: true, genDefaultAs: '__component'}).content;
        return {contents: script + `\n__component.__scopeId = 'data-v-${id}'; export default __component;`, loader: 'ts'};
      });
      build.onLoad({filter: /\.css$/}, args => {styles.push(fs.readFileSync(args.path, 'utf8'));return {contents: '', loader: 'js'};});
    }}]
  })).outputFiles[0].text;
  let server, browser;
  try {
    server = http.createServer((req, res) => {
      const file = path.resolve(root, 'public', '.' + new URL(req.url, 'http://localhost').pathname);
      if (file.startsWith(path.join(root, 'public') + '/') && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader('Content-Type', 'application/json');return fs.createReadStream(file).pipe(res);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');res.end('<!doctype html><div id="app" style="display:flex;height:100dvh"></div>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({viewport: {width, height: 844}}), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.addStyleTag({content: styles.join('\n')});
      await page.addScriptTag({content: fixture});
      await page.evaluate(async () => {
        const f = window.fixture;
        const db = await f.getDB(), tx = db.transaction('vocabulary', 'readwrite');
        for (let i=0;i<40;i++) await tx.store.put({word: `example-${i}`, lemma: `example-${i}`, sense_zh: '测试释义',
          sentence_context: '', added_at: i+1, stage: 0, next_review_at: 1, review_count: 0});
        await tx.done;
        f.mount();
      });
      await page.waitForFunction(() => window.fixture.core.book && !window.fixture.core.loading && document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready === 'true');
      const hub = page.getByTestId('vocabulary-hub'), scroller = page.getByTestId('vocabulary-scroller');
      assert.equal(await hub.getAttribute('data-page'), 'overview');
      assert.equal(await hub.getByTestId('vocabulary-search').count(), 0);
      assert.equal(await hub.getByTestId('vocabulary-list').count(), 0);
      assert.equal(await hub.locator('.daily-task small').count(), 0);
      assert.doesNotMatch(await hub.textContent(), /本机/);
      assert.match(await page.getByTestId('book-completion-estimate').textContent(), /约 \d+ 天.*完成/);
      await page.getByTestId('batch-setting-trigger').click();
      const batch = page.getByTestId('batch-setting-panel');
      for (const ratio of ['1:2', '1:3', '1:4']) {
        await batch.getByRole('radio', {name: `新学与复习 ${ratio}${ratio==='1:3'?' 推荐':''}`, exact: true}).click();
        assert.equal(await batch.count(), 1);
        assert.equal(await batch.locator('[role="radio"][aria-checked="true"] strong').textContent(), ratio);
      }
      await page.keyboard.press('Escape');
      await page.getByTestId('view-core-words').click();
      assert.equal(await hub.getAttribute('data-page'), 'list');
      assert.equal(await page.getByTestId('core-action-card').count(), 0);
      assert.equal(await hub.getByTestId('vocabulary-search').count(), 1);
      assert.equal(await hub.getByTestId('vocabulary-list').locator('[data-word-id]').count(), 30);
      await scroller.evaluate(el => {el.scrollTop=300;});
      await page.locator('.word-filters button').filter({hasText: '未学'}).evaluate(el => el.click());
      assert.equal(await scroller.evaluate(el => el.scrollTop), 300, 'Filtering preserves scroll when enough rows remain');
      const snapshot = () => page.evaluate(async () => {
        const f = window.fixture, db = await f.getDB(), keys = await db.getAllKeys('settings'), values = await db.getAll('settings');
        return JSON.stringify({progress: f.core.progress, session: f.core.session, daily: f.core.daily,
          settings: keys.flatMap((key,index) => String(key).startsWith('shanbay:') || String(key).startsWith('study-duration:') ? [[key, values[index]]] : [])});
      });
      const before = await snapshot();
      const row = hub.getByTestId('vocabulary-list').locator('[data-word-id]').nth(3);
      await row.click();
      const detail = page.getByTestId('vocabulary-word-detail');
      await detail.waitFor();
      assert.equal(await page.locator('.shanbay-study-dialog').count(), 0);
      assert.equal(await detail.locator('.detail-pronunciations>div').count(), 2);
      assert.ok(await detail.locator('.detail-definitions p').count());
      assert.equal(await detail.getByRole('button', {name: /下一|认识|加入|收藏|完成/}).count(), 0);
      assert.equal(await snapshot(), before, 'Read-only details never mutate progress, sessions, daily counts or duration');
      const afterClickTop = await scroller.evaluate(el=>el.scrollTop);
      await detail.getByRole('button', {name:'返回词表',exact:true}).click();
      assert.equal(await scroller.evaluate(el=>el.scrollTop), afterClickTop, 'Closing detail preserves the list position');
      await page.getByRole('button', {name:'返回词汇主页',exact:true}).click();
      assert.equal(await hub.getAttribute('data-page'), 'overview');
      assert.equal(await hub.getByTestId('vocabulary-list').count(), 0);
      await page.getByTestId('view-core-words').click();
      await page.waitForFunction(expected=>document.querySelector('[data-testid="vocabulary-scroller"]').scrollTop===expected,afterClickTop,{timeout:5000});
      assert.equal(await scroller.evaluate(el=>el.scrollTop), afterClickTop, 'Reopening a list restores its position');
      await page.getByRole('button', {name:'返回词汇主页',exact:true}).click();
      await page.getByRole('tab', {name:'语境生词本',exact:true}).click();
      assert.equal(await hub.getByTestId('vocabulary-list').count(), 0);
      assert.equal(await page.locator('.batch-select select').count(), 0);
      assert.doesNotMatch(await hub.textContent(), /本机/);
      await page.evaluate(()=>{window.fixture.notebook.error='测试读取失败';});
      assert.match(await hub.getByRole('alert').textContent(), /测试读取失败/);
      await page.evaluate(()=>{window.fixture.notebook.error='';});
      await page.getByTestId('notebook-batch-trigger').click();
      const notebookBatch = page.getByTestId('notebook-batch-panel');
      assert.deepEqual(await notebookBatch.locator('[role="option"] strong').allTextContents(), ['5 词','10 词','15 词','20 词','30 词','40 词']);
      assert.equal(await notebookBatch.locator('[role="radio"],.batch-estimate').count(), 0);
      await notebookBatch.getByRole('option', {name:'40 词',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.fixture.hub.state.notebook.batchSize), 40);
      await page.getByTestId('view-notebook-words').click();
      assert.equal(await page.getByTestId('notebook-action-card').count(), 0);
      assert.equal(await hub.getByTestId('vocabulary-list').locator('.word-card').count(), 40);
      await scroller.evaluate(el=>{el.scrollTop=400;});
      await page.locator('.word-filters button').filter({hasText:'待复习'}).evaluate(el=>el.click());
      assert.equal(await scroller.evaluate(el=>el.scrollTop), 400);
      await page.getByRole('button', {name:'返回词汇主页',exact:true}).click();
      assert.equal(await hub.getByTestId('vocabulary-search').count(), 0);
      await page.evaluate(()=>window.fixture.mount(true));
      const heights = await page.locator('.shanbay-rating-buttons .study-button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().height));
      assert.deepEqual(heights,[56,56]);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS: minimal overviews, explicit completion estimate, persistent ratio popover, both secondary lists, scroll-preserving filters, read-only details without progress changes, custom notebook sizes and 56px rating controls at 320/390/1280px');
  } finally {
    await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
