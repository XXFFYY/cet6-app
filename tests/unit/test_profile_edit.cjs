const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const a = { id: 'a', email: 'a@example.com', created_at: 1 };
const b = { id: 'b', email: 'b@example.com', created_at: 2 };
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const ok = user => ({ ok: true, status: 200, json: async () => ({ ok: true, user }) });
(async () => {
  const result = await build({ stdin: { resolveDir: root, loader: 'ts', contents: "export * from './src/services/auth';export * from './src/services/avatars'" }, bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{
    name: 'isolate-study-storage', setup(build) {
      build.onResolve({ filter: /^\.\/(storage|sync)$/ }, args => ({ path: args.path, namespace: 'study-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'study-stub' }, () => ({ contents: 'export async function switchStorageUser(){};export async function syncNow(){}' }));
    }
  }] });
  const originals = { window: global.window, localStorage: global.localStorage, fetch: global.fetch };
  let values, requests, handler;
  function load(reset = true) {
    if (reset) values = new Map();
    requests = [];
    global.window = new EventTarget();
    global.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    handler = async url => url === '/api/auth/login' ? { ...ok(a), json: async () => ({ ok: true, token: 'token-a', user: a }) } : ok(a);
    global.fetch = (url, options) => { requests.push({ url, options }); return handler(url, options); };
    const fixture = { exports: {} };
    new Function('module', 'exports', result.outputFiles[0].text)(fixture, fixture.exports);
    return fixture.exports;
  }
  const cache = api => JSON.parse(values.get(api.PROFILE_CACHE_KEY));
  const pending = api => JSON.parse(values.get(api.PENDING_PROFILE_KEY));
  try {
    let api = load();
    assert.equal(api.AVATAR_PRESETS.length, 8);
    assert.equal(new Set(api.AVATAR_PRESETS.map(p => p.key)).size, 8);
    assert.equal(api.avatarPreset('javascript:alert(1)'), undefined);
    await api.login(a.email, 'Password1');
    assert.deepEqual(cache(api), a, 'Login persists the user');
    let changed = 0; window.addEventListener(api.AUTH_CHANGED_EVENT, () => changed++);
    const upload = deferred(), updated = { ...a, nickname: '积累每一天', avatar: 'sage' };
    handler = () => upload.promise;
    const saved = api.updateProfile({ nickname: ' 积累每一天 ', avatar: 'sage' });
    assert.deepEqual(saved, updated, 'Save returns the local user synchronously');
    assert.deepEqual({ ...api.currentUser.value }, updated);
    assert.deepEqual(cache(api), updated);
    assert.deepEqual(pending(api).profile, { nickname: '积累每一天', avatar: 'sage' });
    assert.equal(changed, 1);
    await Promise.resolve();
    const request = requests.at(-1);
    assert.equal(request.url, '/api/auth/profile');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.Authorization, 'Bearer token-a');
    assert.deepEqual(JSON.parse(request.options.body), pending(api).profile);
    upload.resolve(ok({ ...updated, nickname: '服务端最终昵称' }));
    await api.flushPendingProfile();
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    assert.equal(cache(api).nickname, '服务端最终昵称');
    for (const profile of [{ nickname: '' }, { nickname: ' ' }, { nickname: '字'.repeat(21) }, { avatar: 'javascript:alert(1)' }, { avatar: 'https://example.com/a.png' }, { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }, { avatar: 'data:image/png;base64,PHN2Zz4=' }, { avatar: 'data:image/png;base64,%%%%' }, { avatar: 'x'.repeat(200001) }]) {
      assert.throws(() => api.updateProfile(profile));
    }
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    handler = async () => { throw new Error('offline'); };
    api.updateProfile({ nickname: '😀'.repeat(20), avatar: png });
    await api.flushPendingProfile();
    assert.equal(pending(api).profile.avatar, png);
    assert.equal(cache(api).avatar, png);
    handler = async () => ({ ok: false, status: 503, json: async () => ({ ok: false, error: '暂时不可用' }) });
    api.updateProfile({ nickname: '服务暂不可用也立即保存' });
    await api.flushPendingProfile();
    assert.equal(pending(api).profile.nickname, '服务暂不可用也立即保存');
    console.log('PASS: synchronous state/cache/event, final server reconciliation, validation and silent offline/503 queue');

    // Reload restores the cache before either /me or the upload can resolve.
    api = load(false);
    const me = deferred(), retry = deferred();
    handler = url => url === '/api/auth/me' ? me.promise : retry.promise;
    const init = api.initializeAuth();
    assert.equal(api.currentUser.value.nickname, '服务暂不可用也立即保存');
    assert.equal(await Promise.race([init.then(() => 'ready'), new Promise(r => setTimeout(() => r('blocked'), 10))]), 'ready');
    const flight = api.flushPendingProfile();
    me.resolve(ok(a));
    await api.fetchMe();
    assert.equal(api.currentUser.value.nickname, '服务暂不可用也立即保存', 'Old /me must preserve pending fields');
    retry.resolve(ok({ ...a, ...pending(api).profile }));
    await flight;
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    console.log('PASS: cache hydration and initialization without waiting for network; reload retry and stale /me overlay');

    // A GET started before an edit can finish after its successful POST.
    const oldMe = deferred();
    handler = url => url === '/api/auth/me' ? oldMe.promise : Promise.resolve(ok({ ...a, nickname: '最新昵称', avatar: 'sage' }));
    const fetching = api.fetchMe();
    api.updateProfile({ nickname: '最新昵称', avatar: 'sage' });
    await api.flushPendingProfile();
    oldMe.resolve(ok(a)); await fetching;
    assert.equal(api.currentUser.value.nickname, '最新昵称');
    assert.equal(cache(api).avatar, 'sage');

    // Later edits merge earlier unsent fields and only one POST runs at a time.
    const first = deferred(), second = deferred(); let posts = 0;
    handler = () => (++posts === 1 ? first.promise : second.promise);
    api.updateProfile({ nickname: '第一版', avatar: 'ocean' });
    await Promise.resolve();
    api.updateProfile({ nickname: '第二版' });
    assert.deepEqual(pending(api).profile, { nickname: '第二版', avatar: 'ocean' });
    assert.equal(posts, 1);
    first.resolve(ok({ ...a, nickname: '第一版', avatar: 'ocean' }));
    await new Promise(setImmediate);
    assert.equal(posts, 2);
    assert.equal(api.currentUser.value.nickname, '第二版');
    assert.equal(cache(api).nickname, '第二版');
    second.resolve(ok({ ...a, nickname: '第二版', avatar: 'ocean' })); await api.flushPendingProfile();
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    console.log('PASS: stale GET/POST protection and serialized coalescing of successive partial edits');

    // online must retry even when the cached user is already logged in.
    handler = async () => { throw new Error('timeout'); };
    api.updateProfile({ nickname: '联网自动重试' }); await api.flushPendingProfile();
    handler = async () => ok({ ...a, nickname: '联网自动重试' });
    window.dispatchEvent(new Event('online')); await api.flushPendingProfile();
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    assert.equal(api.currentUser.value.nickname, '联网自动重试');

    // Storage quota failures still allow immediate use and an in-memory upload.
    const write = localStorage.setItem; localStorage.setItem = () => { throw new Error('quota'); };
    handler = async () => ok({ ...a, nickname: '本地空间不足仍可保存' });
    api.updateProfile({ nickname: '本地空间不足仍可保存' }); await api.flushPendingProfile();
    assert.equal(api.currentUser.value.nickname, '本地空间不足仍可保存'); localStorage.setItem = write;

    const stale = deferred(); handler = () => stale.promise;
    api.updateProfile({ nickname: '旧账号请求' }); const oldFlight = api.flushPendingProfile(); await Promise.resolve();
    handler = async () => ({ ...ok(b), json: async () => ({ ok: true, token: 'token-b', user: b }) });
    await api.login(b.email, 'Password1');
    stale.resolve(ok({ ...a, nickname: '旧账号请求' })); await oldFlight;
    assert.equal(api.currentUser.value.id, 'b'); assert.equal(cache(api).id, 'b');
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    const loggingOut = deferred(); handler = () => loggingOut.promise;
    api.updateProfile({ nickname: '退出前请求' }); const logoutFlight = api.flushPendingProfile(); await Promise.resolve();
    handler = async () => ok(b); await api.logout();
    loggingOut.resolve(ok({ ...b, nickname: '退出前请求' })); await logoutFlight;
    assert.equal(api.currentUser.value, null); assert.equal(values.has(api.PROFILE_CACHE_KEY), false);
    assert.equal(values.has(api.PENDING_PROFILE_KEY), false); assert.equal(api.getAuthToken(), '');
    handler = async () => ({ ...ok(b), json: async () => ({ ok: true, token: 'token-b', user: b }) });
    await api.login(b.email, 'Password1');
    handler = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: '登录已失效' }) });
    api.updateProfile({ avatar: 'iris' }); await api.flushPendingProfile();
    assert.equal(api.currentUser.value, null); assert.equal(api.getAuthToken(), '');
    assert.equal(values.has(api.PROFILE_CACHE_KEY), false); assert.equal(values.has(api.PENDING_PROFILE_KEY), false);
    console.log('PASS: online retry, quota fallback, account-switch/logout isolation and silent expired-session cleanup');
  } finally { Object.assign(global, originals); }
})().catch(error => { console.error(error); process.exitCode = 1; });
