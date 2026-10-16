import type { StudyData } from './studyMerge'
import { checkInStats } from './checkIn'
import { localStudyDate } from './shanbay'
import { canonicalPaperId, questionMetadata } from './questionMetadata'

export const DAILY_WORD_GOAL_KEY = 'dashboard:daily-word-goal'
export const DAILY_WORD_GOALS = [10, 20, 30, 40, 60, 80] as const
export function normalizeDailyWordGoal(value: unknown): number {
  return DAILY_WORD_GOALS.includes(value as typeof DAILY_WORD_GOALS[number]) ? Number(value) : 40
}

/** Count saved answers once per paper/question and word progress once per vocabulary ID. */
export function summarizeProfileData(data: StudyData, now = Date.now()) {
  const attendance = checkInStats(data.settings['dashboard:checkedInDates'], now)
  const words = new Map<string, boolean>(), todayWords = new Set<string>()
  for (const word of data.vocabulary) {
    if (word.stage > 0 || word.review_count > 0) words.set(`notebook:${word.word}`, word.stage >= 6)
    if (word.last_reviewed_at && localStudyDate(word.last_reviewed_at) === localStudyDate(now)) todayWords.add(`notebook:${word.word}`)
  }
  for (const [key, entry] of Object.entries(data.settings)) {
    if (/^shanbay:.+:progress:/.test(key) && typeof entry?.vocabularyId === 'string' && entry.reviewCount > 0 && Number.isFinite(entry.lastStudiedAt) && Number.isFinite(entry.nextReviewAt) && ['learning', 'mastered'].includes(entry.status)) {
      const id = `core:${entry.vocabularyId}`
      const mastered = entry.status === 'mastered' && entry.proficiency >= 4 && (entry.relearningStep === undefined || entry.relearningStep >= 5)
      words.set(id, words.get(id) === true || mastered)
    }
  }
  // Imported mastery can carry today's timestamp; only daily completion records prove study today.
  for (const [key, daily] of Object.entries(data.settings)) {
    if (/^shanbay:.+:daily$/.test(key) && daily?.date === localStudyDate(now)) {
      for (const field of ['reviewedIds', 'newLearnedIds', 'extraCompletedIds']) {
        if (Array.isArray(daily[field])) for (const id of daily[field]) if (typeof id === 'string') todayWords.add(`core:${id}`)
      }
    }
  }
  const reading = new Set<string>(), listening = new Set<string>()
  for (const attempt of data.attempts) for (const answer of Object.values(attempt.answers || {}) as Record<string, any>[]) {
    if (!answer.selected_option_id || !Number.isFinite(answer.timestamp)) continue
    const paperId = canonicalPaperId(attempt.paper_id)
    const meta = questionMetadata(paperId, answer.question_id)
    if (!meta) continue
    ;(meta.mode === 'listening' ? listening : reading).add(`${paperId}:${meta.mode}:${meta.sectionMode}:${meta.questionNumber}`)
  }
  const mastered = [...words.values()].filter(Boolean).length
  return { totalDays: attendance.totalCheckInDays, streak: attendance.streakDays, mastered, learning: words.size - mastered,
    reading: reading.size, listening: listening.size, exercises: reading.size + listening.size, todayWords: todayWords.size }
}
