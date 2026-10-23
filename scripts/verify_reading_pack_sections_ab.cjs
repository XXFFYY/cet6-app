#!/usr/bin/env node
/**
 * 断言 public/data/packs/cet6-builtin/papers/*\/reading.json 与 section_ab.json 中
 * 阅读 Section A（选词填空）与 Section B（长篇阅读匹配）离线注水 100% 完整与零依赖。
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const papersDir = path.join(root, 'public/data/packs/cet6-builtin/papers')
const dirs = fs.readdirSync(papersDir).filter(d => fs.statSync(path.join(papersDir, d)).isDirectory())

assert.equal(dirs.length, 63, `Expected 63 paper directories, got ${dirs.length}`)

const HAN = /[一-鿿]/
const BAD = /<think|```|\?\?|undefined|null|TODO|占位|\[\d{2}\]/
const POS = /(?:^|\s|\[)(?:n|v|vt|vi|adj|adv|pron|prep|conj|det|num|aux|int|art)\./i

const isPunctOnly = s => /^[\s"“”'‘’.,;:!?—–-]+$/.test(s)

let totalA_sentences = 0
let totalA_words = 0
let totalA_blanks = 0
let totalB_paras = 0
let totalB_questions = 0
let totalB_evidences = 0

for (const dir of dirs) {
  const rPath = path.join(papersDir, dir, 'reading.json')
  assert.ok(fs.existsSync(rPath), `${dir}: reading.json missing`)
  const paper = JSON.parse(fs.readFileSync(rPath, 'utf8'))

  const a = paper.sectionA
  const b = paper.sectionB
  assert.ok(a, `${dir}: sectionA missing in reading.json`)
  assert.ok(b, `${dir}: sectionB missing in reading.json`)

  // Section A
  assert.ok(typeof a.passage === 'string' && a.passage.trim().length > 50, `${dir}: sectionA passage missing`)
  assert.equal(a.blanks?.length, 10, `${dir}: sectionA blanks count must be 10`)
  for (const blank of a.blanks) {
    totalA_blanks++
    assert.ok(typeof blank.id === 'number', `${dir}: blank id not number`)
    assert.match(blank.answer, /^[A-O]$/, `${dir}: blank answer invalid: ${blank.answer}`)
    assert.ok(blank.correct_word?.trim(), `${dir}: blank correct_word empty`)
    assert.ok(blank.analysis, `${dir}: blank ${blank.id} missing analysis`)
    assert.ok(blank.analysis.grammar_role && HAN.test(blank.analysis.grammar_role), `${dir}: blank ${blank.id} grammar_role invalid`)
    assert.ok(blank.analysis.explanation && blank.analysis.explanation.length >= 20, `${dir}: blank ${blank.id} explanation invalid`)
    assert.ok(blank.analysis.word_pos && POS.test(blank.analysis.word_pos), `${dir}: blank ${blank.id} word_pos invalid`)
  }

  assert.equal(a.word_bank?.length, 15, `${dir}: word_bank count must be 15`)
  for (const w of a.word_bank) {
    totalA_words++
    assert.match(w.letter, /^[A-O]$/, `${dir}: word letter invalid: ${w.letter}`)
    assert.ok(w.word?.trim(), `${dir}: word empty`)
    assert.ok(w.meaning_zh && HAN.test(w.meaning_zh) && POS.test(w.meaning_zh), `${dir}: word ${w.letter} meaning_zh invalid: ${w.meaning_zh}`)
  }

  assert.ok(Array.isArray(a.sentences_zh) && a.sentences_zh.length >= 1, `${dir}: sentences_zh missing`)
  for (const para of a.sentences_zh) {
    assert.ok(Array.isArray(para) && para.length >= 1, `${dir}: sentences_zh paragraph not array`)
    for (const sent of para) {
      totalA_sentences++
      if (!isPunctOnly(sent)) {
        assert.ok(typeof sent === 'string' && sent.trim() && HAN.test(sent), `${dir}: sentence_zh invalid`)
        assert.ok(!BAD.test(sent), `${dir}: sentence_zh contains placeholder: ${sent}`)
      }
    }
  }

  // Section B
  assert.ok(typeof b.title === 'string' && b.title.trim(), `${dir}: sectionB title missing`)
  assert.ok(typeof b.instructions === 'string' && b.instructions.trim(), `${dir}: sectionB instructions missing`)
  assert.ok(Array.isArray(b.paragraphs) && b.paragraphs.length >= 8, `${dir}: sectionB paragraphs count invalid`)
  for (const p of b.paragraphs) {
    totalB_paras++
    assert.match(p.letter, /^[A-R]$/, `${dir}: paragraph letter invalid: ${p.letter}`)
    assert.ok(p.text && p.text.trim().length > 20, `${dir}: paragraph text too short`)
    assert.ok(p.translation_zh && HAN.test(p.translation_zh), `${dir}: paragraph ${p.letter} translation_zh invalid`)
    assert.ok(!BAD.test(p.translation_zh), `${dir}: paragraph ${p.letter} translation_zh contains placeholder`)
  }

  assert.equal(b.questions?.length, 10, `${dir}: sectionB questions count must be 10`)
  for (const q of b.questions) {
    totalB_questions++
    assert.ok(typeof q.id === 'number', `${dir}: question id not number`)
    assert.ok(q.statement?.trim(), `${dir}: question statement empty`)
    assert.match(q.answer, /^[A-R]$/, `${dir}: question answer invalid: ${q.answer}`)
    assert.ok(q.statement_zh && HAN.test(q.statement_zh), `${dir}: question ${q.id} statement_zh invalid`)
    assert.ok(!BAD.test(q.statement_zh), `${dir}: question ${q.id} statement_zh contains placeholder`)

    assert.ok(q.evidence, `${dir}: question ${q.id} missing evidence`)
    assert.ok(q.evidence.clue_sentence?.trim(), `${dir}: question ${q.id} clue_sentence empty`)
    assert.ok(q.evidence.clue_sentence_zh && HAN.test(q.evidence.clue_sentence_zh), `${dir}: question ${q.id} clue_sentence_zh invalid`)
    assert.ok(q.evidence.why_matched && q.evidence.why_matched.length >= 15 && HAN.test(q.evidence.why_matched), `${dir}: question ${q.id} why_matched invalid`)
    totalB_evidences++
  }
}

// 汇总断言
assert.equal(totalA_blanks, 630, `totalA_blanks: ${totalA_blanks}`)
assert.equal(totalA_words, 945, `totalA_words: ${totalA_words}`)
assert.equal(totalA_sentences, 879, `totalA_sentences: ${totalA_sentences}`)
assert.equal(totalB_paras, 877, `totalB_paras: ${totalB_paras}`)
assert.equal(totalB_questions, 630, `totalB_questions: ${totalB_questions}`)
assert.equal(totalB_evidences, 630, `totalB_evidences: ${totalB_evidences}`)

console.log(JSON.stringify({
  passed: true,
  summary: {
    papers: dirs.length,
    sectionA: {
      blanks: totalA_blanks,
      word_bank: totalA_words,
      sentence_translations: totalA_sentences
    },
    sectionB: {
      paragraphs: totalB_paras,
      questions: totalB_questions,
      evidences: totalB_evidences
    }
  },
  status: 'All 63 papers Section A & Section B 100% offline verified in reading.json'
}, null, 2))
