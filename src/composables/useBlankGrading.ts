import type { ComputedRef } from 'vue'
import { usePaperStore } from '../stores/paperStore'

type SectionA = NonNullable<ReturnType<typeof usePaperStore>['currentSectionA']>

// 选词填空的判分与答案展示辅助
export function useBlankGrading(sectionA: ComputedRef<SectionA | null | undefined>) {
  const store = usePaperStore()

  function getBlankWord(blankId: number): string {
    const letter = store.sectionAAnswers[blankId]
    if (!letter || !sectionA.value) return ''
    const item = sectionA.value.word_bank.find(w => w.letter === letter)
    return item ? `${letter}. ${item.word}` : letter
  }

  function isBlankCorrect(blankId: number): boolean {
    if (!sectionA.value) return false
    const blank = sectionA.value.blanks.find(b => b.id === blankId)
    return blank ? store.sectionAAnswers[blankId] === blank.answer : false
  }

  function getBlankCorrectAnswer(blankId: number): string {
    if (!sectionA.value) return ''
    const blank = sectionA.value.blanks.find(b => b.id === blankId)
    return blank ? blank.answer : ''
  }

  function getBlankCorrectWord(blankId: number): string {
    if (!sectionA.value) return ''
    const blank = sectionA.value.blanks.find(b => b.id === blankId)
    if (!blank) return ''
    if (blank.correct_word) return blank.correct_word
    const item = sectionA.value.word_bank.find(w => w.letter === blank.answer)
    return item ? item.word : ''
  }

  function completeContextSentence(sentence: string): string {
    return sentence.replace(/\[(\d{2})\]/g, (placeholder, id: string) => getBlankCorrectWord(Number(id)) || placeholder)
  }

  return { getBlankWord, isBlankCorrect, getBlankCorrectAnswer, getBlankCorrectWord, completeContextSentence }
}
