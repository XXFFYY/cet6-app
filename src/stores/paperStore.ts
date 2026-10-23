import type { VocabularyHubState, VocabularyEntryIntent } from '../types/vocabularyHub'
import { defineStore } from 'pinia'
import type { 
  Paper, 
  Question, 
  UserAnswerRecord, 
  ListeningPaper, 
  ListeningSection, 
  ListeningUnit, 
  ListeningQuestion,
  SectionABBundleItem,
  SectionABankedCloze,
  SectionBLongReading,
  VocabularySourceContext,
  WrongQuestionItem
} from '../types/paper'
import { identityStorageKey, saveAttemptAnswer, getAttempt, getLatestPracticeProgress, saveListeningAnswers, getListeningAnswers, clearAttempt, saveSectionABAnswers, getSectionABAnswers, getWrongQuestionsList, markQuestionReviewed, recordWrongQuestionRetest, type WordEntry } from '../services/storage'
import { canonicalPaperId, optionLabel } from '../services/questionMetadata'
import { getWeaknessAnalysis, type WeaknessAnalysisReport, type WeaknessAdvice } from '../services/analysisService'
import libraryManifest from '../assets/library_manifest.json'
import { loadPaperUnit } from '../services/contentPack/packLoader'
import { readingParagraphs } from '../services/readingParagraphs'
import { splitIntoSentences } from '../services/sentences'
import { lookupWordOrPhrase, currentDefinitionText, getFastLocalLookup, type DefinitionItem, type MeaningSelectionSource } from '../services/dictionary'

let globalLookupQueryId = 0
// 内容包分块是异步到达的：后发起的加载永远胜出，先发起但后到达的结果直接丢弃，避免串卷。
let setPaperSeq = 0
let readingLoadSeq = 0
let listeningLoadSeq = 0
let contentLoadDepth = 0
async function trackContentLoad<T>(store: { contentLoading: boolean }, work: Promise<T>): Promise<T> {
  contentLoadDepth++
  store.contentLoading = true
  try { return await work } finally { if (--contentLoadDepth === 0) store.contentLoading = false }
}
const CONTENT_LOAD_ERROR = '试卷内容暂时无法载入，请检查网络后重试。'
let wrongQuestionsLoadVersion = 0
let weaknessAnalysisLoadVersion = 0

export type NavigationView = 'dashboard' | 'library' | 'reading' | 'listening' | 'vocabulary' | 'profile'
export type ReadingSectionMode = 'sectionA' | 'sectionB' | 'sectionC'
export type WrongQuestionCategory = ReadingSectionMode | 'listening'
export type WrongQuestionsStats = Record<WrongQuestionCategory, { pending: number; total: number; ratio: number }>
export interface WrongQuestionChallengeState {
  item: WrongQuestionItem
  selectedOptionId: string
  result: boolean | null
  error: string
}
export interface ReadingTaskAnchor {
  paperId: string
  sectionMode: ReadingSectionMode
  unitIndex: number
  questionNumber: number | null
  sentenceId: string | null
  paragraphLetter: string | null
  answered: number
  correct: number
  total: number
  updatedAt: number
}
export interface ListeningTaskAnchor {
  paperId: string
  timeMs: number
  sectionIndex: number
  unitIndex: number
  questionNumber: number
  sentenceId: number | null
  updatedAt: number
}
export interface NavigationMeta {
  library?: {
    searchQuery: string
    selectedYear: string
    audioOnly: boolean
    scrollTop: number
    targetMode?: 'listening' | 'reading' | null
    isScoped?: boolean
  }
}
interface NavigationEntry { nav: NavigationView; meta: NavigationMeta }
export interface ReviewResumeState {
  updatedAt?: number
  date?: string
  sessionId: string
  currentCardIndex: number
  queue: WordEntry[]
  batchTotal: number
  completedEntries: WordEntry[]
  retryWords: string[]
  attempts: number
  mode: 'flashcard' | 'cloze'
  revealed: boolean
  isEarly: boolean
  feedback: string
  error: string
  scrollTop: number
  modalOpen: boolean
}
export interface VocabularyReturnState {
  listOpen?: boolean
  hub?: VocabularyHubState
  triggerId?: string
  searchQuery: string
  selectedTag: 'all' | 'due' | 'learning' | 'mastered'
  batchSize: number
  scrollTop: number
}
const navigationLabels: Record<NavigationView, string> = {
  dashboard: '首页', library: '真题库', reading: '阅读专区', listening: '听力专区', vocabulary: '词汇中心', profile: '个人中心'
}

