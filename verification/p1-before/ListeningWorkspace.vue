<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import type { ListeningTranscriptSentence } from '../types/paper'
import { usePaperStore } from '../stores/paperStore'
import InteractiveText from './InteractiveText.vue'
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
  ChevronUp
} from 'lucide-vue-next'
import {
  getSyncTranslation,
  translateSingleSentence,
  translateTextItems
} from '../services/aiTranslate'

const store = usePaperStore()

const audioElement = ref<HTMLAudioElement | null>(null)
const isDragging = ref(false)
const dragPercent = ref(0)
let dragPointerId: number | null = null
let dragTarget: HTMLElement | null = null
const audioMuted = ref(false)
const audioError = ref(false)
const fallbackAttempted = ref(false)
const loopUnit = ref(false)
const showTipsDrawer = ref(false)
const showTranscript = ref(false)
const followTranscript = ref(true)
const transcriptList = ref<HTMLElement | null>(null)
const transcript = computed(() => store.currentListeningUnit?.transcript || [])
const activeSentenceId = computed(() => transcript.value.find(sentence =>
  store.audioCurrentTimeMs >= sentence.start_ms && store.audioCurrentTimeMs < sentence.end_ms
)?.sentence_id ?? null)

const showTranscriptTranslation = ref(false)
const sentenceTranslations = ref<Record<string, string>>({})
let isTranslatingTranscript = false

function getSentenceKey(id: number) {
  return `${store.currentListeningUnit?.unit_id || 'listening'}_s${id}`
}

async function loadTranscriptTranslations() {
  const sentences = transcript.value
  if (!sentences.length) return

  const missing: { key: string; text: string }[] = []
  for (const s of sentences) {
    const key = getSentenceKey(s.sentence_id)
    const cached = s.translation_zh || getSyncTranslation(key, s.text)
    if (cached) {
      sentenceTranslations.value[key] = cached
    } else {
      missing.push({ key, text: s.text })
    }
  }

  if (missing.length > 0 && !isTranslatingTranscript) {
    isTranslatingTranscript = true
    try {
      const BATCH_SIZE = 15
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        const batch = missing.slice(i, i + BATCH_SIZE)
        const batchResult = await translateTextItems(batch, '英语六级听力原文与录音稿')
        for (const [k, v] of Object.entries(batchResult)) {
          if (v) {
            sentenceTranslations.value[k] = v
          }
        }
      }
    } catch (err) {
      console.warn('Transcript batch translation failed:', err)
    } finally {
      isTranslatingTranscript = false
    }
  }
}

function toggleTranscriptTranslation() {
  showTranscriptTranslation.value = !showTranscriptTranslation.value
  if (showTranscriptTranslation.value) {
    loadTranscriptTranslations()
  }
}

watch(() => store.currentListeningUnit?.unit_id, () => {
  if (showTranscriptTranslation.value) {
    loadTranscriptTranslations()
  }
})

function scrollToActiveSentence() {
  const list = transcriptList.value
  const sentence = list?.querySelector<HTMLElement>(`[data-sentence-id="${activeSentenceId.value}"]`)
  if (!list || !sentence) return
  const listBounds = list.getBoundingClientRect()
  const sentenceBounds = sentence.getBoundingClientRect()
  if (sentenceBounds.top >= listBounds.top + 8 && sentenceBounds.bottom <= listBounds.bottom - 8) return
  list.scrollTo({
    top: Math.max(0, list.scrollTop + sentenceBounds.top - listBounds.top - Math.max(8, (list.clientHeight - sentenceBounds.height) / 2)),
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  })
}

function pauseTranscriptFollow() {
  followTranscript.value = false
  const list = transcriptList.value
  // Stop a pending smooth scroll so a user's wheel/touch gesture takes over.
  if (list) list.scrollTo({ top: list.scrollTop, behavior: 'auto' })
}

function handleTranscriptNavigation(event: KeyboardEvent) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
    || (event.code === 'Space' && event.target === transcriptList.value)) pauseTranscriptFollow()
}

function resumeTranscriptFollow() {
  followTranscript.value = true
  scrollToActiveSentence()
}

function playTranscriptSentence(sentence: ListeningTranscriptSentence) {
  resetDrag()
  followTranscript.value = true
  // Reuse the player seek path, which also starts paused audio and catches play errors.
  store.seekAudioToMs(sentence.start_ms)
}

watch([activeSentenceId, showTranscript], async ([sentenceId, visible]) => {
  if (!visible || sentenceId === null || !followTranscript.value) return
  await nextTick()
  if (followTranscript.value && showTranscript.value && activeSentenceId.value === sentenceId) scrollToActiveSentence()
})

watch(() => store.currentListeningUnit, async () => {
  followTranscript.value = true
  if (!transcript.value.length) showTranscript.value = false
  await nextTick()
  if (transcriptList.value) transcriptList.value.scrollTop = 0
  if (showTranscript.value) scrollToActiveSentence()
})

