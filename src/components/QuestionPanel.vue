<script setup lang="ts">
import { ref, computed, reactive, watch, nextTick } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { translateTextItems } from '../services/aiTranslate'
import {
  getOrGenerateExplanation,
  askFollowUpQuestion,
  type AIQuestionExplanation,
  type QAHistoryItem
} from '../services/aiExplanation'
import type { Option } from '../types/paper'
import InteractiveText from './InteractiveText.vue'
import { customSelectionState } from '../services/customSelection'
import { useQuestionSwipe } from '../composables/useQuestionSwipe'
import { renderMarkdown } from '../utils/renderMarkdown'

const store = usePaperStore()
const questionSwipe = useQuestionSwipe({
  disabled: () => isDragging.value || sheetMode.value === 'peek' || !!store.wrongReview || !!store.workspaceWrongChallenge || store.globalLookupModal || customSelectionState.active,
  context: () => `${store.currentUnitIndex}:${store.currentQuestionIndex}`,
  next: nextQuestion,
  previous: prevQuestion
})

const currentQ = computed(() => store.currentQuestion)
const currentAnswer = computed(() => !store.isWrongChallengeAnswering && currentQ.value ? store.userAnswers[currentQ.value.question_id] : null)

// BottomSheet 高度状态: 'peek' (吸底70px), 'half' (半屏50vh), 'full' (全展开84vh)
type SheetMode = 'peek' | 'half' | 'full'
const sheetMode = ref<SheetMode>('half')
const customHeightVh = ref<number | null>(null)
const isDragging = ref(false)
let dragStartY = 0
let dragStartHeightVh = 50

// 题目与选项译文状态
const quizTranslations = reactive<Record<string, string>>({})
const translatingQuiz = ref(false)

// AI 深度逻辑解析状态
const aiExplanation = ref<AIQuestionExplanation | null>(null)
const loadingExplanation = ref(false)
const explanationError = ref('')

// AI 追问多轮问答状态（按 question_id 隔离）
const qaHistoryMap = reactive<Record<string, QAHistoryItem[]>>({})
const followUpInput = ref('')
const sendingFollowUp = ref(false)
const followUpError = ref('')

const currentQaHistory = computed(() => {
  if (!currentQ.value) return []
  if (!qaHistoryMap[currentQ.value.question_id]) {
    qaHistoryMap[currentQ.value.question_id] = []
  }
  return qaHistoryMap[currentQ.value.question_id]
})

// 选项正误判定与标准答案提取
function isOptionCorrect(opt: Option): boolean {
  if (!currentQ.value) return false
  const targetLabel = currentQ.value.answer_option_id ? currentQ.value.answer_option_id.split('_').pop() : ''
  const optLabel = opt.label || opt.option_id.split('_').pop() || ''
  return opt.option_id === currentQ.value.answer_option_id || (!!targetLabel && optLabel === targetLabel)
}

function getCorrectOptionLabel(): string {
  if (!currentQ.value) return ''
  const opt = currentQ.value.options.find(o => isOptionCorrect(o))
  if (opt) return opt.label
  return currentQ.value.answer_option_id ? (currentQ.value.answer_option_id.split('_').pop() || '') : ''
}

// 监听当前单元的所有题目，静默翻译当前文章下的题干与选项
watch(() => store.currentUnit, async (unit) => {
  if (!unit || !unit.questions || unit.questions.length === 0) return

  const itemsToTranslate: { key: string; text: string }[] = []
  for (const q of unit.questions) {
    if (q.stem && q.stem.trim().length > 0) {
      const stemKey = `q_${q.question_id}_stem`
      if (q.stem_translation_zh) {
        quizTranslations[stemKey] = q.stem_translation_zh
      } else if (!quizTranslations[stemKey]) {
        itemsToTranslate.push({ key: stemKey, text: q.stem })
      }
    }
    if (q.options) {
      for (const opt of q.options) {
        if (opt.text && opt.text.trim().length > 0) {
          const optKey = `q_${q.question_id}_opt_${opt.option_id}`
          if (opt.translation_zh) {
            quizTranslations[optKey] = opt.translation_zh
          } else if (!quizTranslations[optKey]) {
            itemsToTranslate.push({ key: optKey, text: opt.text })
          }
        }
      }
    }
  }

  if (itemsToTranslate.length === 0) return

  translatingQuiz.value = true
  try {
    const res = await translateTextItems(itemsToTranslate, `英语六级阅读理解试题题干与选项（篇章：${unit.title || '阅读理解'}）`)
    for (const [k, v] of Object.entries(res)) {
      if (v) quizTranslations[k] = v
    }
  } catch (err) {
    console.warn('Failed to translate quiz stems/options:', err)
  } finally {
    translatingQuiz.value = false
  }
}, { immediate: true })

