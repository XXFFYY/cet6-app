#!/usr/bin/env node
// 断言校验：all_listening_bundle.json 的 Section C（讲座/演讲）全部单元已离线注水。
//   - 每个 transcript 分句 translation_zh 非空且含中文（无字母的纯符号句除外）→ 覆盖率 100%
//   - 每道题 stem_zh（有录音提问时）、options_zh 的 A/B/C/D 均含中文
//   - explanation：clue_sentence_id 指向本单元分句且 clue_sentence 与原文逐字一致；
//     clue_sentence_zh / why_correct 含中文；why_wrong 恰为除官方答案外的 3 个干扰项键
//   - 面向用户的中文文本不含内部分句编号（S140）
//   - checkpoint 条目齐全，且 bundle 译文与 checkpoint 一致
// 任何一条残缺都以非 0 退出码报错。
const fs = require('fs')
const path = require('path')


const root = path.resolve(__dirname, '..')
const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_listening_bundle.json'), 'utf8'))
const LABELS = ['A', 'B', 'C', 'D']
const SECTIONS = new Set(['section_c'])
const HAN = /[一-鿿]/
const LATIN = /[A-Za-z]/
const BAD = /<think|```|\?\?|undefined|null|TODO|占位/
// 内部分句编号（S140 / [S140]）不得泄漏进面向用户的中文文本
const SID_LEAK = /(?<![A-Za-z])S\d{1,3}(?!\d)/
const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0
const zh = (v) => nonEmpty(v) && HAN.test(v) && !BAD.test(v) && !SID_LEAK.test(v)

const errors = []
const stat = { papers: 0, units: 0, sentences: 0, translated: 0, questions: 0 }

// 与 src/services/listeningStem.ts 一致：取录音里 "Question N." 之后到下一个提问标记之间的文本
function resolveStem(q, transcript) {
  if (typeof q.audio_stem === 'string' && q.audio_stem.trim()) return q.audio_stem.trim()
  const text = transcript.map((s) => s.text).join('\n')
  const markers = [...text.matchAll(/\bQuestion\s+(\d+)\b\s*[.:：．、)）-]?\s*/gi)]
  const idx = markers.findIndex((m) => Number(m[1]) === q.number)
  if (idx < 0) return null
  const m = markers[idx]
  const body = text.slice(m.index + m[0].length, markers[idx + 1] ? markers[idx + 1].index : undefined)
  const lines = [...new Set(body.split('\n').map((l) => l.trim()).filter(Boolean))]
  return lines.join(' ').trim() || null
}

function checkUnit(tag, unit) {
  const ids = new Map()
  for (const s of unit.transcript || []) {
    stat.sentences++
    ids.set(s.sentence_id, s.text)
    if (LATIN.test(s.text) ? zh(s.translation_zh) : nonEmpty(s.translation_zh)) stat.translated++
    else errors.push(`${tag} S${s.sentence_id}: translation_zh 缺失/无中文`)
  }
  if (!ids.size) errors.push(`${tag}: 缺少 transcript`)
  for (const q of unit.questions) {
    stat.questions++
    const qt = `${tag} Q${q.number}`
    if (resolveStem(q, unit.transcript || []) && !zh(q.stem_zh)) errors.push(`${qt}: stem_zh 缺失/无中文`)
    if (!q.options_zh || typeof q.options_zh !== 'object') errors.push(`${qt}: 缺少 options_zh`)
    else for (const k of LABELS) if (!(LATIN.test(q.options[k]) ? zh(q.options_zh[k]) : nonEmpty(q.options_zh[k]))) errors.push(`${qt}: options_zh.${k} 缺失/无中文`)
    const ex = q.explanation
    if (!ex || typeof ex !== 'object') { errors.push(`${qt}: 缺少 explanation`); continue }
    if (!ids.has(ex.clue_sentence_id)) errors.push(`${qt}: clue_sentence_id 不在本单元分句中 (${ex.clue_sentence_id})`)
    else if (ids.get(ex.clue_sentence_id) !== ex.clue_sentence) errors.push(`${qt}: clue_sentence 与分句原文不一致`)
    if (!zh(ex.clue_sentence_zh)) errors.push(`${qt}: clue_sentence_zh 缺失/无中文`)
    if (!zh(ex.why_correct)) errors.push(`${qt}: why_correct 缺失/无中文`)
    const expect = LABELS.filter((k) => k !== String(q.official_answer).toUpperCase())
    const ww = ex.why_wrong
    if (!ww || typeof ww !== 'object') { errors.push(`${qt}: 缺少 why_wrong`); continue }
    if (JSON.stringify(Object.keys(ww).sort()) !== JSON.stringify(expect)) errors.push(`${qt}: why_wrong 键应为 ${expect}，实际 ${Object.keys(ww).sort()}`)
    for (const k of expect) if (!zh(ww[k])) errors.push(`${qt}: why_wrong.${k} 缺失/无中文`)
  }
}

for (const [pid, paper] of Object.entries(bundle)) {
  stat.papers++
  for (const section of paper.sections) {
    if (!SECTIONS.has(section.section_id)) continue
    for (const unit of section.units) {
      stat.units++
      checkUnit(`${pid}#${unit.unit_id}`, unit)
    }
  }
}

// checkpoint 条目齐全，且 bundle 译文与 checkpoint 一致（防止手改 bundle 或 checkpoint 过期）
const ckptPath = path.join(root, 'scripts/cache/listening_batch2_checkpoint.json')
if (!fs.existsSync(ckptPath)) errors.push('缺少 checkpoint: scripts/cache/listening_batch2_checkpoint.json')
else {
  const ckpt = JSON.parse(fs.readFileSync(ckptPath, 'utf8'))
  for (const [pid, paper] of Object.entries(bundle)) {
    for (const section of paper.sections) {
      if (!SECTIONS.has(section.section_id)) continue
      for (const unit of section.units) {
        const e = ckpt[`${pid}#${unit.unit_id}`]
        if (!e) { errors.push(`${pid}#${unit.unit_id}: checkpoint 缺失`); continue }
        for (const s of unit.transcript || []) {
          if (e.translations[String(s.sentence_id)] !== s.translation_zh) { errors.push(`${pid}#${unit.unit_id} S${s.sentence_id}: bundle 与 checkpoint 译文不一致`); break }
        }
      }
    }
  }
}

const coverage = stat.sentences ? (stat.translated / stat.sentences) * 100 : 0
console.log(`试卷 ${stat.papers}，Section C 单元 ${stat.units}，分句 ${stat.translated}/${stat.sentences}（覆盖率 ${coverage.toFixed(2)}%），题目 ${stat.questions}`)
if (stat.units === 0) errors.push('没有找到 Section C 单元')
if (errors.length) {
  console.error(`FAIL: ${errors.length} 处残缺`)
  for (const e of errors.slice(0, 40)) console.error('  ' + e)
  process.exit(1)
}
console.log('PASS: Section C 分句译文覆盖率 100%，题干/选项译文与题眼解析齐全')
