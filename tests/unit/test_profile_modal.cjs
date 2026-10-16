const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { build } = require('esbuild');
const { parse, compileScript } = require('@vue/compiler-sfc');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname, '../..');
(async () => {
  const bundle = await build({ stdin: { resolveDir: root, loader: 'ts', contents: `
    import { createApp, h, ref, nextTick } from 'vue';
    import Editor from './src/components/EditProfileModal.vue';
    import * as auth from './src/services/auth';
    const visible = ref(false);
    window.fixture = { ...auth, nextTick, visible, elapsed: 0, started: 0 };
    createApp({ setup() { return () => h('div', [h(Editor, { open: visible.value,
      onSaved() { window.fixture.elapsed = performance.now() - window.fixture.started; visible.value = false },
      onClose() { visible.value = false }
    }), h('p', { id: 'profile' }, auth.currentUser.value?.nickname)]) } }).mount('#app');
  ` }, bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{
    name: 'vue-fixture', setup(build) {
      build.onLoad({ filter: /\.vue$/ }, args => {
        const { descriptor } = parse(fs.readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts' };
      });
      build.onResolve({ filter: /^\.\/(storage|sync)$/ }, args => ({ path: args.path, namespace: 'study-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'study-stub' }, () => ({ contents: 'export async function switchStorageUser(){};export async function syncNow(){}' }));
    }
  }] });
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/fixture.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/fixture.js' ? bundle.outputFiles[0].text : '<!doctype html><div id="app"></div><script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.uploads = [];
      window.fetch = async (url, options) => {
        const user = { id: 'a', email: 'a@example.com', nickname: '原昵称', avatar: '', created_at: 1 };
        if (url === '/api/auth/profile') {
          window.uploads.push(JSON.parse(options.body));
          await new Promise(resolve => setTimeout(resolve, 3000));
          Object.assign(user, JSON.parse(options.body));
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, token: 'token-a', user }) };
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.evaluate(async () => { await window.fixture.login('a@example.com', 'Password1'); window.fixture.visible.value = true; await window.fixture.nextTick(); });
    const modal = page.getByTestId('edit-profile-modal'); await modal.waitFor();
    const result = await page.evaluate(async () => {
      const f = window.fixture, input = document.querySelector('#profile-nickname');
      input.value = '本地立即更新'; input.dispatchEvent(new Event('input', { bubbles: true }));
      const avatar = document.querySelector('input[type=radio][value=sage]');
      avatar.checked = true; avatar.dispatchEvent(new Event('change', { bubbles: true }));
      await f.nextTick();
      f.started = performance.now();
      document.querySelector('form').requestSubmit();
      const state = { elapsed: f.elapsed, closed: !f.visible.value, user: { ...f.currentUser.value },
        cached: JSON.parse(localStorage.getItem(f.PROFILE_CACHE_KEY)), pending: JSON.parse(localStorage.getItem(f.PENDING_PROFILE_KEY)) };
      await f.nextTick();
      const leaving = document.querySelector('.edit-profile-overlay');
      return { ...state, detached: !leaving, leavingInert: leaving?.inert, leavingHidden: leaving?.getAttribute('aria-hidden'), inert: document.querySelector('#app').inert };
    });
    assert.ok(result.closed, 'Save updates visibility synchronously');
    assert.ok(result.detached || (result.leavingInert && result.leavingHidden === 'true'), 'Only an inert visual surface may remain during exit');
    await modal.waitFor({ state: 'detached' });
    assert.ok(result.elapsed < 10, `Save and saved event took ${result.elapsed}ms`);
    assert.equal(result.inert, false);
    for (const value of [result.user, result.cached, result.pending.profile]) {
      assert.equal(value.nickname, '本地立即更新'); assert.equal(value.avatar, 'sage');
    }
    await page.evaluate(() => window.fixture.flushPendingProfile());
    assert.equal(await page.evaluate(() => localStorage.getItem(window.fixture.PENDING_PROFILE_KEY)), null);
    assert.deepEqual(await page.evaluate(() => window.uploads), [{ nickname: '本地立即更新', avatar: 'sage' }]);
    assert.deepEqual(errors, []);
    console.log(`PASS: real Vue editor saved/closed in ${result.elapsed.toFixed(2)}ms (<10ms) with 3000ms upload; immediate user/cache/pending and background completion`);
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