// 选中选项答题
function onSelectOption(opt: Option) {
  if (store.wrongReview) {
    if (store.isWrongChallengeAnswering) store.selectWrongChallengeOption(opt.option_id)
    return
  }
  const selection = window.getSelection()?.toString().trim()
  if (selection && selection.length > 1) {
    return
  }
  if (!currentQ.value) return
  store.selectAnswer(currentQ.value, opt.option_id)
  store.highlightClueSentences = true // 答题完成后再呈现题眼核对
  // 如果在 peek 态点击答题，自动展开至 half
  if (sheetMode.value === 'peek') {
    setSheetMode('half')
  }
}

// 加载 AI 深度解析
async function loadExplanation() {
  if (!currentQ.value) return
  const q = currentQ.value
  const correctLabel = getCorrectOptionLabel() || 'A'
  // 静态解析（离线内容包）优先：0 延迟直出，不触发任何网络 API；题眼句 id 已随题目注入 clue_sentence_ids
  if (q.explanation && q.explanation.why_correct) {
    explanationError.value = ''
    aiExplanation.value = q.explanation
    loadingExplanation.value = false
    return
  }
  const unit = store.currentUnit
  const passageText = unit?.paragraphs.map((p, idx) => `[Paragraph ${idx + 1}]\n` + p.sentences.map(s => s.text).join(' ')).join('\n\n') || ''
  const allSentences = unit?.paragraphs.flatMap(p => p.sentences) || []

  loadingExplanation.value = true
  explanationError.value = ''
  try {
    const res = await getOrGenerateExplanation({
      questionId: q.question_id,
      questionNumber: q.number,
      stem: q.stem || '',
      options: q.options.map(o => ({ label: o.label, text: o.text })),
      correctLabel,
      passageText,
      sentences: allSentences
    })
    aiExplanation.value = res
    if (res.clue_sentence_id && !q.clue_sentence_ids.includes(res.clue_sentence_id)) {
      q.clue_sentence_ids.push(res.clue_sentence_id)
    }
  } catch (err: any) {
    explanationError.value = err?.message || 'AI 解析生成失败，请点击重试'
  } finally {
    loadingExplanation.value = false
  }
}

// 监听题目切换与答题状态：做过题后自动加载或恢复 AI 解析；清空作答或未作答时彻底隐藏题眼
watch([currentQ, currentAnswer], ([q, ans]) => {
  if (!q) {
    aiExplanation.value = null
    return
  }
  if (ans) {
    store.highlightClueSentences = true
    loadExplanation()
  } else {
    store.highlightClueSentences = false
    store.selectedSentenceId = null
    aiExplanation.value = null
  }
}, { immediate: true })

// 点击题眼跳转至上方文章对应段落/句子，并高亮闪烁
function jumpToClue() {
  const shrinkSheet = sheetMode.value === 'full' || (customHeightVh.value !== null && customHeightVh.value > 50)
  if (shrinkSheet) setSheetMode('half')
  store.highlightClueSentences = true
  const sentenceId = aiExplanation.value?.clue_sentence_id || currentQ.value?.clue_sentence_ids?.[0]
  const pNum = aiExplanation.value?.clue_paragraph
  if (sentenceId) {
    store.selectedSentenceId = sentenceId
  }
  nextTick(() => {
    const container = document.querySelector<HTMLElement>('.reading-pane')
    let el: HTMLElement | null = null
    if (sentenceId) {
      el = document.getElementById('sent-' + sentenceId)
    }
    if (!el && pNum) {
      const paras = container?.querySelectorAll('.paragraph-block')
      if (paras && paras[pNum - 1]) {
        el = paras[pNum - 1] as HTMLElement
      }
    }
    if (el) {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      if (container) {
        const bounds = container.getBoundingClientRect()
        const target = el.getBoundingClientRect()
        const sheetBounds = document.querySelector('.question-bottom-sheet')?.getBoundingClientRect()
        // Use the destination half-sheet geometry while its collapse animation is still running.
        const sheetTop = sheetBounds ? (shrinkSheet ? sheetBounds.bottom - window.innerHeight * 0.5 : sheetBounds.top) : bounds.bottom
        const visibleHeight = Math.max(0, Math.min(bounds.bottom, sheetTop) - bounds.top)
        const anchor = Math.min(Math.max(8, visibleHeight * 0.22), Math.max(8, visibleHeight - target.height - 12))
        // Even the final evidence sentence needs enough trailing space to reach the anchor.
        container.style.setProperty('--clue-scroll-tail', `${Math.max(0, container.clientHeight - anchor)}px`)
        container.scrollTo({ top: Math.max(0, container.scrollTop + target.top - bounds.top - anchor), behavior })
      } else {
        el.scrollIntoView({ behavior, block: 'nearest' })
      }
      el.classList.add('clue-highlight-pulse')
      setTimeout(() => {
        el?.classList.remove('clue-highlight-pulse')
      }, 2000)
    }
  })
}