// 当前单元内已答题数
const unitAnsweredCount = computed(() => {
  const qs = store.currentListeningUnit?.questions || []
  return qs.filter(q => !!store.listeningAnswers[q.number]).length
})

// 滚动定位到当前单元某题
function scrollToQuestion(qNum: number) {
  store.seekToListeningQuestion(qNum)
  setTimeout(() => {
    const el = document.getElementById(`q-card-${qNum}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, 50)
}

// 格式化时间 mm:ss
function formatTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || isNaN(ms)) return '00:00'
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}

const currentAudioSrc = computed(() => {
  if (!store.currentListeningPaper) return ''
  // 优先使用本机带 HTTP 206 Range 支持的高速原版音频，发生错误自动回退 CDN
  if (!fallbackAttempted.value) {
    return `/audio/${store.currentListeningPaper.paper_id}.mp3`
  }
  return store.currentListeningPaper.audio_url || `/audio/${store.currentListeningPaper.paper_id}.mp3`
})

// 音频播放控制
function togglePlay() {
  if (!audioElement.value) return
  if (store.audioPlaying) {
    audioElement.value.pause()
    store.audioPlaying = false
  } else {
    audioElement.value.play().then(() => {
      store.audioPlaying = true
    }).catch(err => {
      console.warn('Playback blocked or failed:', err)
    })
  }
}

function onAudioTimeUpdate() {
  if (isDragging.value) return
  if (!audioElement.value) return
  const currentMs = Math.floor(audioElement.value.currentTime * 1000)
  store.audioCurrentTimeMs = currentMs

  // 单篇精听循环模式：到达单元结束点自动回到单元起点
  if (loopUnit.value && store.currentListeningUnit?.audio_end_ms && store.currentListeningUnit?.audio_start_ms) {
    if (currentMs >= store.currentListeningUnit.audio_end_ms) {
      audioElement.value.currentTime = store.currentListeningUnit.audio_start_ms / 1000
      store.audioCurrentTimeMs = store.currentListeningUnit.audio_start_ms
      return
    }
  }

  // 自动根据当前播放时间判断高亮题目
  if (store.currentListeningPaper) {
    const allQ = store.allListeningQuestions
    for (const q of allQ) {
      if (q.audio_start_ms !== null && q.audio_end_ms !== null) {
        if (currentMs >= q.audio_start_ms && currentMs < q.audio_end_ms) {
          store.currentListeningQuestionNumber = q.number
          break
        }
      }
    }
  }
}

function onAudioLoadedMetadata() {
  if (!audioElement.value) return
  if (audioElement.value.duration && !isNaN(audioElement.value.duration)) {
    store.audioDurationMs = Math.floor(audioElement.value.duration * 1000)
  }
  audioElement.value.playbackRate = store.audioPlaybackRate
}

function onAudioError() {
  console.warn('Audio load error for:', currentAudioSrc.value)
  if (!fallbackAttempted.value && store.currentListeningPaper?.audio_url) {
    fallbackAttempted.value = true
    audioError.value = false
    if (audioElement.value) {
      audioElement.value.src = store.currentListeningPaper.audio_url
      audioElement.value.load()
      if (store.audioPlaying) {
        audioElement.value.play().catch(e => console.warn(e))
      }
    }
  } else {
    audioError.value = true
  }
}

function onAudioEnded() {
  store.audioPlaying = false
}

// 快进 / 快退 5 秒
function skipSeconds(sec: number) {
  if (!audioElement.value) return
  const newTime = Math.max(0, Math.min(audioElement.value.duration || 0, audioElement.value.currentTime + sec))
  audioElement.value.currentTime = newTime
  store.audioCurrentTimeMs = Math.floor(newTime * 1000)
}

// 切换倍速
const speedMenuOpen = ref(false)
const speedOptions = [0.75, 1.0, 1.25, 1.5]

function toggleSpeedMenu() {
  speedMenuOpen.value = !speedMenuOpen.value
}

function setSpeed(rate: number) {
  store.audioPlaybackRate = rate
  if (audioElement.value) {
    audioElement.value.playbackRate = rate
  }
  speedMenuOpen.value = false
}

// 监听倍速变化，确保原生音频同步生效
watch(() => store.audioPlaybackRate, (newRate) => {
  if (audioElement.value) {
    audioElement.value.playbackRate = newRate
  }
})

// Keep the drag preview independent of the playing audio until release.
function calculateRatio(e: PointerEvent, target: HTMLElement): number {
  const rect = target.getBoundingClientRect()
  return rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0
}

function resetDrag() {
  const target = dragTarget
  const pointerId = dragPointerId
  isDragging.value = false
  dragTarget = null
  dragPointerId = null
  try {
    if (target && pointerId !== null && target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  } catch { /* The browser may already have released a cancelled pointer. */ }
}

function handlePointerDown(e: PointerEvent) {
  if (e.button !== 0 || isDragging.value) return
  dragTarget = e.currentTarget as HTMLElement
  dragPointerId = e.pointerId
  isDragging.value = true
  dragPercent.value = calculateRatio(e, dragTarget) * 100
  try { dragTarget.setPointerCapture(e.pointerId) } catch {}
  e.preventDefault()
}

function handlePointerMove(e: PointerEvent) {
  if (!isDragging.value || e.pointerId !== dragPointerId || !dragTarget) return
  dragPercent.value = calculateRatio(e, dragTarget) * 100
}

function handlePointerUp(e: PointerEvent) {
  if (!isDragging.value || e.pointerId !== dragPointerId || !dragTarget) return
  if (e.type !== 'pointercancel') dragPercent.value = calculateRatio(e, dragTarget) * 100
  const audio = audioElement.value
  const nativeDurationMs = (audio?.duration || 0) * 1000
  const totalMs = Number.isFinite(store.audioDurationMs) && store.audioDurationMs > 0
    ? store.audioDurationMs
    : Number.isFinite(nativeDurationMs) && nativeDurationMs > 0 ? nativeDurationMs : 0
  try {
    if (totalMs > 0) {
      const targetMs = dragPercent.value / 100 * totalMs
      if (audio) audio.currentTime = targetMs / 1000
      store.audioCurrentTimeMs = Math.floor(targetMs)
    }
  } finally {
    resetDrag()
  }
}

function handleLostPointerCapture(e: PointerEvent) {
  if (e.pointerId === dragPointerId) resetDrag()
}

onUnmounted(resetDrag)

// 监听换卷，重置 fallback 状态
watch(() => store.currentListeningPaper?.paper_id, () => {
  resetDrag()
  fallbackAttempted.value = false
  audioError.value = false
})

// 监听外界主动发起的 seek 请求 (例如点选特定题目跳转)
watch(() => store.audioSeekTargetMs, (newMs) => {
  if (newMs !== null && audioElement.value) {
    audioElement.value.currentTime = newMs / 1000
    store.audioCurrentTimeMs = newMs
    store.audioSeekTargetMs = null
    // 强制触发播放
    audioElement.value.play().then(() => {
      store.audioPlaying = true
    }).catch(() => {})
  }
})

// 监听播放状态
watch(() => store.audioPlaying, (playing) => {
  if (!audioElement.value) return
  if (playing && audioElement.value.paused) {
    audioElement.value.play().catch(() => {})
  } else if (!playing && !audioElement.value.paused) {
    audioElement.value.pause()
  }
})

// 默认如果没选真题，加载 2023-12 卷一听力
onMounted(() => {
  if (!store.currentListeningPaper) {
    store.loadListeningPaperById('cet6_2023-12_01')
  }
})

// 计算进度百分比
const progressPercent = computed(() => {
  if (!store.audioDurationMs || store.audioDurationMs <= 0) return 0
  return Math.min(100, (store.audioCurrentTimeMs / store.audioDurationMs) * 100)
})
const displayedPercent = computed(() => isDragging.value ? dragPercent.value : progressPercent.value)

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

function handleListeningTextSelection(sentenceText?: string) {
  setTimeout(() => {
    const selection = window.getSelection()?.toString().trim()
    if (selection && selection.length > 1 && /^[a-zA-Z\s\-']+$/.test(selection)) {
      store.openGlobalLookup(selection, sentenceText || selection)
    }
  }, 100)
}
</script>

<template>
  <div class="listening-workbench" v-if="store.currentListeningPaper">
    <!-- 隐藏式真实 HTML5 Audio 元素 -->
    <audio 
      ref="audioElement"
      :src="currentAudioSrc"
      :muted="audioMuted"
      @play="store.audioPlaying = true"
      @pause="store.audioPlaying = false"
      @timeupdate="onAudioTimeUpdate"
      @loadedmetadata="onAudioLoadedMetadata"
      @error="onAudioError"
      @ended="onAudioEnded"
      preload="metadata"
    ></audio>

    <!-- 音频加载提示/错误横幅 -->
    <div v-if="audioError" class="audio-error-banner">
      ⚠️ 当前音频加载受限，题目与选项已完整就绪，可直接做题与核对答案。
    </div>

    <!-- Tier 1: 极简情境顶栏 (Section 与当前篇章切换) -->
    <header class="listening-slim-header">
      <div class="header-left">
        <!-- Section 切换胶囊 -->
        <div class="section-pills">
          <button 
            v-for="(sec, sIdx) in store.currentListeningPaper.sections"
            :key="sec.section_id"
            class="sec-pill"
            :class="{ active: store.currentListeningSectionIndex === sIdx }"
            @click="store.seekToListeningUnit(sIdx, 0)"
          >
            {{ sec.title.replace('Section ', 'Sec ') }}
          </button>
        </div>

        <!-- 当前篇章胶囊 -->
        <div class="unit-pills" v-if="store.currentListeningSection">
          <button
            v-for="(u, uIdx) in store.currentListeningSection.units"
            :key="u.unit_id"
            class="unit-pill"
            :class="{ active: store.currentListeningUnitIndex === uIdx }"
            @click="store.seekToListeningUnit(store.currentListeningSectionIndex, uIdx)"
          >
            {{ u.title }}
          </button>
        </div>
      </div>

      <div class="header-right">
        <span class="unit-progress-tag">
          本篇已答 {{ unitAnsweredCount }}/{{ store.currentListeningUnit?.questions.length || 0 }}
        </span>
        <button
          class="listen-reset-btn"
          title="清空答题记录"
          @click="store.resetListeningAttempt()"
          v-if="store.listeningAnsweredCount > 0"
        >
          重做
        </button>
      </div>
    </header>

    <!-- Tier 2: 本篇题号速达条 (例如 Q1~Q4) -->
    <div class="unit-questions-bar" v-if="store.currentListeningUnit?.questions.length">
      <div class="bar-left">
        <span class="bar-title">本篇考题:</span>
        <div class="unit-q-pills">
          <button
            v-for="q in store.currentListeningUnit.questions"
            :key="q.number"
            class="q-pill-btn"
            :class="{
              active: store.currentListeningQuestionNumber === q.number,
              answered: store.listeningAnswers[q.number],
              correct: store.listeningAnswers[q.number] && store.listeningAnswers[q.number] === q.official_answer,
              wrong: store.listeningAnswers[q.number] && store.listeningAnswers[q.number] !== q.official_answer
            }"
            @click="scrollToQuestion(q.number)"
          >
            Q{{ q.number }}
          </button>
        </div>
      </div>

      <div class="bar-right">
        <button
          class="transcript-toggle-btn"
          :class="{ active: showTranscript }"
          :disabled="!transcript.length"
          :aria-expanded="showTranscript"
          aria-controls="listening-transcript-panel"
          :title="transcript.length ? '查看原句，点击任意句子开始播放' : '本篇尚未提供逐句原文'"
          @click="showTranscript = !showTranscript"
        >
          <Headphones :size="13" /> {{ showTranscript ? '收起原文' : '听力原文' }}
        </button>
        <button 
          class="tips-toggle-btn"
          :class="{ active: showTipsDrawer }"
          @click="showTipsDrawer = !showTipsDrawer"
          title="查看本篇听力技巧与背景"
        >
          💡 技巧
        </button>
      </div>
    </div>

    <section v-if="showTranscript" id="listening-transcript-panel" class="transcript-panel" aria-label="听力原文逐句精听">
      <header class="transcript-panel-header">
        <div><h3>逐句精听 <span>{{ transcript.length }} 句</span></h3><p>自动识别原文 · 点击原句从这里播放</p></div>
        <div class="transcript-header-actions">
          <button 
            class="transcript-translate-btn" 
            :class="{ active: showTranscriptTranslation }" 
            @click="toggleTranscriptTranslation"
            title="切换听力原文双语对照"
          >
            📖 {{ showTranscriptTranslation ? '收起译文' : '译文' }}
          </button>
          <button v-if="!followTranscript" class="transcript-follow-btn" @click="resumeTranscriptFollow">继续跟随</button>
          <span v-else class="transcript-follow-status">跟随播放</span>
        </div>
      </header>
      <div
        ref="transcriptList"
        class="transcript-list"
        tabindex="0"
        aria-label="原句列表，可滚动查看"
        @wheel.passive="pauseTranscriptFollow"
        @touchmove.passive="pauseTranscriptFollow"
        @pointerdown.self="pauseTranscriptFollow"
        @keydown="handleTranscriptNavigation"
      >
        <button
          v-for="(sentence, index) in transcript"
          :key="sentence.sentence_id"
          class="transcript-sentence"
          :class="{ active: activeSentenceId === sentence.sentence_id }"
          :data-sentence-id="sentence.sentence_id"
          :aria-current="activeSentenceId === sentence.sentence_id ? 'true' : undefined"
          @click="playTranscriptSentence(sentence)"
        >
          <span class="transcript-position"><span class="transcript-number">{{ String(index + 1).padStart(2, '0') }}</span><span class="transcript-time">{{ formatTime(sentence.start_ms) }}</span><Play :size="11" aria-hidden="true" /></span>
          <div class="transcript-content">
            <span class="transcript-text" lang="en">{{ sentence.text }}</span>
            <div v-if="showTranscriptTranslation" class="transcript-translation">
              <span v-if="sentenceTranslations[getSentenceKey(sentence.sentence_id)]">{{ sentenceTranslations[getSentenceKey(sentence.sentence_id)] }}</span>
              <span v-else class="transcript-translation-pending">获取译文中…</span>
            </div>
          </div>
        </button>
      </div>
    </section>

    <!-- 弹窗/抽屉: 听力技巧与考场指引 -->
    <transition name="fade">
      <div v-if="showTipsDrawer" class="tips-drawer-mask" @click="showTipsDrawer = false">
        <div class="tips-drawer-card" @click.stop>
          <div class="drawer-header">
            <h4>💡 {{ store.currentListeningUnit?.title }} 考场指南</h4>
            <button class="close-btn" @click="showTipsDrawer = false">×</button>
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
    <main class="listening-quiz-viewport">
      <div class="questions-flow">
        <div 
          v-for="q in store.currentListeningUnit?.questions" 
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
                v-if="store.listeningAnswers[q.number]"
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
                @click="store.toggleListeningAnswer(q.number)"
              >
                {{ store.listeningShowAnswer[q.number] ? '隐藏答案' : '核对答案' }}
              </button>
            </div>
          </div>

          <!-- ASR 录音问题提示 -->
          <div class="q-stem-hint">
            <span v-if="q.audio_stem" class="asr-stem">
              🎙️ <strong>录音提问</strong>：{{ q.audio_stem }}
            </span>
            <span v-else class="asr-empty">
              🎙️ 请听录音提问并选择最佳答案
            </span>
          </div>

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
            >
              <div class="opt-label">{{ optKey }}</div>
              <div class="opt-text">
                <InteractiveText :text="text as string" />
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
                （你选了: {{ store.listeningAnswers[q.number] }}）
              </span>
            </div>
            <p class="answer-explain">
              🎧 本题对应音频区间：{{ formatTime(q.audio_start_ms) }} - {{ formatTime(q.audio_end_ms) }}。点击题号旁的播放按钮可精听重播。
            </p>
          </div>
        </div>

        <!-- 篇章连贯推进条 -->
        <div class="unit-pagination-footer">
          <button 
            class="nav-unit-link-btn"
            :disabled="store.currentListeningUnitIndex === 0 && store.currentListeningSectionIndex === 0"
            @click="prevUnit"
          >
            ‹ 上一篇
          </button>
          <span class="current-unit-indicator">
            {{ store.currentListeningUnit?.title }}
          </span>
          <button 
            class="nav-unit-link-btn primary"
            @click="nextUnit"
          >
            下一篇 ›
          </button>
        </div>
      </div>
    </main>

    <!-- Tier 4: 底部固定操作槽与音频播放条 (Action Dock) -->
    <footer class="listening-action-dock">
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

      <!-- 播放控制行 -->
      <div class="dock-controls-row">
        <!-- 左侧：单元导航与时间显示 -->
        <div class="dock-left">
          <button class="nav-step-btn" @click="prevUnit" title="上一单元">
            <ChevronLeft :size="16" />
          </button>
          <button class="play-main-btn" @click="togglePlay" :title="store.audioPlaying ? '暂停' : '播放'">
            <component :is="store.audioPlaying ? Pause : Play" :size="18" />
          </button>
          <button class="nav-step-btn" @click="nextUnit" title="下一单元">
            <ChevronRight :size="16" />
          </button>

          <button class="skip-btn" @click="skipSeconds(-5)" title="快退 5 秒">
            <RotateCcw :size="14" /> 5s
          </button>
          <button class="skip-btn" @click="skipSeconds(5)" title="快进 5 秒">
            <RotateCw :size="14" /> 5s
          </button>

          <div class="time-display">
            <span class="time-current">{{ formatTime(store.audioCurrentTimeMs) }}</span>
            <span class="time-sep">/</span>
            <span class="time-total">{{ formatTime(store.audioDurationMs) }}</span>
          </div>
        </div>

        <!-- 中间：当前正在播放的题号/篇章动态提示 -->
        <div class="dock-center">
          <span class="now-playing-label">
            🎧 {{ store.currentListeningUnit?.title || 'Section A' }} · 第 {{ store.currentListeningQuestionNumber }} 题
          </span>
        </div>

        <!-- 右侧：循环、倍速与静音 -->
        <div class="dock-right">
          <button
            class="loop-toggle-btn"
            :class="{ active: loopUnit }"
            @click="loopUnit = !loopUnit"
            :title="loopUnit ? '已开启篇章循环精听' : '开启本篇循环精听'"
          >
            🔂 {{ loopUnit ? '单篇循环' : '单次' }}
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
  </div>
</template>

<style scoped>
.listening-workbench {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  background-color: var(--canvas-bg);
  overflow: hidden;
  position: relative;
  width: 100%;
}

.audio-error-banner {
  background: rgba(194, 94, 64, 0.12);
  color: var(--accent-terracotta);
  font-size: 12px;
  padding: 6px 12px;
  text-align: center;
  border-bottom: 1px solid rgba(194, 94, 64, 0.2);
}

/* ================= Tier 1: Slim Header ================= */
.listening-slim-header {
  height: 40px;
  background-color: var(--canvas-bg);
  border-bottom: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  flex-shrink: 0;
  gap: 8px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  flex: 1;
}
.header-left::-webkit-scrollbar { display: none; }

.section-pills, .unit-pills {
  display: flex;
  align-items: center;
  gap: 4px;
}

.sec-pill, .unit-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 6px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.15s ease;
}

.sec-pill:hover, .unit-pill:hover {
  color: var(--ink-primary);
  background: var(--surface-muted);
}

.sec-pill.active {
  background: var(--ink-primary);
  color: #fff;
  border-color: var(--ink-primary);
}

.unit-pill.active {
  background: rgba(90, 115, 89, 0.12);
  color: var(--accent-olive);
  border-color: rgba(90, 115, 89, 0.3);
}

.header-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.unit-progress-tag {
  font-size: 11px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  padding: 2px 7px;
  border-radius: 6px;
  font-weight: 500;
}

.listen-reset-btn {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  color: var(--accent-terracotta);
  cursor: pointer;
}

/* ================= Tier 2: Unit Questions Bar ================= */
.unit-questions-bar {
  height: 36px;
  background-color: var(--surface-subtle);
  border-bottom: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  flex-shrink: 0;
}

.bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}
.bar-left::-webkit-scrollbar { display: none; }

.bar-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-muted);
  white-space: nowrap;
}

.unit-q-pills {
  display: flex;
  align-items: center;
  gap: 6px;
}

.q-pill-btn {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.q-pill-btn.active {
  border-color: var(--accent-olive);
  background: rgba(90, 115, 89, 0.12);
  color: var(--accent-olive);
}

.q-pill-btn.answered {
  background: #f1f5f9;
}

.q-pill-btn.correct {
  color: #15803d;
  border-color: #86efac;
  background: #f0fdf4;
}

.q-pill-btn.wrong {
  color: #b91c1c;
  border-color: #fca5a5;
  background: #fef2f2;
}

.bar-right {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 6px;
}

.transcript-toggle-btn { display: inline-flex; align-items: center; gap: 5px; padding: 4px 7px; min-height: 28px; font-size: 11px; color: #78716c; background: #faf9f5; border: 1px solid rgba(0, 0, 0, .08); border-radius: 6px; white-space: nowrap; }
.transcript-toggle-btn.active { color: #5a7359; background: rgba(90, 115, 89, .08); border-color: rgba(90, 115, 89, .25); }
.transcript-toggle-btn:disabled { opacity: .45; cursor: default; }
.transcript-panel { display: flex; flex-direction: column; flex-shrink: 0; height: min(36dvh, 340px); min-height: 0; background: #faf9f5; border-bottom: 1px solid rgba(0, 0, 0, .08); }
.transcript-panel-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px 9px; flex-shrink: 0; border-bottom: 1px solid rgba(0, 0, 0, .05); }
.transcript-panel-header h3 { font-size: 13px; color: #2e2b27; font-weight: 600; }
.transcript-panel-header h3 span { margin-left: 6px; color: #78716c; font-size: 10px; font-weight: 400; }
.transcript-panel-header p { margin-top: 4px; color: #78716c; font-size: 10px; }
.transcript-header-actions { display: flex; align-items: center; gap: 8px; }
.transcript-translate-btn { display: inline-flex; align-items: center; gap: 4px; padding: 5px 9px; min-height: 28px; border-radius: 6px; border: 1px solid rgba(90, 115, 89, .25); font-size: 11px; color: #5a7359; background: rgba(90, 115, 89, .06); cursor: pointer; transition: all .15s ease; font-weight: 500; }
.transcript-translate-btn:hover { background: rgba(90, 115, 89, .12); }
.transcript-translate-btn.active { color: #fff; background: #5a7359; border-color: #5a7359; }
.transcript-follow-btn { padding: 6px 10px; min-height: 30px; border-radius: 6px; border: 1px solid rgba(90, 115, 89, .2); font-size: 11px; color: #5a7359; background: rgba(90, 115, 89, .06); }
.transcript-follow-status { font-size: 10px; color: #5a7359; white-space: nowrap; }
.transcript-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 6px 12px 12px; overflow-anchor: none; }
.transcript-sentence { display: flex; width: 100%; align-items: flex-start; gap: 12px; text-align: left; padding: 12px 10px; border-radius: 8px; border-left: 3px solid transparent; color: #2e2b27; }
.transcript-sentence + .transcript-sentence { margin-top: 3px; }
.transcript-sentence:hover { background: rgba(90, 115, 89, .04); }
.transcript-sentence.active { border-left-color: #5a7359; background: rgba(90, 115, 89, .09); }
.transcript-position { flex-shrink: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 34px; padding-top: 3px; color: #78716c; }
.transcript-number { font-size: 10px; }
.transcript-time { font-size: 10px; font-variant-numeric: tabular-nums; }
.transcript-position svg { color: #5a7359; opacity: .65; }
.transcript-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.transcript-text { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; font-family: var(--font-serif); font-size: 17px; line-height: 1.72; }
.transcript-sentence.active .transcript-text { color: #435941; }
.transcript-translation { font-size: 13.5px; line-height: 1.55; color: #5a7359; font-family: var(--font-sans, system-ui); opacity: .92; padding-top: 2px; }
.transcript-translation-pending { font-size: 12px; color: #a8a29e; font-style: italic; }
.transcript-sentence:focus-visible, .transcript-toggle-btn:focus-visible, .transcript-follow-btn:focus-visible, .transcript-list:focus-visible { outline: 2px solid #5a7359; outline-offset: 1px; }

.tips-toggle-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  color: var(--ink-muted);
  cursor: pointer;
}

.tips-toggle-btn.active {
  color: var(--accent-olive);
  border-color: var(--accent-olive);
}

/* 技巧弹窗遮罩与卡片 */
.tips-drawer-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.tips-drawer-card {
  width: 100%;
  max-width: 480px;
  background: var(--surface-card);
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.15);
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.drawer-header h4 {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.close-btn {
  font-size: 18px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
}

/* ================= Tier 3: Quiz Viewport ================= */
.listening-quiz-viewport {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 12px 74px 12px;
  box-sizing: border-box;
}

.questions-flow {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 600px;
  margin: 0 auto;
}

.asr-empty {
  font-size: 12px;
  color: var(--ink-muted);
  font-style: italic;
}

/* 篇章切换底栏 */
.unit-pagination-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 4px 10px 4px;
  margin-top: 4px;
}

.nav-unit-link-btn {
  font-size: 12px;
  font-weight: 600;
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-card);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.nav-unit-link-btn.primary {
  background: var(--ink-primary);
  color: #fff;
  border-color: var(--ink-primary);
}

.nav-unit-link-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.current-unit-indicator {
  font-size: 12px;
  color: var(--ink-muted);
  font-weight: 600;
}

.question-card {
  border: 1px solid var(--border-whisper);
  border-radius: 10px;
  padding: 14px;
  background: var(--surface-subtle);
  transition: all 0.2s ease;
}

.question-card.active-focus {
  border-color: var(--accent-olive);
  box-shadow: 0 0 0 1px var(--accent-olive);
  background: #ffffff;
}

.q-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.q-num-box {
  display: flex;
  align-items: center;
  gap: 8px;
}

.q-badge {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-primary);
}

.audio-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--accent-olive);
  background: rgba(90, 115, 89, 0.1);
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.audio-jump-btn:hover {
  background: rgba(90, 115, 89, 0.2);
}

.q-status-box {
  display: flex;
  align-items: center;
  gap: 6px;
}

.answer-status-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}
.answer-status-pill.correct {
  background: rgba(90, 115, 89, 0.15);
  color: var(--accent-olive);
}
.answer-status-pill.wrong {
  background: rgba(194, 94, 64, 0.15);
  color: var(--accent-terracotta);
}

.reveal-toggle-btn {
  font-size: 11px;
  color: var(--ink-muted);
  text-decoration: underline;
  cursor: pointer;
}

.q-stem-hint {
  font-size: 13px;
  color: var(--ink-secondary);
  line-height: 1.45;
  margin-bottom: 10px;
}

.asr-stem {
  color: #1d4ed8;
  background: #eff6ff;
  padding: 4px 8px;
  border-radius: 4px;
  display: inline-block;
  border-left: 3px solid #3b82f6;
  font-style: normal;
}

/* 选项组 */
.options-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.option-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-whisper);
  background: #ffffff;
  cursor: pointer;
  transition: all 0.15s ease;
}

.option-row:hover {
  border-color: rgba(0, 0, 0, 0.2);
}

.opt-label {
  font-size: 12px;
  font-weight: 700;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--ink-secondary);
  flex-shrink: 0;
}

.opt-text {
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-secondary);
  flex: 1;
  -webkit-user-select: text;
  user-select: text;
}

.option-row.selected {
  border-color: var(--ink-primary);
  background: rgba(0, 0, 0, 0.03);
}

.option-row.correct {
  border-color: var(--accent-olive);
  background: rgba(90, 115, 89, 0.08);
}
.option-row.correct .opt-label {
  background: var(--accent-olive);
  color: #fff;
}

.option-row.wrong {
  border-color: var(--accent-terracotta);
  background: rgba(194, 94, 64, 0.08);
}
.option-row.wrong .opt-label {
  background: var(--accent-terracotta);
  color: #fff;
}

.opt-mark {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}
.mark-icon.correct { color: var(--accent-olive); }
.mark-icon.wrong { color: var(--accent-terracotta); }

/* 官方答案解析 */
.official-answer-panel {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 6px;
  background: rgba(90, 115, 89, 0.08);
  border-left: 3px solid var(--accent-olive);
}

.answer-row {
  display: flex;
  align-items: center;
  font-size: 12px;
  margin-bottom: 4px;
}
.answer-row .label { font-weight: 600; color: var(--ink-primary); }
.value-answer {
  font-weight: 800;
  font-size: 13px;
  color: var(--accent-olive);
  margin-right: 6px;
}
.user-choice { font-size: 11px; color: var(--ink-muted); }
.answer-explain {
  font-size: 11px;
  color: var(--ink-secondary);
  line-height: 1.4;
}

.mobile-hide {
  display: none !important;
}

/* ================= Tier 4: Bottom Audio Dock ================= */
.listening-action-dock {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 66px;
  padding-bottom: 0;
  box-sizing: border-box;
  background: var(--surface-card);
  border-top: 1px solid var(--border-whisper);
  display: flex;
  flex-direction: column;
  z-index: 50;
  box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.06);
}

.dock-scrubber-row {
  height: 20px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  width: 100%;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  position: relative;
}

.scrub-track {
  width: 100%;
  height: 6px;
  background: var(--surface-muted);
  position: relative;
}

.scrub-fill {
  height: 100%;
  background: var(--accent-olive);
  transition: width 0.1s linear;
}

.scrub-handle {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--ink-primary);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.dock-scrubber-row:hover .scrub-handle,
.dock-scrubber-row.dragging .scrub-handle {
  opacity: 1;
}

.dock-scrubber-row.dragging .scrub-fill { transition: none; }

.dock-controls-row {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  gap: 12px;
}

.dock-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.play-main-btn {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--ink-primary);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.1s ease;
}
.play-main-btn:hover {
  transform: scale(1.05);
}

.nav-step-btn, .skip-btn {
  font-size: 11px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  border-radius: 6px;
  padding: 4px 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.nav-step-btn:hover, .skip-btn:hover {
  color: var(--ink-primary);
}

.time-display {
  font-size: 11px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  margin-left: 6px;
}
.time-current { color: var(--ink-primary); font-weight: 600; }
.time-sep { margin: 0 2px; }

.dock-center {
  flex: 1;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.now-playing-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.dock-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.loop-toggle-btn {
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  color: var(--ink-muted);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.2s ease;
}

.loop-toggle-btn.active {
  background: #eff6ff;
  border-color: #3b82f6;
  color: #1d4ed8;
  font-weight: 600;
}

/* 倍速气泡选择器 */
.speed-popover-container {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.speed-trigger-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  color: var(--ink-primary);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.speed-trigger-btn:hover,
.speed-trigger-btn.active {
  background: var(--ink-primary);
  color: #fff;
  border-color: var(--ink-primary);
}

.speed-caret {
  transition: transform 0.2s ease;
}

.speed-caret.open {
  transform: rotate(180deg);
}

.speed-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 110;
  background: transparent;
}

.speed-popover-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  background: var(--surface-card, #ffffff);
  border: 1px solid var(--border-whisper, #e5e7eb);
  border-radius: 10px;
  padding: 6px;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.18), 0 8px 10px -6px rgba(0, 0, 0, 0.1);
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 125px;
  z-index: 120;
}

.popover-header {
  font-size: 10px;
  font-weight: 600;
  color: var(--ink-muted);
  padding: 4px 8px 2px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.speed-option-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  border-radius: 6px;
  background: transparent;
  border: none;
  cursor: pointer;
  transition: all 0.12s ease;
  text-align: left;
}

.speed-option-item:hover {
  background: var(--surface-subtle);
}

.speed-option-item.active {
  background: var(--ink-primary);
  color: #ffffff;
}

.speed-option-item .speed-val {
  font-size: 12px;
  font-weight: 700;
}

.speed-option-item .speed-desc {
  font-size: 11px;
  color: var(--ink-muted);
}

.speed-option-item.active .speed-desc {
  color: rgba(255, 255, 255, 0.85);
}

.popover-fade-enter-active,
.popover-fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.popover-fade-enter-from,
.popover-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

.mute-btn {
  color: var(--ink-muted);
  padding: 4px;
  border-radius: 4px;
}
.mute-btn:hover { color: var(--ink-primary); }

/* ================= 响应式处理 ================= */
@media (max-width: 768px) {
  .dock-center {
    display: none;
  }
}

@media (max-width: 600px) {
  .dock-controls-row {
    padding: 0 10px;
    gap: 8px;
  }
  .dock-left {
    gap: 4px;
  }
  .dock-right {
    gap: 6px;
  }
  .time-display {
    font-size: 10px;
    margin-left: 2px;
  }
  .skip-btn {
    padding: 3px 5px;
    font-size: 10px;
  }
  .loop-toggle-btn {
    padding: 3px 6px;
    font-size: 10px;
  }
  .speed-trigger-btn {
    padding: 3px 6px;
    font-size: 10px;
  }
}
</style>
