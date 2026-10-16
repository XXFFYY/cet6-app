// npm run build && PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_vocabulary_scroll_switch.cjs
// Defaults to the public preview; TEST_URL can select a local server for diagnosis.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const url = process.env.TEST_URL || 'http://82.157.95.75:8080/files/cet6-app.html';
const hash = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const expectedHash = hash(fs.readFileSync(path.join(root, 'dist/index.html')));
const fixture = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "import * as storage from './src/services/storage';window.scrollFixture=storage;" },
  bundle: true, write: false, format: 'iife', platform: 'browser'
}).outputFiles[0].text;
const metrics = [], errors = [];

(async () => {
  let browser, page;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
      page = await context.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', error => errors.push(error.message));
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      assert.equal(response.status(), 200);
      assert.equal(hash(await response.body()), expectedHash, 'The public preview must serve the current build');
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
      const scroller = page.getByTestId('vocabulary-scroller');
      const hub = page.getByTestId('vocabulary-hub');
      const coreTab = page.getByRole('tab', { name: '核心词书', exact: true });
      const notebookTab = page.getByRole('tab', { name: '语境生词本', exact: true });
      await page.waitForFunction(() => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
        return document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready === 'true'
          && pinia._s.get('shanbay').book && !pinia._s.get('shanbay').loading;
      });
      await page.addScriptTag({ content: fixture });
      await page.evaluate(async () => {
        const db = await window.scrollFixture.getDB();
        const tx = db.transaction('vocabulary', 'readwrite');
        for (let i = 0; i < 40; i++) await tx.store.put({
          word: `scroll-word-${String(i).padStart(2, '0')}`, lemma: `scroll-word-${i}`,
          sense_zh: '滚动回归测试生词', sentence_context: 'Keep the overview stable when switching vocabulary tracks.',
          added_at: 100 + i, review_count: 0, stage: 0, next_review_at: 1, lapse_count: 0
        });
        await tx.done;
        await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyNotebook').refresh();
      });
      // Allow the app's initial page transition to finish before measuring absolute geometry.
      await page.waitForTimeout(400);
      const measure = () => scroller.evaluate(el => ({
        scrollTop: el.scrollTop,
        headerTop: el.querySelector('.vocab-header').getBoundingClientRect().top,
        switchTop: el.querySelector('[data-testid="vocabulary-track-switch"]').getBoundingClientRect().top
      }));
      const baseline = await measure();
      assert.equal(baseline.scrollTop, 0);
      await notebookTab.click();
      await page.getByTestId('view-notebook-words').click();
      await scroller.evaluate(el => { el.scrollTop = 200; });
      await page.waitForTimeout(180);
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cet6-vocabulary-hub-v1')).notebook.anchor);
      assert.equal(saved.scrollTop, 200, 'Scrolling the notebook must save the regression fixture');
      await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
      await coreTab.click();
      assert.equal(await hub.getAttribute('data-track'), 'core');
      assert.deepEqual(await measure(), baseline);

      const assertStableSwitch = async (tab, track) => {
        const priorAnchor = await page.evaluate(track => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyHub').state[track].anchor, track);
        // Sample every painted frame, including the frame immediately before the click.
        await page.evaluate(() => {
          window.scrollSwitchFrames = [];
          window.scrollSwitchSampling = true;
          const sample = () => {
            const el = document.querySelector('[data-testid="vocabulary-scroller"]');
            window.scrollSwitchFrames.push({
              track: el.querySelector('[data-testid="vocabulary-hub"]').dataset.track,
              scrollTop: el.scrollTop,
              headerTop: el.querySelector('.vocab-header').getBoundingClientRect().top,
              switchTop: el.querySelector('[data-testid="vocabulary-track-switch"]').getBoundingClientRect().top
            });
            if (window.scrollSwitchSampling) requestAnimationFrame(sample);
          };
          sample();
        });
        await tab.click();
        await page.waitForTimeout(600); // Includes the 100ms anchor-save debounce and tab transitions.
        const frames = await page.evaluate(() => { window.scrollSwitchSampling = false; return window.scrollSwitchFrames; });
        assert.equal(await hub.getAttribute('data-track'), track);
        assert.ok(frames.length >= 10, 'Verify multiple rendered frames');
        for (const frame of frames) {
          assert.equal(frame.scrollTop, 0, JSON.stringify(frame));
          assert.ok(Math.abs(frame.headerTop - baseline.headerTop) <= 0.5, JSON.stringify(frame));
          assert.ok(Math.abs(frame.switchTop - baseline.switchTop) <= 0.5, JSON.stringify(frame));
        }
        const anchor = await page.evaluate(track => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyHub').state[track].anchor, track);
        assert.deepEqual(anchor, priorAnchor, 'Overview switching preserves the separate list position');
        return {
          track, frames: frames.length, maxScrollTop: Math.max(...frames.map(frame => frame.scrollTop)),
          maxHeaderDelta: Math.max(...frames.map(frame => Math.abs(frame.headerTop - baseline.headerTop))),
          maxSwitchDelta: Math.max(...frames.map(frame => Math.abs(frame.switchTop - baseline.switchTop)))
        };
      };
      const switches = [await assertStableSwitch(notebookTab, 'notebook')];

      // A valid old word anchor also must not be restored by an overview tab switch.
      await page.getByTestId('view-notebook-words').click();
      await hub.getByTestId('vocabulary-list').locator('[data-word-id]').nth(10).scrollIntoViewIfNeeded();
      await page.waitForTimeout(180);
      await page.waitForFunction(() => { const anchor=JSON.parse(localStorage.getItem('cet6-vocabulary-hub-v1')).notebook.anchor; return !!anchor.id && anchor.scrollTop>200; });
      const wordAnchor = await page.evaluate(() => JSON.parse(localStorage.getItem('cet6-vocabulary-hub-v1')).notebook.anchor);
      assert.ok(wordAnchor.id && wordAnchor.scrollTop > 200);
      await page.getByRole('button',{name:'返回词汇主页',exact:true}).click();
      await coreTab.evaluate(el => el.click());
      assert.deepEqual(await measure(), baseline);
      switches.push(await assertStableSwitch(notebookTab, 'notebook'));

      // Retry completion of an asynchronous load cannot replay the old notebook position.
      await coreTab.click();
      await page.evaluate(() => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
        pinia._s.get('vocabularyHub').state.notebook.anchor = { offset: 0, scrollTop: 150 };
        pinia._s.get('vocabularyNotebook').loading = true;
        setTimeout(() => { pinia._s.get('vocabularyNotebook').loading = false; }, 250);
      });
      switches.push(await assertStableSwitch(notebookTab, 'notebook'));
      switches.push(await assertStableSwitch(coreTab, 'core'));
      await page.screenshot({ path: path.join(root, `verification/vocabulary-scroll-switch-${viewport.width}.png`), fullPage: true });

      // Cold entry clears both stale pixels and a previously valid saved word anchor.
      await page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('cet6-vocabulary-hub-v1'));
        saved.activeTrack = 'notebook';
        saved.notebook.anchor = { offset: 0, scrollTop: 150 };
        saved.core.anchor = { id: document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay').book.words[0].vocabulary_id, offset: 20, scrollTop: 900 };
        localStorage.setItem('cet6-vocabulary-hub-v1', JSON.stringify(saved));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
      await page.waitForFunction(() => document.querySelector('[data-testid="vocabulary-hub"]')?.dataset.ready === 'true');
      assert.equal(await hub.getAttribute('data-track'), 'core');
      assert.equal(await scroller.evaluate(el => el.scrollTop), 0);
      const anchors = await page.evaluate(() => {
        const state = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('vocabularyHub').state;
        return [state.core.anchor, state.notebook.anchor];
      });
      assert.deepEqual(anchors, [{ offset: 0, scrollTop: 0 }, { offset: 0, scrollTop: 0 }]);
      metrics.push({ viewport, saved, wordAnchor, baseline, switches, coldEntryAtTop: true });
      await context.close();
    }
    assert.deepEqual(errors, []);
    const report = { passed: true, url, sha256: expectedHash, metrics, errors };
    fs.writeFileSync(path.join(root, 'verification/vocabulary-scroll-switch-acceptance.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await page?.screenshot({ path: path.join(root, 'verification/vocabulary-scroll-switch-failure.png'), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(root, 'verification/vocabulary-scroll-switch-acceptance.json'), JSON.stringify({ passed: false, url, metrics, errors, error: String(error) }, null, 2) + '\n');
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
})();
