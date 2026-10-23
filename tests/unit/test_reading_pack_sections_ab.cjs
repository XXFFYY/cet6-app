// 断言 reading.json 与内容包中的 Section A 与 Section B 离线数据完整性与零网络依赖
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')
const packManifest = JSON.parse(fs.readFileSync(path.join(root, 'public/data/packs/cet6-builtin/pack.json'), 'utf8'))
const papersDir = path.join(root, 'public/data/packs/cet6-builtin/papers')

assert.equal(packManifest.schema, 'cet-content-pack/1')
assert.equal(packManifest.papers.length, 63)

let checkedPapers = 0
let checkedBlanks = 0
let checkedWords = 0
let checkedBParas = 0
let checkedBQuestions = 0
let checkedSentencesZh = 0

for (const p of packManifest.papers) {
  const paperId = p.id
  const readingPath = path.join(papersDir, paperId, 'reading.json')
  assert.ok(fs.existsSync(readingPath), `${paperId} reading.json must exist on disk`)
  const reading = JSON.parse(fs.readFileSync(readingPath, 'utf8'))

  // Section A
  assert.ok(reading.sectionA, `${paperId} must have sectionA in reading.json`)
  assert.equal(reading.sectionA.blanks.length, 10, `${paperId} Section A must have 10 blanks`)
  assert.equal(reading.sectionA.word_bank.length, 15, `${paperId} Section A must have 15 words in word bank`)
  assert.ok(Array.isArray(reading.sectionA.sentences_zh) && reading.sectionA.sentences_zh.length > 0, `${paperId} must have sentences_zh`)

  for (const blank of reading.sectionA.blanks) {
    checkedBlanks++
    assert.ok(blank.id >= 26 && blank.id <= 35)
    assert.match(blank.answer, /^[A-O]$/)
    assert.ok(blank.correct_word)
    assert.ok(blank.analysis?.grammar_role, `${paperId} blank ${blank.id} missing grammar_role`)
    assert.ok(blank.analysis?.explanation, `${paperId} blank ${blank.id} missing explanation`)
    assert.ok(blank.analysis?.word_pos, `${paperId} blank ${blank.id} missing word_pos`)
  }

  for (const w of reading.sectionA.word_bank) {
    checkedWords++
    assert.match(w.letter, /^[A-O]$/)
    assert.ok(w.word)
    assert.ok(w.meaning_zh, `${paperId} word ${w.letter} missing meaning_zh`)
  }

  for (const group of reading.sectionA.sentences_zh) {
    for (const sent of group) {
      checkedSentencesZh++
      assert.ok(typeof sent === 'string' && sent.trim().length > 0)
    }
  }

  // Section B
  assert.ok(reading.sectionB, `${paperId} must have sectionB in reading.json`)
  assert.ok(Array.isArray(reading.sectionB.paragraphs) && reading.sectionB.paragraphs.length >= 8)
  assert.equal(reading.sectionB.questions.length, 10)

  for (const para of reading.sectionB.paragraphs) {
    checkedBParas++
    assert.match(para.letter, /^[A-R]$/)
    assert.ok(para.text && para.text.length > 20)
    assert.ok(para.translation_zh, `${paperId} para ${para.letter} missing translation_zh`)
  }

  for (const q of reading.sectionB.questions) {
    checkedBQuestions++
    assert.ok(q.id >= 36 && q.id <= 45)
    assert.match(q.answer, /^[A-R]$/)
    assert.ok(q.statement)
    assert.ok(q.statement_zh, `${paperId} question ${q.id} missing statement_zh`)
    assert.ok(q.evidence?.clue_sentence, `${paperId} question ${q.id} missing clue_sentence`)
    assert.ok(q.evidence?.clue_sentence_zh, `${paperId} question ${q.id} missing clue_sentence_zh`)
    assert.ok(q.evidence?.why_matched, `${paperId} question ${q.id} missing why_matched`)
  }

  checkedPapers++
}

assert.equal(checkedPapers, 63)
assert.equal(checkedBlanks, 630)
assert.equal(checkedWords, 945)
assert.equal(checkedBParas, 877)
assert.equal(checkedBQuestions, 630)
assert.equal(checkedSentencesZh, 879)

console.log(`✓ All 63 papers in reading.json verified: ${checkedBlanks} blanks, ${checkedWords} words, ${checkedSentencesZh} A sentences, ${checkedBParas} B paragraphs, ${checkedBQuestions} B questions/evidence.`)
