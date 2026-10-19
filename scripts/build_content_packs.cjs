#!/usr/bin/env node
// 内容包构建：把三份创作期单体语料（all_papers / all_sections_ab / all_listening）切分为
// public/data/packs/cet6-builtin/ 下的 pack.json（全局轻量索引）+ papers/<paperId>/<kind>.json（按需分块）。
// 创作期单体 JSON 仍是翻译/校验脚本的唯一写入目标；运行时前端只通过内容包协议读取。
//   node scripts/build_content_packs.cjs           重新生成
//   node scripts/build_content_packs.cjs --check   仅校验产物与源语料一致（不写盘，不一致则退出码 1）
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '..')
const SCHEMA = 'cet-content-pack/1'
const PACK_ID = 'cet6-builtin'
const OUT = path.join(root, 'public/data/packs', PACK_ID)
const readJson = rel => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))

const library = readJson('src/assets/library_manifest.json')
const reading = readJson('src/assets/all_papers_bundle.json')
const sectionAB = readJson('src/assets/all_sections_ab_bundle.json')
const listening = readJson('src/assets/all_listening_bundle.json')

// 答案按题序拼成字符串（每题一个字母，A–O/R 均为单字符），索引体积减半。
const answerString = (items, label) => items.map(a => { if (!/^[A-Z]$/.test(a)) fail(`${label}: unsupported answer ${JSON.stringify(a)}`); return a }).join('')

const files = new Map() // 相对 OUT 的路径 -> 文本
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex')
function chunk(relPath, data) {
  const text = JSON.stringify(data)
  files.set(relPath, text)
  return { path: relPath, bytes: Buffer.byteLength(text), sha256: sha256(text) }
}
function fail(message) { console.error('build_content_packs: ' + message); process.exit(2) }

const papers = []
for (const meta of library) {
  const id = meta.paper_id
  const entry = { id, title: meta.title, session: meta.exam_session, set: meta.set_num }

  const r = reading[id]
  if (r) {
    entry.reading = {
      chunk: chunk(`papers/${id}/reading.json`, r),
      units: r.passages.map(p => ({ numbers: p.questions.map(q => q.number), answers: answerString(p.questions.map(q => String(q.answer || q.official_answer || '').toUpperCase()), id + ' reading') }))
    }
  }

  const ab = sectionAB[id]
  if (ab) {
    entry.sectionAB = { chunk: chunk(`papers/${id}/section_ab.json`, ab) }
    if (ab.sectionA) entry.sectionAB.sectionA = { numbers: ab.sectionA.blanks.map(b => b.id), answers: answerString(ab.sectionA.blanks.map(b => b.answer), id + ' sectionA') }
    if (ab.sectionB) entry.sectionAB.sectionB = { numbers: ab.sectionB.questions.map(q => q.id), answers: answerString(ab.sectionB.questions.map(q => q.answer), id + ' sectionB') }
  }

  const l = listening[id]
  if (l) {
    if (!l.audio_url) fail(`${id}: listening chunk without audio_url`)
    const seen = new Set()
    entry.listening = {
      chunk: chunk(`papers/${id}/listening.json`, l),
      audioUrl: l.audio_url,
      sections: l.sections.map(section => ({
        title: section.title,
        units: section.units.map(unit => {
          // 句子 ID 在卷内唯一且单元内连续：索引只存 [min,max]，足以支撑「句子 ID → 所在单元」的定位。
          const ids = (unit.transcript || []).map(s => s.sentence_id)
          let sentenceIds = null
          if (ids.length) {
            const min = Math.min(...ids), max = Math.max(...ids)
            if (max - min + 1 !== ids.length || new Set(ids).size !== ids.length) fail(`${id}: non-contiguous sentence ids in a unit`)
            if (ids.some(i => seen.has(i))) fail(`${id}: sentence id shared by two units`)
            ids.forEach(i => seen.add(i))
            sentenceIds = [min, max]
          }
          return { numbers: unit.questions.map(q => q.number), answers: answerString(unit.questions.map(q => q.official_answer), id + ' listening'), startMs: unit.questions.map(q => q.audio_start_ms ?? null), sentenceIds }
        })
      }))
    }
  }
  papers.push(entry)
}
for (const [name, data] of [['reading', reading], ['sectionAB', sectionAB], ['listening', listening]]) {
  const orphan = Object.keys(data).filter(id => !library.some(p => p.paper_id === id))
  if (orphan.length) fail(`${name} bundle has papers missing from library_manifest: ${orphan.join(',')}`)
}

const chunkRefs = papers.flatMap(p => [p.reading, p.sectionAB, p.listening].filter(Boolean).map(k => k.chunk))
const manifest = {
  schema: SCHEMA,
  id: PACK_ID,
  name: 'CET-6 内置真题包',
  exam: 'cet6',
  // 版本号由全部分块摘要派生：任何一道题的改动都会换版本，客户端据此淘汰本地缓存。
  version: sha256(chunkRefs.map(c => `${c.path}:${c.sha256}`).join('\n')).slice(0, 12),
  stats: {
    papers: papers.length,
    reading: papers.filter(p => p.reading).length,
    sectionAB: papers.filter(p => p.sectionAB).length,
    listening: papers.filter(p => p.listening).length,
    chunks: chunkRefs.length,
    chunkBytes: chunkRefs.reduce((n, c) => n + c.bytes, 0)
  },
  papers
}
files.set('pack.json', JSON.stringify(manifest))

const check = process.argv.includes('--check')
if (check) {
  const stale = []
  for (const [rel, text] of files) {
    const file = path.join(OUT, rel)
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) stale.push(rel)
  }
  const onDisk = []
  const walk = dir => { for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) e.isDirectory() ? walk(path.join(dir, e.name)) : onDisk.push(path.relative(OUT, path.join(dir, e.name))) }
  walk(OUT)
  const extra = onDisk.filter(rel => !files.has(rel))
  if (stale.length || extra.length) {
    console.error(`content pack out of date: ${stale.length} stale/missing, ${extra.length} unexpected. Run: node scripts/build_content_packs.cjs`)
    process.exit(1)
  }
  console.log(`content pack up to date (${manifest.version}, ${files.size} files)`)
} else {
  fs.rmSync(OUT, { recursive: true, force: true })
  for (const [rel, text] of files) {
    const file = path.join(OUT, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  console.log(`content pack ${PACK_ID}@${manifest.version}: ${files.size} files, pack.json ${Buffer.byteLength(files.get('pack.json'))} B, chunks ${manifest.stats.chunkBytes} B`)
}
