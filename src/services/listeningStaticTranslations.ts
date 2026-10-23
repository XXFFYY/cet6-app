import type { ListeningTranscriptSentence, ListeningQuestion } from '../types/paper'

export type OptionLabel = 'A' | 'B' | 'C' | 'D'
export interface MissingItem {
  key: string
  text: string
}

const OPTION_LABELS: readonly OptionLabel[] = ['A', 'B', 'C', 'D']

export function sentenceTranslationKey(unitId: string | undefined, sentenceId: number | string): string {
  return `${unitId || 'listening'}_s${sentenceId}`
}

export function quizTranslationKey(paperId: string | undefined, unitId: string | undefined, number: number, part: string): string {
  return `listening:${paperId}:${unitId}:q${number}:${part}`
}

export function staticSentenceZh(sentence: unknown): string {
  if (!sentence || typeof sentence !== 'object') return ''
  const val = (sentence as { translation_zh?: unknown }).translation_zh
  if (typeof val !== 'string') return ''
  return val.trim()
}

export function staticStemZh(question: unknown): string {
  if (!question || typeof question !== 'object') return ''
  const val = (question as { stem_zh?: unknown }).stem_zh
  if (typeof val !== 'string') return ''
  return val.trim()
}

export function staticOptionZh(question: unknown, label: OptionLabel): string {
  if (!question || typeof question !== 'object') return ''
  const optionsZh = (question as { options_zh?: unknown }).options_zh
  if (!optionsZh || typeof optionsZh !== 'object') return ''
  const val = (optionsZh as Record<string, unknown>)[label]
  if (typeof val !== 'string') return ''
  return val.trim()
}

export function buildStaticTranscriptMap(
  unitId: string | undefined,
  sentences: readonly unknown[] | null | undefined
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!Array.isArray(sentences)) return result
  for (const s of sentences) {
    if (!s || typeof s !== 'object') continue
    const zh = staticSentenceZh(s)
    if (zh) {
      const sentenceId = (s as { sentence_id?: number | string }).sentence_id
      if (sentenceId !== undefined) {
        result[sentenceTranslationKey(unitId, sentenceId)] = zh
      }
    }
  }
  return result
}

export function buildStaticQuizMap(
  paperId: string | undefined,
  unitId: string | undefined,
  questions: readonly unknown[] | null | undefined
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!Array.isArray(questions)) return result
  for (const q of questions) {
    if (!q || typeof q !== 'object') continue
    const num = (q as { number?: number }).number
    if (typeof num !== 'number') continue
    const stemZh = staticStemZh(q)
    if (stemZh) {
      result[quizTranslationKey(paperId, unitId, num, 'stem')] = stemZh
    }
    for (const label of OPTION_LABELS) {
      const optZh = staticOptionZh(q, label)
      if (optZh) {
        result[quizTranslationKey(paperId, unitId, num, label)] = optZh
      }
    }
  }
  return result
}

export function listMissingTranscriptItems(
  unitId: string | undefined,
  sentences: readonly unknown[] | null | undefined
): MissingItem[] {
  const missing: MissingItem[] = []
  if (!Array.isArray(sentences)) return missing
  for (const s of sentences) {
    if (!s || typeof s !== 'object') continue
    const text = (s as { text?: unknown }).text
    if (typeof text !== 'string' || !text.trim()) continue
    const zh = staticSentenceZh(s)
    if (!zh) {
      const sentenceId = (s as { sentence_id?: number | string }).sentence_id
      if (sentenceId !== undefined) {
        missing.push({
          key: sentenceTranslationKey(unitId, sentenceId),
          text
        })
      }
    }
  }
  return missing
}

export function listMissingQuizItems(
  paperId: string | undefined,
  unitId: string | undefined,
  questions: readonly unknown[] | null | undefined,
  stems?: ReadonlyMap<number, string>
): MissingItem[] {
  const missing: MissingItem[] = []
  if (!Array.isArray(questions)) return missing
  for (const q of questions) {
    if (!q || typeof q !== 'object') continue
    const num = (q as { number?: number }).number
    if (typeof num !== 'number') continue

    const options = (q as { options?: unknown }).options
    if (options && typeof options === 'object') {
      for (const label of OPTION_LABELS) {
        const optText = (options as Record<string, unknown>)[label]
        if (typeof optText === 'string' && optText.trim()) {
          const zh = staticOptionZh(q, label)
          if (!zh) {
            missing.push({
              key: quizTranslationKey(paperId, unitId, num, label),
              text: optText
            })
          }
        }
      }
    }

    if (stems && stems.has(num)) {
      const stemText = stems.get(num)
      if (typeof stemText === 'string' && stemText.trim()) {
        const stemZh = staticStemZh(q)
        if (!stemZh) {
          missing.push({
            key: quizTranslationKey(paperId, unitId, num, 'stem'),
            text: stemText
          })
        }
      }
    }
  }
  return missing
}
