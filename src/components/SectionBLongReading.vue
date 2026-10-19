<script setup lang="ts">
import { computed, ref, reactive, watch, onMounted, nextTick } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { getOrGenerateSectionBAnalysis, type LongReadingQuestionAnalysis } from '../services/aiSectionABAnalysis'
import { translateTextItems, preloadTranslations, getSyncTranslation } from '../services/aiTranslate'
import { splitIntoSentences } from '../services/sentences'
import InteractiveText from './InteractiveText.vue'
import SentenceFocusDock from './SentenceFocusDock.vue'

const store = usePaperStore()

const sectionB = computed(() => store.currentSectionB)
const visibleQuestions = computed(() => store.workspaceWrongChallenge ? sectionB.value?.questions.filter(q => q.id === store.workspaceWrongChallenge!.item.questionNumber) || [] : sectionB.value?.questions || [])
const analysisExpanded = ref(true)
const activeTab = ref<'passage' | 'questions'>(store.contextView ? 'passage' : store.focusedSectionBQuestion ? 'questions' : 'passage')
onMounted(async () => {
  await nextTick()
  if (store.focusedSectionBQuestion) document.getElementById(`matching-q-${store.focusedSectionBQuestion}`)?.scrollIntoView({ block: 'center' })
})

interface LongReadingSentence {
  sentenceId: string
  sentenceIndex: number
  text: string
}
const sentenceParagraphs = computed(() => (sectionB.value?.paragraphs || []).map(paragraph => ({
  ...paragraph,
  sentences: splitIntoSentences(paragraph.text).map((text, index) => ({
    sentenceId: `secB_${store.currentPaper?.paper_id}_p${paragraph.letter}_s${index + 1}`,
    sentenceIndex: index + 1,
    text
  }))
})))

// 各段落中文参考译文映射 (letter -> trans_zh)
const paragraphTranslations = reactive<Record<string, string>>({})
const isTranslatingAllParagraphs = ref<boolean>(false)

// 题干陈述句独立译文映射 (qId -> 译文)
const statementTranslations = reactive<Record<number, string>>({})
const isTranslatingStatements = ref<boolean>(false)

// 深度匹配解析映射 (qId -> analysis)
const questionsAnalysis = reactive<Record<number, LongReadingQuestionAnalysis>>({})
const isLoadingAnalysis = ref<boolean>(false)
const analysisError = ref<string>('')

// 监听试卷变化重置状态
watch(
  () => store.currentPaper?.paper_id,
  () => {
    Object.keys(paragraphTranslations).forEach(k => delete paragraphTranslations[k])
    Object.keys(statementTranslations).forEach(k => delete statementTranslations[Number(k)])
    Object.keys(questionsAnalysis).forEach(k => delete questionsAnalysis[Number(k)])
    analysisError.value = ''
    preloadSectionBParagraphs()
    preloadSectionBStatements()
    if (store.showTranslation) {
      loadParagraphTranslations()
      loadStatementsTranslations()
    }
    if (store.sectionBShowResult) {
      loadQuestionsAnalysis()
    }
  },
  { immediate: true }
)

// 离线注水的 translation_zh / statement_zh / evidence 优先；缺失时才回退在线翻译与 AI 解析
function preloadSectionBParagraphs() {
  if (!sectionB.value) return
  const items = sectionB.value.paragraphs.filter(p => !p.translation_zh?.trim()).map(p => ({
    id: `secB_para_${store.currentPaper?.paper_id}_${p.letter}`,
    text: p.text
  }))
  if (items.length === 0) {
    syncPopulateSectionBTranslations()
    return
  }
  preloadTranslations(items).then(() => {
    syncPopulateSectionBTranslations()
  })
}

function syncPopulateSectionBTranslations(): boolean {
  if (!sectionB.value) return false
  let allFound = true
  for (const p of sectionB.value.paragraphs) {
    const k = `secB_para_${store.currentPaper?.paper_id}_${p.letter}`
    const hit = p.translation_zh?.trim() || getSyncTranslation(k, p.text)
    if (hit) {
      paragraphTranslations[p.letter] = hit
    } else {
      allFound = false
    }
  }
  return allFound
}

