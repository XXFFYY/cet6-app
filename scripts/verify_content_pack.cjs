#!/usr/bin/env node
// 内容包完整性回归：分块与创作期单体语料逐字节等价，索引与分块内容自洽，且前端源码不再静态引用大 JSON。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '..')
const packRoot = path.join(root, 'public/data/packs/cet6-builtin')
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const manifestPath = path.join(packRoot, 'pack.json')
const manifest = readJson(manifestPath)
const sources = {
  reading: readJson(path.join(root, 'src/assets/all_papers_bundle.json')),
  sectionAB: readJson(path.join(root, 'src/assets/all_sections_ab_bundle.json')),
  listening: readJson(path.join(root, 'src/assets/all_listening_bundle.json'))
}
const library = readJson(path.join(root, 'src/assets/library_manifest.json'))
const checks = []
const pass = message => checks.push(message)

// 1. 协议头与首屏索引体积
assert.equal(manifest.schema, 'cet-content-pack/1')
assert.match(manifest.version, /^[0-9a-f]{12}$/)
const indexBytes = fs.statSync(manifestPath).size
assert.ok(indexBytes < 100 * 1024, `pack.json must stay under 100KB, got ${indexBytes}`)
assert.deepEqual(manifest.papers.map(p => p.id), library.map(p => p.paper_id), 'pack papers follow library_manifest order')
pass(`manifest ${manifest.id}@${manifest.version}: ${manifest.papers.length} papers, index ${(indexBytes / 1024).toFixed(1)} KB (<100 KB)`)

// 2. 每个分块：文件存在、摘要/字节数吻合、内容与创作期语料一致，路径不得越界
let chunkCount = 0, chunkBytes = 0
const counts = { readingQuestions: 0, readingSentencesZh: 0, abBlanks: 0, abQuestions: 0, listeningQuestions: 0, listeningSentences: 0, listeningSentencesZh: 0 }
for (const entry of manifest.papers) {
  for (const kind of ['reading', 'sectionAB', 'listening']) {
    const part = entry[kind]
    const source = sources[kind][entry.id]
    if (!part) { assert.equal(source, undefined, `${entry.id}: ${kind} exists in source but not in pack`); continue }
    assert.ok(source, `${entry.id}: ${kind} in pack but not in source`)
    assert.ok(!path.isAbsolute(part.chunk.path) && !part.chunk.path.split('/').includes('..'), `${entry.id}: unsafe chunk path`)
    const bytes = fs.readFileSync(path.join(packRoot, part.chunk.path))
    assert.equal(bytes.length, part.chunk.bytes, `${part.chunk.path}: bytes`)
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), part.chunk.sha256, `${part.chunk.path}: sha256`)
    assert.deepEqual(JSON.parse(bytes), source, `${part.chunk.path}: content differs from authoring bundle`)
    chunkCount++; chunkBytes += bytes.length
  }
  // 3. 索引与分块自洽
  const r = sources.reading[entry.id]
  if (r) {
    assert.equal(entry.reading.units.length, r.passages.length)
    r.passages.forEach((p, i) => {
      assert.deepEqual(entry.reading.units[i].numbers, p.questions.map(q => q.number))
      assert.equal(entry.reading.units[i].answers, p.questions.map(q => String(q.answer || q.official_answer).toUpperCase()).join(''))
      counts.readingQuestions += p.questions.length
      counts.readingSentencesZh += (p.sentences_zh || []).flat().filter(x => typeof x === 'string' && x.trim()).length
    })
  }
  const ab = sources.sectionAB[entry.id]
  if (ab) {
    assert.deepEqual(entry.sectionAB.sectionA?.numbers, ab.sectionA?.blanks.map(b => b.id))
    assert.equal(entry.sectionAB.sectionA?.answers, ab.sectionA?.blanks.map(b => b.answer).join(''))
    assert.deepEqual(entry.sectionAB.sectionB?.numbers, ab.sectionB?.questions.map(q => q.id))
    assert.equal(entry.sectionAB.sectionB?.answers, ab.sectionB?.questions.map(q => q.answer).join(''))
    counts.abBlanks += ab.sectionA?.blanks.length || 0
    counts.abQuestions += ab.sectionB?.questions.length || 0
  }
  const l = sources.listening[entry.id]
  if (l) {
    assert.equal(entry.listening.audioUrl, l.audio_url)
    assert.deepEqual(entry.listening.sections.map(s => s.title), l.sections.map(s => s.title))
    l.sections.forEach((section, si) => section.units.forEach((unit, ui) => {
      const summary = entry.listening.sections[si].units[ui]
      assert.deepEqual(summary.numbers, unit.questions.map(q => q.number))
      assert.equal(summary.answers, unit.questions.map(q => q.official_answer).join(''))
      assert.deepEqual(summary.startMs, unit.questions.map(q => q.audio_start_ms ?? null))
      const ids = (unit.transcript || []).map(s => s.sentence_id)
      assert.deepEqual(summary.sentenceIds, ids.length ? [Math.min(...ids), Math.max(...ids)] : null)
      counts.listeningQuestions += unit.questions.length
      counts.listeningSentences += ids.length
      counts.listeningSentencesZh += (unit.transcript || []).filter(s => s.translation_zh && s.translation_zh.trim()).length
    }))
  }
}
assert.equal(chunkCount, manifest.stats.chunks)
assert.equal(chunkBytes, manifest.stats.chunkBytes)
assert.equal(counts.listeningSentencesZh, counts.listeningSentences, 'every listening sentence keeps its static translation')
pass(`${chunkCount} chunks (${(chunkBytes / 1048576).toFixed(2)} MB) are byte-for-byte equal to the authoring bundles, sha256/bytes match, index is self-consistent`)
pass(`content totals: ${counts.readingQuestions} careful-reading questions, ${counts.abBlanks} Section A blanks, ${counts.abQuestions} Section B questions, ${counts.listeningQuestions} listening questions, ${counts.listeningSentences} listening sentences (${counts.listeningSentencesZh} translated), ${counts.readingSentencesZh} reading sentence translations`)

// 4. 前端源码不再静态引用任何创作期单体语料
const offenders = []
const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (f !== path.join(root, 'src/assets')) walk(f) } else if (/\.(ts|vue|js)$/.test(e.name) && /all_(papers|sections_ab|listening)_bundle/.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))) offenders.push(path.relative(root, f)) } }
walk(path.join(root, 'src'))
assert.deepEqual(offenders, [], 'src must not import authoring bundles: ' + offenders.join(', '))
pass('no source file under src/ imports all_papers / all_sections_ab / all_listening bundles')

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2))