// 切换抽屉高度模式
function setSheetMode(mode: SheetMode) {
  sheetMode.value = mode
  customHeightVh.value = null
}

function toggleSheet() {
  if (sheetMode.value === 'peek') {
    setSheetMode('half')
  } else if (sheetMode.value === 'half') {
    setSheetMode('peek')
  } else {
    setSheetMode('half')
  }
}

// 拖拽手势处理
function onDragStart(e: MouseEvent | TouchEvent) {
  isDragging.value = true
  dragStartY = 'touches' in e ? e.touches[0].clientY : e.clientY
  const curHeightPx = document.querySelector('.question-bottom-sheet')?.clientHeight || (window.innerHeight * 0.5)
  dragStartHeightVh = (curHeightPx / window.innerHeight) * 100

  const onDragMove = (moveEvt: MouseEvent | TouchEvent) => {
    if (!isDragging.value) return
    const currentY = 'touches' in moveEvt ? moveEvt.touches[0].clientY : moveEvt.clientY
    const deltaY = dragStartY - currentY // 向上拖为正，向下拖为负
    const deltaVh = (deltaY / window.innerHeight) * 100
    const nextVh = Math.min(Math.max(dragStartHeightVh + deltaVh, 10), 88)
    customHeightVh.value = Math.round(nextVh)
  }

  const onDragEnd = () => {
    isDragging.value = false
    window.removeEventListener('mousemove', onDragMove)
    window.removeEventListener('mouseup', onDragEnd)
    window.removeEventListener('touchmove', onDragMove)
    window.removeEventListener('touchend', onDragEnd)

    if (customHeightVh.value !== null) {
      if (customHeightVh.value < 25) {
        setSheetMode('peek')
      } else if (customHeightVh.value > 68) {
        setSheetMode('full')
      } else {
        setSheetMode('half')
      }
    }
  }

  window.addEventListener('mousemove', onDragMove)
  window.addEventListener('mouseup', onDragEnd)
  window.addEventListener('touchmove', onDragMove, { passive: false })
  window.addEventListener('touchend', onDragEnd)
}

// 快捷追问选项
const quickPrompts = computed(() => {
  if (!currentQ.value) return []
  const correctLabel = getCorrectOptionLabel()
  const wrongOptions = currentQ.value.options.filter(o => o.label !== correctLabel)
  const prompts: string[] = []
  if (wrongOptions.length > 0) {
    prompts.push(`为什么不能选 ${wrongOptions[0].label}？`)
  }
  prompts.push('帮我逐词逐句拆解题眼长难句')
  prompts.push('这道题的核心考点与易错陷阱是什么？')
  return prompts
})

// 发送追问
async function sendFollowUp(promptText?: string) {
  const text = (promptText || followUpInput.value).trim()
  if (!text || sendingFollowUp.value || !currentQ.value) return

  followUpInput.value = ''
  followUpError.value = ''

  const history = currentQaHistory.value
  history.push({ role: 'user', content: text, timestamp: Date.now() })
  sendingFollowUp.value = true

  try {
    const correctLabel = getCorrectOptionLabel() || 'A'
    const unit = store.currentUnit
    const passageText = unit?.paragraphs.map((p, idx) => `[Paragraph ${idx + 1}]\n` + p.sentences.map(s => s.text).join(' ')).join('\n\n') || ''

    const reply = await askFollowUpQuestion({
      questionNumber: currentQ.value.number,
      stem: currentQ.value.stem || '',
      options: currentQ.value.options.map(o => ({ label: o.label, text: o.text })),
      correctLabel,
      passageText,
      explanation: aiExplanation.value,
      history: history.slice(0, -1),
      questionText: text
    })

    history.push({ role: 'assistant', content: reply, timestamp: Date.now() })
  } catch (err: any) {
    followUpError.value = err?.message || '助教回答失败，请稍后重试'
  } finally {
    sendingFollowUp.value = false
  }
}

// 翻题与跨篇章联动
function nextQuestion() {
  if (!store.currentUnit) return
  if (store.currentQuestionIndex < store.currentUnit.questions.length - 1) {
    store.currentQuestionIndex++
  } else if (store.currentUnitIndex < (store.currentPaper?.units.length || 1) - 1) {
    // 若本篇答完，且有下一篇，提示切到 Passage 2
    store.currentUnitIndex++
    store.currentQuestionIndex = 0
  }
}

