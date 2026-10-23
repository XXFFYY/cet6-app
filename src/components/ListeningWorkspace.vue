<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, onBeforeUnmount, nextTick } from 'vue'
import type { ListeningQuestion, ListeningTranscriptSentence } from '../types/paper'
import { getOrGenerateListeningExplanation, staticListeningExplanation, type AIListeningExplanation, type ListeningExplanationParams } from '../services/aiExplanation'
import { getSyncTranslation } from '../services/aiTranslate'
import { usePaperStore } from '../stores/paperStore'
import InteractiveText from './InteractiveText.vue'
import ListeningCoachSheet from './ListeningCoachSheet.vue'
import { createListeningCoachPrewarmer } from '../services/aiListeningCoach'
import { resolveListeningQuestionStem } from '../services/listeningStem'
import { dismissCustomSelection, customSelectionState } from '../services/customSelection'
import { useQuestionSwipe } from '../composables/useQuestionSwipe'
import { useListeningAudio } from '../composables/useListeningAudio'
import { useTranscriptScroll } from '../composables/useTranscriptScroll'
import { useSentenceTranslation } from '../composables/useSentenceTranslation'
import { 
  Play, 
  Pause, 
  RotateCcw, 
  RotateCw, 
  Volume2, 
  VolumeX, 
  CheckCircle2, 
  XCircle, 
  Headphones, 
  Clock, 
  Sparkles,
  ChevronRight,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  Lightbulb,
  MoreHorizontal,
  Repeat,
  Repeat1,
  CircleHelp,
  Languages,
  X
} from 'lucide-vue-next'

const store = usePaperStore()

const workbench = ref<HTMLElement | null>(null)
const audioDock = ref<HTMLElement | null>(null)
const dockHeight = ref(128)
const listeningControlsHeight = ref(127)
const unitPickerOpen = ref(false)
const moreMenuOpen = ref(false)
const fullTranscript = ref(false)
const sheetPreviewHeight = ref<number | null>(null)
const picker = ref<HTMLElement | null>(null)
const coachSentence = ref<ListeningTranscriptSentence | null>(null)
const showTipsDrawer = ref(false)
const showListeningStem = ref(false)
const showTranscript = ref(store.contextView?.source.mode === 'listening')
const questionSwipe = useQuestionSwipe({
  disabled: () => !!coachSentence.value || showTranscript.value || unitPickerOpen.value || moreMenuOpen.value || showTipsDrawer.value || store.globalLookupModal || customSelectionState.active || !!store.wrongReview || !!store.workspaceWrongChallenge || !!store.contextView,
  context: () => `${store.currentListeningPaper?.paper_id}:${store.currentListeningQuestionNumber}`,
  next: () => swipeQuestion(1),
  previous: () => swipeQuestion(-1)
})
const transcript = computed(() => store.currentListeningUnit?.transcript || [])
const unitQuestions = computed(() => store.workspaceWrongChallenge ? store.currentListeningUnit?.questions.filter(q => q.number === store.workspaceWrongChallenge!.item.questionNumber) || [] : store.currentListeningUnit?.questions || [])
const questionStems = computed(() => new Map(unitQuestions.value.map(q => [q.number, resolveListeningQuestionStem(q, transcript.value)])))
const visibleQuestions = computed(() => {
  const current = unitQuestions.value.find(q => q.number === store.currentListeningQuestionNumber)
  return current ? [current] : unitQuestions.value.slice(0, 1)
})

interface ListeningExplanationState {
  source: string
  explanation: AIListeningExplanation | null
  loading: boolean
  error: string
  expanded: boolean
}
const explanationStates = ref<Record<string, ListeningExplanationState>>({})
function explanationKey(number: number) { return `${store.currentListeningPaper?.paper_id}:${number}` }
function explanationState(number: number) { return explanationStates.value[explanationKey(number)] }
function toggleListeningExplanation(number: number) {
  const state = explanationState(number)
  if (state) state.expanded = !state.expanded
}
function loadListeningExplanation(q: ListeningQuestion) {
  const paperId = store.currentListeningPaper?.paper_id
  if (!paperId || store.isWrongChallengeAnswering) return
  const params: ListeningExplanationParams = {
    paperId, questionNumber:q.number, audioStem:questionStems.value.get(q.number) || '',
    options:Object.entries(q.options).map(([label, text]) => ({label,text})),
    correctLabel:q.official_answer,
    transcript:transcript.value.map(({sentence_id,start_ms,end_ms,text}) => ({sentence_id,start_ms,end_ms,text}))
  }
  const staticHit = staticListeningExplanation(q.explanation, params)
  const key = explanationKey(q.number), source = JSON.stringify(params)
  if (staticHit) {
    explanationStates.value[key] = {source,explanation:staticHit,loading:false,error:'',expanded:true}
    return
  }
  const previous = explanationStates.value[key]
  if (previous?.source === source && (previous.explanation || previous.loading)) return
  explanationStates.value[key] = {source,explanation:null,loading:false,error:'',expanded:true}
  const state = explanationStates.value[key]!
  try {
    const result = getOrGenerateListeningExplanation(params)
    if (!(result instanceof Promise)) {
      state.explanation = result
      return
    }
    state.loading = true
    void result.then(explanation => {
      if (explanationStates.value[key] === state) state.explanation = explanation
    }).catch(() => {
      if (explanationStates.value[key] === state) state.error = '听力解析暂未获取，请重试。'
    }).finally(() => {
      if (explanationStates.value[key] === state) state.loading = false
    })
  } catch { state.error = '听力解析暂未获取，请重试。' }
}
watch(() => [store.currentListeningPaper?.paper_id, store.currentListeningUnit?.unit_id,
  store.currentListeningQuestionNumber, store.listeningShowAnswer[store.currentListeningQuestionNumber],
  store.isWrongChallengeAnswering] as const, () => {
  const q = visibleQuestions.value[0]
  if (q && store.listeningShowAnswer[q.number]) loadListeningExplanation(q)
}, {immediate:true})
const sectionLabel = computed(() => store.currentListeningSection?.title.match(/^Section\s+[A-Z]/i)?.[0] || `第 ${store.currentListeningSectionIndex + 1} 节`)
const shortUnitLabel = computed(() => {
  const title = store.currentListeningUnit?.title || ''
  const number = store.currentListeningUnitIndex + 1
  return `${/conversation/i.test(title) ? '对话' : /passage/i.test(title) ? '短文' : /recording|lecture/i.test(title) ? '讲座' : '单元'} ${number}`
})
const compactUnitTitle = computed(() => `${store.currentListeningPaper?.meta.exam_session || '听力'} · ${shortUnitLabel.value}`)

const audio = useListeningAudio({ transcript, shortUnitLabel, onPause: () => scroll.freezeTranscript(), onPlay: () => scroll.followOnPlay() })
const scroll = useTranscriptScroll({ audio, transcript, showTranscript, clueIdFor: q => explanationState(q.number)?.explanation?.clue_sentence_id })
const translation = useSentenceTranslation({ transcript, unitQuestions, questionStems, preserveTranscriptViewport: scroll.preserveTranscriptViewport })
const {
  audioElement, isDragging, audioMuted, audioError, loopMode, sentenceLoopId, activeSentenceId, loopLabel, loopTooltip,
  cycleLoopMode, beginQuestionBrowsing, currentAudioSrc, onAudioPlay, onAudioPause, onAudioTimeUpdate, onAudioSeeked, onAudioLoadedMetadata,
  onAudioError, onAudioEnded, togglePlay, skipSeconds, speedMenuOpen, speedOptions, toggleSpeedMenu, setSpeed, handlePointerDown,
  handlePointerMove, handlePointerUp, handleLostPointerCapture, displayedPercent
} = audio
const {
  followTranscript, transcriptList, locatedClueId, transcriptGestureMoved, alignTranscriptOnOpen, handleTranscriptSheetTransition,
  locateListeningClue, clearLocatedClue, scheduleTranscriptResume, handleTranscriptScroll, beginTranscriptTouch, moveTranscriptTouch, endTranscriptTouch,
  guardTranscriptClick, handleTranscriptNavigation, interruptTranscriptScroll, playTranscriptSentence, clickTranscriptRow, resumeTranscriptFollow, pauseTranscriptFollow
} = scroll
const {
  showTranscriptTranslation, sentenceTranslations, quizTranslations, quizTranslationPending, quizTranslationKey,
  getSentenceKey, toggleTranscriptTranslation
} = translation
watch(() => [store.currentListeningPaper?.paper_id, store.currentListeningUnit], () => { coachSentence.value = null })
const coachPrewarmer = createListeningCoachPrewarmer()
watch([() => store.audioPlaying, activeSentenceId, transcript, coachSentence,
  () => customSelectionState.active, () => store.globalLookupModal], () => {
  const sentence = store.audioPlaying && !coachSentence.value && !customSelectionState.active && !store.globalLookupModal
    ? transcript.value.find(item => item.sentence_id === activeSentenceId.value) : null
  coachPrewarmer.schedule(sentence ?? null)
}, { immediate: true })
onBeforeUnmount(coachPrewarmer.cancel)

