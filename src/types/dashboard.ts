import type { ReadingTaskAnchor, ListeningTaskAnchor, ReviewResumeState } from '../stores/paperStore'
import type { UserAnswerRecord, WrongQuestionItem } from './paper'
import type { ShanbayBook, ShanbayDailyState, ShanbayProgress, ShanbayStudySession } from './shanbay'
import type { WordEntry } from '../services/storage'

export type DashboardModule = 'vocabulary' | 'reading' | 'listening'
export type TimeBudget = '10min' | '25min' | '60min'
export type DashboardTaskKind = 'reading' | 'listening' | 'vocabulary' | 'retest'
export interface DashboardTask {
  id: string
  kind: DashboardTaskKind
  title: string
  detail: string
  minutes: number
  target: number
  paperId?: string
  sectionMode?: 'sectionA' | 'sectionB' | 'sectionC'
  sectionIndex?: number
  unitIndex?: number
  questionNumbers?: number[]
  wordIds?: string[]
  bookId?: string
  track?: 'core' | 'notebook'
  wrongIds?: string[]
  sourceKey: string
  status: 'pending' | 'in-progress' | 'completed'
  createdAt: number
  startedAt?: number
  sessionId?: string
  completedAt?: number
  result?: string
  completionRuleVersion: 1
}
export interface DashboardDailyPlan {
  version: 1
  date: string
  budget: TimeBudget
  revision: number
  tasks: DashboardTask[]
  createdAt: number
  updatedAt: number
}
export interface DashboardCompletion {
  id: string
  sourceKey: string
  date: string
  completedAt: number
  result: string
}
export interface DashboardSources {
  attempts: { paper_id: string; answers: Record<string, UserAnswerRecord> }[]
  notebook: WordEntry[]
  wrongQuestions: WrongQuestionItem[]
  retests: Record<string, { lastRetestAt?: number; lastRetestCorrect?: boolean }>
  book: ShanbayBook | null
  activeBookId?: string
  progress: Record<string, ShanbayProgress>
  daily?: ShanbayDailyState
  notebookResume?: ReviewResumeState | null
  session?: ShanbayStudySession | null
  suspendedSession?: ShanbayStudySession | null
}
export interface DashboardResume {
  task: DashboardTask
  updatedAt: number
  button: string
  summary: string
  readingAnchor?: ReadingTaskAnchor
  listeningAnchor?: ListeningTaskAnchor
}