function prevQuestion() {
  if (store.currentQuestionIndex > 0) {
    store.currentQuestionIndex--
  } else if (store.currentUnitIndex > 0) {
    // 回到上一篇的最后一题
    store.currentUnitIndex--
    store.currentQuestionIndex = (store.currentUnit?.questions.length || 1) - 1
  }
}

// 监听当前做题题号变化，重置题眼高亮，避免切题时剧透下一题的答案
watch(
  () => [store.currentUnitIndex, store.currentQuestionIndex],
  () => {
    if (store.wrongReview) return
    store.highlightClueSentences = false
    store.selectedSentenceId = null
  }
)
const sheetStyle = computed(() => {
  if (customHeightVh.value !== null) {
    return { height: `${customHeightVh.value}vh` }
  }
  if (sheetMode.value === 'peek') {
    return { height: '64px' }
  }
  if (sheetMode.value === 'full') {
    return { height: '82vh' }
  }
  return { height: '50vh' } // 默认 half
})
</script>

<template>
  <div 
    class="question-bottom-sheet"
    :class="[
      `mode-${sheetMode}`,
      { 'is-dragging': isDragging }
    ]"
    :style="sheetStyle"
  >
    <!-- 顶部拖拽把手与标题栏 (轻点可展开/收起) -->
    <div 
      class="sheet-drag-bar"
      @mousedown="onDragStart"
      @touchstart="onDragStart"
      @click="toggleSheet"
    >
      <div class="drag-handle-pill"></div>
      
      <div class="sheet-summary-row" v-if="currentQ">
        <div class="summary-left">
          <span class="q-pill-badge">Q{{ currentQ.number }}</span>
          <span class="summary-stem-snippet">{{ currentQ.stem }}</span>
        </div>

        <div class="summary-right" @click.stop>
          <!-- 答题状态徽标 -->
          <span v-if="currentAnswer?.is_correct" class="status-pill correct">✓ 正确</span>
          <span v-else-if="currentAnswer" class="status-pill wrong">✕ 已选 [{{ currentAnswer.selected_option_id.split('_').pop() }}]</span>
          <span v-else class="status-pill uncompleted">未答</span>

          <!-- 模式切换快捷箭头 -->
          <button 
            type="button" 
            class="mode-toggle-btn"
            :title="sheetMode === 'peek' ? '展开做题' : (sheetMode === 'half' ? '全屏解析' : '收起至半屏')"
            @click="sheetMode === 'peek' ? setSheetMode('half') : (sheetMode === 'half' ? setSheetMode('full') : setSheetMode('half'))"
          >
            {{ sheetMode === 'peek' ? '▲ 展开' : (sheetMode === 'half' ? '⤢ 全屏' : '▼ 半屏') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 内部可滚动答题与解析容器 (在 peek 时隐藏) -->
    <div class="sheet-scroll-viewport" v-show="sheetMode !== 'peek'"
      @touchstart.passive="questionSwipe.start" @touchmove="questionSwipe.move"
      @touchend="questionSwipe.end" @touchcancel="questionSwipe.cancel"
      @click.capture="questionSwipe.captureClick">
      <div class="panel-content" v-if="currentQ">
        <!-- 题干区 -->
        <div class="stem-container">
          <div class="stem-text">
            <InteractiveText :text="currentQ.stem || ''" :context-sentence="currentQ.stem || ''" />
          </div>

          <!-- 题干译文 -->
          <div v-if="store.showTranslation" class="stem-translation-box selectable-text">
            <template v-if="currentQ.stem_translation_zh">
              {{ currentQ.stem_translation_zh }}
            </template>
            <template v-else-if="quizTranslations[`q_${currentQ.question_id}_stem`]">
              <span class="quiz-trans-badge">✨ 题干译文</span>
              {{ quizTranslations[`q_${currentQ.question_id}_stem`] }}
            </template>
            <template v-else-if="translatingQuiz">
              <span class="quiz-trans-loading">⏳ 正在获取题干译文...</span>
            </template>
          </div>
        </div>

        <!-- 四个选项 -->
        <div class="options-container">
          <div
            v-for="opt in currentQ.options"
            :key="opt.option_id"
            class="option-item"
            :class="{
              'is-selected': store.isWrongChallengeAnswering ? store.workspaceWrongChallenge?.selectedOptionId === opt.option_id : currentAnswer?.selected_option_id === opt.option_id,
              'is-correct': currentAnswer && isOptionCorrect(opt),
              'is-wrong': currentAnswer && currentAnswer.selected_option_id === opt.option_id && !currentAnswer.is_correct
            }"
            @click="onSelectOption(opt)"
            :role="store.workspaceWrongChallenge ? 'radio' : undefined"
            :tabindex="store.isWrongChallengeAnswering ? 0 : undefined"
            :aria-checked="store.workspaceWrongChallenge ? store.workspaceWrongChallenge.selectedOptionId === opt.option_id : undefined"
            @keydown.enter.prevent="onSelectOption(opt)"
            @keydown.space.prevent="onSelectOption(opt)"
          >
            <div class="option-label">{{ opt.label }}</div>
            <div class="option-body">
              <div class="option-text">
                <InteractiveText
                  :text="opt.text"
                  :context-sentence="currentQ.stem + ' ' + opt.text"
                  :enable-word-lookup="!store.isWrongChallengeAnswering"
                  @sentence-click="onSelectOption(opt)"
                />
              </div>

              <!-- 选项译文 -->
              <div v-if="store.showTranslation" class="option-translation">
                <template v-if="opt.translation_zh">
                  {{ opt.translation_zh }}
                </template>
                <template v-else-if="quizTranslations[`q_${currentQ.question_id}_opt_${opt.option_id}`]">
                  {{ quizTranslations[`q_${currentQ.question_id}_opt_${opt.option_id}`] }}
                </template>
                <template v-else-if="translatingQuiz">
                  <span class="quiz-trans-loading">⏳ 译文解析中...</span>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- 答题后深度解析与 AI 助教卡片 -->
        <div v-if="currentAnswer" class="analysis-card">
          <p v-if="store.wrongReview" class="official-review-explanation selectable-text">{{ currentQ.explanation_zh }}</p>
          <!-- 答题正误反馈与标准答案 -->
          <div class="analysis-header">
            <span class="result-badge" :class="currentAnswer.is_correct ? 'pass' : 'fail'">
              {{ currentAnswer.is_correct ? '回答正确 ✓' : '回答错误 ✗' }}
            </span>
            <span class="standard-answer">
              标准答案: <strong>[{{ getCorrectOptionLabel() }}]</strong>
            </span>
            <button class="jump-clue-pill-btn" @click="jumpToClue" title="自动滚动上方文章定位题眼">
              📍 定位题眼句子
            </button>
          </div>

          <!-- 1. 题眼定位段落卡片 -->
          <div class="clue-location-card" @click="jumpToClue" title="点击跳转至上方文章对应题眼位置">
            <div class="clue-header">
              <div class="clue-header-left">
                <span class="clue-tag">📌 题眼依据</span>
                <span class="clue-para-badge" v-if="aiExplanation?.clue_paragraph">
                  第 {{ aiExplanation.clue_paragraph }} 段
                </span>
              </div>
              <span class="jump-sub-hint">点击联动上方原文 ›</span>
            </div>
            <div class="clue-body" v-if="aiExplanation">
              <p class="clue-en">"{{ aiExplanation.clue_sentence }}"</p>
              <p class="clue-zh" v-if="aiExplanation.clue_sentence_zh">{{ aiExplanation.clue_sentence_zh }}</p>
            </div>
            <div class="clue-loading" v-else-if="loadingExplanation">
              <span class="spin">⏳</span> 正在定位文章题眼句子...
            </div>
            <div class="clue-body-fallback" v-else>
              <p class="clue-hint">点击可定位至该题在文章中的出题依据段落</p>
            </div>
          </div>

          <!-- 2. AI 深度逻辑解析（为什么对 + 干扰项为什么错） -->
          <div class="explanation-body">
            <div class="section-title-row">
              <h4 class="analysis-subtitle">✨ 深度逻辑解析</h4>
              <button
                v-if="explanationError"
                class="retry-exp-btn"
                @click="loadExplanation"
              >
                🔄 重新生成
              </button>
            </div>

            <!-- 加载中 -->
            <div v-if="loadingExplanation" class="exp-loading-box">
              <span class="spin-icon">🤖</span>
              <span class="loading-text">Gemini 正在剖析解题逻辑与干扰项设错特征...</span>
            </div>

            <!-- 报错 -->
            <div v-else-if="explanationError" class="exp-error-box">
              <span>⚠️ {{ explanationError }}</span>
              <button class="retry-inline-btn" @click="loadExplanation">点击重试</button>
            </div>

            <!-- 渲染解析 -->
            <div v-else-if="aiExplanation" class="exp-content-box">
              <!-- 为什么对 -->
              <div class="exp-block correct-block">
                <div class="block-title">
                  <span class="block-icon">✅</span>
                  <strong>为什么选 [{{ getCorrectOptionLabel() }}]（正确项分析）</strong>
                </div>
                <p class="block-text selectable-text">{{ aiExplanation.why_correct }}</p>
              </div>

              <!-- 干扰项为什么错 -->
              <div class="exp-block wrong-block" v-if="aiExplanation.why_wrong && Object.keys(aiExplanation.why_wrong).length > 0">
                <div class="block-title">
                  <span class="block-icon">❌</span>
                  <strong>干扰项逐项剖析（错因归纳）</strong>
                </div>
                <div class="distractor-list">
                  <div
                    v-for="(reason, optKey) in aiExplanation.why_wrong"
                    :key="optKey"
                    class="distractor-row"
                  >
                    <span class="opt-badge">选项 {{ optKey }}</span>
                    <span class="reason-text selectable-text">{{ reason }}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 兜底展示 -->
            <p v-else class="explanation-text selectable-text">{{ currentQ.explanation_zh }}</p>
          </div>

          <!-- 3. AI 专属助教追问与答疑 -->
          <div class="ai-qa-section">
            <div class="qa-header">
              <span class="qa-title">💬 AI 助教追问答疑</span>
              <span class="qa-sub">针对本题思路、词汇、长难句随时提问</span>
            </div>

            <!-- 快捷提问气泡 -->
            <div class="quick-prompts-row" v-if="!sendingFollowUp">
              <button
                v-for="(p, idx) in quickPrompts"
                :key="idx"
                class="quick-prompt-chip"
                @click="sendFollowUp(p)"
              >
                {{ p }}
              </button>
            </div>

            <!-- 追问对话历史 -->
            <div class="qa-messages-list" v-if="currentQaHistory.length > 0">
              <div
                v-for="(msg, idx) in currentQaHistory"
                :key="idx"
                class="qa-msg-row"
                :class="msg.role === 'user' ? 'is-user' : 'is-ai'"
              >
                <div class="msg-avatar">{{ msg.role === 'user' ? '🙋' : '🤖' }}</div>
                <div class="msg-bubble">
                  <div v-if="msg.role === 'assistant'" class="msg-text md-rendered selectable-text" v-html="renderMarkdown(msg.content)"></div>
                  <div v-else class="msg-text selectable-text">{{ msg.content }}</div>
                </div>
              </div>
            </div>

            <!-- AI 正在解答动效 -->
            <div v-if="sendingFollowUp" class="qa-thinking-row">
              <div class="msg-avatar">🤖</div>
              <div class="msg-bubble thinking-bubble">
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
                <span class="thinking-label">AI 助教正在研读并撰写解答...</span>
              </div>
            </div>

            <div v-if="followUpError" class="qa-error-row">
              <span>⚠️ {{ followUpError }}</span>
            </div>

            <!-- 追问输入框 -->
            <div class="qa-input-bar">
              <input
                v-model="followUpInput"
                class="qa-input"
                placeholder="对这道题还有疑问？输入追问..."
                :disabled="sendingFollowUp"
                @keyup.enter="sendFollowUp()"
              />
              <button
                class="qa-send-btn"
                :disabled="!followUpInput.trim() || sendingFollowUp"
                @click="sendFollowUp()"
              >
                发送
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部常驻主行动操作条 (Primary Action Bar) -->
    <div class="bottom-action-bar" v-if="currentQ && !store.workspaceWrongChallenge">
      <button 
        type="button" 
        class="nav-step-btn prev"
        :disabled="store.currentUnitIndex === 0 && store.currentQuestionIndex === 0"
        @click="prevQuestion"
      >
        ‹ 上一题
      </button>

      <div class="nav-center-info">
        <span class="progress-pill">
          P{{ store.currentUnitIndex + 1 }} · {{ store.currentQuestionIndex + 1 }}/{{ store.currentUnit?.questions.length }}
        </span>
        <button 
          v-if="currentAnswer" 
          class="locate-clue-link" 
          @click="jumpToClue"
          title="点击定位上方文章题眼"
        >
          📍 定位题眼
        </button>
      </div>

      <button 
        type="button" 
        class="nav-step-btn primary-action next"
        @click="nextQuestion"
      >
        <template v-if="store.currentQuestionIndex < (store.currentUnit?.questions.length || 1) - 1">
          下一题 ›
        </template>
        <template v-else-if="store.currentUnitIndex < (store.currentPaper?.units.length || 1) - 1">
          下一篇 (P2) ›
        </template>
        <template v-else>
          完成本篇 ✓
        </template>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* 底部抽屉主容器 */
.question-bottom-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 40;
  background-color: var(--surface-card);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  box-shadow: 0 -6px 28px rgba(0, 0, 0, 0.14);
  border-top: 1px solid var(--border-whisper);
  display: flex;
  flex-direction: column;
  transition: height 0.24s cubic-bezier(0.2, 0.9, 0.3, 1);
  overflow: hidden;
  max-width: 600px;
  margin: 0 auto;
}

