import { getDB, getVocabularyList, normalizeWordEntry, type WordEntry } from './storage'
import { nextStudyReviewAt, isStudyReviewDue } from './studyCalendar'

export const STAGE_INTERVALS_DAYS = [0, 1, 2, 4, 7, 15, 30] as const
export const DAY_MS = 86_400_000
export type ReviewAction = 'again' | 'hard' | 'good'
export interface StageStats {
  total: number
  due: number
  learning: number
  mastered: number
  stageDistribution: number[]
}

export function normalizeStage(stage = 0): number {
  return Number.isFinite(stage) ? Math.min(6, Math.max(0, Math.floor(stage))) : 0
}

/** Passing now makes the scheduler deterministic for simulations and tests. */
export function calcNextReview(currentStage: number, action: ReviewAction, now = Date.now()) {
  const stage = normalizeStage(currentStage)
  let nextStage: number
  let intervalDays: number
  switch (action) {
    case 'good':
      nextStage = Math.min(6, stage + 1)
      intervalDays = STAGE_INTERVALS_DAYS[nextStage]!
      break
    case 'hard':
      nextStage = stage
      // Stay at the same stage and return halfway through its usual interval.
      // Fractional intervals round up to a future calendar day, never back into today.
      intervalDays = STAGE_INTERVALS_DAYS[Math.max(1, stage)]! / 2
      break
    case 'again':
      nextStage = 1
      intervalDays = 1
      break
    default:
      throw new Error('无效的复习操作')
  }
  return { nextStage, nextReviewAt: nextStudyReviewAt(now, intervalDays), isMastered: nextStage === 6 }
}

export function applyReviewResult(entry: WordEntry, action: ReviewAction, now = Date.now()): WordEntry {
  const item = normalizeWordEntry(entry, now)
  const result = calcNextReview(item.stage!, action, now)
  return {
    ...item,
    stage: result.nextStage,
    next_review_at: result.nextReviewAt,
    last_reviewed_at: now,
    review_count: item.review_count + 1,
    lapse_count: item.lapse_count! + (action === 'again' ? 1 : 0)
  }
}

export async function saveReviewResult(word: string, action: ReviewAction): Promise<WordEntry> {
  const db = await getDB()
  // Read and write in one transaction: recollection and repeated ratings cannot
  // overwrite each other's counters or recreate a deleted word.
  const tx = db.transaction('vocabulary', 'readwrite')
  try {
    const entry = await tx.store.get(word)
    if (!entry) throw new Error('这个词已从词本移除，请返回词本重新开始')
    const updated = applyReviewResult(entry, action)
    await tx.store.put(updated)
    await tx.done
    return updated
  } catch (error) {
    await tx.done.catch(() => {})
    throw error
  }
}

export function isWordDue(entry: WordEntry, now = Date.now()): boolean {
  return normalizeStage(entry.stage) < 6 && isStudyReviewDue(entry.next_review_at || 0, now)
}

export async function getDueVocabulary(): Promise<WordEntry[]> {
  const now = Date.now()
  return (await getVocabularyList()).filter(item => isWordDue(item, now))
    .sort((a, b) => (a.next_review_at || 0) - (b.next_review_at || 0) || a.added_at - b.added_at)
}

export function summarizeVocabulary(entries: WordEntry[], now = Date.now()): StageStats {
  const stats: StageStats = { total: entries.length, due: 0, learning: 0, mastered: 0, stageDistribution: Array(7).fill(0) }
  for (const entry of entries) {
    const stage = normalizeStage(entry.stage)
    stats.stageDistribution[stage]!++
    if (stage === 6) stats.mastered++
    else {
      if (stage > 0) stats.learning++
      if (isWordDue(entry, now)) stats.due++
    }
  }
  return stats
}

export async function getStageStats(): Promise<StageStats> {
  return summarizeVocabulary(await getVocabularyList())
}

export function stageLabel(stage = 0): string {
  const current = normalizeStage(stage)
  if (current === 0) return '新词 · Stage 0'
  if (current === 6) return '已掌握 · Stage 6'
  return `第 ${STAGE_INTERVALS_DAYS[current]} 天 · Stage ${current}`
}

export function formatReviewTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
