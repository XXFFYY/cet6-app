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
  SectionBLongReading
} from '../types/paper'
import { saveAttemptAnswer, getAttempt, getLatestPracticeProgress, saveListeningAnswers, getListeningAnswers, clearAttempt, saveSectionABAnswers, getSectionABAnswers } from '../services/storage'
import libraryManifest from '../assets/library_manifest.json'
import allPapersBundle from '../assets/all_papers_bundle.json'
import allListeningBundle from '../assets/all_listening_bundle.json'
import allSectionsABBundle from '../assets/all_sections_ab_bundle.json'
import { readingParagraphs } from '../services/readingParagraphs'
import { lookupWordOrPhrase, currentDefinitionText, getFastLocalLookup, type DefinitionItem, type MeaningSelectionSource } from '../services/dictionary'

let globalLookupQueryId = 0

export type NavigationView = 'dashboard' | 'library' | 'reading' | 'listening' | 'vocabulary'
export interface NavigationMeta {
  library?: { searchQuery: string; selectedYear: string; audioOnly: boolean; scrollTop: number }
}
interface NavigationEntry { nav: NavigationView; meta: NavigationMeta }
const navigationLabels: Record<NavigationView, string> = {
  dashboard: '首页', library: '真题库', reading: '精读', listening: '听力', vocabulary: '生词本'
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
    sessionReady: false,
    activeNavMeta: {} as NavigationMeta,
    navHistory: [] as NavigationEntry[],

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
    globalLookupSense: '',
    globalLookupDefinitions: [] as DefinitionItem[],
    globalLookupSelectionSource: 'default' as MeaningSelectionSource,
    globalLookupContext: '',
    globalLookupSource: '',
    globalLookupLoading: false,
    globalLookupError: false,
    globalLookupErrorMessage: ''
  }),

  getters: {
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
      return this.readingResumeSection !== null || this.listeningAnsweredCount > 0
    },
    backNavLabel(state): string {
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
    pushNav(nav: NavigationView, meta: NavigationMeta = {}) {
      if (nav === this.activeNav) return
      this.navHistory.push({ nav: this.activeNav, meta: this.activeNavMeta })
      this.activeNavMeta = meta
      this.activeNav = nav
      this.saveSessionState()
    },

    goBack() {
      const previous = this.navHistory.pop()
      this.activeNavMeta = previous?.meta || {}
      this.activeNav = previous?.nav || 'dashboard'
      this.saveSessionState()
    },

    goHome() {
      this.navHistory = []
      this.activeNavMeta = {}
      this.activeNav = 'dashboard'
      this.saveSessionState()
    },

    // 阅读 Actions
    async setPaper(paper: Paper) {
      // The annotated paper keeps its evidence IDs and saved attempt key,
      // while its library identity must match the A/B bundle.
      const paperId = paper.paper_id === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : paper.paper_id
      this.currentPaper = paperId === paper.paper_id ? paper : { ...paper, paper_id: paperId }
      this.currentUnitIndex = 0
      this.currentQuestionIndex = 0
      this.attemptId = 'attempt_' + paper.paper_id
      this.userAnswers = {}

      // 尝试匹配 Section A & B
      const abBundle = allSectionsABBundle as Record<string, SectionABBundleItem>
      const abItem = abBundle[paperId]
      if (abItem) {
        this.currentSectionA = this.normalizeSectionA(abItem.sectionA || null)
        this.currentSectionB = this.normalizeSectionB(abItem.sectionB || null)
      } else {
        this.currentSectionA = null
        this.currentSectionB = null
      }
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
          localStorage.removeItem(`cet6_sec_ab_${this.currentPaper.paper_id}`)
        } catch (e) {}
        this.saveSessionState()
      }
    },

    setCurrentQuestionByNumber(number: number) {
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

    async openGlobalLookup(text: string, contextSentence?: string) {
      const clean = text.trim()
      if (!clean) return
      this.globalLookupWord = clean
      this.globalLookupContext = contextSentence || clean
      this.globalLookupError = false
      this.globalLookupErrorMessage = ''
      this.globalLookupModal = true

      // 本地大纲词典同步首屏展示，消除等待；后台异步请求 AI 语境
      const fastLocal = getFastLocalLookup(clean)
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
      await this.openGlobalLookup(this.globalLookupWord, this.globalLookupContext)
    },

    closeGlobalLookup() {
      globalLookupQueryId++
      this.globalLookupModal = false
      this.globalLookupLoading = false
    },

    async loadPaperById(paperId: string) {
      if (paperId === 'cet6_2023-12_01') {
        const raw = await import('../../public/data/2023-12-set1-careful-reading.json')
        await this.setPaper(raw.default as any)
        return
      }

      try {
        const data = (allPapersBundle as any)[paperId]
        if (!data) throw new Error('Paper not found in bundle: ' + paperId)
        
        const units = data.passages.map((p: any, idx: number) => {
          // 构造标准段落数据结构，兼容 ReadingPane.vue
          const rawParagraphs = readingParagraphs(p)
          
          let globalSentIdx = 0
          const paragraphs = rawParagraphs.map((paraText: string, pIdx: number) => {
            // 清理段落内多余的换行与连续空白，并按句末标点分句
            const normalizedPara = paraText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
            const rawSents = normalizedPara.split(/(?<=[.?!][”\"]?)\s+/).filter(Boolean)
            const sentences = rawSents.map((st: string) => {
              const cleanSentenceText = st.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
              if (!cleanSentenceText) return null
              globalSentIdx++
              return {
                sentence_id: `${paperId}_p${idx + 1}_s${globalSentIdx}`,
                text: cleanSentenceText,
                translation_zh: '',
                speaker: null,
                core_tokens: []
              }
            }).filter(Boolean) as any[]
            return {
              paragraph_id: `${paperId}_p${idx + 1}_para${pIdx + 1}`,
              translation_zh: '',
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
                text: optText
              }
            })

            const correctLabel = (q.answer || q.official_answer || 'A').toUpperCase()
            const answerOptId = `opt_${paperId}_${q.number}_${correctLabel}`

            return {
              question_id: `q_${paperId}_${q.number}`,
              number: q.number,
              kind: 'single_choice' as const,
              stem: q.stem,
              options: normOptions,
              answer_option_id: answerOptId,
              answer_source_id: 'official_key',
              clue_sentence_ids: [],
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
          units: units
        } as any)

      } catch (err) {
        console.error('Failed to load paper:', err)
      }
    },

    // ================= 听力 Actions =================
    async loadListeningPaperById(paperId: string) {
      try {
        const bundle = allListeningBundle as Record<string, any>
        let data = bundle[paperId]
        if (!data) {
          const res = await fetch(`/data/listening/${paperId}.json`)
          data = await res.json()
        }
        if (!data) throw new Error('Listening paper not found: ' + paperId)

        this.currentListeningPaper = data as ListeningPaper
        this.currentListeningSectionIndex = 0
        this.currentListeningUnitIndex = 0
        this.currentListeningQuestionNumber = 1
        let cachedAnswers: Record<number, string> = {}
        try {
          // 优先从 IndexedDB 加载作答记录
          cachedAnswers = await getListeningAnswers(paperId)
          if (!cachedAnswers || Object.keys(cachedAnswers).length === 0) {
            const rawCached = localStorage.getItem(`cet6_listen_${paperId}`)
            if (rawCached) cachedAnswers = JSON.parse(rawCached)
          }
        } catch (e) {}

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
      }
    },

    setListeningSection(secIdx: number) {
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
      this.readingSectionMode = mode
      this.saveSessionState()
    },

    selectBlank(blankId: number) {
      this.selectedBlankId = blankId
    },

    fillBlank(blankId: number, letter: string) {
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
      delete this.sectionAAnswers[blankId]
      this.persistSectionAB()
    },

    resetSectionA() {
      this.sectionAAnswers = {}
      this.sectionAShowResult = false
      if (this.currentSectionA && this.currentSectionA.blanks.length) {
        this.selectedBlankId = this.currentSectionA.blanks[0].id
      }
      this.persistSectionAB()
    },

    selectSectionBAnswer(questionId: number, letter: string) {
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
      this.sectionBAnswers = {}
      this.sectionBShowResult = false
      this.highlightParagraphLetter = null
      this.persistSectionAB()
    },

    async persistSectionAB() {
      if (!this.currentPaper) return
      const paperId = this.currentPaper.paper_id
      const payload = {
        sectionA: this.sectionAAnswers,
        sectionB: this.sectionBAnswers
      }
      try {
        localStorage.setItem(`cet6_sec_ab_${paperId}`, JSON.stringify(payload))
        await saveSectionABAnswers(paperId, this.sectionAAnswers, this.sectionBAnswers)
      } catch (e) {}
      this.saveSessionState()
    },

    async loadSectionABAnswers(paperId: string) {
      try {
        // 优先尝试从 IndexedDB 加载
        const dbRes = await getSectionABAnswers(paperId)
        if (this.currentPaper?.paper_id !== paperId) return
        if (dbRes && (Object.keys(dbRes.sectionA).length > 0 || Object.keys(dbRes.sectionB).length > 0)) {
          this.sectionAAnswers = dbRes.sectionA
          this.sectionBAnswers = dbRes.sectionB
          return
        }
        // 降级尝试 localStorage
        const raw = localStorage.getItem(`cet6_sec_ab_${paperId}`)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed.sectionA) this.sectionAAnswers = parsed.sectionA
          if (parsed.sectionB) this.sectionBAnswers = parsed.sectionB
        }
      } catch (e) {}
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
      try {
        const stateData = {
          lastPaperId: this.currentPaper?.paper_id || 'cet6_2023-12_01',
          readingSectionMode: this.readingSectionMode,
          currentUnitIndex: this.currentUnitIndex,
          currentQuestionIndex: this.currentQuestionIndex,
          activeNav: this.activeNav
        }
        localStorage.setItem('cet6_last_session', JSON.stringify(stateData))
      } catch (e) {}
    },

    // 快速恢复历史会话
    async initSession() {
      this.sessionReady = false
      this.navHistory = []
      this.activeNavMeta = {}
      this.activeNav = 'dashboard'
      try {
        const rawSession = localStorage.getItem('cet6_last_session')
        if (rawSession) {
          const sess = JSON.parse(rawSession)
          if (sess && sess.lastPaperId) {
            await this.loadPaperById(sess.lastPaperId)
            if (sess.readingSectionMode) {
              this.readingSectionMode = sess.readingSectionMode
            }
            if (typeof sess.currentUnitIndex === 'number' && this.currentPaper && sess.currentUnitIndex < this.currentPaper.units.length) {
              this.currentUnitIndex = sess.currentUnitIndex
            }
            if (typeof sess.currentQuestionIndex === 'number' && this.currentUnit && sess.currentQuestionIndex < this.currentUnit.questions.length) {
              this.currentQuestionIndex = sess.currentQuestionIndex
            }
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
      this.currentListeningSectionIndex = secIdx
      this.currentListeningUnitIndex = unitIdx
      const sec = this.currentListeningPaper.sections[secIdx]
      if (sec && sec.units[unitIdx] && sec.units[unitIdx].questions.length) {
        this.currentListeningQuestionNumber = sec.units[unitIdx].questions[0].number
      }
    },

    setListeningQuestionNumber(qNum: number) {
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
      this.listeningAnswers[qNum] = optKey
      this.listeningShowAnswer[qNum] = true
      if (this.currentListeningPaper) {
        try {
          localStorage.setItem(`cet6_listen_${this.currentListeningPaper.paper_id}`, JSON.stringify(this.listeningAnswers))
          await saveListeningAnswers(this.currentListeningPaper.paper_id, this.listeningAnswers)
        } catch (e) {}
      }
    },

    async resetListeningAttempt() {
      this.listeningAnswers = {}
      this.listeningShowAnswer = {}
      if (this.currentListeningPaper) {
        try {
          localStorage.removeItem(`cet6_listen_${this.currentListeningPaper.paper_id}`)
          await clearAttempt(`listen_${this.currentListeningPaper.paper_id}`)
        } catch (e) {}
      }
    },

    toggleListeningAnswer(qNum: number) {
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
      this.setListeningUnit(secIdx, unitIdx)
      const u = this.currentListeningUnit
      if (u && u.audio_start_ms !== null) {
        this.seekAudioToMs(u.audio_start_ms)
        this.audioPlaying = true
      }
    }
  }
})
