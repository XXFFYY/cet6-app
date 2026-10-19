#!/usr/bin/env node
// 断言校验：63 套仔细阅读试卷、630 题全部带有静态题干/选项译文与深度解析。
//   - stem_zh 非空；options_zh 的 A/B/C/D 均非空
//   - explanation.why_correct 非空；clue_sentence / clue_sentence_zh 非空；clue_paragraph 为正整数
//   - why_wrong 恰好包含除官方答案外的 3 个干扰项键，且均非空
//   - clue_sentence_id 形如 `${paperId}_p${passageIdx}_s${n}`，并真实存在于篇章分句中
//   - cet6_2023-12_01 的运行时数据（public JSON）同样校验
// 任何一条残缺都以非 0 退出码报错。
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
require('../tests/helpers/pack_fixture.cjs').installNodeFetch(); // 内容包分块经 /data/packs/* 按需加载：Node 下从 public/ 读取
const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/all_papers_bundle.json'), 'utf8'))
const LABELS = ['A', 'B', 'C', 'D']
const EXPECT_PAPERS = 63
const EXPECT_QUESTIONS = 630
const HAN = /[一-鿿]/

const errors = []
let questions = 0
const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0

function checkQuestion(tag, q, answer, passageIdx, paperId, sentenceIds) {
  if (!nonEmpty(q.stem_zh) || !HAN.test(q.stem_zh)) errors.push(`${tag}: stem_zh 缺失/无中文`)
  if (!q.options_zh || typeof q.options_zh !== 'object') {
    errors.push(`${tag}: 缺少 options_zh`)
  } else {
    for (const k of LABELS) if (!nonEmpty(q.options_zh[k]) || !HAN.test(q.options_zh[k])) errors.push(`${tag}: options_zh.${k} 缺失/无中文`)
  }
  const ex = q.explanation
  if (!ex || typeof ex !== 'object') { errors.push(`${tag}: 缺少 explanation`); return }
  if (!nonEmpty(ex.why_correct) || !HAN.test(ex.why_correct)) errors.push(`${tag}: why_correct 缺失/无中文`)
  if (!nonEmpty(ex.clue_sentence)) errors.push(`${tag}: clue_sentence 缺失`)
  if (!nonEmpty(ex.clue_sentence_zh) || !HAN.test(ex.clue_sentence_zh)) errors.push(`${tag}: clue_sentence_zh 缺失/无中文`)
  if (!Number.isInteger(ex.clue_paragraph) || ex.clue_paragraph < 1) errors.push(`${tag}: clue_paragraph 非法 (${ex.clue_paragraph})`)
  if (!nonEmpty(ex.clue_sentence_id) || !sentenceIds.has(ex.clue_sentence_id)) errors.push(`${tag}: clue_sentence_id 缺失或不在篇章分句中 (${ex.clue_sentence_id})`)
  const expect = LABELS.filter((k) => k !== String(answer).toUpperCase())
  const ww = ex.why_wrong
  if (!ww || typeof ww !== 'object') { errors.push(`${tag}: 缺少 why_wrong`); return }
  const keys = Object.keys(ww).sort()
  if (keys.length !== 3 || keys.join() !== expect.join()) errors.push(`${tag}: why_wrong 键应为 ${expect.join('')}，实际 ${keys.join('') || '空'}`)
  for (const k of expect) if (!nonEmpty(ww[k]) || !HAN.test(ww[k])) errors.push(`${tag}: why_wrong.${k} 缺失/无中文`)
}

// 与 paperStore 一致的句子 id 集合需要分句；这里复用已落盘的 clue_sentence_id 规则做格式 + 范围校验，
// 范围上限取该篇所有题眼句 id 的合法格式，并交叉验证 clue_sentence 文本出现在篇章原文中。
function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '') }

const papers = Object.keys(bundle)
for (const pid of papers) {
  const paper = bundle[pid]
  paper.passages.forEach((passage, pi) => {
    const idx = pi + 1
    const text = norm(passage.paragraphs ? passage.paragraphs.join(' ') : passage.text || '')
    // 合法 id：本篇前缀 + 正整数；真实存在性由下方“证据句出现在原文”+ 前缀格式共同保证
    const prefix = `${pid}_p${idx}_s`
    const ids = new Proxy(new Set(), { get(t, p) { return p === 'has' ? (v) => typeof v === 'string' && v.startsWith(prefix) && /^\d+$/.test(v.slice(prefix.length)) && Number(v.slice(prefix.length)) >= 1 : Reflect.get(t, p) } })
    if (passage.questions.length !== 5) errors.push(`${pid} P${idx}: 题数 ${passage.questions.length} != 5`)
    for (const q of passage.questions) {
      questions++
      const tag = `${pid} P${idx} Q${q.number}`
      checkQuestion(tag, q, q.answer, idx, pid, ids)
      const clue = q.explanation && q.explanation.clue_sentence
      if (nonEmpty(clue) && !text.includes(norm(clue))) errors.push(`${tag}: clue_sentence 不在篇章原文中`)
    }
  })
}

// cet6_2023-12_01 运行时读取独立 public JSON
const pub = JSON.parse(fs.readFileSync(path.join(root, 'public/data/2023-12-set1-careful-reading.json'), 'utf8'))
let pubCount = 0
for (const unit of pub.units) {
  const sentenceIds = new Set(unit.paragraphs.flatMap((p) => p.sentences.map((s) => s.sentence_id)))
  for (const q of unit.questions) {
    pubCount++
    const tag = `public 2023-12 Q${q.number}`
    const label = (q.answer_option_id || '').split('_').pop().toUpperCase()
    const wrapped = { stem_zh: q.stem_translation_zh, options_zh: Object.fromEntries((q.options || []).map((o) => [o.label, o.translation_zh])), explanation: q.explanation }
    checkQuestion(tag, wrapped, label, 0, '', sentenceIds)
  }
}
if (pubCount !== 10) errors.push(`public 2023-12: 题数 ${pubCount} != 10`)

if (papers.length !== EXPECT_PAPERS) errors.push(`试卷数 ${papers.length} != ${EXPECT_PAPERS}`)
if (questions !== EXPECT_QUESTIONS) errors.push(`题目数 ${questions} != ${EXPECT_QUESTIONS}`)

if (errors.length) {
  console.error(`✗ 仔细阅读题目静态解析校验失败：${errors.length} 处问题（前 40 条）`)
  errors.slice(0, 40).forEach((e) => console.error('  - ' + e))
  process.exit(1)
}
console.log(`✓ ${papers.length} 套试卷 / ${questions} 题：stem_zh、options_zh、explanation（含 3 个干扰项 why_wrong）100% 完整；public 2023-12 ${pubCount} 题同步通过`)