export const usePaperStore = defineStore('paper', {
  state: () => ({
    // 阅读模块状态
    currentPaper: null as Paper | null,
    currentUnitIndex: 0,
    currentQuestionIndex: 0,
    selectedSentenceId: null as string | null,
    highlightClueSentences: false, // 默认不显示题眼高亮，避免做题剧透
    userAnswers: {} as Record<string, UserAnswerRecord>,
    attemptId: 'attempt_' + Date.now(),
    showTranslation: false,
    fontSize: 18,
    activeTab: 'workspace' as 'workspace' | 'vocabulary' | 'statistics',
    mobileView: 'reading' as 'reading' | 'quiz',
    activeNav: 'dashboard' as NavigationView,
    isWorkspaceActive: false,
    workspaceReturn: null as NavigationEntry | null,
    browsingSnapshots: {} as Partial<Record<NavigationView, NavigationMeta>>,
    readingTaskAnchor: null as ReadingTaskAnchor | null,
    readingTaskAnchors: {} as Record<string, ReadingTaskAnchor>,
    listeningTaskAnchor: null as ListeningTaskAnchor | null,
    listeningTaskAnchors: {} as Record<string, ListeningTaskAnchor>,
    focusedSectionBQuestion: null as number | null,
    focusedListeningSentenceId: null as number | null,
    sessionReady: false,
    activeNavMeta: {} as NavigationMeta,
    navHistory: [] as NavigationEntry[],
    reviewResumeState: null as ReviewResumeState | null,
    vocabularyReturnState: null as VocabularyReturnState | null,
    vocabularyEntryIntent: null as VocabularyEntryIntent | null,
    contextView: null as { source: VocabularySourceContext; word: string; requestId: number } | null,
    contextJumpLoading: false,
    // 内容包分块的拉取状态：UI 只显示极简加载脉冲，失败时给出可重试的轻提示。
    contentLoading: false,
    contentError: '',
    contextLocationError: '',
    wrongQuestions: [] as WrongQuestionItem[],
    wrongQuestionsLoading: false,
    wrongQuestionsError: '',
    wrongReviewLoading: false,
    wrongReviewError: '',
    wrongReviewSaving: false,
    wrongReviewReturnPending: false,
    wrongRetestSaving: false,
    hallWrongChallenge: null as WrongQuestionChallengeState | null,
    workspaceWrongChallenge: null as WrongQuestionChallengeState | null,
    wrongChallengeViewSnapshot: null as Record<string, any> | null,
    wrongQuestionsStatusFilter: 'all' as 'all' | 'pending' | 'reviewed',
    showWeaknessAnalysisModal: false,
    weaknessAnalysis: null as WeaknessAnalysisReport | null,
    weaknessAnalysisLoading: false,
    weaknessAnalysisError: '',
    weaknessAdviceLoading: false,
    weaknessAdviceError: '',
    weaknessAnalysisScrollTop: 0,
    showWrongBatchModal: false,
    batchRetestQueue: [] as WrongQuestionItem[],
    batchRetestIndex: 0,
    batchRetestSelectedOptionId: '',
    batchRetestResult: null as boolean | null,
    batchRetestOutcomes: [] as { id: string; isCorrect: boolean }[],
    batchRetestError: '',
    batchRetestFeedback: '',
    batchRetestFilter: 'all' as 'all' | WrongQuestionCategory,
    showWrongQuestions: false,
    wrongQuestionsFilter: 'all' as 'all' | 'sectionA' | 'sectionB' | 'sectionC' | 'listening',
    wrongQuestionsScrollTop: 0,
    dashboardScrollTop: 0,
    wrongReview: null as { item: WrongQuestionItem; snapshot: Record<string, any>; requestId: number } | null,

    // 阅读题型模式切换：sectionA (选词填空) | sectionB (长篇阅读) | sectionC (仔细阅读)
    readingSectionMode: 'sectionC' as 'sectionA' | 'sectionB' | 'sectionC',

    // Section A 选词填空状态
    currentSectionA: null as SectionABankedCloze | null,
    selectedBlankId: null as number | null, // 当前选中的挖空 26~35
    sectionAAnswers: {} as Record<number, string>, // 挖空 id -> 填入的选项 letter ('A'~'O')
    sectionAShowResult: false,

    // Section B 长篇阅读状态
    currentSectionB: null as SectionBLongReading | null,
    highlightParagraphLetter: null as string | null, // 当前文章高亮段落 ('A'~'O')
    sectionBAnswers: {} as Record<number, string>, // 题号 36~45 -> 匹配的段落 letter ('A'~'O')
    sectionBShowResult: false,

    // 听力模块状态
    currentListeningPaper: null as ListeningPaper | null,
    currentListeningSectionIndex: 0,
    currentListeningUnitIndex: 0,
    currentListeningQuestionNumber: 1,
    listeningAnswers: {} as Record<number, string>, // 题号 -> 'A'|'B'|'C'|'D'
    listeningShowAnswer: {} as Record<number, boolean>, // 题号 -> boolean

    // 音频播放器状态
    audioPlaying: false,
    audioCurrentTimeMs: 0,
    audioDurationMs: 0,
    audioPlaybackRate: 1.0,
    audioSeekTargetMs: null as number | null,

    // 全局查词/划词弹窗状态
    globalLookupModal: false,
    globalLookupWord: '',
    globalLookupLemma: undefined as string | undefined,
    globalLookupSense: '',
    globalLookupDefinitions: [] as DefinitionItem[],
    globalLookupSelectionSource: 'default' as MeaningSelectionSource,
    globalLookupContext: '',
    globalLookupContextSource: undefined as VocabularySourceContext | undefined,
    globalLookupSource: '',
    globalLookupLoading: false,
    globalLookupError: false,
    globalLookupErrorMessage: ''
  }),

  getters: {
    wrongQuestionsStats(state): WrongQuestionsStats {
      const stats: WrongQuestionsStats = {
        sectionC: { pending: 0, total: 0, ratio: 0 }, listening: { pending: 0, total: 0, ratio: 0 },
        sectionA: { pending: 0, total: 0, ratio: 0 }, sectionB: { pending: 0, total: 0, ratio: 0 }
      }
      for (const item of state.wrongQuestions) {
        const category = item.mode === 'listening' ? 'listening' : item.sectionMode || 'sectionC'
        stats[category].total++
        if (!item.reviewed) stats[category].pending++
      }
      for (const stat of Object.values(stats)) stat.ratio = stat.total ? (stat.total - stat.pending) / stat.total : 0
      return stats
    },
    currentBatchRetestQuestion(state): WrongQuestionItem | null {
      return state.batchRetestQueue[state.batchRetestIndex] || null
    },
    batchRetestConqueredCount(state): number {
      return state.batchRetestOutcomes.filter(result => result.isCorrect).length
    },
    batchRetestFinished(state): boolean {
      return state.batchRetestQueue.length > 0 && state.batchRetestIndex >= state.batchRetestQueue.length
    },
    isWrongChallengeAnswering(state): boolean {
      return !!state.workspaceWrongChallenge && state.workspaceWrongChallenge.result === null
    },
    pendingReviewCount(state): number {
      return state.wrongQuestions.filter(item => !item.reviewed).length
    },
    activeWrongQuestion(state): WrongQuestionItem | null {
      return state.wrongReview ? state.wrongQuestions.find(item => item.id === state.wrongReview!.item.id) || state.wrongReview.item : null
    },
    totalPapersCount(): number {
      return libraryManifest.length
    },
    audioPapersCount(): number {
      return libraryManifest.filter(paper => paper.has_audio).length
    },
    // A preloaded paper is content, not an active attempt. Resume a section with real answers.
    readingResumeSection(state): 'sectionA' | 'sectionB' | 'sectionC' | null {
      const counts = {
        sectionA: this.sectionAAnsweredCount,
        sectionB: this.sectionBAnsweredCount,
        sectionC: this.answeredCount
      }
      if (counts[state.readingSectionMode]) return state.readingSectionMode
      return (['sectionA', 'sectionB', 'sectionC'] as const).find(mode => counts[mode] > 0) || null
    },
    hasActiveAttempt(): boolean {
      return !!this.readingTaskAnchor || !!this.listeningTaskAnchor || this.readingResumeSection !== null || this.listeningAnsweredCount > 0
    },
    backNavLabel(state): string {
      if (state.wrongReview && state.showWrongBatchModal) return '专项批刷'
      if (state.isWorkspaceActive && state.showWeaknessAnalysisModal && !state.wrongReview) return '学情报告'
      if (state.wrongReview) return state.showWrongQuestions ? '错题列表' : navigationLabels[state.wrongReview.snapshot.activeNav as NavigationView]
      if (state.contextView) return state.reviewResumeState?.modalOpen ? '生词复习' : '词汇'
      if (state.isWorkspaceActive) return navigationLabels[state.workspaceReturn?.nav || (state.activeNav === 'listening' ? 'listening' : 'reading')]
      return navigationLabels[state.navHistory[state.navHistory.length - 1]?.nav || 'dashboard']
    },
    // 阅读 Getters
    currentUnit(state) {
      if (!state.currentPaper || !state.currentPaper.units.length) return null
      return state.currentPaper.units[state.currentUnitIndex]
    },
    currentQuestion(state): Question | null {
      const unit = this.currentUnit
      if (!unit || !unit.questions.length) return null
      return unit.questions[state.currentQuestionIndex]
    },
    allQuestions(state): Question[] {
      if (!state.currentPaper) return []
      return state.currentPaper.units.flatMap(u => u.questions)
    },
    answeredCount(state): number {
      return Object.keys(state.userAnswers).length
    },
    correctCount(state): number {
      return Object.values(state.userAnswers).filter(a => a.is_correct).length
    },

    // Section A Getters
    sectionAAnsweredCount(state): number {
      return Object.keys(state.sectionAAnswers).length
    },
    sectionACorrectCount(state): number {
      if (!state.currentSectionA) return 0
      return state.currentSectionA.blanks.filter(b => state.sectionAAnswers[b.id] === b.answer).length
    },

    // Section B Getters
    sectionBAnsweredCount(state): number {
      return Object.keys(state.sectionBAnswers).length
    },
    sectionBCorrectCount(state): number {
      if (!state.currentSectionB) return 0
      return state.currentSectionB.questions.filter(q => state.sectionBAnswers[q.id] === q.answer).length
    },

    // 听力 Getters
    currentListeningSection(state): ListeningSection | null {
      if (!state.currentListeningPaper || !state.currentListeningPaper.sections.length) return null
      return state.currentListeningPaper.sections[state.currentListeningSectionIndex] || null
    },
    currentListeningUnit(state): ListeningUnit | null {
      const sec = this.currentListeningSection
      if (!sec || !sec.units.length) return null
      return sec.units[state.currentListeningUnitIndex] || null
    },
    allListeningQuestions(state): ListeningQuestion[] {
      if (!state.currentListeningPaper) return []
      return state.currentListeningPaper.sections.flatMap(s => s.units.flatMap(u => u.questions))
    },
    listeningUnitTiming(): { startMs: number; endMs: number; durationMs: number; currentTimeMs: number } {
      const unit = this.currentListeningUnit
      const startMs = unit?.audio_start_ms ?? unit?.transcript?.[0]?.start_ms ?? 0
      const endMs = unit?.audio_end_ms ?? unit?.transcript?.[unit.transcript.length - 1]?.end_ms ?? this.audioDurationMs
      const durationMs = Math.max(1000, endMs - startMs)
      return { startMs, endMs, durationMs, currentTimeMs: Math.max(0, Math.min(durationMs, this.audioCurrentTimeMs - startMs)) }
    },
    currentListeningQuestion(state): ListeningQuestion | null {
      if (!state.currentListeningPaper) return null
      return this.allListeningQuestions.find(q => q.number === state.currentListeningQuestionNumber) || null
    },
    listeningAnsweredCount(state): number {
      return Object.keys(state.listeningAnswers).length
    },
    listeningCorrectCount(state): number {
      if (!state.currentListeningPaper) return 0
      return this.allListeningQuestions.filter(q => state.listeningAnswers[q.number] === q.official_answer).length
    }
  },

  actions: {
    async loadWeaknessAnalysis() {
      const version = ++weaknessAnalysisLoadVersion
      this.weaknessAnalysisLoading = true
      try {
        const report = await getWeaknessAnalysis()
        if (version === weaknessAnalysisLoadVersion) { this.weaknessAnalysis = report; this.weaknessAnalysisError = '' }
      } catch {
        if (version === weaknessAnalysisLoadVersion) this.weaknessAnalysisError = '学情记录读取失败，请重试；已有记录会保留。'
      } finally {
        if (version === weaknessAnalysisLoadVersion) this.weaknessAnalysisLoading = false
      }
    },

    weaknessAdvicePaper(advice: WeaknessAdvice) {
      const usable = (paper: typeof libraryManifest[number]) => advice.category !== 'listening' || paper.has_audio
      return libraryManifest.find(p => p.paper_id === advice.paperId && usable(p))
        || libraryManifest.find(p => p.paper_id === (advice.category === 'listening' ? this.currentListeningPaper?.paper_id : this.currentPaper?.paper_id) && usable(p))
        || libraryManifest.find(p => p.paper_id === this.currentPaper?.paper_id && usable(p))
        || libraryManifest.find(p => p.paper_id === 'cet6_2023-12_01' && usable(p))
    },

    async followWeaknessAdvice(advice: WeaknessAdvice) {
      if (this.weaknessAdviceLoading || !this.sessionReady) return
      this.weaknessAdviceLoading = true
      this.weaknessAdviceError = ''
      try {
        if (advice.kind === 'batch') {
          await this.loadWrongQuestions()
          if (this.wrongQuestionsError) throw new Error(this.wrongQuestionsError)
          if (!this.openBatchRetest(advice.category || 'all', 5)) throw new Error('该题型当前没有可批刷的待攻克题目，请刷新报告或先完成真题练习。')
          this.showWeaknessAnalysisModal = false
        } else if (advice.kind === 'vocabulary') {
          this.showWeaknessAnalysisModal = false
          this.openVocabulary({track:'notebook',action:'browse'})
        } else {
          const paper = this.weaknessAdvicePaper(advice)
          if (advice.category === 'listening') await this.startListening(false, 0, 0, paper?.paper_id)
          else await this.startReading(advice.category || 'sectionC', false, paper?.paper_id)
          if (!this.isWorkspaceActive) throw new Error('练习暂未准备好，请稍后重试。')
        }
      } catch (error) { this.weaknessAdviceError = error instanceof Error ? error.message : '专项练习暂时无法启动，请重试。' }
      finally { this.weaknessAdviceLoading = false }
    },

    openBatchRetest(filter?: string, countLimit?: number): boolean {
      const category = filter ?? this.wrongQuestionsFilter
      if (this.showWrongBatchModal || this.isWorkspaceActive || this.wrongReview || this.wrongReviewLoading || this.wrongRetestSaving || this.wrongReviewSaving || this.wrongQuestionsLoading || !this.sessionReady) return false
      if (!['all', 'sectionC', 'listening', 'sectionA', 'sectionB'].includes(category)) return false
      if (countLimit !== undefined && (!Number.isInteger(countLimit) || countLimit <= 0)) return false
      const queue = this.wrongQuestions.filter(item => !item.reviewed && item.options?.length && item.correctOptionId
        && (category === 'all' || (item.mode === 'listening' ? 'listening' : item.sectionMode || 'sectionC') === category)).slice(0, countLimit)
      if (!queue.length) return false
      // Stable members and original-answer versions for this session; live refreshes only update statistics.
      this.batchRetestQueue = JSON.parse(JSON.stringify(queue))
      this.batchRetestFilter = category as 'all' | WrongQuestionCategory
      this.batchRetestIndex = 0
      this.batchRetestSelectedOptionId = ''
      this.batchRetestResult = null
      this.batchRetestOutcomes = []
      this.batchRetestError = ''
      this.batchRetestFeedback = ''
      this.hallWrongChallenge = null
      this.showWrongQuestions = true
      this.showWrongBatchModal = true
      return true
    },

    async submitBatchRetest() {
      const item = this.currentBatchRetestQuestion
      if (!this.showWrongBatchModal || !item || this.batchRetestResult !== null || this.wrongRetestSaving) return
      this.batchRetestError = ''
      try {
        const { isCorrect } = await this.submitWrongQuestionRetest(item, this.batchRetestSelectedOptionId)
        this.batchRetestOutcomes.push({ id: item.id, isCorrect })
        this.batchRetestResult = isCorrect
        this.batchRetestFeedback = isCorrect ? '攻克成功！' : '本题仍待巩固。'
      } catch (error) { this.batchRetestError = error instanceof Error ? error.message : '保存失败，请重试。' }
    },

    nextBatchRetestQuestion() {
      if (!this.showWrongBatchModal || this.batchRetestResult === null || this.wrongRetestSaving) return
      this.batchRetestIndex++
      this.batchRetestSelectedOptionId = ''
      this.batchRetestResult = null
      this.batchRetestError = ''
    },

    async closeBatchRetest() {
      if (this.wrongRetestSaving) return
      this.showWrongBatchModal = false
      await this.loadWrongQuestions()
    },

    async submitWrongQuestionRetest(item: WrongQuestionItem, selectedOptionId: string): Promise<{ isCorrect: boolean }> {
      if (this.wrongRetestSaving || this.wrongReviewSaving) throw new Error('正在保存，请稍候。')
      const option = item.options?.find(option => option.id === selectedOptionId || option.label === optionLabel(selectedOptionId))
      if (!option || !item.correctOptionId) throw new Error('请选择一个可用选项后提交。')
      const isCorrect = option.label === optionLabel(item.correctOptionId)
      this.wrongRetestSaving = true
      try {
        await recordWrongQuestionRetest(item.id, isCorrect, option.id, { timestamp: item.timestamp, selectedOptionId: item.selectedOptionId })
        this.wrongQuestions = this.wrongQuestions.map(entry => entry.id === item.id ? {
          ...entry, reviewed: isCorrect, retestCount: (entry.retestCount || 0) + 1,
          lastRetestCorrect: isCorrect, lastRetestOptionId: option.id, lastRetestAt: Date.now()
        } : entry)
        await this.loadWrongQuestions()
        return { isCorrect }
      } finally { this.wrongRetestSaving = false }
    },

    beginHallWrongChallenge(item: WrongQuestionItem) {
      if (this.wrongRetestSaving) return
      this.hallWrongChallenge = { item: { ...item }, selectedOptionId: '', result: null, error: '' }
    },

    async finishHallWrongChallenge() {
      const challenge = this.hallWrongChallenge
      if (!challenge || challenge.result !== null || this.wrongRetestSaving) return
      challenge.error = ''
      try {
        const { isCorrect } = await this.submitWrongQuestionRetest(challenge.item, challenge.selectedOptionId)
        challenge.result = isCorrect
      } catch (error) { challenge.error = error instanceof Error ? error.message : '保存失败，请重试。' }
    },

    beginWorkspaceWrongChallenge() {
      const item = this.activeWrongQuestion
      if (!this.wrongReview || !item?.options?.length || this.wrongRetestSaving) return
      if (!this.workspaceWrongChallenge) {
        const keys = ['currentUnitIndex', 'currentQuestionIndex', 'readingSectionMode', 'selectedBlankId', 'focusedSectionBQuestion', 'selectedSentenceId', 'highlightClueSentences', 'highlightParagraphLetter',
          'userAnswers', 'sectionAAnswers', 'sectionBAnswers', 'sectionAShowResult', 'sectionBShowResult', 'listeningAnswers', 'listeningShowAnswer', 'showTranslation']
        this.wrongChallengeViewSnapshot = Object.fromEntries(keys.map(key => [key, (this.$state as any)[key]]))
      }
      this.workspaceWrongChallenge = { item: { ...item }, selectedOptionId: '', result: null, error: '' }
      this.userAnswers = {}
      this.sectionAAnswers = {}
      this.sectionBAnswers = {}
      this.listeningAnswers = {}
      this.listeningShowAnswer = {}
      this.sectionAShowResult = false
      this.sectionBShowResult = false
      this.highlightClueSentences = false
      this.selectedSentenceId = null
      this.highlightParagraphLetter = null
      this.showTranslation = false
      this.audioPlaying = false
      if (item.mode === 'reading') {
        this.readingSectionMode = item.sectionMode || 'sectionC'
        this.currentUnitIndex = item.unitIndex || 0
        this.currentQuestionIndex = item.questionIndex || 0
        this.selectedBlankId = item.sectionMode === 'sectionA' ? item.questionNumber! : null
        this.focusedSectionBQuestion = item.sectionMode === 'sectionB' ? item.questionNumber! : null
      } else { this.setListeningQuestionNumber(item.questionNumber!) }
      document.querySelectorAll('.wrong-review-clue, .clue-highlight-pulse, .wrong-review-highlight').forEach(el => el.classList.remove('wrong-review-clue', 'clue-highlight-pulse', 'wrong-review-highlight'))
    },

    selectWrongChallengeOption(optionId: string) {
      const challenge = this.workspaceWrongChallenge
      if (!challenge || !this.isWrongChallengeAnswering || this.wrongRetestSaving) return
      const option = challenge.item.options?.find(o => o.id === optionId || o.label === optionLabel(optionId))
      if (!option) return
      challenge.selectedOptionId = option.id
      if (challenge.item.mode === 'listening') this.listeningAnswers = { [challenge.item.questionNumber!]: option.label }
      else if (challenge.item.sectionMode === 'sectionA') this.sectionAAnswers = { [challenge.item.questionNumber!]: option.label }
      else if (challenge.item.sectionMode === 'sectionB') this.sectionBAnswers = { [challenge.item.questionNumber!]: option.label }
    },

    async finishWorkspaceWrongChallenge() {
      const challenge = this.workspaceWrongChallenge
      if (!challenge || !this.isWrongChallengeAnswering || this.wrongRetestSaving) return
      challenge.error = ''
      try {
        const { isCorrect } = await this.submitWrongQuestionRetest(challenge.item, challenge.selectedOptionId)
        challenge.result = isCorrect
        if (challenge.item.mode === 'listening') this.listeningShowAnswer = { [challenge.item.questionNumber!]: true }
        else if (challenge.item.sectionMode === 'sectionA') this.sectionAShowResult = true
        else if (challenge.item.sectionMode === 'sectionB') {
          this.sectionBShowResult = true
          this.highlightParagraphLetter = optionLabel(challenge.item.correctOptionId!)
        } else {
          const q = this.currentQuestion
          if (q) this.userAnswers = { [q.question_id]: { question_id: q.question_id, selected_option_id: challenge.selectedOptionId, is_correct: isCorrect, timestamp: Date.now() } }
          this.highlightClueSentences = true
        }
      } catch (error) { challenge.error = error instanceof Error ? error.message : '保存失败，请重试。' }
    },

    cancelWorkspaceWrongChallenge() {
      if (this.wrongRetestSaving) return
      if (this.wrongChallengeViewSnapshot) for (const [key, value] of Object.entries(this.wrongChallengeViewSnapshot)) (this.$state as any)[key] = value
      this.workspaceWrongChallenge = null
      this.wrongChallengeViewSnapshot = null
    },

    async loadWrongQuestions() {
      const version = ++wrongQuestionsLoadVersion
      this.wrongQuestionsLoading = true
      try {
        const list = await getWrongQuestionsList()
        if (version === wrongQuestionsLoadVersion) { this.wrongQuestions = list; this.wrongQuestionsError = '' }
      } catch {
        if (version === wrongQuestionsLoadVersion) this.wrongQuestionsError = '错题记录读取失败，请重试。'
      } finally {
        if (version === wrongQuestionsLoadVersion) this.wrongQuestionsLoading = false
      }
    },

    async setWrongQuestionReviewed(item: WrongQuestionItem, reviewed: boolean) {
      if (this.wrongReviewSaving || this.wrongRetestSaving) return
      this.wrongReviewSaving = true
      this.wrongReviewError = ''
      try {
        await markQuestionReviewed(item.id, reviewed)
        await this.loadWrongQuestions()
      } catch (error) {
        this.wrongReviewError = error instanceof Error ? error.message : '标记保存失败，请重试。'
      } finally {
        this.wrongReviewSaving = false
      }
    },

    async reviewWrongQuestion(item: WrongQuestionItem): Promise<boolean> {
      if (this.wrongReviewLoading || this.wrongReview || this.wrongRetestSaving) return false
      this.wrongReviewError = ''
      if (!libraryManifest.some(p => p.paper_id === canonicalPaperId(item.paperId) && (item.mode !== 'listening' || p.has_audio))) {
        this.wrongReviewError = '本库暂未提供该题来源，请保留作答记录。'
        return false
      }
      this.captureTaskAnchor()
      const keys = ['currentPaper', 'currentUnitIndex', 'currentQuestionIndex', 'selectedSentenceId', 'highlightClueSentences', 'userAnswers', 'attemptId', 'showTranslation', 'mobileView', 'readingSectionMode',
        'currentSectionA', 'selectedBlankId', 'sectionAAnswers', 'sectionAShowResult', 'currentSectionB', 'highlightParagraphLetter', 'focusedSectionBQuestion', 'sectionBAnswers', 'sectionBShowResult',
        'currentListeningPaper', 'currentListeningSectionIndex', 'currentListeningUnitIndex', 'currentListeningQuestionNumber', 'listeningAnswers', 'listeningShowAnswer', 'focusedListeningSentenceId',
        'audioCurrentTimeMs', 'audioDurationMs', 'audioPlaybackRate', 'audioSeekTargetMs', 'activeNav', 'activeNavMeta', 'isWorkspaceActive', 'workspaceReturn', 'navHistory']
      const snapshot: Record<string, any> = {}
      for (const key of keys) snapshot[key] = (this.$state as any)[key]
      for (const key of ['userAnswers', 'sectionAAnswers', 'sectionBAnswers', 'listeningAnswers', 'listeningShowAnswer']) snapshot[key] = JSON.parse(JSON.stringify(snapshot[key]))
      this.dashboardScrollTop = document.querySelector('.dashboard-view')?.scrollTop || this.dashboardScrollTop
      this.wrongReview = { item: { ...item }, snapshot, requestId: Date.now() }
      this.wrongReviewLoading = true
      this.audioPlaying = false
      try {
        const paperId = canonicalPaperId(item.paperId)
        if (item.mode === 'reading') {
          if (this.currentPaper?.paper_id !== paperId) await this.loadPaperById(paperId)
          if (this.currentPaper?.paper_id !== paperId) throw new Error('试卷载入失败，请稍后重试。')
          this.readingSectionMode = item.sectionMode || 'sectionC'
          this.selectedSentenceId = null
          this.selectedBlankId = null
          this.focusedSectionBQuestion = null
          this.highlightParagraphLetter = null
          if (this.readingSectionMode === 'sectionC') {
            this.currentUnitIndex = item.unitIndex || 0
            this.currentQuestionIndex = item.questionIndex || 0
            if (!this.currentQuestion || this.currentQuestion.number !== item.questionNumber) throw new Error('题目定位已失效，请刷新错题列表。')
            this.userAnswers = { ...this.userAnswers, [this.currentQuestion.question_id]: { question_id: this.currentQuestion.question_id, selected_option_id: item.selectedOptionId, is_correct: false, timestamp: item.timestamp } }
            this.highlightClueSentences = true
            this.mobileView = 'quiz'
          } else if (this.readingSectionMode === 'sectionA') {
            if (!this.currentSectionA?.blanks.some(q => q.id === item.questionNumber)) throw new Error('题目定位已失效。')
            this.selectedBlankId = item.questionNumber!
            this.sectionAAnswers = { ...this.sectionAAnswers, [item.questionNumber!]: optionLabel(item.selectedOptionId) }
            this.sectionAShowResult = true
          } else {
            if (!this.currentSectionB?.questions.some(q => q.id === item.questionNumber)) throw new Error('题目定位已失效。')
            this.focusedSectionBQuestion = item.questionNumber!
            this.sectionBAnswers = { ...this.sectionBAnswers, [item.questionNumber!]: optionLabel(item.selectedOptionId) }
            this.highlightParagraphLetter = optionLabel(item.correctOptionId || '')
            this.sectionBShowResult = true
          }
        } else {
          if (this.currentListeningPaper?.paper_id !== paperId) await this.loadListeningPaperById(paperId)
          if (this.currentListeningPaper?.paper_id !== paperId || !this.allListeningQuestions.some(q => q.number === item.questionNumber)) throw new Error('听力题目定位已失效。')
          this.setListeningQuestionNumber(item.questionNumber!)
          this.listeningAnswers = { ...this.listeningAnswers, [item.questionNumber!]: optionLabel(item.selectedOptionId) }
          this.listeningShowAnswer = { ...this.listeningShowAnswer, [item.questionNumber!]: true }
          this.audioCurrentTimeMs = this.currentListeningQuestion?.audio_start_ms ?? this.currentListeningUnit?.audio_start_ms ?? 0
          this.audioSeekTargetMs = this.audioCurrentTimeMs
        }
        this.isWorkspaceActive = false
        this.enterWorkspace(item.mode)
        return true
      } catch (error) {
        for (const [key, value] of Object.entries(snapshot)) (this.$state as any)[key] = value
        this.wrongReview = null
        this.wrongReviewError = error instanceof Error ? error.message : '题目载入失败，请重试。'
        return false
      } finally {
        this.wrongReviewLoading = false
      }
    },

    saveNavSnapshot(nav: NavigationView) {
      if (nav === 'library') {
        const current = this.activeNavMeta.library
        if (current?.isScoped) {
          const prev = this.browsingSnapshots.library?.library
          this.browsingSnapshots.library = {
            library: {
              searchQuery: prev?.searchQuery || '',
              selectedYear: prev?.selectedYear || 'all',
              audioOnly: false,
              scrollTop: prev?.scrollTop || 0,
              targetMode: null,
              isScoped: false
            }
          }
          return
        }
      }
      this.browsingSnapshots[nav] = this.activeNavMeta
    },

    getCleanNavSnapshot(nav: NavigationView): NavigationMeta {
      const snap = this.browsingSnapshots[nav]
      if (nav === 'library' && snap?.library) {
        return {
          library: {
            searchQuery: snap.library.searchQuery || '',
            selectedYear: snap.library.selectedYear || 'all',
            audioOnly: snap.library.isScoped ? false : (snap.library.audioOnly || false),
            scrollTop: snap.library.scrollTop || 0,
            targetMode: null,
            isScoped: false
          }
        }
      }
      return snap || {}
    },

    // Top-level tabs never accumulate task history.
    switchTab(nav: NavigationView) {
      if (this.isWorkspaceActive) this.exitWorkspace()
      if (nav === this.activeNav) {
        if (nav === 'library') {
          this.activeNavMeta = {
            library: {
              searchQuery: '',
              selectedYear: 'all',
              audioOnly: false,
              scrollTop: 0,
              targetMode: null,
              isScoped: false
            }
          }
          this.browsingSnapshots.library = { ...this.activeNavMeta }
          this.saveSessionState()
        }
        return
      }
      this.saveNavSnapshot(this.activeNav)
      this.navHistory = []
      const targetMeta = this.getCleanNavSnapshot(nav)
      if (nav === 'library') {
        if (!targetMeta.library) targetMeta.library = { searchQuery: '', selectedYear: 'all', audioOnly: false, scrollTop: 0 }
        targetMeta.library.audioOnly = false
        targetMeta.library.isScoped = false
        targetMeta.library.targetMode = null
      }
      this.activeNavMeta = targetMeta
      this.activeNav = nav
      this.closeGlobalLookup()
      this.saveSessionState()
    },

    pushNav(nav: NavigationView, meta?: NavigationMeta) {
      if (this.isWorkspaceActive) this.exitWorkspace()
      if (nav === this.activeNav) return
      this.saveNavSnapshot(this.activeNav)
      this.navHistory.push({ nav: this.activeNav, meta: this.activeNavMeta })
      this.activeNavMeta = meta || this.getCleanNavSnapshot(nav)
      this.activeNav = nav
      this.closeGlobalLookup()
      this.saveSessionState()
    },

    goBack() {
      if (this.wrongReviewLoading || this.wrongReviewSaving || this.wrongRetestSaving) return
      if (this.wrongReview) {
        const snapshot = this.wrongReview.snapshot
        this.audioPlaying = false
        for (const [key, value] of Object.entries(snapshot)) (this.$state as any)[key] = value
        this.wrongReview = null
        this.workspaceWrongChallenge = null
        this.wrongChallengeViewSnapshot = null
        this.wrongReviewReturnPending = this.activeNav === 'dashboard'
        this.closeGlobalLookup()
        this.saveSessionState()
        return
      }
      if (this.isWorkspaceActive) {
        this.exitWorkspace()
        return
      }
      const previous = this.navHistory.pop()
      this.saveNavSnapshot(this.activeNav)
      this.activeNavMeta = previous?.meta || {}
      this.activeNav = previous?.nav || 'dashboard'
      this.closeGlobalLookup()
      this.saveSessionState()
    },

    goHome() {
      if (this.isWorkspaceActive) this.exitWorkspace()
      this.navHistory = []
      this.activeNavMeta = {}
      this.activeNav = 'dashboard'
      this.saveSessionState()
    },

    enterWorkspace(nav: 'reading' | 'listening') {
      if (this.isWorkspaceActive) return
      const returnNav = (this.activeNav === 'library' && this.activeNavMeta.library?.isScoped)
        ? (this.activeNavMeta.library?.targetMode || nav)
        : this.activeNav
      this.workspaceReturn = { nav: returnNav, meta: returnNav === this.activeNav ? this.activeNavMeta : {} }
      this.activeNav = nav
      this.isWorkspaceActive = true
      this.closeGlobalLookup()
      this.saveSessionState()
    },

    exitWorkspace() {
      if (this.wrongReview) { this.goBack(); return }
      this.captureTaskAnchor()
      this.audioPlaying = false
      this.isWorkspaceActive = false
      const fallback = this.activeNav === 'listening' ? 'listening' : 'reading'
      this.activeNav = this.workspaceReturn?.nav || fallback
      this.activeNavMeta = this.workspaceReturn?.meta || {}
      this.workspaceReturn = null
      this.contextView = null
      this.contextLocationError = ''
      this.closeGlobalLookup()
      this.saveSessionState()
    },

    migrateAnswerAnchors() {
      // Older sessions stored answers and C indices without an explicit task identity.
      const nav = this.activeNav
      const mode = this.readingSectionMode
      if (!this.readingTaskAnchor && this.readingResumeSection) {
        this.activeNav = 'reading'
        this.readingSectionMode = this.readingResumeSection
        this.isWorkspaceActive = true
        this.captureTaskAnchor()
      }
      if (!this.listeningTaskAnchor && this.listeningAnsweredCount) {
        this.activeNav = 'listening'
        this.isWorkspaceActive = true
        this.captureTaskAnchor()
      }
      this.isWorkspaceActive = false
      this.activeNav = nav
      this.readingSectionMode = mode
    },

    captureTaskAnchor() {
      if (!this.isWorkspaceActive || this.contextView || this.wrongReview) return
      if (this.activeNav === 'reading' && this.currentPaper) {
        const mode = this.readingSectionMode
        const anchor: ReadingTaskAnchor = {
          paperId: this.currentPaper.paper_id, sectionMode: mode,
          unitIndex: this.currentUnitIndex,
          questionNumber: mode === 'sectionA' ? this.selectedBlankId : mode === 'sectionB' ? this.focusedSectionBQuestion : this.currentQuestion?.number || null,
          sentenceId: this.selectedSentenceId, paragraphLetter: this.highlightParagraphLetter,
          answered: mode === 'sectionA' ? this.sectionAAnsweredCount : mode === 'sectionB' ? this.sectionBAnsweredCount : this.answeredCount,
          correct: mode === 'sectionA' ? this.sectionACorrectCount : mode === 'sectionB' ? this.sectionBCorrectCount : this.correctCount,
          total: mode === 'sectionA' ? this.currentSectionA?.blanks.length || 0 : mode === 'sectionB' ? this.currentSectionB?.questions.length || 0 : this.allQuestions.length,
          updatedAt: Date.now()
        }
        this.readingTaskAnchors[`${anchor.paperId}:${mode}`] = anchor
        this.readingTaskAnchor = anchor
      } else if (this.activeNav === 'listening' && this.currentListeningPaper) {
        const anchor: ListeningTaskAnchor = {
          paperId: this.currentListeningPaper.paper_id, timeMs: this.audioCurrentTimeMs,
          sectionIndex: this.currentListeningSectionIndex, unitIndex: this.currentListeningUnitIndex,
          questionNumber: this.currentListeningQuestionNumber, sentenceId: this.focusedListeningSentenceId,
          updatedAt: Date.now()
        }
        this.listeningTaskAnchors[anchor.paperId] = anchor
        this.listeningTaskAnchor = anchor
      }
    },

    applyReadingAnchor(anchor?: ReadingTaskAnchor | null) {
      if (!anchor || anchor.paperId !== this.currentPaper?.paper_id) return
      this.readingSectionMode = anchor.sectionMode
      this.currentUnitIndex = Math.max(0, Math.min(anchor.unitIndex, this.currentPaper.units.length - 1))
      this.currentQuestionIndex = 0
      if (anchor.sectionMode === 'sectionC' && anchor.questionNumber !== null) this.setCurrentQuestionByNumber(anchor.questionNumber)
      this.selectedBlankId = anchor.sectionMode === 'sectionA' && this.currentSectionA?.blanks.some(b => b.id === anchor.questionNumber) ? anchor.questionNumber : null
      this.focusedSectionBQuestion = anchor.sectionMode === 'sectionB' && this.currentSectionB?.questions.some(q => q.id === anchor.questionNumber) ? anchor.questionNumber : null
      this.selectedSentenceId = anchor.sentenceId
      this.highlightParagraphLetter = anchor.paragraphLetter
    },

    async startReading(mode: ReadingSectionMode = 'sectionC', resume = false, paperId?: string, unitIndex?: number) {
      if (!this.sessionReady) return
      const anchor = resume ? this.readingTaskAnchor : null
      const targetId = anchor?.paperId || paperId || this.currentPaper?.paper_id || 'cet6_2023-12_01'
      if (this.currentPaper?.paper_id !== targetId) await this.loadPaperById(targetId)
      this.setReadingSectionMode(anchor?.sectionMode || mode)
      if (!this.currentPaper || this.currentPaper.paper_id !== targetId) return
      if (unitIndex !== undefined && !resume) {
        if (!this.currentPaper.units[unitIndex]) return
        this.currentUnitIndex = unitIndex
        this.currentQuestionIndex = 0
        this.selectedSentenceId = null
      } else this.applyReadingAnchor(anchor || this.readingTaskAnchors[`${targetId}:${mode}`])
      this.enterWorkspace('reading')
    },

    async ensureListeningPaper() {
      if (this.currentListeningPaper) return
      const readingId = this.currentPaper?.paper_id
      const targetId = this.listeningTaskAnchor?.paperId || libraryManifest.find(p => p.paper_id === readingId && p.has_audio)?.paper_id || 'cet6_2023-12_01'
      await this.loadListeningPaperById(targetId)
    },

    async startListening(resume = false, sectionIndex?: number, unitIndex?: number, paperId?: string) {
      if (!this.sessionReady) return
      const targetId = (resume ? this.listeningTaskAnchor?.paperId : paperId) || this.currentListeningPaper?.paper_id
      if (targetId && this.currentListeningPaper?.paper_id !== targetId) await this.loadListeningPaperById(targetId)
      await this.ensureListeningPaper()
      const anchor = this.currentListeningPaper ? this.listeningTaskAnchors[this.currentListeningPaper.paper_id] : null
      if (resume && anchor) {
        this.setListeningUnit(anchor.sectionIndex, anchor.unitIndex)
        if (this.currentListeningUnit?.questions.some(q => q.number === anchor.questionNumber)) this.currentListeningQuestionNumber = anchor.questionNumber
        this.focusedListeningSentenceId = anchor.sentenceId
        this.audioCurrentTimeMs = Math.max(0, Math.min(anchor.timeMs, this.audioDurationMs || anchor.timeMs))
        this.audioSeekTargetMs = this.audioCurrentTimeMs
      } else {
        this.setListeningUnit(sectionIndex || 0, unitIndex || 0)
        this.focusedListeningSentenceId = null
        this.audioCurrentTimeMs = this.currentListeningUnit?.audio_start_ms || 0
        this.audioSeekTargetMs = this.audioCurrentTimeMs
      }
      this.audioPlaying = false
      this.enterWorkspace('listening')
    },

    // 阅读 Actions
    async setPaper(paper: Paper) {
      this.captureTaskAnchor()
      // The annotated paper keeps its evidence IDs and saved attempt key,
      // while its library identity must match the A/B bundle.
      const paperId = paper.paper_id === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : paper.paper_id
      // Section A/B 在按需分块里：先取回再切换试卷，保证 currentPaper 与 A/B 永远属于同一套卷。
      const seq = ++setPaperSeq
      let abItem: SectionABBundleItem | null = null
      try { abItem = await trackContentLoad(this, loadPaperUnit('sectionAB', paperId)) }
      catch (error) { console.error('Failed to load Section A/B chunk:', error); this.contentError = CONTENT_LOAD_ERROR }
      if (seq !== setPaperSeq) return
      this.currentPaper = paperId === paper.paper_id ? paper : { ...paper, paper_id: paperId }
      this.currentUnitIndex = 0
      this.currentQuestionIndex = 0
      this.attemptId = 'attempt_' + paper.paper_id
      this.userAnswers = {}

      // 尝试匹配 Section A & B（分块与直读双重保障）
      const secA = abItem?.sectionA || (paper as any).sectionA || null
      const secB = abItem?.sectionB || (paper as any).sectionB || null
      if (secA || secB) {
        this.currentSectionA = this.normalizeSectionA(secA)
        this.currentSectionB = this.normalizeSectionB(secB)
      } else {
        this.currentSectionA = null
        this.currentSectionB = null
      }
      this.selectedSentenceId = null
      this.focusedSectionBQuestion = null
      this.selectedBlankId = null
      this.sectionAAnswers = {}
      this.sectionAShowResult = false
      this.highlightParagraphLetter = null
      this.sectionBAnswers = {}
      this.sectionBShowResult = false

      // 异步载入持久化的 Section A 与 B 答案
      await Promise.all([this.loadAttempt(), this.loadSectionABAnswers(paperId)])
      this.saveSessionState()
    },

    async selectAnswer(question: Question, optionId: string) {
      if (this.wrongReview) {
        if (question.number === this.workspaceWrongChallenge?.item.questionNumber) this.selectWrongChallengeOption(optionId)
        return
      }
      const targetLabel = question.answer_option_id ? question.answer_option_id.split('_').pop() : ''
      const selectedLabel = optionId.split('_').pop()
      const isCorrect = optionId === question.answer_option_id || (!!targetLabel && selectedLabel === targetLabel)
      const record: UserAnswerRecord = {
        question_id: question.question_id,
        selected_option_id: optionId,
        is_correct: isCorrect,
        timestamp: Date.now()
      }
      this.userAnswers[question.question_id] = record
      if (this.currentPaper) {
        await saveAttemptAnswer(this.attemptId, this.currentPaper.paper_id, record)
        this.saveSessionState()
      }
    },

    async loadAttempt() {
      if (!this.currentPaper) return
      const attemptId = this.attemptId
      const attempt = await getAttempt(attemptId)
      if (this.attemptId !== attemptId) return
      this.userAnswers = attempt?.answers || {}
    },

    async resetCurrentAttempt() {
      if (this.wrongReview) return
      this.userAnswers = {}
      this.highlightClueSentences = false
      this.selectedSentenceId = null
      this.sectionAAnswers = {}
      this.sectionAShowResult = false
      this.selectedBlankId = null
      this.sectionBAnswers = {}
      this.sectionBShowResult = false
      this.highlightParagraphLetter = null
      if (this.currentPaper) {
        await clearAttempt(this.attemptId)
        await clearAttempt(`ab_${this.currentPaper.paper_id}`)
        try {
          localStorage.removeItem(identityStorageKey(`cet6_sec_ab_${this.currentPaper.paper_id}`))
        } catch (e) {}
        this.saveSessionState()
      }
    },

    setCurrentQuestionByNumber(number: number) {
      if (this.workspaceWrongChallenge && number !== this.workspaceWrongChallenge.item.questionNumber) return
      if (!this.currentPaper) return
      for (let uIdx = 0; uIdx < this.currentPaper.units.length; uIdx++) {
        const unit = this.currentPaper.units[uIdx]
        const qIdx = unit.questions.findIndex(q => q.number === number)
        if (qIdx !== -1) {
          this.currentUnitIndex = uIdx
          this.currentQuestionIndex = qIdx
          this.mobileView = 'quiz'
          const q = unit.questions[qIdx]
          if (q.clue_sentence_ids.length > 0) {
            this.selectedSentenceId = q.clue_sentence_ids[0]
          }
          break
        }
      }
    },

    toggleClueHighlight() {
      this.highlightClueSentences = !this.highlightClueSentences
    },

    toggleTranslation() {
      this.showTranslation = !this.showTranslation
    },

    openVocabulary(intent: VocabularyEntryIntent) {
      this.vocabularyEntryIntent = intent
      this.pushNav('vocabulary')
    },

    vocabularySourceContext(snippet: string, sentenceId?: string): VocabularySourceContext | undefined {
      if (!this.isWorkspaceActive) return undefined
      if (this.activeNav === 'listening' && this.currentListeningPaper) {
        const sentence = this.currentListeningUnit?.transcript?.find(s =>
          sentenceId ? String(s.sentence_id) === sentenceId : s.text === snippet)
        return {
          paperId: this.currentListeningPaper.paper_id, paperTitle: this.currentListeningPaper.meta.title,
          mode: 'listening', passageIndex: this.currentListeningPaper.sections.flatMap(s => s.units).findIndex(u => u.unit_id === this.currentListeningUnit?.unit_id),
          questionId: String(this.currentListeningQuestionNumber),
          sentenceId: sentence ? String(sentence.sentence_id) : undefined,
          timestamp: this.audioCurrentTimeMs / 1000, snippet
        }
      }
      if (this.activeNav !== 'reading' || !this.currentPaper) return undefined
      const mode = this.readingSectionMode
      const sentence = this.currentUnit?.paragraphs.flatMap(p => p.sentences).find(s => s.text === snippet)
      return {
        paperId: this.currentPaper.paper_id, paperTitle: this.currentPaper.meta.title,
        mode: 'reading', readingSectionMode: mode, passageIndex: mode === 'sectionC' ? this.currentUnitIndex : 0,
        questionId: mode === 'sectionA' ? (this.selectedBlankId ? String(this.selectedBlankId) : undefined)
          : mode === 'sectionB' ? (this.focusedSectionBQuestion ? String(this.focusedSectionBQuestion) : undefined) : this.currentQuestion?.question_id,
        sentenceId: sentenceId || sentence?.sentence_id, snippet
      }
    },

    async jumpToContextSource(source: VocabularySourceContext, word = ''): Promise<boolean> {
      if (this.contextJumpLoading) return false
      this.contextLocationError = ''
      const paperId = source.paperId === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : source.paperId
      const paper = libraryManifest.find(p => p.paper_id === paperId)
      if (!paper || (source.mode === 'listening' && !paper.has_audio)) {
        this.contextLocationError = '本库暂未提供该来源，已保留原句快照。'
        return false
      }
      this.contextJumpLoading = true
      try {
        // Establish the child task before loading: it must not overwrite practice anchors.
        this.contextView = { source: { ...source, paperId }, word, requestId: Date.now() }
        if (source.mode === 'reading') {
          if (this.currentPaper?.paper_id !== paperId) await this.loadPaperById(paperId)
          if (this.currentPaper?.paper_id !== paperId) throw new Error('来源试卷未能载入，请稍后重试。')
          this.readingSectionMode = source.readingSectionMode || 'sectionC'
          this.currentUnitIndex = Math.max(0, Math.min(source.passageIndex || 0, this.currentPaper.units.length - 1))
          this.currentQuestionIndex = 0
          this.selectedSentenceId = null
          this.selectedBlankId = null
          this.focusedSectionBQuestion = null
          this.highlightParagraphLetter = null
          if (this.readingSectionMode === 'sectionC') {
            const unitIndex = this.currentPaper.units.findIndex(u => u.paragraphs.some(p => p.sentences.some(s => s.sentence_id === source.sentenceId || (!!source.snippet && s.text === source.snippet))))
            if (unitIndex >= 0) this.currentUnitIndex = unitIndex
            const qIndex = this.currentUnit?.questions.findIndex(q => q.question_id === source.questionId) ?? -1
            if (qIndex >= 0) this.currentQuestionIndex = qIndex
          }
          this.mobileView = 'reading'
        } else {
          if (this.currentListeningPaper?.paper_id !== paperId) await this.loadListeningPaperById(paperId)
          if (this.currentListeningPaper?.paper_id !== paperId) throw new Error('来源听力未能载入，请稍后重试。')
          const units = this.currentListeningPaper.sections.flatMap((s, sectionIndex) => s.units.map((u, unitIndex) => ({ u, sectionIndex, unitIndex })))
          const timeMs = Number.isFinite(source.timestamp) ? Math.max(0, source.timestamp! * 1000) : null
          const target = units.find(({ u }) => u.transcript?.some(s => String(s.sentence_id) === source.sentenceId))
            || units[source.passageIndex ?? -1]
            || units.find(({ u }) => timeMs !== null && timeMs >= (u.audio_start_ms || 0) && timeMs < (u.audio_end_ms || Infinity))
          if (target) this.setListeningUnit(target.sectionIndex, target.unitIndex)
          const sentence = target?.u.transcript?.find(s => String(s.sentence_id) === source.sentenceId)
          this.focusedListeningSentenceId = sentence?.sentence_id ?? null
          if (target?.u.questions.some(q => String(q.number) === source.questionId)) this.currentListeningQuestionNumber = Number(source.questionId)
          this.audioCurrentTimeMs = Math.min(timeMs ?? sentence?.start_ms ?? target?.u.audio_start_ms ?? 0, this.audioDurationMs || Infinity)
          this.audioSeekTargetMs = this.audioCurrentTimeMs
        }
        this.audioPlaying = false
        this.enterWorkspace(source.mode)
        return true
      } catch (error) {
        this.contextView = null
        this.contextLocationError = error instanceof Error ? error.message : '来源载入失败，已保留原句快照。'
        return false
      } finally {
        this.contextJumpLoading = false
      }
    },

    async openGlobalLookup(text: string, contextSentence?: string, source?: VocabularySourceContext) {
      const clean = text.trim()
      if (!clean) return
      this.globalLookupWord = clean
      this.globalLookupContext = contextSentence ?? clean
      this.globalLookupContextSource = source || (this.globalLookupContext ? this.vocabularySourceContext(this.globalLookupContext) : undefined)
      this.globalLookupError = false
      this.globalLookupErrorMessage = ''
      this.globalLookupModal = true

      // 本地大纲词典同步首屏展示，消除等待；后台异步请求 AI 语境
      const fastLocal = getFastLocalLookup(clean)
      this.globalLookupLemma = fastLocal?.lemma
      if (fastLocal) {
        this.globalLookupLoading = false
        this.globalLookupDefinitions = fastLocal.definitions
        this.globalLookupSelectionSource = 'default'
        this.globalLookupSense = currentDefinitionText(fastLocal.definitions, fastLocal.translation)
        this.globalLookupSource = '四六级核心词典'
      } else {
        this.globalLookupLoading = true
        this.globalLookupSense = ''
        this.globalLookupDefinitions = []
        this.globalLookupSelectionSource = 'default'
        this.globalLookupSource = ''
      }

      const queryId = ++globalLookupQueryId
      const context = this.globalLookupContext

      try {
        const res = await lookupWordOrPhrase(clean, context)
        if (queryId !== globalLookupQueryId) return
        if (res.source === 'error') {
          this.globalLookupError = true
          this.globalLookupErrorMessage = res.errorMessage || '网络连接超时，大模型未响应'
          this.globalLookupSource = '连接超时'
          this.globalLookupSense = ''
        } else {
          this.globalLookupError = false
          this.globalLookupLemma = res.lemma || this.globalLookupLemma
          this.globalLookupDefinitions = res.definitions
          this.globalLookupSelectionSource = res.selectionSource
          this.globalLookupSense = currentDefinitionText(res.definitions, res.translation)
          this.globalLookupSource = res.source === 'local' ? '四六级核心词典' : res.source === 'ai' ? (res.selectionSource === 'context' ? '大模型语境解析' : '大模型常用义项') : res.source === 'online' ? '在线云词典' : '自定义'
        }
      } catch (e) {
        if (queryId !== globalLookupQueryId) return
        this.globalLookupError = true
        this.globalLookupErrorMessage = '网络请求异常，请重试'
        this.globalLookupSource = '查询异常'
        this.globalLookupSense = ''
      } finally {
        if (queryId === globalLookupQueryId) this.globalLookupLoading = false
      }
    },

    async retryGlobalLookup() {
      if (!this.globalLookupWord) return
      await this.openGlobalLookup(this.globalLookupWord, this.globalLookupContext, this.globalLookupContextSource)
    },

    closeGlobalLookup() {
      globalLookupQueryId++
      this.globalLookupModal = false
      this.globalLookupLoading = false
    },

    async loadPaperById(paperId: string) {
      const seq = ++readingLoadSeq
      if (paperId === 'cet6_2023-12_01') {
        const raw = await import('../../public/data/2023-12-set1-careful-reading.json')
        await this.setPaper(raw.default as any)
        return
      }

      try {
        const data: any = await trackContentLoad(this, loadPaperUnit('reading', paperId))
        if (!data) throw new Error('Paper not found in content pack: ' + paperId)
        if (seq !== readingLoadSeq) return // 加载期间已有更新的换卷请求
        this.contentError = ''
        
        const units = data.passages.map((p: any, idx: number) => {
          // 构造标准段落数据结构，兼容 ReadingPane.vue
          const rawParagraphs = readingParagraphs(p)
          
          // 静态译文（Level 0 内容包）：sentences_zh[段落][句子] 与分句结果按索引对齐，paragraphs_zh[段落] 为可选整段译文
          const staticSentZh: unknown[] = Array.isArray(p.sentences_zh) ? p.sentences_zh : []
          const staticParaZh: unknown[] = Array.isArray(p.paragraphs_zh) ? p.paragraphs_zh : []
          let globalSentIdx = 0
          const paragraphs = rawParagraphs.map((paraText: string, pIdx: number) => {
            // 清理段落内多余的换行与连续空白，并按句末标点分句
            const normalizedPara = paraText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
            const rawSents = splitIntoSentences(normalizedPara)
            // 句数与静态译文不一致时视为错位，整段放弃静态译文，避免译文张冠李戴
            const paraSentZh = staticSentZh[pIdx]
            const sentZh: string[] = Array.isArray(paraSentZh) && paraSentZh.length === rawSents.length ? paraSentZh : []
            const sentences = rawSents.map((st: string, sIdx: number) => {
              const cleanSentenceText = st.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
              if (!cleanSentenceText) return null
              globalSentIdx++
              return {
                sentence_id: `${paperId}_p${idx + 1}_s${globalSentIdx}`,
                text: cleanSentenceText,
                translation_zh: typeof sentZh[sIdx] === 'string' ? sentZh[sIdx] : '',
                speaker: null,
                core_tokens: []
              }
            }).filter(Boolean) as any[]
            return {
              paragraph_id: `${paperId}_p${idx + 1}_para${pIdx + 1}`,
              translation_zh: typeof staticParaZh[pIdx] === 'string' ? staticParaZh[pIdx] as string : '',
              sentences: sentences
            }
          })

          // 规范化题目与选项数据结构
          const questions = p.questions.map((q: any) => {
            const normOptions = (['A', 'B', 'C', 'D'] as const).map(label => {
              let optText = ''
              if (Array.isArray(q.options)) {
                const found = q.options.find((o: any) => o.label === label || o.option_id === label)
                optText = found ? (found.text || found) : ''
              } else if (q.options && typeof q.options === 'object') {
                optText = q.options[label] || ''
              }
              return {
                option_id: `opt_${paperId}_${q.number}_${label}`,
                label: label,
                text: optText,
                translation_zh: q.options_zh?.[label] || ''
              }
            })

            const correctLabel = (q.answer || q.official_answer || 'A').toUpperCase()
            const answerOptId = `opt_${paperId}_${q.number}_${correctLabel}`
            // 静态解析（Level 0 内容包）：题眼句 id 预先写入，答题后无需网络即可定位
            const clueSentenceId = q.explanation?.clue_sentence_id

            return {
              question_id: `q_${paperId}_${q.number}`,
              number: q.number,
              kind: 'single_choice' as const,
              stem: q.stem,
              stem_translation_zh: q.stem_zh || null,
              options: normOptions,
              answer_option_id: answerOptId,
              answer_source_id: 'official_key',
              clue_sentence_ids: clueSentenceId ? [clueSentenceId] : [],
              explanation: q.explanation,
              explanation_zh: q.explanation_zh || `参考答案为 [${correctLabel}]。点击选项查看正误反馈。`,
              paraphrase_matrix: [],
              distractors: [],
              review_status: 'reviewed' as const
            }
            })

            return {
            unit_id: `${paperId}_unit_${idx + 1}`,
            type: 'careful_reading' as const,
            title: `Section C - Passage ${idx === 0 ? 'One' : 'Two'}`,
            source_ids: [],
            paragraphs: paragraphs,
            questions: questions
          }
        })

        await this.setPaper({
          schema_version: '1.0.0',
          content_version: '1.0.0',
          paper_id: data.paper_id,
          meta: {
            title: data.title,
            exam_session: data.exam_session,
            variant: `第${data.set_num}套`,
            authenticity: 'genuine_extracted',
            coverage: ['careful_reading'],
            source_ids: []
          },
          sources: [],
          audio_assets: [],
          units: units,
          sectionA: data.sectionA,
          sectionB: data.sectionB
        } as any)

      } catch (err) {
        console.error('Failed to load paper:', err)
        if (seq === readingLoadSeq) this.contentError = CONTENT_LOAD_ERROR
      }
    },

    // ================= 听力 Actions =================
    async loadListeningPaperById(paperId: string) {
      const seq = ++listeningLoadSeq
      try {
        let data: any = await trackContentLoad(this, loadPaperUnit('listening', paperId))
        if (!data) {
          // 内容包未收录的卷（无音频的旧卷）沿用历史静态文件。
          const res = await fetch(`/data/listening/${paperId}.json`)
          data = await res.json()
        }
        if (!data) throw new Error('Listening paper not found: ' + paperId)
        if (seq !== listeningLoadSeq) return
        this.contentError = ''

        this.currentListeningPaper = data as ListeningPaper
        this.currentListeningSectionIndex = 0
        this.currentListeningUnitIndex = 0
        this.currentListeningQuestionNumber = 1
        let cachedAnswers: Record<number, string> = {}
        try {
          // 优先从 IndexedDB 加载作答记录
          cachedAnswers = await getListeningAnswers(paperId)
          if (!cachedAnswers || Object.keys(cachedAnswers).length === 0) {
            const rawCached = localStorage.getItem(identityStorageKey(`cet6_listen_${paperId}`))
            if (rawCached) cachedAnswers = JSON.parse(rawCached)
          }
        } catch (e) {}

        if (this.currentListeningPaper?.paper_id !== paperId) return
        this.listeningAnswers = cachedAnswers
        this.listeningShowAnswer = Object.keys(cachedAnswers).reduce((acc, k) => {
          acc[Number(k)] = true
          return acc
        }, {} as Record<number, boolean>)
        this.audioPlaying = false
        this.audioCurrentTimeMs = 0
        this.audioDurationMs = data.meta?.audio_duration_ms || 0
        this.audioSeekTargetMs = null
      } catch (err) {
        console.error('Failed to load listening paper:', err)
        if (seq === listeningLoadSeq) this.contentError = CONTENT_LOAD_ERROR
      }
    },

    setListeningSection(secIdx: number) {
      if (this.workspaceWrongChallenge) return
      this.focusedListeningSentenceId = null
      if (!this.currentListeningPaper) return
      if (secIdx >= 0 && secIdx < this.currentListeningPaper.sections.length) {
        this.currentListeningSectionIndex = secIdx
        this.currentListeningUnitIndex = 0
        const unit = this.currentListeningPaper.sections[secIdx].units[0]
        if (unit && unit.questions.length) {
          this.currentListeningQuestionNumber = unit.questions[0].number
        }
      }
    },

    // ================= Section A & B Actions =================
    setReadingSectionMode(mode: 'sectionA' | 'sectionB' | 'sectionC') {
      if (this.workspaceWrongChallenge && mode !== this.workspaceWrongChallenge.item.sectionMode) return
      if (mode !== this.readingSectionMode) {
        this.captureTaskAnchor()
        this.readingSectionMode = mode
        this.currentUnitIndex = 0
        this.currentQuestionIndex = 0
        this.selectedSentenceId = null
        this.selectedBlankId = null
        this.focusedSectionBQuestion = null
        this.highlightParagraphLetter = null
        this.applyReadingAnchor(this.readingTaskAnchors[`${this.currentPaper?.paper_id}:${mode}`])
      }
      this.saveSessionState()
    },

    selectBlank(blankId: number) {
      if (this.workspaceWrongChallenge && blankId !== this.workspaceWrongChallenge.item.questionNumber) return
      this.selectedBlankId = blankId
      this.saveSessionState()
    },

    fillBlank(blankId: number, letter: string) {
      if(this.sectionAShowResult)return
      if (this.wrongReview) {
        if (blankId === this.workspaceWrongChallenge?.item.questionNumber) this.selectWrongChallengeOption(letter)
        return
      }
      if (this.sectionAAnswers[blankId] === letter) {
        // 再次点击已选词则撤销填空
        delete this.sectionAAnswers[blankId]
      } else {
        this.sectionAAnswers[blankId] = letter
      }
      // 如果还有未作答的空，自动跳到下一个空
      if (this.currentSectionA) {
        const nextBlank = this.currentSectionA.blanks.find(b => b.id > blankId && !this.sectionAAnswers[b.id])
        if (nextBlank) {
          this.selectedBlankId = nextBlank.id
        }
      }
      this.persistSectionAB()
    },

    clearBlank(blankId: number) {
      if (this.wrongReview || this.sectionAShowResult) return
      delete this.sectionAAnswers[blankId]
      this.persistSectionAB()
    },

    resetSectionA() {
      if (this.wrongReview) return
      this.sectionAAnswers = {}
      this.sectionAShowResult = false
      if (this.currentSectionA && this.currentSectionA.blanks.length) {
        this.selectedBlankId = this.currentSectionA.blanks[0].id
      }
      this.persistSectionAB()
    },

    selectSectionBAnswer(questionId: number, letter: string) {
      if (this.wrongReview) {
        if (questionId === this.workspaceWrongChallenge?.item.questionNumber) this.selectWrongChallengeOption(letter)
        return
      }
      if (this.sectionBShowResult) return
      this.focusedSectionBQuestion = questionId
      if (this.sectionBAnswers[questionId] === letter) {
        delete this.sectionBAnswers[questionId]
      } else {
        this.sectionBAnswers[questionId] = letter
      }
      // 联动高亮对应段落
      this.highlightParagraphLetter = letter
      this.persistSectionAB()
    },

    setHighlightParagraph(letter: string | null) {
      this.highlightParagraphLetter = letter
    },

    resetSectionB() {
      if (this.wrongReview) return
      this.sectionBAnswers = {}
      this.sectionBShowResult = false
      this.highlightParagraphLetter = null
      this.persistSectionAB()
    },

    async persistSectionAB() {
      if (this.wrongReview) return
      if (!this.currentPaper) return
      const paperId = this.currentPaper.paper_id
      const payload = {
        sectionA: {...this.sectionAAnswers},
        sectionB: {...this.sectionBAnswers},
        sectionAShowResult: this.sectionAShowResult,
        sectionBShowResult: this.sectionBShowResult,
        updatedAt: Date.now()
      }
      try {
        localStorage.setItem(identityStorageKey(`cet6_sec_ab_${paperId}`), JSON.stringify(payload))
      } catch (e) {}
      try { await saveSectionABAnswers(paperId, payload.sectionA, payload.sectionB, payload) } catch (e) {}
      this.saveSessionState()
    },

    async loadSectionABAnswers(paperId: string) {
      let localState: {sectionA?:Record<number,string>;sectionB?:Record<number,string>;sectionAShowResult?:boolean;sectionBShowResult?:boolean;updatedAt?:number} | null = null
      try {
        const raw = localStorage.getItem(identityStorageKey(`cet6_sec_ab_${paperId}`))
        if (raw) localState = JSON.parse(raw)
      } catch (e) {}
      let dbState: Awaited<ReturnType<typeof getSectionABAnswers>> | null = null
      try { dbState = await getSectionABAnswers(paperId) } catch (e) {}
      if (this.currentPaper?.paper_id !== paperId) return
      // The synchronous snapshot covers a refresh before the IndexedDB write finishes.
      // An existing empty DB record is authoritative after a confirmed reset.
      const useLocal = localState && (!dbState?.exists || (localState.updatedAt || 0) >= dbState.updatedAt
        || (!dbState.updatedAt && (typeof localState.sectionAShowResult==='boolean' || typeof localState.sectionBShowResult==='boolean')))
      const saved = useLocal ? localState : dbState?.exists ? dbState : localState
      this.sectionAAnswers = saved?.sectionA || {}
      this.sectionBAnswers = saved?.sectionB || {}
      this.sectionAShowResult = saved?.sectionAShowResult === true
      this.sectionBShowResult = saved?.sectionBShowResult === true
    },

    // 规范化 Section A 文本中的双重中括号为标准单一中括号，保证分词与单句提取一致
    normalizeSectionA(sectionA: SectionABankedCloze | null): SectionABankedCloze | null {
      if (!sectionA || !sectionA.passage) return sectionA
      const normalizedPassage = sectionA.passage.replace(/\[\s*\[\s*(\d+)\s*\]\s*\]/g, '[$1]')
      return {
        ...sectionA,
        passage: normalizedPassage
      }
    },

    normalizeSectionB(sectionB: SectionBLongReading | null): SectionBLongReading | null {
      if (!sectionB || !sectionB.paragraphs) return sectionB
      const normalizedParas = sectionB.paragraphs.map(p => ({
        ...p,
        text: p.text.replace(/——/g, '—')
      }))
      return {
        ...sectionB,
        paragraphs: normalizedParas
      }
    },

    // 保存全局会话状态以供冷启动恢复
    saveSessionState() {
      if (!this.sessionReady || this.wrongReview) return
      this.captureTaskAnchor()
      try {
        const stateData = {
          lastPaperId: this.currentPaper?.paper_id || 'cet6_2023-12_01',
          readingSectionMode: this.readingSectionMode,
          currentUnitIndex: this.currentUnitIndex,
          currentQuestionIndex: this.currentQuestionIndex,
          activeNav: this.activeNav,
          version: 2,
          readingTaskAnchor: this.readingTaskAnchor,
          readingTaskAnchors: this.readingTaskAnchors,
          listeningTaskAnchor: this.listeningTaskAnchor,
          listeningTaskAnchors: this.listeningTaskAnchors,
          lastListeningPaperId: this.currentListeningPaper?.paper_id,
          audioPlaybackRate: this.audioPlaybackRate,
          browsingSnapshots: this.browsingSnapshots
        }
        localStorage.setItem(identityStorageKey('cet6_last_session'), JSON.stringify(stateData))
      } catch (e) {}
    },

    // 快速恢复历史会话
    async initSession() {
      this.sessionReady = false
      this.navHistory = []
      this.activeNavMeta = {}
      this.activeNav = 'dashboard'
      this.isWorkspaceActive = false
      this.workspaceReturn = null
      try {
        const rawSession = localStorage.getItem(identityStorageKey('cet6_last_session'))
        if (rawSession) {
          const sess = JSON.parse(rawSession)
          if (sess && sess.lastPaperId) {
            const validReading = (anchor: ReadingTaskAnchor) => anchor && libraryManifest.some(p => p.paper_id === anchor.paperId) && ['sectionA', 'sectionB', 'sectionC'].includes(anchor.sectionMode) && Number.isInteger(anchor.unitIndex) && anchor.unitIndex >= 0
            const validListening = (anchor: ListeningTaskAnchor) => anchor && libraryManifest.some(p => p.paper_id === anchor.paperId && p.has_audio) && Number.isFinite(anchor.timeMs) && anchor.timeMs >= 0 && Number.isInteger(anchor.sectionIndex) && anchor.sectionIndex >= 0 && Number.isInteger(anchor.unitIndex) && anchor.unitIndex >= 0
            this.readingTaskAnchors = Object.fromEntries(Object.entries(sess.readingTaskAnchors || {}).filter(([, a]) => validReading(a as ReadingTaskAnchor))) as Record<string, ReadingTaskAnchor>
            this.listeningTaskAnchors = Object.fromEntries(Object.entries(sess.listeningTaskAnchors || {}).filter(([, a]) => validListening(a as ListeningTaskAnchor))) as Record<string, ListeningTaskAnchor>
            this.readingTaskAnchor = validReading(sess.readingTaskAnchor) ? sess.readingTaskAnchor : null
            this.listeningTaskAnchor = validListening(sess.listeningTaskAnchor) ? sess.listeningTaskAnchor : null
            this.browsingSnapshots = sess.browsingSnapshots || {}
            if (this.browsingSnapshots.library?.library) {
              if (this.browsingSnapshots.library.library.isScoped) {
                this.browsingSnapshots.library.library.audioOnly = false
                this.browsingSnapshots.library.library.isScoped = false
                this.browsingSnapshots.library.library.targetMode = null
              }
            }
            if ([0.75, 1, 1.25, 1.5].includes(sess.audioPlaybackRate)) this.audioPlaybackRate = sess.audioPlaybackRate
            await Promise.all([
              sess.lastListeningPaperId && libraryManifest.some(p => p.paper_id === sess.lastListeningPaperId && p.has_audio) ? this.loadListeningPaperById(sess.lastListeningPaperId) : undefined,
              this.loadPaperById(sess.lastPaperId)
            ])
            if (['sectionA', 'sectionB', 'sectionC'].includes(sess.readingSectionMode)) {
              this.readingSectionMode = sess.readingSectionMode
            }
            if (Number.isInteger(sess.currentUnitIndex) && sess.currentUnitIndex >= 0 && this.currentPaper && sess.currentUnitIndex < this.currentPaper.units.length) {
              this.currentUnitIndex = sess.currentUnitIndex
            }
            if (Number.isInteger(sess.currentQuestionIndex) && sess.currentQuestionIndex >= 0 && this.currentUnit && sess.currentQuestionIndex < this.currentUnit.questions.length) {
              this.currentQuestionIndex = sess.currentQuestionIndex
            }
            this.applyReadingAnchor(this.readingTaskAnchors[`${this.currentPaper?.paper_id}:${this.readingSectionMode}`])
            // 保持冷启动始终停留在首页 (dashboard)，让“继续练习”卡片保留上次做题记录供用户点击进入
            this.activeNav = 'dashboard'
            if (!this.hasActiveAttempt) await this.restorePracticeProgress()
            this.saveSessionState()
            return true
          }
        }
      } catch (e) {
        console.error('Failed to init session:', e)
      }
      return this.restorePracticeProgress()
    },

    async restorePracticeProgress(): Promise<boolean> {
      const progress = await getLatestPracticeProgress()
      if (this.activeNav !== 'dashboard') return false
      if (!progress || !libraryManifest.some(paper => paper.paper_id === progress.paperId)) return false
      if (progress.section === 'listening') {
        await this.loadListeningPaperById(progress.paperId)
      } else {
        await this.loadPaperById(progress.paperId)
        this.setReadingSectionMode(progress.section)
      }
      return this.hasActiveAttempt
    },

    setListeningUnit(secIdx: number, unitIdx: number) {
      if (!this.currentListeningPaper) return
      if (!this.currentListeningPaper.sections[secIdx]?.units[unitIdx]) return
      this.currentListeningSectionIndex = secIdx
      this.currentListeningUnitIndex = unitIdx
      this.focusedListeningSentenceId = null
      const sec = this.currentListeningPaper.sections[secIdx]
      if (sec && sec.units[unitIdx] && sec.units[unitIdx].questions.length) {
        this.currentListeningQuestionNumber = sec.units[unitIdx].questions[0].number
      }
    },

    setListeningQuestionNumber(qNum: number) {
      if (this.workspaceWrongChallenge && qNum !== this.workspaceWrongChallenge.item.questionNumber) return
      if (!this.currentListeningPaper) return
      this.currentListeningQuestionNumber = qNum
      for (let sIdx = 0; sIdx < this.currentListeningPaper.sections.length; sIdx++) {
        const s = this.currentListeningPaper.sections[sIdx]
        for (let uIdx = 0; uIdx < s.units.length; uIdx++) {
          const u = s.units[uIdx]
          if (u.questions.some(q => q.number === qNum)) {
            this.currentListeningSectionIndex = sIdx
            this.currentListeningUnitIndex = uIdx
            return
          }
        }
      }
    },

    async selectListeningOption(qNum: number, optKey: string) {
      if (this.wrongReview) {
        if (qNum === this.workspaceWrongChallenge?.item.questionNumber) this.selectWrongChallengeOption(optKey)
        return
      }
      this.listeningAnswers[qNum] = optKey
      this.listeningShowAnswer[qNum] = true
      if (this.currentListeningPaper) {
        try {
          localStorage.setItem(identityStorageKey(`cet6_listen_${this.currentListeningPaper.paper_id}`), JSON.stringify(this.listeningAnswers))
          await saveListeningAnswers(this.currentListeningPaper.paper_id, this.listeningAnswers)
        } catch (e) {}
      }
    },

    async resetListeningAttempt() {
      if (this.wrongReview) return
      this.listeningAnswers = {}
      this.listeningShowAnswer = {}
      if (this.currentListeningPaper) {
        try {
          localStorage.removeItem(identityStorageKey(`cet6_listen_${this.currentListeningPaper.paper_id}`))
          await clearAttempt(`listen_${this.currentListeningPaper.paper_id}`)
        } catch (e) {}
      }
    },

    toggleListeningAnswer(qNum: number) {
      if (this.isWrongChallengeAnswering) return
      this.listeningShowAnswer[qNum] = !this.listeningShowAnswer[qNum]
    },

    seekAudioToMs(ms: number) {
      this.audioSeekTargetMs = ms
      this.audioCurrentTimeMs = ms
    },

    seekToListeningQuestion(qNum: number) {
      this.setListeningQuestionNumber(qNum)
      const q = this.allListeningQuestions.find(it => it.number === qNum)
      if (q && q.audio_start_ms !== null) {
        this.seekAudioToMs(q.audio_start_ms)
        this.audioPlaying = true
      }
    },

    seekToListeningUnit(secIdx: number, unitIdx: number) {
      if (this.workspaceWrongChallenge) return
      this.setListeningUnit(secIdx, unitIdx)
      const u = this.currentListeningUnit
      if (u && u.audio_start_ms !== null) {
        this.seekAudioToMs(u.audio_start_ms)
        this.audioPlaying = true
      }
    }
  }
})
