import manifest from '../assets/library_manifest.json'
import papers from '../assets/all_papers_bundle.json'
import sections from '../assets/all_sections_ab_bundle.json'
import listening from '../assets/all_listening_bundle.json'
import annotated from '../../public/data/2023-12-set1-careful-reading.json'
import type { ListeningPaper, Paper, SectionABBundleItem, WrongQuestionItem, WrongQuestionOption } from '../types/paper'
import { splitIntoSentences } from './sentences'

export const canonicalPaperId = (id: string) => id === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : id
export const optionLabel = (id: string) => id.split('_').pop()?.toUpperCase() || ''
export const wrongQuestionId = (paperId: string, questionId: string) => `${canonicalPaperId(paperId)}:${questionId}`
type Metadata = Omit<WrongQuestionItem, 'id' | 'selectedOptionId' | 'timestamp' | 'reviewed'>

/** Read-only enrichment: no paper loading, navigation, AI request or database writes. */
export function questionMetadata(rawPaperId: string, questionId: string): Metadata | null {
  const paperId = canonicalPaperId(rawPaperId)
  const paperTitle = manifest.find(p => p.paper_id === paperId)?.title || paperId
  const number = Number(questionId.match(/(\d+)$/)?.[1])
  const base = { paperId, paperTitle, questionNumber: number, sourceQuestionId: questionId }
  const ab = (sections as Record<string, SectionABBundleItem>)[paperId]
  if (questionId.startsWith('secA_')) {
    const q = ab?.sectionA?.blanks.find(q => q.id === number)
    if (!q) return null
    const text = splitIntoSentences(ab!.sectionA!.passage).find(s => new RegExp(`\\[\\s*(?:\\[\\s*)?${number}\\s*\\]`).test(s))
    return { ...base, mode: 'reading', sectionMode: 'sectionA', unitIndex: 0, questionIndex: ab!.sectionA!.blanks.indexOf(q), questionText: text || `选词填空第 ${number} 空`, correctOptionId: q.answer,
      options: ab!.sectionA!.word_bank.map(word => ({ id: word.letter, label: word.letter, text: word.word })) }
  }
  if (questionId.startsWith('secB_')) {
    const q = ab?.sectionB?.questions.find(q => q.id === number)
    return q ? { ...base, mode: 'reading', sectionMode: 'sectionB', unitIndex: 0, questionIndex: ab!.sectionB!.questions.indexOf(q), questionText: q.statement, correctOptionId: q.answer,
      options: ab!.sectionB!.paragraphs.map(p => ({ id: p.letter, label: p.letter, text: p.text })) } : null
  }
  if (questionId.startsWith('listen_q_')) {
    const paper = (listening as unknown as Record<string, ListeningPaper>)[paperId]
    for (const [unitIndex, unit] of (paper?.sections.flatMap(s => s.units) || []).entries()) {
      const questionIndex = unit.questions.findIndex(q => q.number === number)
      const q = unit.questions[questionIndex]
      if (q) return { ...base, mode: 'listening', unitIndex, questionIndex, questionText: q.audio_stem || `${unit.title} · 听力第 ${number} 题`, correctOptionId: q.official_answer,
        clueSentenceIds: unit.transcript?.filter(s => q.audio_start_ms !== null && q.audio_end_ms !== null && s.start_ms >= q.audio_start_ms && s.start_ms < q.audio_end_ms).map(s => String(s.sentence_id)) || [],
        options: Object.entries(q.options).map(([label, text]) => ({ id: label, label, text })) }
    }
    return null
  }
  if (paperId === 'cet6_2023-12_01') {
    for (const [unitIndex, unit] of (annotated as unknown as Paper).units.entries()) {
      const questionIndex = unit.questions.findIndex(q => q.question_id === questionId || q.number === number)
      const q = unit.questions[questionIndex]
      if (q) return { ...base, sourceQuestionId: q.question_id, mode: 'reading', sectionMode: 'sectionC', unitIndex, questionIndex, questionText: q.stem || '', correctOptionId: q.answer_option_id, clueSentenceIds: [...q.clue_sentence_ids],
        options: q.options.map(o => ({ id: o.option_id, label: o.label, text: o.text })) }
    }
  }
  const paper = (papers as Record<string, { passages: { questions: { number: number; stem: string; answer?: string; official_answer?: string; options: Record<string, string> | { label?: string; option_id?: string; text: string }[] }[] }[] }>)[paperId]
  for (const [unitIndex, passage] of (paper?.passages || []).entries()) {
    const questionIndex = passage.questions.findIndex(q => q.number === number)
    const q = passage.questions[questionIndex]
    if (q) {
      const canonicalId = `q_${paperId}_${number}`
      const options: WrongQuestionOption[] = ['A', 'B', 'C', 'D'].map(label => ({
        id: `opt_${paperId}_${number}_${label}`, label,
        text: Array.isArray(q.options) ? q.options.find(o => o.label === label || o.option_id === label)?.text || '' : q.options[label] || ''
      }))
      return { ...base, sourceQuestionId: canonicalId, mode: 'reading', sectionMode: 'sectionC', unitIndex, questionIndex, questionText: q.stem, correctOptionId: `opt_${paperId}_${number}_${(q.answer || q.official_answer || 'A').toUpperCase()}`, clueSentenceIds: [], options }
    }
  }
  return null
}
