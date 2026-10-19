import type { VocabularyItem, VocabularySourceContext } from '../types/paper'
import { getPaperEntry } from './contentPack/packIndex'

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
  // 章节标题与句子 ID 区间来自内容索引，标签渲染不依赖任何分块是否已加载。
  const sentenceId = Number(source.sentenceId)
  const hasSentence = (range: [number, number] | null) => !!range && String(sentenceId) === source.sentenceId && sentenceId >= range[0] && sentenceId <= range[1]
  let index = 0
  const section = getPaperEntry(source.paperId)?.listening?.sections.find(s => {
    const start = index
    index += s.units.length
    return s.units.some(u => hasSentence(u.sentenceIds))
      || (source.passageIndex !== undefined && source.passageIndex >= start && source.passageIndex < index)
  })
  return `${source.paperTitle} · 听力${section ? ` ${section.title}` : ''}`
}
