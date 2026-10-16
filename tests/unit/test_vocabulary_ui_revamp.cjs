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
      import {createShanbaySession} from './src/services/shanbay';
      const pinia = createPinia();setActivePinia(pinia);
      const core = useShanbayStore(), hub = useVocabularyHubStore(), notebook = useVocabularyNotebookStore(), paper = usePaperStore();
      let app;
      window.fixture = {...storage, createShanbaySession, core, hub, notebook, paper, mount(rating = false) {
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
        return JSON.stringify({progress: f.core.progress, daily: f.core.daily, checkIn: await f.getCheckInState(),
          settings: keys.flatMap((key,index) => String(key).startsWith('shanbay:') || String(key).startsWith('study-duration:') || String(key).startsWith('dashboard:') ? [[key, values[index]]] : [])});
      });
      const row = hub.getByTestId('vocabulary-list').locator('[data-word-id]').nth(3);
      const rowId = await row.getAttribute('data-word-id');
      const detail = page.getByTestId('study-dialog');
      let afterClickTop;
      for (const exit of ['button','close','escape','enter']) {
        // Preserve both the active and suspended saved batch, including a revealed card.
        if (exit === 'close') await page.evaluate(async () => {
          const f=window.fixture, active=f.createShanbaySession(f.core.book,f.core.progress,10), suspended=f.createShanbaySession(f.core.book,f.core.progress,15);
          active.revealed=true;active.rating='good';active.presentation={vocabularyId:active.queueIds[0],expanded:true,scrollTop:123,updatedAt:Date.now()};
          await f.saveShanbayStudySession(active,suspended);await f.core.hydrate();
        });
        await row.scrollIntoViewIfNeeded();
        const beforeTop=await scroller.evaluate(el=>el.scrollTop);
        const before = await snapshot();
        const sessionsBefore = await page.evaluate(()=>JSON.stringify([window.fixture.core.session,window.fixture.core.suspendedSession]));
        await row.click();
        await detail.waitFor();
        assert.equal(await detail.getAttribute('data-phase'),'revealed');
        assert.equal(await detail.locator('.shanbay-meanings').count(),1);
        assert.equal(await detail.getByTestId('confusing-words').count(),1);
        assert.ok(await detail.locator('.shanbay-example').count()>0);
        assert.ok(await detail.locator('.sense-definition.is-exam-frequent').count()>0);
        assert.equal(await detail.locator('.shanbay-rating-buttons,.study-word-status').count(),0);
        assert.equal(await detail.getByRole('button',{name:/下一|完成本组/}).count(),0);
        assert.equal(await detail.locator('.shanbay-word-card').getAttribute('data-word-id'),rowId);
        const primary=detail.getByTestId('study-primary-action');
        assert.equal(await primary.textContent(),'返回词书');
        const sizes=await primary.evaluate(el=>[el.getBoundingClientRect().width,el.parentElement.clientWidth-parseFloat(getComputedStyle(el.parentElement).paddingLeft)-parseFloat(getComputedStyle(el.parentElement).paddingRight)]);
        assert.ok(Math.abs(sizes[0]-sizes[1])<2,'Preview return button fills the action bar');
        assert.equal(await snapshot(),before,'Preview never writes queues, daily targets, progress or duration');
        const rejected=await page.evaluate(async()=>{const c=window.fixture.core;return Promise.all([c.rate('again'),c.correctRating('again'),c.advance(),c.resizeSession(15)]).then(results=>results.every(r=>!r.ok))});
        assert.equal(rejected,true,'Preview rejects study mutations');
        await page.keyboard.press('1');await page.keyboard.press('2');
        if(exit==='button') {
          // Wait through several tracker ticks to detect accidental learning time.
          await page.waitForTimeout(1300);
          await detail.getByRole('button',{name:'加入生词本',exact:true}).click();
          await detail.getByRole('button',{name:'已加入生词本',exact:true}).waitFor();
          assert.equal(await page.evaluate(id=>{const c=window.fixture.core;return window.fixture.notebook.membership(c.book.words.find(w=>w.vocabulary_id===id),c.activeBookId).associated},rowId),true);
          await primary.click();
        } else if(exit==='close') await detail.getByRole('button',{name:'关闭学习，保留已保存进度'}).click();
        else if(exit==='escape') {await detail.getByRole('button',{name:'学习选项',exact:true}).click();await page.keyboard.press('Escape');}
        else {await detail.getByTestId('study-hero-word').focus();await page.waitForTimeout(350);await page.keyboard.press('Enter');}
        await detail.waitFor({state:'detached'});
        assert.equal(await row.evaluate(el=>document.activeElement===el),true,'Return restores focus to the clicked word');
        assert.equal(await snapshot(),before,'Closing preview leaves storage and daily counters unchanged');
        assert.equal(await page.evaluate(()=>JSON.stringify([window.fixture.core.session,window.fixture.core.suspendedSession])),sessionsBefore,'Both original batches are restored exactly');
        afterClickTop=await scroller.evaluate(el=>el.scrollTop);
        assert.equal(afterClickTop,beforeTop,'Return preserves the list scroll anchor');
      }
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
      assert.equal(await hub.getByTestId('vocabulary-list').locator('.word-card').count(), 41);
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
    console.log('PASS: minimal overviews, explicit completion estimate, persistent ratio popover, both secondary lists, scroll-preserving filters, full study breakdown previews without progress, queue, target or duration changes, custom notebook sizes and 56px rating controls at 320/390/1280px');
  } finally {
    await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
