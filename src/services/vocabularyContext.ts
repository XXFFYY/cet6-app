import type { VocabularyItem, VocabularySourceContext } from '../types/paper'
import listeningBundle from '../assets/all_listening_bundle.json'
import type { ListeningPaper } from '../types/paper'

export function vocabularyContexts(item: VocabularyItem): VocabularySourceContext[] {
  const contexts = [...(item.contextSources || [])].reverse()
  return item.contextSource
    ? [item.contextSource, ...contexts.filter(s => JSON.stringify(s) !== JSON.stringify(item.contextSource))]
    : contexts
}

export function vocabularyContextLabel(source: VocabularySourceContext): string {
  if (source.mode === 'reading') {
    const label = source.readingSectionMode === 'sectionA' ? '选词填空' : source.readingSectionMode === 'sectionB' ? '长篇阅读' : '仔细阅读'
    return `${source.paperTitle} · ${label}${!source.readingSectionMode || source.readingSectionMode === 'sectionC' ? ` P${(source.passageIndex || 0) + 1}` : ''}`
  }
  const paper = (listeningBundle as unknown as Record<string, ListeningPaper>)[source.paperId]
  let index = 0
  const section = paper?.sections.find(s => {
    const start = index
    index += s.units.length
    return s.units.some(u => u.transcript?.some(sentence => String(sentence.sentence_id) === source.sentenceId))
      || (source.passageIndex !== undefined && source.passageIndex >= start && source.passageIndex < index)
  })
  return `${source.paperTitle} · 听力${section ? ` ${section.title}` : ''}`
}