function preloadSectionBStatements() {
  if (!sectionB.value) return
  const items = sectionB.value.questions.filter(q => !q.statement_zh?.trim()).map(q => ({
    id: `secB_q_${store.currentPaper?.paper_id}_${q.id}`,
    text: q.statement
  }))
  if (items.length === 0) {
    syncPopulateSectionBStatementTranslations()
    return
  }
  preloadTranslations(items).then(() => {
    syncPopulateSectionBStatementTranslations()
  })
}

function syncPopulateSectionBStatementTranslations(): boolean {
  if (!sectionB.value) return false
  let allFound = true
  for (const q of sectionB.value.questions) {
    const k = `secB_q_${store.currentPaper?.paper_id}_${q.id}`
    const hit = q.statement_zh?.trim() || getSyncTranslation(k, q.statement)
    if (hit) {
      statementTranslations[q.id] = hit
    } else {
      allFound = false
    }
  }
  return allFound
}

async function loadStatementsTranslations() {
  if (!sectionB.value || isTranslatingStatements.value) return
  const allHit = syncPopulateSectionBStatementTranslations()
  if (allHit) return

  isTranslatingStatements.value = true
  try {
    const items = sectionB.value.questions.map(q => ({
      key: `secB_q_${store.currentPaper?.paper_id}_${q.id}`,
      text: q.statement
    }))
    const res = await translateTextItems(
      items,
      `大学英语六级长篇阅读匹配题干陈述句（试卷：${store.currentPaper?.meta?.title || ''}）`
    )
    for (const q of sectionB.value.questions) {
      const k = `secB_q_${store.currentPaper?.paper_id}_${q.id}`
      if (res[k]) {
        statementTranslations[q.id] = res[k]
      }
    }
  } catch (err) {
    console.error('Failed to translate Section B statements:', err)
  } finally {
    isTranslatingStatements.value = false
  }
}

// 监听全文译文开关
watch(
  () => store.showTranslation,
  (show) => {
    if (show) {
      if (Object.keys(paragraphTranslations).length === 0) {
        loadParagraphTranslations()
      }
      if (Object.keys(statementTranslations).length === 0) {
        loadStatementsTranslations()
      }
    }
  }
)

// 监听核对答案状态，核对时自动拉取解析
watch(
  () => store.sectionBShowResult,
  (show) => {
    if (show && Object.keys(questionsAnalysis).length === 0) {
      loadQuestionsAnalysis()
    }
  }, { immediate: !!store.wrongReview }
)

async function loadParagraphTranslations() {
  if (!sectionB.value || isTranslatingAllParagraphs.value) return
  // 先尝试同步填充（如果已在内存中，0ms 直出，完全不进 loading）
  const allHit = syncPopulateSectionBTranslations()
  if (allHit) return

  isTranslatingAllParagraphs.value = true
  try {
    const items = sectionB.value.paragraphs.map(p => ({
      key: `secB_para_${store.currentPaper?.paper_id}_${p.letter}`,
      text: p.text
    }))
    const res = await translateTextItems(
      items,
      `大学英语六级长篇阅读段落（试卷：${store.currentPaper?.meta?.title || ''}）`
    )
    for (const p of sectionB.value.paragraphs) {
      const k = `secB_para_${store.currentPaper?.paper_id}_${p.letter}`
      if (res[k]) {
        paragraphTranslations[p.letter] = res[k]
      }
    }
  } catch (err) {
    console.error('Failed to translate Section B paragraphs:', err)
  } finally {
    isTranslatingAllParagraphs.value = false
  }
}

