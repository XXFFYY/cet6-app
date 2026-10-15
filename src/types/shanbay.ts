export type ShanbayWordStatus = 'unlearned' | 'learning' | 'mastered'
export type ShanbayRating = 'good' | 'hard' | 'again'
export type ShanbayStudyRatio = '1:2' | '1:3' | '1:4'
export type StudyPhase = 'hidden' | 'revealed' | 'review' | 'complete'
export type StudyMutation = 'idle' | 'rating' | 'correcting' | 'advancing' | 'closing' | 'hinting' | 'resizing'
export type StudyAccent = 'us' | 'uk'
export interface StudyActionContext { sessionId: string; vocabularyId: string; revision: number }
export type StudyResult = { ok: true; revision: number } | { ok: false; kind: 'storage' | 'stale' | 'aborted'; message: string }
export interface StudyAudioVM {
  key: string | null
  phase: 'idle' | 'loading' | 'playing' | 'error'
  source: 'recording' | 'speech' | null
  requestedAccent: StudyAccent | null
  actualAccent: StudyAccent | 'unknown' | null
  message: string | null
}
export interface StudyExampleVM {
  id: string; kind: 'exam' | 'general'; sourceLabel: string | null
  englishParts: ReadonlyArray<{ text: string; isTarget: boolean }>
  chinese: string | null; hasRecording: boolean
}
export interface WordBreakdownVM {
  senses: ReadonlyArray<{ pos: string; definition: string; examFrequency: number; isExamFrequent: boolean }>
  frequency: number | null; examples: ReadonlyArray<StudyExampleVM>
}

export interface ShanbayExample {
  type: 'exam' | 'general'
  content_en: string
  content_cn: string
  source_name: string
  year: number | null
  sense_frequency: number | null
  audio_us: string
  audio_uk: string
}

export interface ShanbayWordSense { pos:string; definition_cn:string; definition_en:string; ext_example_ids:string[]; is_key_sense?:boolean }

export interface ShanbayWord {
  word: string
  vocabulary_id: string
  category: 'unlearned' | 'learning' | 'simple'
  category_label: string
  ipa_us: string
  ipa_uk: string
  audio_us_urls: string[]
  audio_uk_urls: string[]
  senses: ShanbayWordSense[]
  examples: ShanbayExample[]
}

export interface ShanbayBook {
  book_id: string
  book_name: string
  description: string
  total_count: number
  words: ShanbayWord[]
  examples_stats: { total_exam_examples: number; total_examples_with_audio: number; words_with_examples: number }
}

export interface ShanbayDailyState {
  date: string
  reviewedIds: string[]
  newLearnedIds: string[]
  extraCompletedIds: string[]
}
export interface ShanbayFirstRound {
  baseline: ShanbayProgress | null
  settlement: ShanbayProgress
  rating: ShanbayRating
  ratedAt: number
}
export interface ShanbayProgress {
  vocabularyId: string
  status: ShanbayWordStatus
  proficiency: number
  reviewCount: number
  lastRating: ShanbayRating
  lastStudiedAt: number
  nextReviewAt: number
  lastPromotedDate?: string
  /** Successful due recalls since a strict forgetting reset; mastery requires five. */
  relearningStep?: number
  scheduleVersion?: 2
}

export interface ShanbayThreePassState {
  passCount: number
  targetBatch: number
}
export interface ShanbayStudySession {
  threePassTracker?: Record<string, ShanbayThreePassState>
  id: string
  finishedAt?: number
  lastOpenedAt?: number
  date?: string
  studyStage?: 'review' | 'new'
  recallVersion?: 1 | 2
  introducedIds?: string[]
  firstPassComplete?: boolean
  bookId: string
  wordIds: string[]
  queueIds: string[]
  completedIds: string[]
  completedAtById?: Record<string, number>
  repeatedIds: string[]
  revealed: boolean
  rating: ShanbayRating | null
  previousNonAgainRating?: 'good' | 'hard'
  attempts: number
  strategyVersion?: 2
  studyRatio?: ShanbayStudyRatio
  newWordBase?: number
  batchSemantics?: 'new-base-v1'
  planMode?: 'daily' | 'extra' | 'preview'
  hintShown?: boolean
  wordKinds?: Record<string, 'new' | 'review'>
  firstRounds?: Record<string, ShanbayFirstRound>
  revision?: number
  ratingEvent?: { id: string; vocabularyId: string; baseline: ShanbayProgress | null; originalRating: ShanbayRating; ratedAt: number; repeated?: boolean; threePassBaseline?: ShanbayThreePassState | null; threePassApplied?: true }
  presentation?: { vocabularyId: string; expanded: boolean; scrollTop: number; updatedAt?: number }
  checkpointBatchIds?: string[]
  checkpointAdvanceCount?: number
  checkpointBatchIndex?: number
  checkpointReview?: boolean
}

export interface VocabularyBookContext {
  bookId: string
  bookTitle: string
  vocabularyId: string
  sourceName: string
  snippet: string
  translation: string
  definitionZh?: string
  audioUrl?: string
}