.question-bottom-sheet.is-dragging {
  transition: none !important;
}

/* 顶部把手与概览摘要 */
.sheet-drag-bar {
  padding: 8px 14px 6px 14px;
  background: var(--surface-card);
  border-bottom: 1px solid var(--border-whisper);
  cursor: grab;
  user-select: none;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sheet-drag-bar:active {
  cursor: grabbing;
}

.drag-handle-pill {
  width: 38px;
  height: 4px;
  background-color: var(--control-track);
  border-radius: 2px;
  margin: 0 auto;
}

.sheet-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.summary-left {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
  flex: 1;
}

.q-pill-badge {
  font-size: 11px;
  font-weight: 700;
  background: var(--ink-primary);
  color: var(--ink-inverse);
  padding: 2px 7px;
  border-radius: 6px;
  flex-shrink: 0;
}

.summary-stem-snippet {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.summary-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.status-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}

.status-pill.correct {
  background: var(--accent-olive-bg);
  color: var(--status-success);
}

.status-pill.wrong {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}

.status-pill.uncompleted {
  background: var(--surface-muted);
  color: var(--ink-muted);
}

.mode-toggle-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 5px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.mode-toggle-btn:hover {
  background: var(--surface-muted);
}

/* 内部内容滚动区域 */
.sheet-scroll-viewport {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px 80px;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.panel-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.stem-container {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.stem-text {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--ink-primary);
}

.stem-translation-box {
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(90, 115, 89, 0.08);
  border-left: 3px solid var(--accent-olive);
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--accent-olive);
  font-family: var(--font-serif);
}

.quiz-trans-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-olive);
  margin-right: 6px;
}

