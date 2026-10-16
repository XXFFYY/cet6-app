const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {build, buildSync} = require('esbuild');
const {parse, compileScript} = require('@vue/compiler-sfc');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');

const mod = {exports: {}};
const code = buildSync({entryPoints: [path.join(root, 'src/services/shanbayStudyPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs'}).outputFiles[0].text;
new Function('module', 'exports', code)(mod, mod.exports);
const {estimateBookCompletion: estimate} = mod.exports;
const originalTimezone = process.env.TZ;
try {
  process.env.TZ = 'Asia/Shanghai';
  const today = new Date(2026, 9, 16, 0, 30).getTime();
  assert.deepEqual(estimate(101, 20, today), {days: 6, dateLabel: '10月22日', label: '约 6 天 (10月22日)'});
  for (const size of [10, 15, 20, 30, 40]) assert.equal(estimate(101, size, today).days, Math.ceil(101 / size));
  assert.equal(estimate(100, 20, today).days, 5);
  assert.equal(estimate(1, 40, today).days, 1);
  for (const remaining of [0, -1, NaN, Infinity]) assert.deepEqual(estimate(remaining, 20, today), {days: 0, dateLabel: '', label: '已学完'});
  for (const invalid of [0, -1, NaN, Infinity]) assert.throws(() => estimate(101, invalid, today), RangeError);
  for (const [date, words, size, expected] of [
    [new Date(2026, 9, 31, 23, 59), 101, 20, '11月6日'],
    [new Date(2026, 11, 30), 101, 20, '2027/1/5'],
    [new Date(2028, 1, 28), 1, 10, '2月29日'],
    [new Date(2027, 1, 28), 1, 10, '3月1日']
  ]) assert.equal(estimate(words, size, date.getTime()).dateLabel, expected);
  process.env.TZ = 'America/New_York';
  assert.equal(estimate(40, 20, new Date(2026, 2, 7, 23, 30).getTime()).dateLabel, '3月9日', 'Spring DST uses calendar days');
  assert.equal(estimate(20, 20, new Date(2026, 9, 31, 23, 30).getTime()).dateLabel, '11月1日', 'Fall DST uses calendar days');
} finally {
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
}

(async () => {
  const styles = [fs.readFileSync(path.join(root, 'src/style.css'), 'utf8'), fs.readFileSync(path.join(root, 'src/styles/study.css'), 'utf8')];
  const fixture = (await build({
    stdin: {resolveDir: root, loader: 'ts', contents: `
      import {createApp, h, reactive} from 'vue';
      import Card from './src/components/ShanbayBookCard.vue';
      import Popover from './src/components/ShanbayBatchSelectPopover.vue';
      let app;
      const state = reactive({plannedReview: 60, plannedNew: 20, bookTitle: 'CET-6 核心单词',
        daily: {date: '2026-10-16', reviewedIds: [], newLearnedIds: [], extraCompletedIds: []},
        dailyDue: 120, extra: false, total: 200, ready: true, learned: 99, learning: 99, mastered: 0,
        unlearned: 101, exampleCount: 0, batchSize: 20, studyRatio: '1:3', loading: false,
        saving: false, error: '', resizeNotice: '', resume: null});
      window.fixture = {state, mount(standalone = false) {
        app?.unmount();
        app = createApp({render: () => standalone ? h(Popover, {batchSize: 20, ratio: '1:3', disabled: false})
          : h(Card, {...state, 'onUpdate:batchSize': value => state.batchSize = value, onRatio: value => state.studyRatio = value})});
        app.mount('#fixture');
      }};`},
    bundle: true, write: false, platform: 'browser', format: 'iife',
    plugins: [{name: 'batch-sfc', setup(build) {
      build.onLoad({filter: /\.vue$/}, args => {
        const {descriptor} = parse(fs.readFileSync(args.path, 'utf8'), {filename: args.path});
        styles.push(...descriptor.styles.map(style => style.content));
        return {contents: compileScript(descriptor, {id: args.path, inlineTemplate: true}).content, loader: 'ts'};
      });
    }}]
  })).outputFiles[0].text;
  let server, browser;
  try {
    server = http.createServer((_req, res) => {res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><div id="fixture" class="study-theme"></div>');});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
    const context = await browser.newContext({timezoneId: 'Asia/Shanghai'});
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.addStyleTag({content: styles.join('\n')});
    await page.addScriptTag({content: fixture});
    await page.evaluate(() => {Date.now = () => new Date(2026, 9, 16, 0, 30).getTime(); window.fixture.mount();});
    const trigger = page.getByTestId('batch-setting-trigger');
    const panel = page.getByTestId('batch-setting-panel');
    assert.match(await page.getByTestId('book-completion-estimate').textContent(), /约 6 天.*10月22日完成/);
    assert.equal(await page.locator('.daily-task small').count(), 0);
    assert.doesNotMatch(await page.getByTestId('core-action-card').textContent(), /本机/);
    await trigger.click();
    assert.deepEqual(await panel.locator('.batch-estimate').allTextContents(), [
      '约 11 天 (10月27日)', '约 7 天 (10月23日)', '约 6 天 (10月22日)', '约 4 天 (10月20日)', '约 3 天 (10月19日)'
    ]);
    assert.match(await panel.textContent(), /剩余 101 词/);
    await panel.getByRole('option').filter({hasText: '30 词'}).click();
    assert.equal(await page.evaluate(() => window.fixture.state.batchSize), 30);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await trigger.click();
    assert.equal(await panel.locator('[role="option"][aria-selected="true"] strong').textContent(), '30 词');
    await panel.getByRole('radio', {name: '新学与复习 1:4'}).click();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true', 'Ratio changes keep the popover open');
    assert.match(await panel.getByRole('option').filter({hasText: '20 词'}).textContent(), /新 20 · 复 80.*约 6 天/);
    // Remaining-word fallbacks and live progress updates must reach the child popover.
    for (const remaining of [undefined, -1, NaN]) {
      await page.evaluate(value => {window.fixture.state.unlearned = value;}, remaining);
      await page.waitForFunction(() => document.querySelector('.completion-note')?.textContent.includes('101'));
      assert.equal(await panel.locator('.batch-estimate').nth(2).textContent(), '约 6 天 (10月22日)');
    }
    await page.evaluate(() => {window.fixture.state.unlearned = undefined; window.fixture.state.learned = 250;});
    await page.waitForFunction(() => document.querySelector('.batch-estimate')?.textContent === '已学完');
    assert.deepEqual(await panel.locator('.batch-estimate').allTextContents(), Array(5).fill('已学完'));
    assert.equal(await panel.locator('.completion-note').count(), 0);
    await page.evaluate(() => {window.fixture.state.unlearned = 0; window.fixture.state.learned = 0;});
    assert.equal(await panel.locator('.batch-estimate').nth(2).textContent(), '已学完', 'Explicit zero wins over total minus learned');
    await page.evaluate(() => {window.fixture.state.unlearned = 1854;});
    await page.keyboard.press('Escape');
    await page.evaluate(() => {Date.now = () => new Date(2026, 11, 30, 23, 30).getTime();});
    await trigger.click();
    assert.equal(await panel.locator('.batch-estimate').nth(2).textContent(), '约 93 天 (2027/4/2)', 'Reopening refreshes the local date');
    for (const viewport of [{width: 320, height: 640}, {width: 390, height: 844}, {width: 1280, height: 900}]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => {
        const bounds = document.querySelector('.shanbay-batch-popover').getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
      });
      const overflow = await panel.evaluate(el => ({panel: el.scrollWidth > el.clientWidth,
        text: [...el.querySelectorAll('.batch-option-details>span')].some(span => span.scrollWidth > span.clientWidth)}));
      assert.deepEqual(overflow, {panel: false, text: false}, `${viewport.width}px compact layout`);
    }
    await page.evaluate(() => window.fixture.mount(true));
    await trigger.click();
    assert.deepEqual(await panel.locator('.batch-estimate').allTextContents(), Array(5).fill('已学完'), 'Standalone prop defaults to zero');
    assert.deepEqual(errors, []);
    console.log('PASS: rounded day counts, zero/invalid remaining counts, month/year/leap/DST boundaries, local date refresh, parent fallback, all five live estimates, selection/ratio behavior and mobile/desktop layout');
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
