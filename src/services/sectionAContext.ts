import sections from '../assets/all_sections_ab_bundle.json'
import type { SectionABBundleItem, VocabularySourceContext } from '../types/paper'
import { canonicalPaperId } from './questionMetadata'

/** Resolve against the saved source paper, independently of the currently open paper. */
export function completeSectionAContext(sentence: string, source?: VocabularySourceContext): string {
  if (source?.mode !== 'reading' || source.readingSectionMode !== 'sectionA') return sentence
  const section = (sections as Record<string, SectionABBundleItem>)[canonicalPaperId(source.paperId)]?.sectionA
  if (!section) return sentence
  return sentence.replace(/\[(\d{2})\]/g, (placeholder, id: string) => {
    const blank = section.blanks.find(item => item.id === Number(id))
    return blank?.correct_word || section.word_bank.find(item => item.letter === blank?.answer)?.word || placeholder
  })
}
