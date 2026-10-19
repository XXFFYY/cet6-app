import manifest from '../assets/library_manifest.json'
import annotated from '../../public/data/2023-12-set1-careful-reading.json'
import type { Paper, WrongQuestionItem, WrongQuestionOption } from '../types/paper'
import { splitIntoSentences } from './sentences'
import { locateQuestion } from './contentPack/packIndex'
import { ensurePaperUnits, peekPaperUnit, type PaperUnitRequest } from './contentPack/packLoader'

export const canonicalPaperId = (id: string) => id === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : id
export const optionLabel = (id: string) => id.split('_').pop()?.toUpperCase() || ''
export const wrongQuestionId = (paperId: string, questionId: string) => `${canonicalPaperId(paperId)}:${questionId}`
type Metadata = Omit<WrongQuestionItem, 'id' | 'selectedOptionId' | 'timestamp' | 'reviewed'>

const chunkKindFor = (questionId: string) => questionId.startsWith('secA_') || questionId.startsWith('secB_') ? 'sectionAB' as const : questionId.startsWith('listen_q_') ? 'listening' as const : 'reading' as const

/** 把一批作答记录用到的题库分块加载好，之后 questionMetadata 才能返回题干与选项。失败的分块会降级为仅含答案的精简元数据。 */
export async function ensureQuestionContent(answers: Iterable<{ paperId: string; questionId: string }>): Promise<void> {
  const needed = new Map<string, PaperUnitRequest>()
  for (const { paperId, questionId } of answers) {
    const id = canonicalPaperId(paperId)
    const kind = chunkKindFor(questionId)
    needed.set(`${id}:${kind}`, { kind, paperId: id })
  }
  await ensurePaperUnits([...needed.values()])
}

export const ensureAttemptsContent = (attempts: Iterable<{ paper_id: string; answers?: Record<string, { question_id: string; is_correct?: boolean }> }>, include: (answer: { is_correct?: boolean }) => boolean = () => true) =>
  ensureQuestionContent([...attempts].flatMap(attempt => Object.values(attempt.answers || {}).filter(include).map(answer => ({ paperId: attempt.paper_id, questionId: answer.question_id }))))

/**
 * Read-only enrichment: no navigation, AI request or database writes.
 * 题号/答案来自随首包的内容索引（始终可用）；题干与选项来自按需加载的分块（见 ensureQuestionContent），
 * 分块尚未就绪时返回不含题干/选项的精简元数据，判分与归类仍然正确。
 */
export function questionMetadata(rawPaperId: string, questionId: string): Metadata | null {
  const paperId = canonicalPaperId(rawPaperId)
  const paperTitle = manifest.find(p => p.paper_id === paperId)?.title || paperId
  const number = Number(questionId.match(/(\d+)$/)?.[1])
  const base = { paperId, paperTitle, questionNumber: number, sourceQuestionId: questionId }
  const located = locateQuestion(paperId, questionId)
  if (questionId.startsWith('secA_')) {
    if (!located) return null
    const ab = peekPaperUnit('sectionAB', paperId)
    const text = ab?.sectionA && splitIntoSentences(ab.sectionA.passage).find(s => new RegExp(`\\[\\s*(?:\\[\\s*)?${number}\\s*\\]`).test(s))
    return { ...base, mode: 'reading', sectionMode: 'sectionA', unitIndex: 0, questionIndex: located.questionIndex, questionText: ab?.sectionA ? text || `选词填空第 ${number} 空` : undefined, correctOptionId: located.answer,
      options: ab?.sectionA?.word_bank.map(word => ({ id: word.letter, label: word.letter, text: word.word })) }
  }
  if (questionId.startsWith('secB_')) {
    if (!located) return null
    const ab = peekPaperUnit('sectionAB', paperId)
    return { ...base, mode: 'reading', sectionMode: 'sectionB', unitIndex: 0, questionIndex: located.questionIndex, questionText: ab?.sectionB?.questions[located.questionIndex]?.statement, correctOptionId: located.answer,
      options: ab?.sectionB?.paragraphs.map(p => ({ id: p.letter, label: p.letter, text: p.text })) }
  }
  if (questionId.startsWith('listen_q_')) {
    if (!located) return null
    const unit = peekPaperUnit('listening', paperId)?.sections.flatMap(s => s.units)[located.unitIndex]
    const q = unit?.questions[located.questionIndex]
    return { ...base, mode: 'listening', unitIndex: located.unitIndex, questionIndex: located.questionIndex, correctOptionId: located.answer,
      ...(unit && q ? {
        questionText: q.audio_stem || `${unit.title} · 听力第 ${number} 题`,
        clueSentenceIds: unit.transcript?.filter(s => q.audio_start_ms !== null && q.audio_end_ms !== null && s.start_ms >= q.audio_start_ms && s.start_ms < q.audio_end_ms).map(s => String(s.sentence_id)) || [],
        options: Object.entries(q.options).map(([label, text]) => ({ id: label, label, text }))
      } : {}) }
  }
  if (paperId === 'cet6_2023-12_01') {
    for (const [unitIndex, unit] of (annotated as unknown as Paper).units.entries()) {
      const questionIndex = unit.questions.findIndex(q => q.question_id === questionId || q.number === number)
      const q = unit.questions[questionIndex]
      if (q) return { ...base, sourceQuestionId: q.question_id, mode: 'reading', sectionMode: 'sectionC', unitIndex, questionIndex, questionText: q.stem || '', correctOptionId: q.answer_option_id, clueSentenceIds: [...q.clue_sentence_ids],
        options: q.options.map(o => ({ id: o.option_id, label: o.label, text: o.text })) }
    }
  }
  if (!located) return null
  const { unitIndex, questionIndex } = located
  const q = peekPaperUnit('reading', paperId)?.passages[unitIndex]?.questions[questionIndex]
  const canonicalId = `q_${paperId}_${number}`
  const options: WrongQuestionOption[] | undefined = q ? ['A', 'B', 'C', 'D'].map(label => ({
    id: `opt_${paperId}_${number}_${label}`, label,
    text: Array.isArray(q.options) ? q.options.find(o => o.label === label || o.option_id === label)?.text || '' : q.options[label] || ''
  })) : undefined
  return { ...base, sourceQuestionId: canonicalId, mode: 'reading', sectionMode: 'sectionC', unitIndex, questionIndex, questionText: q?.stem, correctOptionId: `opt_${paperId}_${number}_${located.answer}`, clueSentenceIds: [], options }
}
