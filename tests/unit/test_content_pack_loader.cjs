// 内容包加载运行时：内存 → IndexedDB → 网络三级读取、并发去重、摘要校验、失败语义与缓存清理（真实浏览器 + 本地静态服务器）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { servePack, packRoot } = require('../helpers/pack_fixture.cjs');
const root = path.resolve(__dirname, '../..');
const fixture = buildSync({stdin: {resolveDir: root, loader: 'ts', contents: "import * as loader from './src/services/contentPack/packLoader'; import * as cache from './src/services/contentPack/packCache'; import * as index from './src/services/contentPack/packIndex'; window.fixture={...loader,...cache,...index};"}, bundle: true, write: false, format: 'iife', platform: 'browser'}).outputFiles[0].text;
const readingId = 'cet6_2016-06_01', listeningId = 'cet6_2016-12_01', silentId = 'cet6_2026-06_03', brokenId = 'cet6_2017-06_01', tamperedId = 'cet6_2017-06_02';
const diskChunk = (id, file) => JSON.parse(fs.readFileSync(path.join(packRoot, 'papers', id, file), 'utf8'));
(async () => {
  let server, browser;
  const hits = [];
  try {
    server = http.createServer((req, res) => {
      const url = req.url || '';
      if (url.startsWith('/data/packs/')) hits.push(url.split('?')[0]);
      if (url.includes(`/${brokenId}/`)) { res.statusCode = 500; return res.end('boom'); }
      if (url.includes(`/${tamperedId}/`)) { res.setHeader('Content-Type', 'application/json'); return res.end('{"paper_id":"tampered","passages":[]}'); }
      if (!servePack(req, res)) res.end('<!doctype html><title>Content pack loader</title>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
    const page = await browser.newPage();
    const warnings = [];
    page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.addScriptTag({content: fixture});
    const count = path => hits.filter(h => h.endsWith(path)).length;

    // 1. 冷启动：网络拉取、校验、可同步 peek
    const cold = await page.evaluate(async id => {
      const f = window.fixture;
      const before = f.peekPaperUnit('reading', id);
      const data = await f.loadPaperUnit('reading', id);
      return {before: before === undefined, same: f.peekPaperUnit('reading', id) === data, paperId: data.paper_id, passages: data.passages.length};
    }, readingId);
    assert.deepEqual(cold, {before: true, same: true, paperId: readingId, passages: diskChunk(readingId, 'reading.json').passages.length});
    assert.equal(count(`${readingId}/reading.json`), 1);

    // 2. 内存命中：不发请求
    await page.evaluate(id => window.fixture.loadPaperUnit('reading', id), readingId);
    assert.equal(count(`${readingId}/reading.json`), 1);

    // 3. 并发去重：同一分块三个并发请求只发一次网络
    const concurrent = await page.evaluate(async id => (await Promise.all([1, 2, 3].map(() => window.fixture.loadPaperUnit('listening', id)))).map(x => x.paper_id), listeningId);
    assert.deepEqual(concurrent, [listeningId, listeningId, listeningId]);
    assert.equal(count(`${listeningId}/listening.json`), 1);

    // 4. IndexedDB 命中：清空内存后二次进入不再访问网络，内容与磁盘分块一致
    await page.waitForTimeout(300);
    const persisted = await page.evaluate(async id => {
      window.fixture.resetPackMemory();
      const data = await window.fixture.loadPaperUnit('listening', id);
      return JSON.stringify(data);
    }, listeningId);
    assert.equal(count(`${listeningId}/listening.json`), 1, 'second entry must come from IndexedDB');
    assert.equal(persisted, JSON.stringify(diskChunk(listeningId, 'listening.json')));

    // 5. 清单中不存在的卷 / 题型返回 null，不发请求
    const missing = await page.evaluate(async ({silentId}) => {
      const f = window.fixture;
      return [await f.loadPaperUnit('listening', silentId), await f.loadPaperUnit('reading', 'no_such_paper'), await f.loadPaperUnit('reading', silentId, 'unknown-pack')];
    }, {silentId});
    assert.deepEqual(missing, [null, null, null]);
    assert.equal(count(`${silentId}/listening.json`), 0);

    // 6. 服务端故障：抛出带上下文的 PackLoadError，且不会污染内存缓存；ensurePaperUnits 只统计失败数
    const failure = await page.evaluate(async ({brokenId, readingId}) => {
      const f = window.fixture;
      let error;
      try { await f.loadPaperUnit('reading', brokenId) } catch (e) { error = e }
      const failed = await f.ensurePaperUnits([{kind: 'reading', paperId: brokenId}, {kind: 'reading', paperId: readingId}]);
      return {name: error?.name, message: error?.message, peek: f.peekPaperUnit('reading', brokenId), failed, ok: !!f.peekPaperUnit('reading', readingId)};
    }, {brokenId, readingId});
    assert.equal(failure.name, 'PackLoadError');
    assert.match(failure.message, new RegExp(`reading/${brokenId}`));
    assert.equal(failure.peek, undefined);
    assert.equal(failure.failed, 1);
    assert.equal(failure.ok, true);

    // 7. 摘要不符（应用与内容部署错位）：内置包采用线上副本并告警，但不写入缓存，下次仍会重新校验
    const tampered = await page.evaluate(async id => {
      const f = window.fixture;
      const data = await f.loadPaperUnit('reading', id);
      await new Promise(resolve => setTimeout(resolve, 300));
      f.resetPackMemory();
      await f.loadPaperUnit('reading', id);
      return data.paper_id;
    }, tamperedId);
    assert.equal(tampered, 'tampered');
    assert.ok(count(`${tamperedId}/reading.json`) >= 4, 'unverified chunks are never persisted: every load retries the network');
    assert.ok(warnings.some(text => text.includes('differs from the bundled index')));

    // 8. 严格模式（外部/导入包）：摘要不符直接拒绝
    const strict = await page.evaluate(async ({tamperedId}) => {
      const f = window.fixture, base = f.builtinManifest;
      f.registerPackSource({manifest: {...base, id: 'external-pack'}, baseUrl: '/data/packs/cet6-builtin/', integrity: 'strict'});
      try { await f.loadPaperUnit('reading', tamperedId, 'external-pack'); return 'accepted' } catch (e) { return e.name }
    }, {tamperedId});
    assert.equal(strict, 'PackLoadError');

    // 9. 缓存清理：清单不再引用的旧版本记录被淘汰，仍在用的保留
    const pruned = await page.evaluate(async ({readingId}) => {
      const f = window.fixture;
      await f.writeCachedChunk('prune-pack', 'papers/a.json', 'old', {x: 1});
      await f.writeCachedChunk('prune-pack', 'papers/b.json', 'keep', {x: 2});
      await f.writeCachedChunk('prune-pack', 'papers/gone.json', 'zzz', {x: 3});
      const removed = await f.pruneCachedChunks('prune-pack', new Map([['papers/a.json', 'new'], ['papers/b.json', 'keep']]));
      return {removed, a: await f.readCachedChunk('prune-pack', 'papers/a.json', 'old'), b: await f.readCachedChunk('prune-pack', 'papers/b.json', 'keep'), gone: await f.readCachedChunk('prune-pack', 'papers/gone.json', 'zzz')};
    }, {readingId});
    assert.deepEqual(pruned, {removed: 2, a: undefined, b: {x: 2}, gone: undefined});

    console.log('PASS: content pack loader serves chunks memory → IndexedDB → network, dedupes concurrent loads, verifies sha256, fails with context, and prunes stale cache.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => { console.error(error); process.exit(1); });