.quiz-trans-loading {
  font-size: 12px;
  color: var(--ink-muted);
  font-style: italic;
}

/* 选项列表 */
.options-container {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.option-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-subtle);
  cursor: pointer;
  transition: all 0.15s ease;
}

.option-item:hover {
  border-color: var(--control-track);
  background: var(--surface-subtle);
}

.option-label {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-secondary);
  flex-shrink: 0;
  margin-top: 1px;
}

.option-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.option-text {
  font-size: 14px;
  line-height: 1.45;
  color: var(--ink-primary);
}

.option-translation {
  font-size: 12.5px;
  color: var(--ink-muted);
  line-height: 1.4;
  border-top: 1px dashed var(--border-whisper);
  padding-top: 3px;
  font-family: var(--font-serif);
}

/* 选项状态 */
.option-item.is-selected {
  border-color: var(--ink-primary);
  background: var(--surface-subtle);
}

.option-item.is-selected .option-label {
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
}

.option-item.is-correct {
  border-color: var(--accent-olive);
  background: rgba(90, 115, 89, 0.08);
}

.option-item.is-correct .option-label {
  background: var(--accent-olive);
  color: var(--ink-inverse);
  border-color: var(--accent-olive);
}

.option-item.is-wrong {
  border-color: var(--accent-terracotta);
  background: rgba(194, 94, 64, 0.08);
}