function staticQuestionsAnalysis(): Record<number, LongReadingQuestionAnalysis> | null {
  const questions = sectionB.value?.questions
  if (!questions?.length || !questions.every(q => q.evidence?.clue_sentence?.trim() && q.evidence.why_matched?.trim())) return null
  const result: Record<number, LongReadingQuestionAnalysis> = {}
  for (const q of questions) {
    result[q.id] = {
      question_id: q.id,
      target_paragraph: q.answer,
      statement_en: q.statement,
      statement_zh: q.statement_zh || '',
      clue_quote: q.evidence!.clue_sentence,
      clue_quote_zh: q.evidence!.clue_sentence_zh,
      paraphrase_logic: q.evidence!.why_matched
    }
  }
  return result
}

async function loadQuestionsAnalysis() {
  if (!sectionB.value || isLoadingAnalysis.value) return
  const offline = staticQuestionsAnalysis()
  if (offline) {
    Object.assign(questionsAnalysis, offline)
    analysisError.value = ''
    return
  }
  isLoadingAnalysis.value = true
  analysisError.value = ''
  try {
    const res = await getOrGenerateSectionBAnalysis({
      paperId: store.currentPaper?.paper_id || 'unknown',
      title: sectionB.value.title || 'Long Reading',
      paragraphs: sectionB.value.paragraphs,
      questions: sectionB.value.questions
    })
    Object.assign(questionsAnalysis, res)
  } catch (err: any) {
    analysisError.value = err?.message || '生成长篇匹配解析超时，点击重试'
  } finally {
    isLoadingAnalysis.value = false
  }
}

