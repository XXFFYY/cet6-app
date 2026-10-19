import annotated from '../../public/data/2023-12-set1-careful-reading.json'
import type { Paper, WrongQuestionItem } from '../types/paper'
import { optionLabel } from './questionMetadata'

/** Existing content only: no guessed evidence or generated explanations. */
export function wrongQuestionReviewDetails(item: WrongQuestionItem): { explanation: string; evidence: string[] } {
  if (item.mode === 'reading' && item.sectionMode === 'sectionC' && item.paperId === 'cet6_2023-12_01') {
    const unit = (annotated as unknown as Paper).units[item.unitIndex || 0]
    const question = unit?.questions.find(q => q.number === item.questionNumber)
    if (question) return {
      explanation: question.explanation_zh,
      evidence: unit.paragraphs.flatMap(p => p.sentences).filter(s => question.clue_sentence_ids.includes(s.sentence_id)).map(s => s.text)
    }
  }
  const correct = item.options?.find(option => option.label === optionLabel(item.correctOptionId || ''))
  if (item.sectionMode === 'sectionB') return { explanation: `本题应匹配段落 ${correct?.label || ''}。`, evidence: correct?.text ? [correct.text] : [] }
  if (item.sectionMode === 'sectionA') return { explanation: `本空应选择 ${correct?.label || ''}：${correct?.text || ''}。`, evidence: item.questionText ? [item.questionText] : [] }
  return { explanation: '本题未提供详细文字解析，可查看原位解析与完整语境。', evidence: [] }
}