.option-item.is-wrong .option-label {
  background: var(--accent-terracotta);
  color: var(--ink-inverse);
  border-color: var(--accent-terracotta);
}

/* 答题后解析卡片 */
.analysis-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--surface-subtle);
  border-radius: 10px;
  padding: 12px;
  border: 1px solid var(--border-whisper);
}

.analysis-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.result-badge {
  font-size: 12px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
}

.result-badge.pass {
  background: var(--accent-olive-bg);
  color: var(--status-success);
}

.result-badge.fail {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}

.standard-answer {
  font-size: 13px;
  color: var(--ink-primary);
}

.jump-clue-pill-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 5px;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  color: var(--accent-terracotta);
  cursor: pointer;
}

.jump-clue-pill-btn:hover {
  background: var(--status-danger-bg);
}

/* 题眼卡片 */
.clue-location-card {
  background: var(--surface-card);
  border-radius: 8px;
  padding: 10px 12px;
  border: 1px solid rgba(194, 94, 64, 0.2);
  cursor: pointer;
  transition: all 0.15s ease;
}

.clue-location-card:hover {
  border-color: var(--accent-terracotta);
  background: var(--surface-warm);
}

.clue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.clue-tag {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-terracotta);
}

.clue-para-badge {
  font-size: 11px;
  background: rgba(194, 94, 64, 0.1);
  color: var(--accent-terracotta);
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 6px;
}

.jump-sub-hint {
  font-size: 11px;
  color: var(--accent-terracotta);
  font-weight: 500;
}

.clue-en {
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-primary);
  font-style: italic;
  font-family: var(--font-serif);
  margin: 0 0 4px 0;
}

.clue-zh {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-secondary);
  margin: 0;
}

.clue-loading,
.clue-hint {
  font-size: 12px;
  color: var(--ink-muted);
}

/* AI 逻辑解析 */
.explanation-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.analysis-subtitle {
  font-size: 13px;
  font-weight: 700;
  margin: 0;
  color: var(--ink-primary);
}