function scrollToParagraph(letter: string) {
  store.setHighlightParagraph(letter)
  activeTab.value = 'passage'
  // 延迟平滑滚动至对应段落卡片
  setTimeout(() => {
    const el = document.getElementById(`para-${letter}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, 50)
}

function onQuestionSelect(qId: number, letter: string) {
  if (store.sectionBShowResult) return
  store.selectSectionBAnswer(qId, letter)
}

function toggleAnalysis() {
  if (store.sectionBShowResult) analysisExpanded.value = !analysisExpanded.value
  else { store.sectionBShowResult = true; analysisExpanded.value = true }
  void store.persistSectionAB()
}

function isQuestionCorrect(qId: number): boolean {
  if (!sectionB.value) return false
  const q = sectionB.value.questions.find(item => item.id === qId)
  return q ? store.sectionBAnswers[qId] === q.answer : false
}

function getQuestionCorrectAnswer(qId: number): string {
  if (!sectionB.value) return ''
  const q = sectionB.value.questions.find(item => item.id === qId)
  return q ? q.answer : ''
}

// 单句精读状态；独立译文未命中时，抽屉使用段落译文即时兜底。
interface SectionBSentenceFocus extends LongReadingSentence {
  letter: string
}
const selectedSentenceFocus = ref<SectionBSentenceFocus | null>(null)
watch(() => store.isWrongChallengeAnswering, answering => {
  if (answering) { selectedSentenceFocus.value = null; activeTab.value = 'questions' }
})

watch(sentenceParagraphs, () => { selectedSentenceFocus.value = null })

const focusSentences=computed(()=>sentenceParagraphs.value.flatMap(p=>p.sentences.map(sentence=>({...sentence,letter:p.letter}))))
const focusIndex=computed(()=>focusSentences.value.findIndex(s=>s.sentenceId===selectedSentenceFocus.value?.sentenceId))
function stepSentence(delta:number){const next=focusSentences.value[focusIndex.value+delta];if(focusIndex.value<0 || !next)return;handleSentenceClick(next,next.letter);document.querySelector<HTMLElement>(`[data-sentence-id="${next.sentenceId}"]`)?.scrollIntoView({behavior:'smooth',block:'nearest'})}
function handleSentenceClick(sentence: LongReadingSentence, letter: string) {
  store.selectedSentenceId = sentence.sentenceId
  const selection = window.getSelection()?.toString().trim()
  if (selection && selection.length > 1) return
  selectedSentenceFocus.value = { ...sentence, letter }
}
</script>

<template>
  <div class="long-reading-workspace">
    <div v-if="!sectionB" class="empty-state">
      <div class="empty-icon">📖</div>
      <div class="empty-text">当前试卷暂无长篇阅读 (Section B) 数据</div>
    </div>

    <div v-else class="long-reading-content">
      <!-- 移动端分栏药丸切换 -->
      <div class="mobile-tabs-pill" :class="{ 'has-answers': store.sectionBAnsweredCount>0 && !store.isWrongChallengeAnswering }">
        <button 
          class="tab-btn" 
          :class="{ active: activeTab === 'passage' }"
          @click="activeTab = 'passage'"
        >
          📑 文章各段
        </button>
        <button 
          class="tab-btn" 
          :class="{ active: activeTab === 'questions' }"
          @click="activeTab = 'questions'"
        >
          🎯 匹配陈述句
        </button>
        <div class="tab-actions-right">
          <button 
            v-if="store.sectionBAnsweredCount > 0 && !store.isWrongChallengeAnswering"
            class="check-btn"
            :class="{ active: store.sectionBShowResult }"
            @click="toggleAnalysis"
          >
            {{ store.sectionBShowResult ? (analysisExpanded ? '收起解析' : '展开解析') : '核对与解析' }}
          </button>

        </div>
      </div>

      <!-- 1. 文章段落列表 (Passage Paragraphs) -->
      <div class="passage-view" :class="{ 'mobile-hidden': activeTab !== 'passage' }">
        <div v-if="sectionB.title" class="article-title-card">
          <h4>{{ sectionB.title }}</h4>
        </div>

        <div class="paragraphs-list">
          <div
            v-for="p in sentenceParagraphs"
            :id="`para-${p.letter}`"
            :key="p.letter"
            class="para-card"
            :class="{ highlighted: store.highlightParagraphLetter === p.letter }"
          >
            <div class="para-header" @click="store.setHighlightParagraph(p.letter)">
              <span class="para-badge">[{{ p.letter }}]</span>
              <span v-if="store.highlightParagraphLetter === p.letter" class="para-tag">当前定位段</span>
            </div>
            <p class="para-text">
              <span
                v-for="sentence in p.sentences"
                :key="sentence.sentenceId"
                :data-sentence-id="sentence.sentenceId"
                class="sentence-span"
                :class="{ 'is-selected': selectedSentenceFocus?.sentenceId === sentence.sentenceId }"
                @click.self="handleSentenceClick(sentence, p.letter)"
              >
                <InteractiveText
                  :text="sentence.text"
                  :context-sentence="sentence.text"
                  @sentence-click="handleSentenceClick(sentence, p.letter)"
                />
                {{ ' ' }}
              </span>
            </p>

            <!-- 每一段正文下方直接附上该段翻译（与仔细阅读一致） -->
            <div v-if="store.showTranslation" class="paragraph-translation">
              <template v-if="paragraphTranslations[p.letter]">
                <div class="para-trans-text selectable-text">{{ paragraphTranslations[p.letter] }}</div>
              </template>
              <template v-else-if="isTranslatingAllParagraphs">
                <div class="para-trans-loading">
                  <span class="loading-spin">⏳</span>
                  <span>段落译文生成中...</span>
                </div>
              </template>
              <template v-else>
                <div class="para-trans-empty" @click="loadParagraphTranslations">
                  点击获取该段译文
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. 匹配陈述句列表 (Questions 36~45) -->
      <div class="questions-view" :class="{ 'mobile-hidden': activeTab !== 'questions' }">
        <div class="questions-list">
          <div
            v-for="q in visibleQuestions"
            :key="q.id"
            class="question-item-card"
            :id="`matching-q-${q.id}`"
            @click="store.focusedSectionBQuestion = q.id"
            @focusin="store.focusedSectionBQuestion = q.id"
            :class="{
              correct: store.sectionBShowResult && isQuestionCorrect(q.id),
              wrong: store.sectionBShowResult && !!store.sectionBAnswers[q.id] && !isQuestionCorrect(q.id),
              missing: store.sectionBShowResult && !store.sectionBAnswers[q.id]
            }"
          >
            <div class="q-header">
              <span class="q-number">{{ q.id }}.</span>
              <div class="q-statement-box">
                <p class="q-statement">{{ q.statement }}</p>
                <!-- 题干中文翻译 -->
                <p v-if="store.showTranslation && (q.statement_zh || statementTranslations[q.id] || questionsAnalysis[q.id]?.statement_zh)" class="q-statement-zh selectable-text">
                  {{ q.statement_zh || statementTranslations[q.id] || questionsAnalysis[q.id]?.statement_zh }}
                </p>
                <p v-else-if="store.showTranslation && isTranslatingStatements" class="q-statement-loading">
                  <span class="loading-spin">⏳</span> 译文获取中...
                </p>
              </div>
            </div>

            <!-- 段落匹配选择药丸 -->
            <div class="q-selector-row">
              <span class="select-label">匹配段落:</span>
              <div class="letters-scroll">
                <button
                  v-for="p in sentenceParagraphs"
                  :key="p.letter"
                  class="letter-choice-btn"
                  :aria-disabled="store.sectionBShowResult"
                  :class="{
                    active: store.sectionBAnswers[q.id] === p.letter,
                    correct_ans: store.sectionBShowResult && q.answer === p.letter,
                    wrong_ans: store.sectionBShowResult && store.sectionBAnswers[q.id] === p.letter && q.answer !== p.letter
                  }"
                  @click="onQuestionSelect(q.id, p.letter)"
                >
                  {{ p.letter }}
                </button>
              </div>

              <!-- 快速查看该段按钮 -->
              <button 
                v-if="store.sectionBAnswers[q.id]"
                class="view-para-btn"
                @click="scrollToParagraph(store.sectionBAnswers[q.id])"
              >
                跳转 [{{ store.sectionBAnswers[q.id] }}] 段 →
              </button>
            </div>

            <!-- 核对答案反馈行 -->
            <div v-if="store.sectionBShowResult" class="q-result-row">
              <span v-if="isQuestionCorrect(q.id)" class="feedback correct">✓ 匹配正确</span>
              <span v-else class="feedback wrong">
                ✕ 正确段落为: <strong>[{{ getQuestionCorrectAnswer(q.id) }}]</strong>
                <button 
                  class="clue-jump-btn"
                  @click="scrollToParagraph(getQuestionCorrectAnswer(q.id))"
                >
                  定位原段
                </button>
              </span>
            </div>

            <!-- 深度题眼与同义改写解析卡片 -->
            <div v-if="store.sectionBShowResult && analysisExpanded" class="q-analysis-box">
              <div v-if="isLoadingAnalysis" class="analysis-loading">
                <span class="loading-spin">⏳</span>
                <span>正在分析题眼句与同义替换逻辑...</span>
              </div>
              <div v-else-if="questionsAnalysis[q.id]" class="analysis-details">
                <!-- 题眼原文与翻译 -->
                <div v-if="questionsAnalysis[q.id].clue_quote" class="clue-quote-box">
                  <div class="clue-quote-title">
                    <span>🔍 原文题眼句 (段落 [{{ questionsAnalysis[q.id].target_paragraph }}])</span>
                  </div>
                  <p class="clue-en selectable-text">"{{ questionsAnalysis[q.id].clue_quote }}"</p>
                  <p v-if="questionsAnalysis[q.id].clue_quote_zh" class="clue-zh selectable-text">
                    {{ questionsAnalysis[q.id].clue_quote_zh }}
                  </p>
                </div>

                <!-- 同义改写与核心逻辑 -->
                <div class="logic-box">
                  <span class="logic-label">💡 核心改写逻辑:</span>
                  <p class="logic-text selectable-text">{{ questionsAnalysis[q.id].paraphrase_logic }}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 点句精读抽屉 -->
    <SentenceFocusDock
      v-if="selectedSentenceFocus"
      :sentence-id="selectedSentenceFocus.sentenceId"
      :text="selectedSentenceFocus.text"
      :translation-zh="getSyncTranslation(selectedSentenceFocus.sentenceId, selectedSentenceFocus.text) || undefined"
      :fallback-translation-zh="paragraphTranslations[selectedSentenceFocus.letter]"
      :badge-text="'🎯 精读句子 ([' + selectedSentenceFocus.letter + ']_s' + selectedSentenceFocus.sentenceIndex + ')'"
      :can-prev="focusIndex>0" :can-next="focusIndex>=0 && focusIndex<focusSentences.length-1"
      @prev="stepSentence(-1)" @next="stepSentence(1)"
      @close="selectedSentenceFocus = null;store.selectedSentenceId=null"
    />
  </div>
</template>

<style scoped>
.long-reading-workspace {
  height: 100%;
  overflow-y: auto;
  padding: 8px 12px 14px 12px;
  background-color: var(--canvas-bg);
  box-sizing: border-box;
  -webkit-overflow-scrolling: touch;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80px 20px;
  text-align: center;
}

.empty-icon {
  font-size: 40px;
  margin-bottom: 12px;
}

.empty-text {
  font-size: 14px;
  color: var(--ink-muted);
}

.section-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.banner-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.banner-title .badge {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
}

.banner-title h3 {
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.banner-stats {
  display: flex;
  align-items: center;
  gap: 6px;
}

.stat-pill {
  font-size: 11px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  padding: 3px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
}

.action-pill-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.action-pill-btn.active {
  background: var(--surface-muted);
  color: var(--ink-primary);
  border-color: var(--ink-primary);
}

.check-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
  transition: all 0.15s ease;
}

.check-btn.active {
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
  border-color: var(--accent-terracotta, #c25e40);
}

.reset-btn {
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
}

.reset-btn:hover {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

/* 移动端/大屏分栏样式 */
.mobile-tabs-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  background: var(--surface-subtle);
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border-whisper);
}

.tab-actions-right {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.tab-btn {
  flex: 1;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  border: none;
  background: transparent;
  color: var(--ink-secondary);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tab-btn.active {
  background: var(--surface-card);
  color: var(--ink-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}

.long-reading-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

@media (min-width: 900px) {
  .mobile-tabs-pill {
    display: none;
  }
  .mobile-tabs-pill.has-answers {
    display: flex;
    grid-column: 1 / -1;
  }
  .mobile-tabs-pill .tab-btn { display: none; }
  .long-reading-content {
    display: grid;
    grid-template-columns: minmax(0, 58fr) minmax(0, 42fr);
    gap: 14px;
    align-items: start;
  }
  .mobile-hidden {
    display: block !important;
  }
}

@media (max-width: 899px) {
  .mobile-hidden {
    display: none !important;
  }
}

.article-title-card {
  background: var(--surface-card);
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  margin-bottom: 10px;
}

.article-title-card h4 {
  font-family: var(--font-serif);
  font-size: 15px;
  color: var(--ink-primary);
  margin: 0;
  text-align: center;
}

.paragraphs-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.para-card {
  background: var(--surface-card);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 14px;
  transition: all 0.2s ease;
  scroll-margin-top: 10px;
}

.para-card:hover {
  border-color: rgba(194, 94, 64, 0.3);
}

.para-card.highlighted {
  border-color: var(--accent-terracotta, #c25e40);
  background: rgba(194, 94, 64, 0.04);
  box-shadow: 0 0 0 2px rgba(194, 94, 64, 0.18);
}

.para-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.para-badge {
  font-weight: 700;
  font-size: 12px;
  color: var(--accent-terracotta, #c25e40);
  background: rgba(194, 94, 64, 0.08);
  padding: 2px 6px;
  border-radius: 4px;
}

.para-tag {
  font-size: 10px;
  font-weight: 600;
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
  padding: 1px 5px;
  border-radius: 3px;
}

.para-text {
  font-family: var(--font-serif);
  font-size: 14.5px;
  line-height: 1.75;
  color: var(--ink-primary);
  margin: 0;
}

.sentence-span {
  display: inline;
  border-radius: 3px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.sentence-span.is-selected {
  background-color: rgba(194, 94, 64, 0.12);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

/* 段落参考译文（完全对齐仔细阅读规范） */
.paragraph-translation {
  font-size: 14px;
  line-height: 1.65;
  color: var(--ink-muted);
  background-color: var(--surface-subtle);
  padding: 10px 12px;
  border-radius: 6px;
  border-left: 3px solid var(--border-whisper);
  margin-top: 10px;
}

.para-trans-text {
  color: var(--ink-secondary);
}

.para-trans-loading {
  font-size: 12px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

.para-trans-empty {
  font-size: 12px;
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
  text-decoration: underline;
}

/* 匹配题目列表 */
.questions-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.question-item-card {
  background: var(--surface-card);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 14px;
}

.question-item-card.correct {
  background: rgba(90, 115, 89, 0.08);
  border: 2px solid var(--accent-olive, #5a7359);
}

.question-item-card.wrong {
  background: rgba(194, 94, 64, 0.08);
  border: 2px solid var(--accent-terracotta, #c25e40);
}

.q-header {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}

.q-number {
  font-weight: 700;
  font-size: 14px;
  color: var(--ink-primary);
  flex-shrink: 0;
}

.q-statement-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.q-statement {
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-primary);
  margin: 0;
}

.q-statement-zh {
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ink-secondary);
  margin: 0;
  background: var(--surface-subtle);
  padding: 4px 6px;
  border-radius: 4px;
}

.q-statement-loading {
  font-size: 11px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
}

.q-selector-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.select-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-muted);
}

.letters-scroll {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.letter-choice-btn {
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-subtle);
  color: var(--ink-primary);
  cursor: pointer;
  transition: all 0.15s ease;
  padding: 0;
}

.letter-choice-btn:hover {
  border-color: var(--accent-terracotta, #c25e40);
}

.letter-choice-btn.active {
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
}

.letter-choice-btn.correct_ans {
  background: var(--accent-olive, #5a7359);
  color: var(--ink-inverse);
  border-color: var(--accent-olive, #5a7359);
}

.letter-choice-btn.wrong_ans { background: var(--accent-terracotta, #c25e40); color: var(--ink-inverse); border-color: var(--accent-terracotta, #c25e40); }
.letter-choice-btn[aria-disabled="true"] { cursor: default; }

.view-para-btn {
  font-size: 11px;
  padding: 3px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
  background: transparent;
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
}

.q-result-row {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border-whisper);
  font-size: 12px;
}

.feedback.correct {
  color: var(--accent-olive, #5a7359);
  font-weight: 600;
}

.feedback.wrong {
  color: var(--accent-terracotta, #c25e40);
}

.clue-jump-btn {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
  border: none;
  margin-left: 6px;
  cursor: pointer;
}

/* 逐题深度解析卡片 */
.q-analysis-box {
  margin-top: 10px;
  padding: 10px;
  background: var(--surface-subtle);
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
}

.analysis-loading {
  font-size: 11px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

.clue-quote-box {
  margin-bottom: 8px;
}

.clue-quote-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-secondary);
  margin-bottom: 3px;
}

.clue-en {
  font-family: var(--font-serif);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink-primary);
  margin: 0 0 2px 0;
  font-style: italic;
}

.clue-zh {
  font-size: 12px;
  color: var(--ink-secondary);
  margin: 0;
}

.logic-box {
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-secondary);
}

.logic-label {
  font-weight: 700;
  color: var(--ink-primary);
  display: block;
  margin-bottom: 2px;
}

.logic-text {
  margin: 0;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
