import type { VocabularySourceContext } from '../types/paper'
import { canonicalPaperId } from './questionMetadata'
import { ensurePaperUnits, peekPaperUnit } from './contentPack/packLoader'

const isSectionA = (source?: VocabularySourceContext): source is VocabularySourceContext => source?.mode === 'reading' && source.readingSectionMode === 'sectionA'

/** 补全前先把涉及试卷的选词填空分块加载好（已在内存/IndexedDB 时几乎零开销）；加载失败则保持原文不变。 */
export async function ensureSectionAContext(sources: (VocabularySourceContext | undefined)[]): Promise<void> {
  const ids = new Set(sources.filter(isSectionA).map(source => canonicalPaperId(source.paperId)))
  await ensurePaperUnits([...ids].map(paperId => ({ kind: 'sectionAB' as const, paperId })))
}

/** Resolve against the saved source paper, independently of the currently open paper. */
export function completeSectionAContext(sentence: string, source?: VocabularySourceContext): string {
  if (!isSectionA(source)) return sentence
  const section = peekPaperUnit('sectionAB', canonicalPaperId(source.paperId))?.sectionA
  if (!section) return sentence
  return sentence.replace(/\[(\d{2})\]/g, (placeholder, id: string) => {
    const blank = section.blanks.find(item => item.id === Number(id))
    return blank?.correct_word || section.word_bank.find(item => item.letter === blank?.answer)?.word || placeholder
  })
}
