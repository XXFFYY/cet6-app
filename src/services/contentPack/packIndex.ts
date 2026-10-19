import builtinManifestJson from '../../../public/data/packs/cet6-builtin/pack.json'
import type { ContentPackManifest, ListeningUnitSummary, PackPaperEntry, QuestionSetSummary } from './types'

/**
 * 内置包的全局轻量索引（pack.json，<100KB）。它是唯一随首包打入的内容数据：
 * 目录、题号、标准答案、音频入口与句子 ID 区间都在这里，题干/选项/译文留在分块里按需拉取。
 */
export const BUILTIN_PACK_ID = 'cet6-builtin'
export const builtinManifest = builtinManifestJson as unknown as ContentPackManifest

const entries = new Map<string, PackPaperEntry>(builtinManifest.papers.map(paper => [paper.id, paper]))

export function getPaperEntry(paperId: string): PackPaperEntry | undefined {
  return entries.get(paperId)
}

export interface FlatListingUnit extends ListeningUnitSummary {
  /** 在整卷所有单元中的序号（与 paper.sections.flatMap(units) 对齐）。 */
  flatIndex: number
  sectionIndex: number
  unitIndex: number
}

/** 与 sections.flatMap(s => s.units) 同序的听力单元摘要。 */
export function listeningUnitSummaries(paperId: string): FlatListingUnit[] {
  const out: FlatListingUnit[] = []
  getPaperEntry(paperId)?.listening?.sections.forEach((section, sectionIndex) => section.units.forEach((unit, unitIndex) => out.push({ ...unit, flatIndex: out.length, sectionIndex, unitIndex })))
  return out
}

export type LocatedQuestion = { kind: 'sectionA' | 'sectionB' | 'sectionC' | 'listening'; unitIndex: number; questionIndex: number; answer: string; summary: QuestionSetSummary }

/** 按题号在索引里定位一道题；索引里没有的题返回 null（与旧版「在整包里查不到」语义一致）。 */
export function locateQuestion(paperId: string, questionId: string): LocatedQuestion | null {
  const number = Number(questionId.match(/(\d+)$/)?.[1])
  const entry = getPaperEntry(paperId)
  const hit = (kind: LocatedQuestion['kind'], unitIndex: number, summary: QuestionSetSummary | undefined): LocatedQuestion | null => {
    const questionIndex = summary ? summary.numbers.indexOf(number) : -1
    return summary && questionIndex >= 0 ? { kind, unitIndex, questionIndex, answer: summary.answers[questionIndex]!, summary } : null
  }
  if (questionId.startsWith('secA_')) return hit('sectionA', 0, entry?.sectionAB?.sectionA)
  if (questionId.startsWith('secB_')) return hit('sectionB', 0, entry?.sectionAB?.sectionB)
  if (questionId.startsWith('listen_q_')) {
    for (const unit of listeningUnitSummaries(paperId)) {
      const found = hit('listening', unit.flatIndex, unit)
      if (found) return found
    }
    return null
  }
  const units = entry?.reading?.units || []
  for (const [unitIndex, unit] of units.entries()) {
    const found = hit('sectionC', unitIndex, unit)
    if (found) return found
  }
  return null
}