.retry-exp-btn {
  background: none;
  border: 1px solid var(--border-whisper);
  border-radius: 4px;
  font-size: 11px;
  padding: 2px 6px;
  cursor: pointer;
}

.exp-loading-box {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px;
  background: var(--surface-card);
  border-radius: 6px;
  font-size: 12px;
  color: var(--ink-muted);
}

.exp-error-box {
  font-size: 12px;
  color: var(--status-danger);
}

.exp-content-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.exp-block {
  background: var(--surface-card);
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
}

.block-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  margin-bottom: 4px;
}

.block-text {
  font-size: 13px;
  line-height: 1.55;
  color: var(--ink-secondary);
  margin: 0;
}

.distractor-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.distractor-row {
  display: flex;
  flex-direction: column;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--ink-secondary);
  padding: 4px 0;
}

.opt-badge {
  font-weight: 700;
  color: var(--ink-primary);
}

/* AI 追问 */
.ai-qa-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--border-whisper);
  padding-top: 10px;
}

.qa-header {
  display: flex;
  flex-direction: column;
}

.qa-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink-primary);
}

.qa-sub {
  font-size: 11px;
  color: var(--ink-muted);
}

.quick-prompts-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quick-prompt-chip {
  font-size: 11px;
  padding: 4px 8px;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  border-radius: 12px;
  color: var(--ink-secondary);
  cursor: pointer;
}

.quick-prompt-chip:hover {
  background: var(--surface-muted);
}

.qa-messages-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.qa-msg-row {
  display: flex;
  gap: 6px;
  align-items: flex-start;
}

.qa-msg-row.is-user {
  flex-direction: row-reverse;
}

.msg-bubble {
  max-width: 80%;
  min-width: 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.msg-text { font-size: 13px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.md-rendered :deep(p) { margin: 0 0 10px; }
.md-rendered :deep(strong) { color: var(--ink-primary); font-weight: 700; }
.md-rendered :deep(h4) { margin: 10px 0 6px; font-size: 13px; font-weight: 700; }
.md-rendered :deep(ul), .md-rendered :deep(ol) { margin: 8px 0 10px; padding-left: 20px; }
.md-rendered :deep(ul) { list-style-type: disc; }
.md-rendered :deep(ol) { list-style-type: decimal; }
.md-rendered :deep(li) { margin-bottom: 5px; }
.md-rendered :deep(.md-code) { background: var(--accent-amber-bg, #f4edda); border-radius: 4px; padding: 1px 4px; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; color: var(--ink-primary); }
.md-rendered :deep(.md-quote) { margin: 10px 0; padding: 8px 10px; border-left: 3px solid var(--accent-terracotta); background: var(--surface-subtle); color: var(--ink-secondary); border-radius: 0 6px 6px 0; }
.md-rendered :deep(.md-code-block) { margin: 10px 0; padding: 8px 10px; background: var(--surface-subtle); border-radius: 6px; white-space: pre-wrap; }
.md-rendered :deep(> :last-child) { margin-bottom: 0; }

.qa-msg-row.is-ai .msg-bubble {
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  color: var(--ink-primary);
}

.qa-msg-row.is-user .msg-bubble {
  background: var(--ink-primary);
  color: var(--ink-inverse);
}

.qa-input-bar {
  display: flex;
  gap: 6px;
}

.qa-input {
  flex: 1;
  height: 34px;
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
  padding: 0 10px;
  font-size: 12.5px;
  outline: none;
}

.qa-send-btn {
  height: 34px;
  padding: 0 12px;
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border: none;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

/* 底部常驻主行动栏 */
.bottom-action-bar {
  min-height: 58px;
  height: auto;
  background: var(--surface-card);
  border-top: 1px solid var(--border-whisper);
  padding: 8px 14px 14px;
  padding-bottom: max(14px, env(safe-area-inset-bottom, 14px));
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  user-select: none;
}

.nav-step-btn {
  min-height: 44px;
  font-size: 13.5px;
  font-weight: 600;
  padding: 8px 14px;
  border-radius: 8px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.nav-step-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.nav-step-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.nav-step-btn.primary-action {
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
  padding: 8px 16px;
}

.nav-step-btn.primary-action:hover {
  opacity: 0.92;
}

.nav-center-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.progress-pill {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-muted);
}

.locate-clue-link {
  font-size: 11px;
  color: var(--accent-terracotta);
  background: none;
  border: none;
  cursor: pointer;
  font-weight: 600;
}
</style>

<style scoped>
.official-review-explanation { padding: 10px; background: var(--surface-warm); font-size: 12px; line-height: 1.7; margin-bottom: 12px; }
</style>
