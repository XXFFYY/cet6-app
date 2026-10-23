#!/usr/bin/env node
/**
 * 将 Section A（选词填空）与 Section B（长篇阅读匹配）离线译文、词义、解析与依据数据
 * 结构化注水至 all_papers_bundle.json 及 public/data/packs/cet6-builtin/papers/*\/reading.json 中，
 * 实现阅读模块 100% 离线秒出与零网络依赖。
 */
const fs = require('node:fs')
const path = require('node:path')
const { execSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const readJson = rel => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))
const writeJson = (rel, data) => fs.writeFileSync(path.join(root, rel), JSON.stringify(data, null, 2) + '\n', 'utf8')

const sectionABBundle = readJson('src/assets/all_sections_ab_bundle.json')
const papersBundle = readJson('src/assets/all_papers_bundle.json')
const public2023Set1Path = 'public/data/2023-12-set1-careful-reading.json'

let injectedCount = 0
let totalSentencesZh = 0
let totalBlanks = 0
let totalWords = 0
let totalBParagraphs = 0
let totalBQuestions = 0

for (const [paperId, paper] of Object.entries(papersBundle)) {
  const ab = sectionABBundle[paperId]
  if (!ab) {
    console.warn(`[WARN] No Section A/B found for ${paperId}`)
    continue
  }

  // 1. 结构化挂载 sectionA
  if (ab.sectionA) {
    paper.sectionA = {
      instructions: ab.sectionA.instructions,
      passage: ab.sectionA.passage,
      blanks: ab.sectionA.blanks.map(b => ({
        id: b.id,
        answer: b.answer,
        correct_word: b.correct_word,
        analysis: b.analysis ? {
          grammar_role: b.analysis.grammar_role,
          explanation: b.analysis.explanation,
          word_pos: b.analysis.word_pos
        } : undefined
      })),
      word_bank: ab.sectionA.word_bank.map(w => ({
        letter: w.letter,
        word: w.word,
        meaning_zh: w.meaning_zh
      })),
      sentences_zh: ab.sectionA.sentences_zh
    }

    totalBlanks += paper.sectionA.blanks.length
    totalWords += paper.sectionA.word_bank.length
    if (Array.isArray(paper.sectionA.sentences_zh)) {
      totalSentencesZh += paper.sectionA.sentences_zh.reduce((acc, sents) => acc + (Array.isArray(sents) ? sents.length : 0), 0)
    }
  }

  // 2. 结构化挂载 sectionB
  if (ab.sectionB) {
    paper.sectionB = {
      title: ab.sectionB.title,
      instructions: ab.sectionB.instructions,
      paragraphs: ab.sectionB.paragraphs.map(p => ({
        letter: p.letter,
        text: p.text,
        translation_zh: p.translation_zh
      })),
      questions: ab.sectionB.questions.map(q => ({
        id: q.id,
        statement: q.statement,
        answer: q.answer,
        statement_zh: q.statement_zh,
        evidence: q.evidence ? {
          clue_sentence: q.evidence.clue_sentence,
          clue_sentence_zh: q.evidence.clue_sentence_zh,
          why_matched: q.evidence.why_matched
        } : undefined
      }))
    }

    totalBParagraphs += paper.sectionB.paragraphs.length
    totalBQuestions += paper.sectionB.questions.length
  }

  injectedCount++
}

// 写回创作期主语料 all_papers_bundle.json
writeJson('src/assets/all_papers_bundle.json', papersBundle)
console.log(`✓ 已向 all_papers_bundle.json 注水 ${injectedCount} 套试卷：`)
console.log(`  - Section A: ${totalBlanks} 空, ${totalWords} 备选词, ${totalSentencesZh} 句逐句译文`)
console.log(`  - Section B: ${totalBParagraphs} 段落译文, ${totalBQuestions} 题干译文及匹配证据`)

// 针对 public 2023-12 set1 也注入完整 Section A / B，保持单套直读体验一致
if (fs.existsSync(path.join(root, public2023Set1Path))) {
  const p2023 = readJson(public2023Set1Path)
  const ab2023 = sectionABBundle['cet6_2023-12_01']
  if (ab2023) {
    p2023.sectionA = ab2023.sectionA
    p2023.sectionB = ab2023.sectionB
    writeJson(public2023Set1Path, p2023)
    console.log(`✓ 已向 ${public2023Set1Path} 注水 Section A / B`)
  }
}

// 重新构建内容包 public/data/packs/cet6-builtin/
console.log('正在执行内容包构建以封包分卷与更新 pack.json 校验摘要...')
execSync('node scripts/build_content_packs.cjs', { cwd: root, stdio: 'inherit' })
console.log('✓ 离线注水与内容封包完成！')
