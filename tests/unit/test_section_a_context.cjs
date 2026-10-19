const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const { servePack } = require('../helpers/pack_fixture.cjs');
const sections = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_sections_ab_bundle.json')));
const paperId = 'cet6_2023-12_01';
const blanks = sections[paperId].sectionA.blanks.slice(0, 2);
const answer = blank => blank.correct_word || sections[paperId].sectionA.word_bank.find(word => word.letter === blank.answer).word;
const raw = `The [${blanks[0].id}] and [${blanks[1].id}] remain [99]. [${blanks[0].id}]!`;
const expected = `The ${answer(blanks[0])} and ${answer(blanks[1])} remain [99]. ${answer(blanks[0])}!`;
const fixture = buildSync({stdin: {resolveDir: root, loader: 'ts', contents: "import * as storage from './src/services/storage'; import {completeSectionAContext} from './src/services/sectionAContext';window.fixture={...storage,completeSectionAContext};"}, bundle: true, write: false, format: 'iife', platform: 'browser'}).outputFiles[0].text;
(async () => {
  let server, browser;
  try {
    server = http.createServer((req, res) => { if (!servePack(req, res)) res.end('<!doctype html><title>Section A context</title>') });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.addScriptTag({content: fixture});
    const result = await page.evaluate(async ({paperId, raw}) => {
      const f = window.fixture;
      const source = {paperId, paperTitle: 'Fixture', mode: 'reading', readingSectionMode: 'sectionA', sentenceId: 'sentence-1', snippet: raw};
      const item = {word: 'context-fixture', sentence_context: raw, sense_zh: '测试', contextSource: source};
      await f.saveWordToNotebook(item);
      const db = await f.getDB(), first = await db.get('vocabulary', item.word);
      await f.saveWordToNotebook(item);
      const repeated = await db.get('vocabulary', item.word);
      await f.saveWordToNotebook({...item, word: 'no-snippet', contextSource: {...source, snippet: undefined}});
      const noSnippet = await db.get('vocabulary', 'no-snippet');
      await db.put('vocabulary', {...first, word: 'legacy', sentence_context: raw, contextSource: source, contextSources: [source]});
      await f.saveWordToNotebook({word: 'legacy', sentence_context: 'book context', sense_zh: '书中释义', bookContext: {bookId: 'book', vocabularyId: 'legacy', sourceName: 'Fixture'}});
      const legacy = await db.get('vocabulary', 'legacy');
      return {
        first, repeated, noSnippet, legacy, original: item,
        alias: f.completeSectionAContext(raw, {...source, paperId: 'cet6_2023_12_set1'}),
        unknown: f.completeSectionAContext(raw, {...source, paperId: 'unknown'}),
        otherSection: f.completeSectionAContext(raw, {...source, readingSectionMode: 'sectionB'}),
        listening: f.completeSectionAContext(raw, {...source, mode: 'listening'}),
        unlocated: f.completeSectionAContext(raw),
        complete: f.completeSectionAContext('An intact sentence.', source)
      };
    }, {paperId, raw});
    for (const entry of [result.first, result.repeated, result.noSnippet, result.legacy]) assert.equal(entry.sentence_context, expected);
    for (const entry of [result.first, result.repeated, result.legacy]) {
      assert.equal(entry.contextSource.snippet, expected);
      assert.equal(entry.contextSources[0].snippet, expected);
      assert.equal(entry.contextSources.length, 1, 'Raw and completed versions of one source must deduplicate');
    }
    assert.equal(result.original.sentence_context, raw);
    assert.equal(result.original.contextSource.snippet, raw);
    assert.equal(result.alias, expected);
    for (const key of ['unknown', 'otherSection', 'listening', 'unlocated']) assert.equal(result[key], raw);
    assert.equal(result.complete, 'An intact sentence.');
    assert.equal(result.legacy.added_at, result.first.added_at);
    console.log('PASS: Section A fills all known blanks, preserves unknown placeholders and source IDs, normalizes saved snapshots and legacy book merges, deduplicates repeated saves, and isolates other sources.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