function openListeningCoach(sentence: ListeningTranscriptSentence) {
  dismissCustomSelection()
  store.focusedListeningSentenceId = sentence.sentence_id
  coachSentence.value = { ...sentence }
}


// 当前单元内已答题数
const unitAnsweredCount = computed(() => {
  const qs = store.currentListeningUnit?.questions || []
  return qs.filter(q => !!store.listeningAnswers[q.number]).length
})

function scrollToQuestion(qNum: number) {
  dismissCustomSelection()
  beginQuestionBrowsing(qNum)
  store.setListeningQuestionNumber(qNum)
  void nextTick(() => {
    const viewport = workbench.value?.querySelector<HTMLElement>('.listening-quiz-viewport')
    const card = viewport?.querySelector<HTMLElement>(`#q-card-${qNum}`)
    if (!viewport || !card) return
    const top = viewport.scrollTop + card.getBoundingClientRect().top - viewport.getBoundingClientRect().top
      - Math.max(0, (viewport.clientHeight - card.offsetHeight) / 2)
    viewport.scrollTo({ top: Math.max(0, top), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  })
}

function handleToggleListeningStem() {
  dismissCustomSelection()
  showTranscript.value = false
  fullTranscript.value = false
  showListeningStem.value = !showListeningStem.value
  if (showListeningStem.value) scrollToQuestion(store.currentListeningQuestionNumber)
}

function swipeQuestion(direction: -1 | 1) {
  const questions = store.currentListeningPaper?.sections.flatMap(section => section.units.flatMap(unit => unit.questions)) || []
  const index = questions.findIndex(q => q.number === store.currentListeningQuestionNumber)
  const target = index >= 0 ? questions[index + direction] : undefined
  if (target) scrollToQuestion(target.number)
}

function chooseUnit(sectionIndex: number, unitIndex: number) {
  dismissCustomSelection()
  store.seekToListeningUnit(sectionIndex, unitIndex)
  unitPickerOpen.value = false
}

function toggleTranscript() {
  if (ignoreSheetClick) { ignoreSheetClick = false; return }
  dismissCustomSelection()
  showTranscript.value = !showTranscript.value
  if (!showTranscript.value) fullTranscript.value = false
}

let sheetPointerId: number | null = null
let sheetStartY = 0
let sheetStartHeight = 0
let sheetStartedOpen = false
let sheetStartedFull = false
let ignoreSheetClick = false
function startSheetDrag(event: PointerEvent) {
  if (event.button !== 0 || sheetPointerId !== null) return
  sheetPointerId = event.pointerId
  sheetStartY = event.clientY
  sheetStartHeight = (event.currentTarget as HTMLElement).parentElement!.getBoundingClientRect().height
  sheetStartedOpen = showTranscript.value
  sheetStartedFull = fullTranscript.value
  ignoreSheetClick = false
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function moveSheetDrag(event: PointerEvent) {
  if (event.pointerId !== sheetPointerId) return
  const delta = sheetStartY - event.clientY
  if (Math.abs(delta) < 10 && sheetPreviewHeight.value === null) return
  ignoreSheetClick = true
  if (delta > 0) showTranscript.value = true
  sheetPreviewHeight.value = Math.max(60, Math.min((workbench.value?.clientHeight || window.innerHeight) - dockHeight.value - listeningControlsHeight.value, sheetStartHeight + delta))
}
function endSheetDrag(event: PointerEvent) {
  if (event.pointerId !== sheetPointerId) return
  const delta = sheetStartY - event.clientY
  const moved = ignoreSheetClick
  sheetPointerId = null
  sheetPreviewHeight.value = null
  if (event.type === 'pointercancel') {
    ignoreSheetClick = false
    showTranscript.value = sheetStartedOpen
    fullTranscript.value = sheetStartedFull
  } else if (moved) {
    if (delta > 35) { showTranscript.value = true; fullTranscript.value = sheetStartedOpen }
    else if (delta < -35) { showTranscript.value = sheetStartedFull; fullTranscript.value = false }
    else { showTranscript.value = sheetStartedOpen; fullTranscript.value = sheetStartedFull }
    setTimeout(() => { ignoreSheetClick = false }, 0)
  }
  if (moved && event.type !== 'pointercancel' && showTranscript.value) void alignTranscriptOnOpen()
  try { (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId) } catch { /* Browser may have released it. */ }
}
function cancelSheetDrag(event: PointerEvent) {
  if (event.pointerId === sheetPointerId) { sheetPointerId = null; sheetPreviewHeight.value = null; showTranscript.value = sheetStartedOpen; fullTranscript.value = sheetStartedFull }
}
function handleWorkspaceKey(event: KeyboardEvent) {
  if (coachSentence.value) return
  if (event.key === 'Escape') {
    if (store.globalLookupModal) store.closeGlobalLookup()
    else if (unitPickerOpen.value) unitPickerOpen.value = false
    else if (moreMenuOpen.value) moreMenuOpen.value = false
    else if (showTipsDrawer.value) showTipsDrawer.value = false
    else if (showTranscript.value) { dismissCustomSelection(); showTranscript.value = false; fullTranscript.value = false }
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  if (event.key === 'Tab' && (unitPickerOpen.value || showTipsDrawer.value)) {
    const scope = unitPickerOpen.value ? picker.value : workbench.value?.querySelector('.tips-drawer-card')
    const controls = [...(scope?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])]
    const first = controls[0], last = controls[controls.length - 1]
    if (!controls.includes(document.activeElement as HTMLButtonElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
    else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
}
watch(unitPickerOpen, async open => { await nextTick(); if (open) picker.value?.querySelector<HTMLButtonElement>('button')?.focus(); else document.querySelector<HTMLButtonElement>('.unit-picker-toggle')?.focus({ preventScroll: true }) })
watch(showTipsDrawer, async open => { await nextTick(); if (open) workbench.value?.querySelector<HTMLButtonElement>('.tips-drawer-card button')?.focus(); else workbench.value?.querySelector<HTMLButtonElement>('.tips-toggle-btn')?.focus({ preventScroll: true }) })
watch(() => store.currentListeningQuestionNumber, async () => { dismissCustomSelection(); clearLocatedClue(); scheduleTranscriptResume(); await nextTick(); document.querySelector('.listening-quiz-viewport')?.scrollTo({ top: 0, behavior: 'instant' }) })
let layoutObserver: ResizeObserver | undefined
onMounted(() => {
  layoutObserver = new ResizeObserver(() => {
    if (audioDock.value) dockHeight.value = Math.ceil(audioDock.value.getBoundingClientRect().height)
    const bar = workbench.value?.querySelector('.unit-questions-bar')
    if (bar && workbench.value) listeningControlsHeight.value = Math.ceil(bar.getBoundingClientRect().bottom - workbench.value.getBoundingClientRect().top)
  })
  if (audioDock.value) layoutObserver.observe(audioDock.value)
  for (const selector of ['.listening-slim-header', '.unit-questions-bar']) {
    const element = workbench.value?.querySelector(selector)
    if (element) layoutObserver.observe(element)
  }
  window.addEventListener('keydown', handleWorkspaceKey, true)
})
onUnmounted(() => {
  layoutObserver?.disconnect()
  window.removeEventListener('keydown', handleWorkspaceKey, true)
})

// 格式化时间 mm:ss
function formatTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || isNaN(ms)) return '00:00'
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}

// 默认如果没选真题，加载 2023-12 卷一听力
onMounted(() => {
  if (!store.currentListeningPaper) {
    store.loadListeningPaperById('cet6_2023-12_01')
  }
})

// 播放时波形状态
const isSectionA = computed(() => store.currentListeningSection?.section_id === 'section_a')
const isSectionB = computed(() => store.currentListeningSection?.section_id === 'section_b')
const isSectionC = computed(() => store.currentListeningSection?.section_id === 'section_c')

// 跳转至上一单元/下一单元
function prevUnit() {
  if (!store.currentListeningPaper) return
  const secIdx = store.currentListeningSectionIndex
  const unitIdx = store.currentListeningUnitIndex
  if (unitIdx > 0) {
    store.seekToListeningUnit(secIdx, unitIdx - 1)
  } else if (secIdx > 0) {
    const prevSec = store.currentListeningPaper.sections[secIdx - 1]
    store.seekToListeningUnit(secIdx - 1, prevSec.units.length - 1)
  }
}

function nextUnit() {
  if (!store.currentListeningPaper) return
  const sec = store.currentListeningSection
  if (!sec) return
  const secIdx = store.currentListeningSectionIndex
  const unitIdx = store.currentListeningUnitIndex
  if (unitIdx < sec.units.length - 1) {
    store.seekToListeningUnit(secIdx, unitIdx + 1)
  } else if (secIdx < store.currentListeningPaper.sections.length - 1) {
    store.seekToListeningUnit(secIdx + 1, 0)
  }
}

function selectOptionFromWorkspace(qNumber: number, optKey: string) {
  const selection = window.getSelection()?.toString().trim()
  if (selection && selection.length > 1) {
    return
  }
  store.selectListeningOption(qNumber, optKey)
}

</script>

<template>
  <div ref="workbench" class="listening-workbench" v-if="store.currentListeningPaper" :style="{ '--dock-height': `${dockHeight}px`, '--listening-controls-height': `${listeningControlsHeight}px` }">
    <!-- 隐藏式真实 HTML5 Audio 元素 -->
    <audio 
      ref="audioElement"
      :src="currentAudioSrc"
      :muted="audioMuted"
      @play="onAudioPlay"
      @pause="onAudioPause"
      @timeupdate="onAudioTimeUpdate"
      @seeked="onAudioSeeked"
      @loadedmetadata="onAudioLoadedMetadata"
      @error="onAudioError"
      @ended="onAudioEnded"
      preload="metadata"
    ></audio>

    <!-- 音频加载提示/错误横幅 -->
    <div v-if="audioError" class="audio-error-banner">
      ⚠️ 当前音频加载受限，题目与选项已完整就绪，可直接做题与核对答案。
    </div>

    <header class="listening-slim-header">
      <button class="back-action-btn" :aria-label="`返回${store.backNavLabel}`" :title="`返回${store.backNavLabel}`" @click="store.goBack()"><ChevronLeft :size="18" /><span>{{ store.backNavLabel }}</span></button>
      <button class="unit-picker-toggle" :disabled="!!store.workspaceWrongChallenge" :aria-expanded="unitPickerOpen" aria-controls="listening-unit-picker" @click="unitPickerOpen = !unitPickerOpen; moreMenuOpen = false"><span class="compact-unit-title">{{ compactUnitTitle }} <ChevronDown :size="12" /></span><span class="compact-unit-meta">{{ sectionLabel }} · {{ unitAnsweredCount }}/{{ unitQuestions.length }} 已答</span></button>
      <button class="tips-toggle-btn nav-icon-button" aria-label="听力技巧" title="听力技巧" @click="showTipsDrawer = !showTipsDrawer; moreMenuOpen = false"><Lightbulb :size="18" /></button>
      <button class="more-actions-toggle nav-icon-button" aria-label="更多听力操作" :aria-expanded="moreMenuOpen" aria-controls="listening-more-actions" @click="moreMenuOpen = !moreMenuOpen; unitPickerOpen = false"><MoreHorizontal :size="20" /></button>
    </header>
    <div v-if="unitPickerOpen" class="unit-picker-backdrop" @click.self="unitPickerOpen = false"><section id="listening-unit-picker" ref="picker" class="listening-unit-picker" role="dialog" aria-modal="true" aria-labelledby="unit-picker-title"><header><h2 id="unit-picker-title">选择听力单元</h2><button aria-label="关闭单元选择" @click="unitPickerOpen = false"><X :size="20" /></button></header><section v-for="(sec, sIdx) in store.currentListeningPaper.sections" :key="sec.section_id" class="picker-section"><h3>{{ sec.title }}</h3><div><button v-for="(unit, uIdx) in sec.units" :key="unit.unit_id" class="unit-pill" :aria-pressed="store.currentListeningSectionIndex === sIdx && store.currentListeningUnitIndex === uIdx" @click="chooseUnit(sIdx, uIdx)"><strong>{{ unit.title }}</strong><span>{{ unit.questions.length }} 题 · {{ formatTime(unit.audio_start_ms) }} 开始</span></button></div></section></section></div>
    <template v-if="moreMenuOpen"><div class="more-menu-backdrop" @click="moreMenuOpen = false"></div><div id="listening-more-actions" class="listening-more-menu" aria-label="更多听力操作"><button :disabled="!!store.workspaceWrongChallenge || store.currentListeningSectionIndex === 0 && store.currentListeningUnitIndex === 0" @click="prevUnit(); moreMenuOpen = false">上一单元</button><button :disabled="!!store.workspaceWrongChallenge" @click="nextUnit(); moreMenuOpen = false">下一单元</button><button class="listen-reset-btn" :disabled="!store.listeningAnsweredCount || !!store.wrongReview" @click="store.resetListeningAttempt(); moreMenuOpen = false">重做本卷</button></div></template>
    <nav class="unit-questions-bar" aria-label="本单元题号">
      <div class="unit-question-pills">
        <button v-for="q in unitQuestions" :key="q.number" class="q-pill-btn" :class="{ active: store.currentListeningQuestionNumber === q.number }" :aria-current="store.currentListeningQuestionNumber === q.number ? 'step' : undefined" @click="scrollToQuestion(q.number)">Q{{ q.number }}<span v-if="store.listeningAnswers[q.number] && !store.isWrongChallengeAnswering" class="q-status-dot" :class="store.listeningAnswers[q.number] === q.official_answer ? 'correct' : 'wrong'" :aria-label="store.listeningAnswers[q.number] === q.official_answer ? '回答正确' : '待订正'"></span></button>
      </div>
      <div class="bar-actions-right">
        <button type="button" class="bar-toggle-btn" :class="{ active: showListeningStem }" :aria-pressed="showListeningStem" :aria-expanded="showListeningStem" :aria-controls="`listening-question-stem-${store.currentListeningQuestionNumber}`" :title="showListeningStem ? '隐藏题目' : '显示题目'" @click="handleToggleListeningStem"><CircleHelp :size="14" aria-hidden="true" /><span>题目</span></button>
        <button type="button" class="bar-toggle-btn" :class="{ active: store.showTranslation }" :aria-pressed="store.showTranslation" :title="store.showTranslation ? '隐藏翻译' : '显示翻译'" @click="store.toggleTranslation()"><Languages :size="14" aria-hidden="true" /><span>翻译</span></button>
      </div>
    </nav>

    <!-- 弹窗/抽屉: 听力技巧与考场指引 -->
    <transition name="fade">
      <div v-if="showTipsDrawer" class="tips-drawer-mask" @click="showTipsDrawer = false">
        <div class="tips-drawer-card" role="dialog" aria-modal="true" aria-labelledby="listening-tips-title" @click.stop>
          <div class="drawer-header">
            <h4 id="listening-tips-title">💡 {{ store.currentListeningUnit?.title }} 考场指南</h4>
            <button class="close-btn" aria-label="关闭听力技巧" @click="showTipsDrawer = false">×</button>
          </div>
          <p class="exam-notice">
            📌 <strong>考场特别说明</strong>：全国大学英语六级听力试卷<strong>不印出题干</strong>，题干只在录音中朗读。请在录音播放前快速扫读下方选项，预测可能考查的人物、动作、因果或观点。
          </p>
          <ul class="tips-list">
            <li><strong>预读选项推测主题</strong>：四个选项若均为动词原形/短语，多考查目的或建议；若均为句子，考查细节或事实。</li>
            <li><strong>抓取逻辑转折信号</strong>：录音中出现 <em>However, But, In fact, Surprisingly, The key is</em> 后通常即是答案句。</li>
            <li><strong>所听即所得与同义替换</strong>：六级听力重点考查视听一致与近义改写，记录原词发音与选项对应。</li>
          </ul>
        </div>
      </div>
    </transition>

    <!-- Tier 3: 沉浸式单篇答题视口 -->
    <main class="listening-quiz-viewport" :inert="showTranscript || unitPickerOpen || showTipsDrawer"
      @touchstart.passive="questionSwipe.start" @touchmove="questionSwipe.move"
      @touchend="questionSwipe.end" @touchcancel="questionSwipe.cancel"
      @click.capture="questionSwipe.captureClick">
      <div class="questions-flow">
        <div 
          v-for="q in visibleQuestions"
          :key="q.number"
          class="question-card"
          :class="{ 
            'active-focus': store.currentListeningQuestionNumber === q.number,
            'is-answered': store.listeningAnswers[q.number]
          }"
          :id="`q-card-${q.number}`"
        >
          <!-- 题号与跳转栏 -->
          <div class="q-card-header">
            <div class="q-num-box">
              <span class="q-badge">Question {{ q.number }}</span>
              <button 
                class="audio-jump-btn"
                @click="store.seekToListeningQuestion(q.number)"
                title="跳转至本题音频起止点"
              >
                <Play :size="12" /> {{ formatTime(q.audio_start_ms) }}
              </button>
            </div>

            <div class="q-status-box">
              <span 
                v-if="store.listeningAnswers[q.number] && !store.isWrongChallengeAnswering"
                class="answer-status-pill"
                :class="{ 
                  correct: store.listeningAnswers[q.number] === q.official_answer,
                  wrong: store.listeningAnswers[q.number] !== q.official_answer
                }"
              >
                {{ store.listeningAnswers[q.number] === q.official_answer ? '✓ 正确' : '✕ 待订正' }}
              </span>
              <button 
                class="reveal-toggle-btn"
                v-if="!store.isWrongChallengeAnswering"
                @click="store.toggleListeningAnswer(q.number)"
              >
                {{ store.listeningShowAnswer[q.number] ? '隐藏答案' : '核对答案' }}
              </button>
            </div>
          </div>

          <!-- ASR 录音问题提示 -->
          <Transition name="question-stem">
            <div v-if="showListeningStem" :id="`listening-question-stem-${q.number}`" class="q-stem-hint" role="region" aria-label="录音提问">
              <div class="q-stem-content">
                <span v-if="questionStems.get(q.number)" class="asr-stem">
                  {{ questionStems.get(q.number) }}
                </span>
                <span v-else class="asr-empty">
                  🎙️ Question {{ q.number }} · 录音提问在音频中播报，结合下方选项作答
                </span>
                <div v-if="showListeningStem && store.showTranslation && questionStems.get(q.number)" class="option-translation stem-translation">{{ q.stem_zh || quizTranslations[quizTranslationKey(q.number, 'stem')] || getSyncTranslation(quizTranslationKey(q.number, 'stem'), questionStems.get(q.number) || '') || (quizTranslationPending[quizTranslationKey(q.number, 'stem')] ? '⏳ 翻译解析中...' : '') }}</div>
              </div>
            </div>
          </Transition>

          <!-- 四个选项 -->
          <div class="options-group">
            <div 
              v-for="(text, optKey) in q.options"
              :key="optKey"
              class="option-row"
              :class="{
                selected: store.listeningAnswers[q.number] === optKey,
                correct: store.listeningShowAnswer[q.number] && optKey === q.official_answer,
                wrong: store.listeningShowAnswer[q.number] && store.listeningAnswers[q.number] === optKey && optKey !== q.official_answer
              }"
              @click="selectOptionFromWorkspace(q.number, optKey as string)"
              role="button"
              :tabindex="store.wrongReview && !store.isWrongChallengeAnswering ? -1 : 0"
              :aria-label="`选项 ${optKey}：${text}`"
              :aria-pressed="store.listeningAnswers[q.number] === optKey"
              @keydown.enter.prevent="selectOptionFromWorkspace(q.number, optKey as string)"
              @keydown.space.prevent="selectOptionFromWorkspace(q.number, optKey as string)"
            >
              <div class="opt-label">{{ optKey }}</div>
              <div class="opt-text">
                <InteractiveText :text="text as string" :enable-word-lookup="!store.isWrongChallengeAnswering" @sentence-click="selectOptionFromWorkspace(q.number, optKey as string)" />
                <div v-if="store.showTranslation" class="option-translation">{{ q.options_zh?.[optKey as 'A' | 'B' | 'C' | 'D'] || quizTranslations[quizTranslationKey(q.number, String(optKey))] || getSyncTranslation(quizTranslationKey(q.number, String(optKey)), text as string) || (quizTranslationPending[quizTranslationKey(q.number, String(optKey))] ? '⏳ 翻译解析中...' : '') }}</div>
              </div>
              <div class="opt-mark" v-if="store.listeningShowAnswer[q.number]">
                <CheckCircle2 v-if="optKey === q.official_answer" class="mark-icon correct" :size="16" />
                <XCircle v-else-if="store.listeningAnswers[q.number] === optKey" class="mark-icon wrong" :size="16" />
              </div>
            </div>
          </div>

          <!-- 官方答案展示条 -->
          <div class="official-answer-panel" v-if="store.listeningShowAnswer[q.number]">
            <div class="answer-row">
              <span class="label">官方答案：</span>
              <span class="value-answer">{{ q.official_answer }}</span>
              <span class="user-choice" v-if="store.listeningAnswers[q.number]">
                · 你选择 {{ store.listeningAnswers[q.number] }}
              </span>
            </div>
            <div class="answer-explain">
              <span>{{ formatTime(q.audio_start_ms) }} – {{ formatTime(q.audio_end_ms) }}</span>
              <div class="answer-evidence-actions">
                <button class="locate-listening-clue-btn" :disabled="explanationState(q.number)?.explanation?.clue_sentence_id === undefined" @click="locateListeningClue(q)">📍 定位题眼</button>
                <button class="replay-question-btn" @click="store.seekToListeningQuestion(q.number)"><RotateCcw :size="14" /> 重播本题</button>
              </div>
            </div>
            <button v-if="explanationState(q.number)?.explanation" type="button" class="listening-clue-card" :aria-label="`定位 Q${q.number} 的题眼依据`" @click="locateListeningClue(q)">
              <span class="listening-clue-heading"><strong>📌 题眼依据</strong><span>点击联动精听原文 ›</span></span>
              <span class="listening-clue-en" lang="en">{{ explanationState(q.number)!.explanation!.clue_sentence }}</span>
              <span class="listening-clue-zh">{{ explanationState(q.number)!.explanation!.clue_sentence_zh }}</span>
            </button>
            <div v-else-if="explanationState(q.number)?.loading" class="listening-explanation-loading" role="status">
              <span class="listening-loading-icon" aria-hidden="true">⏳</span> 正在定位听力题眼与解析...
            </div>
            <div v-else-if="explanationState(q.number)?.error" class="listening-explanation-error" role="alert">
              <span>{{ explanationState(q.number)!.error }}</span><button @click="loadListeningExplanation(q)">点击重试</button>
            </div>
            <section v-if="explanationState(q.number)?.explanation" class="listening-deep-explanation">
              <button class="listening-explanation-toggle" :aria-expanded="explanationState(q.number)!.expanded" :aria-controls="`listening-explanation-${q.number}`" @click="toggleListeningExplanation(q.number)">
                <strong>✨ 深度逻辑解析</strong><span>{{ explanationState(q.number)!.expanded ? '收起' : '展开' }}<component :is="explanationState(q.number)!.expanded ? ChevronUp : ChevronDown" :size="14" /></span>
              </button>
              <div v-show="explanationState(q.number)!.expanded" :id="`listening-explanation-${q.number}`" class="listening-explanation-content">
                <div class="listening-correct-reason"><h4>正确项依据 · {{ q.official_answer }}</h4><p class="selectable-text">{{ explanationState(q.number)!.explanation!.why_correct }}</p></div>
                <div class="listening-distractors"><h4>干扰项错因</h4><div v-for="(reason, label) in explanationState(q.number)!.explanation!.why_wrong" :key="label" class="listening-distractor-row"><span class="distractor-label">{{ label }}</span><p class="selectable-text">{{ reason }}</p></div></div>
              </div>
            </section>
          </div>
        </div>

        <div v-if="!store.workspaceWrongChallenge" class="unit-pagination-footer"><button class="nav-unit-link-btn" :disabled="store.currentListeningQuestionNumber === unitQuestions[0]?.number" @click="scrollToQuestion(unitQuestions[Math.max(0, unitQuestions.findIndex(q => q.number === store.currentListeningQuestionNumber) - 1)].number)">‹ 上一题</button><button class="nav-unit-link-btn primary" @click="store.currentListeningQuestionNumber === unitQuestions[unitQuestions.length - 1]?.number ? nextUnit() : scrollToQuestion(unitQuestions[unitQuestions.findIndex(q => q.number === store.currentListeningQuestionNumber) + 1].number)">{{ store.currentListeningQuestionNumber === unitQuestions[unitQuestions.length - 1]?.number ? '下一单元 ›' : '下一题 ›' }}</button></div>
      </div>
    </main>

    <div v-if="showTranscript" class="transcript-sheet-backdrop" aria-hidden="true" @click="showTranscript = false; fullTranscript = false; dismissCustomSelection()"></div>
    <aside class="listening-transcript-sheet" :class="{ expanded: showTranscript, 'is-full': fullTranscript, dragging: sheetPreviewHeight !== null }" :style="sheetPreviewHeight === null ? undefined : { height: `${sheetPreviewHeight}px` }" aria-label="逐句精听抽屉" @transitionend.self="handleTranscriptSheetTransition">
      <button class="transcript-toggle-btn" :disabled="!transcript.length" :aria-expanded="showTranscript" aria-controls="listening-transcript-panel" @click="toggleTranscript" @pointerdown="startSheetDrag" @pointermove="moveSheetDrag" @pointerup="endSheetDrag" @pointercancel="endSheetDrag" @lostpointercapture="cancelSheetDrag"><span class="transcript-grabber" aria-hidden="true"></span><span class="transcript-peek-content"><span><Headphones :size="14" /><strong>逐句精听</strong><span class="peek-caption">{{ showTranscript ? '点击收起原句' : '点击展开原句' }}</span></span><span class="peek-time">{{ formatTime(store.audioCurrentTimeMs) }}<component :is="showTranscript ? ChevronDown : ChevronUp" :size="14" /></span></span></button>
    <section v-if="showTranscript" id="listening-transcript-panel" class="transcript-panel" aria-label="听力原文逐句精听">
      <header class="transcript-panel-header">
        <div><h3>精听原句 <span>{{ transcript.length }} 句</span></h3><p>{{ store.contextView ? '点击原句播放该句，听完自动暂停' : '自动识别原文 · 点击原句从这里播放' }}</p></div>
        <div class="transcript-header-actions">
          <button 
            class="transcript-translate-btn" 
            :class="{ active: showTranscriptTranslation }" 
            @click="toggleTranscriptTranslation"
            title="切换听力原文双语对照"
          >
            📖 {{ showTranscriptTranslation ? '收起译文' : '译文' }}
          </button>
          <button class="full-transcript-btn" :aria-label="fullTranscript ? '半屏精听' : '全屏精听'" @click="fullTranscript = !fullTranscript">{{ fullTranscript ? '半屏' : '全屏' }}</button>
          <button class="transcript-follow-btn" :class="{ 'is-following': followTranscript }" :aria-pressed="followTranscript" @click="resumeTranscriptFollow">{{ followTranscript ? '跟随播放' : '继续跟随' }}</button>
        </div>
      </header>
      <div
        ref="transcriptList"
        class="transcript-list"
        :class="{ 'gesture-scrolling': transcriptGestureMoved }"
        @click.capture="guardTranscriptClick"
        tabindex="0"
        aria-label="原句列表，可滚动查看"
        @wheel.passive="pauseTranscriptFollow"
        @scroll.passive="handleTranscriptScroll"
        @touchstart.passive="beginTranscriptTouch"
        @touchmove.passive="moveTranscriptTouch"
        @touchend.passive="endTranscriptTouch"
        @touchcancel.passive="endTranscriptTouch"
        @pointerdown.self="pauseTranscriptFollow"
        @pointerdown.capture="interruptTranscriptScroll"
        @keydown="handleTranscriptNavigation"
      >
        <div
          v-for="(sentence, index) in transcript"
          :key="sentence.sentence_id"
          class="transcript-sentence"
          :id="`transcript-sentence-${sentence.sentence_id}`"
          :class="{ active: activeSentenceId === sentence.sentence_id, 'clue-pulse-highlight': locatedClueId === sentence.sentence_id }"
          :data-sentence-id="sentence.sentence_id"
          :aria-current="activeSentenceId === sentence.sentence_id ? 'true' : undefined"
          @click="clickTranscriptRow(sentence,$event)"
        >
          <button type="button" class="transcript-position" :aria-label="`播放第 ${index+1} 句`" @click.stop="playTranscriptSentence(sentence)"><span class="transcript-number">{{ String(index + 1).padStart(2, '0') }}</span><span class="transcript-time">{{ formatTime(sentence.start_ms) }}</span><Play :size="11" aria-hidden="true" /></button>
          <div class="transcript-content">
            <span class="transcript-text" lang="en"><InteractiveText :text="sentence.text" :context-sentence="sentence.text" :sentence-id="String(sentence.sentence_id)" @sentence-click="clickTranscriptRow(sentence, $event)" /><button type="button" class="acoustic-lens-inline-btn" :class="{ active: activeSentenceId === sentence.sentence_id }" title="原声透镜：剖析发音与意群" aria-label="打开原声透镜" @click.stop="openListeningCoach(sentence)"><Sparkles :size="13" aria-hidden="true" /></button></span>
            <div v-if="showTranscriptTranslation" class="transcript-translation selectable-text">
              <span v-if="sentence.translation_zh || sentenceTranslations[getSentenceKey(sentence.sentence_id)] || getSyncTranslation(getSentenceKey(sentence.sentence_id), sentence.text)">{{ sentence.translation_zh || sentenceTranslations[getSentenceKey(sentence.sentence_id)] || getSyncTranslation(getSentenceKey(sentence.sentence_id), sentence.text) }}</span>
            </div>
            <div v-if="loopMode === 'sentence' && sentenceLoopId === sentence.sentence_id" class="transcript-sentence-tools">
              <span class="sentence-loop-badge"><Repeat1 :size="12" /> 循环中</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    </aside>

    <!-- Tier 4: 底部固定操作槽与音频播放条 (Action Dock) -->
    <div class="transcript-sheet-reservation" aria-hidden="true"></div>
    <footer ref="audioDock" class="listening-action-dock">
      <!-- 进度条与时间轴 -->
      <div
        class="dock-scrubber-row"
        :class="{ dragging: isDragging }"
        @pointerdown="handlePointerDown"
        @pointermove="handlePointerMove"
        @pointerup="handlePointerUp"
        @pointercancel="handlePointerUp"
        @lostpointercapture="handleLostPointerCapture"
      >
        <div class="scrub-track">
          <div class="scrub-fill" :style="{ width: displayedPercent + '%' }"></div>
          <div class="scrub-handle" :style="{ left: displayedPercent + '%' }"></div>
        </div>
      </div>

      <div class="dock-time-row">          <div class="time-display">
            <span class="time-current">{{ formatTime(store.listeningUnitTiming.currentTimeMs) }}</span>
            <span class="time-sep">/</span>
            <span class="time-total">{{ formatTime(store.listeningUnitTiming.durationMs) }}</span>
          </div><span>Q{{ store.currentListeningQuestionNumber }} · {{ shortUnitLabel }}</span></div>
      <!-- 播放控制行 -->
      <div class="dock-controls-row">
        <!-- 左侧：单元导航与时间显示 -->
        <div class="dock-left">
          <button class="skip-btn" @click="skipSeconds(-5)" title="快退 5 秒">
            <RotateCcw :size="14" /> 5s
          </button>
          <button class="play-main-btn" @click="togglePlay" :title="store.audioPlaying ? '暂停' : '播放'">
            <component :is="store.audioPlaying ? Pause : Play" :size="18" />
          </button>
          <button class="skip-btn" @click="skipSeconds(5)" title="快进 5 秒">
            <RotateCw :size="14" /> 5s
          </button>


        </div>

        <!-- 右侧：循环、倍速与静音 -->
        <div class="dock-right">
          <button
            class="loop-toggle-btn"
            :class="{ active: loopMode !== 'none', 'sentence-loop': loopMode === 'sentence' }"
            :aria-pressed="loopMode !== 'none'"
            :aria-label="loopTooltip"
            :data-loop-mode="loopMode"
            @click="cycleLoopMode"
            :title="loopTooltip"
          >
            <component :is="loopMode === 'sentence' ? Repeat1 : Repeat" :size="18" />
            <span class="loop-mode-caption">{{ loopLabel }}</span>
          </button>
          <!-- 倍速选择器（弹窗气泡） -->
          <div class="speed-popover-container">
            <button
              class="speed-trigger-btn"
              :class="{ active: speedMenuOpen }"
              @click="toggleSpeedMenu"
              :title="`当前播放倍速: ${store.audioPlaybackRate}x`"
            >
              <span>{{ store.audioPlaybackRate }}x</span>
              <ChevronUp :size="12" class="speed-caret" :class="{ open: speedMenuOpen }" />
            </button>

            <!-- 点击外部关闭浮层遮罩 -->
            <div
              v-if="speedMenuOpen"
              class="speed-menu-backdrop"
              @click="speedMenuOpen = false"
            ></div>

            <transition name="popover-fade">
              <div v-if="speedMenuOpen" class="speed-popover-menu">
                <div class="popover-header">播放倍速</div>
                <button
                  v-for="s in speedOptions"
                  :key="s"
                  class="speed-option-item"
                  :class="{ active: store.audioPlaybackRate === s }"
                  @click="setSpeed(s)"
                >
                  <span class="speed-val">{{ s }}x</span>
                  <span class="speed-desc">{{ s === 0.75 ? '慢速精听' : s === 1.0 ? '正常原速' : s === 1.25 ? '快速提升' : '高能冲刺' }}</span>
                </button>
              </div>
            </transition>
          </div>

          <button 
            class="mute-btn" 
            @click="audioMuted = !audioMuted"
            :title="audioMuted ? '取消静音' : '静音'"
          >
            <component :is="audioMuted ? VolumeX : Volume2" :size="16" />
          </button>
        </div>
      </div>
    </footer>
    <ListeningCoachSheet v-if="coachSentence" :sentence="coachSentence" @close="coachSentence = null" @play="playTranscriptSentence" />
  </div>
</template>

<style scoped>
.listening-workbench { display: flex; flex-direction: column; flex: 1; min-height: 0; height: 100%; width: 100%; position: relative; overflow: clip; background: var(--canvas-bg); color: var(--ink-primary); }
.listening-workbench button:focus-visible, [tabindex]:focus-visible { outline: 2px solid var(--accent-olive); outline-offset: -2px; }
.listening-workbench button:disabled { opacity: .45; cursor: default; }
.audio-error-banner { padding: 8px 16px; font-size: 12px; color: var(--accent-terracotta); background: rgba(194,94,64,.06); }
.listening-slim-header { display: grid; grid-template-columns: auto minmax(0,1fr) 44px 44px; align-items: center; gap: 6px; min-height: 66px; padding: 8px 10px; flex-shrink: 0; background: var(--surface-subtle); }
.back-action-btn { display: inline-flex; align-items: center; min-height: 44px; padding: 0 3px; color: var(--accent-olive); font-size: 12px; white-space: nowrap; }
.unit-picker-toggle { display: grid; gap: 3px; justify-items: center; min-width: 0; min-height: 44px; padding: 3px 0; color: var(--ink-primary); text-align: center; }
.compact-unit-title { font-size: 15.5px; font-weight: 600; line-height: 1.25; overflow-wrap: break-word; }
.compact-unit-title svg { vertical-align: middle; }
.compact-unit-meta { font-size: 10px; color: var(--ink-muted); line-height: 1.4; }
.nav-icon-button { display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; color: var(--accent-olive); border-radius: 12px; }
.nav-icon-button:hover { background: rgba(90,115,89,.06); }
.unit-questions-bar { position: relative; z-index: 60; display: flex; align-items: center; gap: 10px; padding: 5px 16px 12px; min-height: 61px; min-width: 0; flex-shrink: 0; background: var(--surface-subtle); }
.unit-question-pills { display: flex; align-items: center; gap: 8px; min-width: 0; overflow-x: auto; padding: 2px 1px; scrollbar-width: thin; }
.bar-actions-right { display: flex; align-items: center; gap: 6px; margin-left: auto; flex-shrink: 0; }
.bar-toggle-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 38px; padding: 7px 9px; border: 1px solid var(--border-whisper); border-radius: 11px; color: var(--ink-muted); background: transparent; font-size: 12px; line-height: 1.2; white-space: nowrap; transition: background-color .2s ease, color .2s ease, border-color .2s ease; }
.bar-toggle-btn.active { color: var(--accent-olive); background: rgba(90,115,89,.12); background: color-mix(in srgb,var(--accent-olive) 12%,var(--surface-subtle)); border-color: color-mix(in srgb,var(--accent-olive) 45%,var(--border-whisper)); box-shadow: 0 2px 7px rgba(90,115,89,.08); }
.q-pill-btn { display: inline-flex; justify-content: center; align-items: center; position: relative; min-height: 44px; min-width: 50px; flex-shrink: 0; padding: 9px 13px; border: 1px solid var(--border-whisper); border-radius: 12px; color: var(--ink-muted); font-size: 13px; background: transparent; }
.q-pill-btn.active { background: var(--surface-card); color: var(--ink-primary); border-color: rgba(90,115,89,.25); font-weight: 600; box-shadow: 0 3px 12px rgba(90,115,89,.12); transform: translateY(-1px); }
.q-status-dot { width: 5px; height: 5px; position: absolute; right: 5px; top: 6px; border-radius: 50%; }
.q-status-dot.correct { background: var(--accent-olive); }
.q-status-dot.wrong { background: var(--accent-terracotta); }
.listening-quiz-viewport { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 16px 16px 24px; }
.questions-flow { display: grid; gap: 18px; }
.question-card { background: var(--surface-card); border: 1px solid var(--border-whisper); border-radius: 16px; padding: 16px; }
.q-card-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.q-num-box, .q-status-box { display: flex; align-items: center; gap: 7px; }
.q-badge { font-size: 14px; font-weight: 600; color: var(--ink-primary); }
.audio-jump-btn { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 6px; color: var(--accent-olive); font-size: 11px; font-variant-numeric: tabular-nums; }
.answer-status-pill { font-size: 10px; color: var(--ink-muted); }
.answer-status-pill.correct { color: var(--accent-olive); }
.answer-status-pill.wrong { color: var(--accent-terracotta); }
.reveal-toggle-btn { min-height: 44px; padding: 6px; color: var(--ink-muted); font-size: 11px; }
.q-stem-hint { display: grid; grid-template-rows: 1fr; margin: 0 0 16px; opacity: 1; color: var(--ink-secondary); font-size: 13px; line-height: 1.6; }
.q-stem-content { min-height: 0; overflow: hidden; }
.question-stem-enter-active, .question-stem-leave-active { transition: grid-template-rows .2s cubic-bezier(.4,0,.2,1), opacity .2s cubic-bezier(.4,0,.2,1), margin-bottom .2s cubic-bezier(.4,0,.2,1); }
.question-stem-enter-from, .question-stem-leave-to { grid-template-rows: 0fr; opacity: 0; margin-bottom: 0; }
.asr-stem { display: block; font-size: 15.5px; font-weight: 600; color: var(--ink-primary); line-height: 1.55; overflow-wrap: break-word; }
.asr-empty { font-size: 11px; color: var(--ink-muted); }
.options-group { display: grid; gap: 10px; }
.option-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 13px 16px; border: 1px solid var(--border-whisper); border-radius: 12px; background: var(--surface-card); cursor: pointer; }
.option-row.selected { border-color: rgba(90,115,89,.42); background: var(--surface-subtle); }
.option-row.correct { border-color: rgba(90,115,89,.32); background: rgba(90,115,89,.045); }
.option-row.wrong { border-color: rgba(194,94,64,.3); background: rgba(194,94,64,.035); }
.opt-label { flex-shrink: 0; display: grid; place-items: center; width: 24px; height: 28px; font-size: 14px; font-weight: 500; color: var(--ink-secondary); }
.option-row.correct .opt-label { color: var(--accent-olive); }
.option-row.wrong .opt-label { color: var(--accent-terracotta); }
.opt-text { flex: 1; min-width: 0; font-size: 14.5px; line-height: 1.6; overflow-wrap: break-word; }
.option-translation { margin-top: 5px; font-size: 12.5px; line-height: 1.6; color: var(--accent-olive); }
.stem-translation { font-size: 13.5px; overflow-wrap: break-word; }
.opt-mark { flex-shrink: 0; display: flex; }
.mark-icon.correct { color: var(--accent-olive); }
.mark-icon.wrong { color: var(--accent-terracotta); }
.official-answer-panel { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border-whisper); }
.answer-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 12px; color: var(--ink-secondary); }
.value-answer { color: var(--accent-olive); font-size: 15px; font-weight: 600; }
.user-choice { color: var(--ink-muted); font-size: 11px; }
.answer-explain { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-top: 10px; font-size: 11px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.replay-question-btn { min-height: 44px; display: inline-flex; align-items: center; gap: 5px; padding: 8px; color: var(--accent-olive); font-size: 11px; }
.answer-evidence-actions { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.locate-listening-clue-btn { min-height: 44px; padding: 8px; color: var(--accent-olive); font-size: 12px; }
.listening-clue-card { display: flex; flex-direction: column; gap: 9px; width: 100%; margin-top: 10px; padding: 14px; border: 1px solid rgba(90,115,89,.2); border-radius: 12px; background: rgba(90,115,89,.04); text-align: left; cursor: pointer; }
.listening-clue-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12px; color: var(--accent-olive); }
.listening-clue-heading > span { font-size: 10px; color: var(--ink-muted); }
.listening-clue-en { font-family: var(--font-serif); font-size: 14px; line-height: 1.65; color: var(--ink-primary); overflow-wrap: anywhere; }
.listening-clue-zh { font-size: 12.5px; line-height: 1.65; color: var(--accent-olive); }
.listening-explanation-loading, .listening-explanation-error { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 12px; padding: 12px; border-radius: 10px; font-size: 12px; line-height: 1.6; background: var(--surface-subtle); color: var(--ink-secondary); }
.listening-loading-icon { display: inline-block; animation: listeningLoadingPulse 1.3s ease-in-out infinite; }
.listening-explanation-error button { min-height: 44px; padding: 8px; color: var(--accent-terracotta); }
.listening-deep-explanation { margin-top: 14px; border: 1px solid var(--border-whisper); border-radius: 12px; overflow: hidden; }
.listening-explanation-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 44px; padding: 12px; color: var(--ink-primary); text-align: left; font-size: 12px; }
.listening-explanation-toggle > span { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-muted); font-size: 11px; }
.listening-explanation-content { display: grid; gap: 16px; padding: 0 14px 14px; font-size: 12.5px; line-height: 1.75; overflow-wrap: anywhere; }
.listening-explanation-content h4 { margin: 0 0 7px; font-size: 12px; font-weight: 600; }
.listening-correct-reason h4 { color: var(--accent-olive); }
.listening-distractors h4 { color: var(--accent-terracotta); }
.listening-explanation-content p { margin: 0; white-space: pre-line; color: var(--ink-secondary); }
.listening-distractor-row { display: flex; align-items: baseline; gap: 9px; margin-top: 7px; }
.distractor-label { flex-shrink: 0; color: var(--accent-terracotta); font-size: 11px; font-weight: 600; }
.transcript-sentence.clue-pulse-highlight { border-left-color: var(--accent-terracotta); animation: listeningCluePulse 2.5s ease-in-out; }
@keyframes listeningCluePulse { 0%, 40% { background-color: rgba(234,179,8,.3); box-shadow: inset 0 0 0 1px rgba(194,94,64,.25); } 70% { background-color: rgba(234,179,8,.14); } 100% { background-color: transparent; box-shadow: none; } }
@keyframes listeningLoadingPulse { 50% { opacity: .45; transform: translateY(-2px); } }
@media (prefers-reduced-motion: reduce) { .listening-loading-icon, .transcript-sentence.clue-pulse-highlight { animation: none; } .transcript-sentence.clue-pulse-highlight { background: rgba(234,179,8,.18); outline: 1px solid var(--accent-terracotta); outline-offset: -1px; } }
.unit-pagination-footer { display: flex; justify-content: space-between; gap: 12px; }
.nav-unit-link-btn { min-height: 44px; padding: 10px 14px; color: var(--accent-olive); font-size: 12px; }
.transcript-sheet-backdrop { position: absolute; inset: var(--listening-controls-height) 0 var(--dock-height); background: rgba(28,25,23,.1); z-index: 45; }
.transcript-sheet-reservation { height: 62px; flex-shrink: 0; }
.listening-transcript-sheet { position: absolute; bottom: var(--dock-height); left: 0; right: 0; height: 62px; display: flex; flex-direction: column; overflow: hidden; border-radius: 18px 18px 0 0; border: 1px solid var(--border-whisper); border-bottom: 0; background: var(--surface-subtle); box-shadow: 0 -5px 24px rgba(28,25,23,.08); z-index: 50; transition: height .22s ease; }
.listening-transcript-sheet.expanded { height: min(56dvh, calc(100% - var(--dock-height) - var(--listening-controls-height))); }
.listening-transcript-sheet.is-full { height: calc(100% - var(--dock-height) - var(--listening-controls-height)); }
.listening-transcript-sheet.dragging { transition: none; }
.transcript-toggle-btn { display: grid; align-content: center; gap: 10px; padding: 9px 16px 12px; min-height: 62px; width: 100%; flex-shrink: 0; touch-action: none; color: var(--ink-secondary); text-align: left; }
.transcript-grabber { display: block; width: 36px; height: 4px; margin: 0 auto; background: var(--control-track); border-radius: 4px; }
.transcript-peek-content { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.transcript-peek-content > span { display: inline-flex; align-items: center; gap: 7px; }
.transcript-peek-content strong { font-size: 12px; font-weight: 600; }
.peek-caption { font-size: 10px; color: var(--ink-muted); }
.peek-time { flex-shrink: 0; font-size: 10px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.transcript-panel { display: flex; flex-direction: column; flex: 1; min-height: 0; background: var(--surface-subtle); }
.transcript-panel-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 14px 8px; flex-shrink: 0; }
.transcript-panel-header h3 { font-size: 12px; font-weight: 600; color: var(--ink-primary); }
.transcript-panel-header h3 span { font-size: 10px; color: var(--ink-muted); font-weight: 400; margin-left: 5px; }
.transcript-panel-header p { margin-top: 3px; font-size: 9px; color: var(--ink-muted); }
.transcript-header-actions { display: flex; align-items: center; gap: 2px; }
.transcript-header-actions button { min-width: 44px; min-height: 44px; padding: 6px; color: var(--accent-olive); font-size: 11px; border-radius: 8px; }
.transcript-translate-btn.active { background: rgba(90,115,89,.08); }
.transcript-header-actions .transcript-follow-btn { display: inline-flex; align-items: center; justify-content: center; width: 62px; height: 44px; min-height: 44px; padding: 6px; font-size: 11px; border: 1px solid var(--accent-olive); background: rgba(90,115,89,.12); flex-shrink: 0; }
.transcript-header-actions .transcript-follow-btn.is-following { border-color: transparent; background: rgba(90,115,89,.05); }
.transcript-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 8px 12px 24px; overflow-anchor: none; }
.transcript-sentence { display: flex; width: 100%; align-items: flex-start; gap: 10px; text-align: left; padding: 8px 10px; border-radius: 8px; border-left: 3px solid transparent; color: var(--ink-primary); transition: background-color 0.25s ease, border-color 0.25s ease; }
.transcript-sentence + .transcript-sentence { margin-top: 3px; }
@media (hover: hover) and (pointer: fine) { .transcript-sentence:hover { background: rgba(90,115,89,.04); } }
.transcript-list, .transcript-sentence, .transcript-list :deep(.word-token) { -webkit-tap-highlight-color: transparent; }
.gesture-scrolling .transcript-sentence:active, .gesture-scrolling :deep(.word-token:active) { box-shadow: none; }
.transcript-sentence.active { border-left-color: var(--accent-olive); background: rgba(90,115,89,.09); }
.transcript-position { flex-shrink: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 34px; padding-top: 3px; color: var(--ink-muted); }
.transcript-number { font-size: 10px; }
.transcript-time { font-size: 10px; font-variant-numeric: tabular-nums; }
.transcript-position svg { color: var(--accent-olive); opacity: .65; }
.transcript-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.transcript-sentence-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.acoustic-lens-inline-btn { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-left: 6px; padding: 0; vertical-align: middle; border: 0; border-radius: 7px; color: var(--accent-olive); background: transparent; opacity: .45; cursor: pointer; touch-action: manipulation; transition: opacity .2s ease, transform .2s ease, background-color .2s ease, box-shadow .2s ease; }
.acoustic-lens-inline-btn.active { opacity: 1; background: rgba(90,115,89,.08); animation: acousticLensGlow 2.8s ease-in-out infinite; }
@media (hover: hover) { .acoustic-lens-inline-btn:hover { opacity: 1; transform: scale(1.1); background: rgba(90,115,89,.13); box-shadow: 0 0 10px rgba(90,115,89,.16); } }
.acoustic-lens-inline-btn:active { opacity: 1; transform: scale(.94); }
@keyframes acousticLensGlow { 0%, 100% { box-shadow: 0 0 0 rgba(90,115,89,0); } 50% { box-shadow: 0 0 8px rgba(90,115,89,.2); } }
.sentence-loop-badge { display: inline-flex; align-items: center; gap: 4px; border-radius: 20px; padding: 3px 7px; background: rgba(90,115,89,.12); color: var(--accent-olive); font-size: 10px; }
.acoustic-lens-inline-btn:focus-visible { opacity: 1; outline: 2px solid var(--accent-olive); outline-offset: 2px; }
.transcript-text { min-width: 0; overflow-wrap: break-word; word-break: normal; white-space: normal; font-family: var(--font-serif); font-size: 14.5px; line-height: 1.6; transition: color 0.25s ease; }
.transcript-sentence.active .transcript-text { color: var(--accent-olive); }
.transcript-translation { font-size: 12.5px; line-height: 1.5; color: var(--accent-olive); font-family: var(--font-sans,system-ui); opacity: .92; padding-top: 2px; }
.listening-action-dock { flex-shrink: 0; position: relative; z-index: 70; padding: 0 14px max(8px,env(safe-area-inset-bottom)); border-top: 1px solid var(--border-whisper); background: var(--surface-material); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); box-shadow: 0 -4px 18px rgba(28,25,23,.04); }
.dock-scrubber-row { height: 34px; display: flex; align-items: center; cursor: pointer; touch-action: none; user-select: none; position: relative; }
.scrub-track { position: relative; height: 4px; width: 100%; border-radius: 4px; background: var(--control-track); }
.scrub-fill { height: 100%; border-radius: inherit; background: var(--accent-olive); }
.scrub-handle { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; background: var(--accent-olive); transform: translate(-50%,-50%); }
.dock-time-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 10px; color: var(--ink-muted); line-height: 1.4; margin: -4px 0 8px; }
.time-display { font-size: 11px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.time-current { font-weight: 500; color: var(--ink-primary); }
.time-sep { margin: 0 4px; }
.dock-controls-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dock-left, .dock-right { display: flex; align-items: center; gap: 8px; }
.play-main-btn { display: flex; align-items: center; justify-content: center; width: 52px; height: 52px; border-radius: 50%; background: var(--ink-primary); color: var(--ink-inverse); }
.skip-btn, .loop-toggle-btn, .mute-btn, .speed-trigger-btn { display: inline-flex; align-items: center; justify-content: center; width: 44px; min-width: 44px; height: 44px; padding: 5px; border-radius: 12px; color: var(--ink-secondary); font-size: 10px; background: transparent; }
.skip-btn { gap: 3px; }
.loop-toggle-btn.active { background: rgba(90,115,89,.08); color: var(--accent-olive); }
.loop-toggle-btn { flex-direction: column; gap: 2px; }
.loop-mode-caption { font-size: 8px; white-space: nowrap; line-height: 1.2; }
.speed-trigger-btn { width: 52px; gap: 2px; font-size: 12px; }
.speed-popover-container { position: relative; }
.speed-menu-backdrop { position: fixed; inset: 0; z-index: 110; background: transparent; }
.speed-popover-menu { position: absolute; right: 0; bottom: calc(100% + 12px); width: 175px; padding: 8px; border: 1px solid var(--border-whisper); border-radius: 14px; background: var(--surface-card); box-shadow: var(--shadow-floating); z-index: 120; }
.popover-header { padding: 6px 8px; font-size: 10px; color: var(--ink-muted); }
.speed-option-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 44px; width: 100%; padding: 8px; border-radius: 8px; font-size: 12px; color: var(--ink-secondary); }
.speed-option-item.active { background: rgba(90,115,89,.08); color: var(--accent-olive); }
.speed-desc { font-size: 11px; color: var(--ink-muted); }
.unit-picker-backdrop, .tips-drawer-mask { position: absolute; inset: 0; z-index: 210; display: flex; align-items: flex-start; justify-content: center; padding: 18px; background: rgba(28,25,23,.22); }
.listening-unit-picker, .tips-drawer-card { background: var(--surface-subtle); border-radius: 18px; padding: 16px; max-height: 100%; overflow-y: auto; width: 100%; }
.listening-unit-picker > header, .drawer-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.listening-unit-picker h2, .drawer-header h4 { font-size: 16px; }
.listening-unit-picker > header button, .drawer-header button { min-width: 44px; min-height: 44px; color: var(--accent-olive); }
.picker-section + .picker-section { margin-top: 22px; }
.picker-section h3 { font-size: 13px; color: var(--ink-secondary); line-height: 1.6; margin-bottom: 10px; overflow-wrap: break-word; }
.picker-section > div { display: grid; gap: 8px; }
.unit-pill { display: grid; gap: 4px; width: 100%; min-height: 60px; padding: 12px; border: 1px solid var(--border-whisper); border-radius: 12px; text-align: left; color: var(--ink-primary); background: var(--surface-card); }
.unit-pill strong { font-size: 13px; font-weight: 500; }
.unit-pill span { font-size: 10px; color: var(--ink-muted); }
.unit-pill[aria-pressed="true"] { border-color: rgba(90,115,89,.4); }
.more-menu-backdrop { position: absolute; inset: 0; z-index: 190; }
.listening-more-menu { position: absolute; top: 60px; right: 12px; z-index: 200; min-width: 170px; padding: 7px; border-radius: 14px; border: 1px solid var(--border-whisper); background: var(--surface-card); box-shadow: var(--shadow-floating); }
.listening-more-menu button { display: block; width: 100%; min-height: 44px; padding: 10px 12px; font-size: 12px; color: var(--ink-secondary); text-align: left; border-radius: 8px; }
.listening-more-menu button:hover { background: var(--surface-subtle); }
.tips-drawer-mask { align-items: center; }
.exam-notice, .tips-list { font-size: 12px; line-height: 1.8; color: var(--ink-secondary); }
.tips-list { padding-left: 18px; margin-top: 18px; }
.tips-list li + li { margin-top: 14px; }
@media (max-width: 360px) { .listening-slim-header { gap: 3px; padding-inline: 6px; } .compact-unit-title { font-size: 14px; } .compact-unit-meta { font-size: 9px; } .dock-left, .dock-right { gap: 4px; } .listening-action-dock { padding-inline: 8px; } .q-card-header { gap: 3px; } .q-status-box { gap: 3px; } }
@media (max-width: 600px) { .unit-questions-bar { gap: 8px; padding-inline: 10px; } .unit-question-pills { gap: 6px; } .bar-toggle-btn { padding-inline: 7px; } }
@media (prefers-reduced-motion: reduce) { .listening-transcript-sheet, .question-stem-enter-active, .question-stem-leave-active, .bar-toggle-btn, .transcript-sentence, .transcript-text, .acoustic-lens-inline-btn { transition: none; } .acoustic-lens-inline-btn.active, .acoustic-lens-inline-btn:hover, .acoustic-lens-inline-btn:active { animation: none; transform: none; } }
</style>
