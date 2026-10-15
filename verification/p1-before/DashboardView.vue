<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { getVocabularyList, VOCABULARY_CHANGED_EVENT } from '../services/storage'

const store = usePaperStore()

const currentPaperTitle = computed(() => {
  return resumeListening.value ? store.currentListeningPaper?.meta.title : store.currentPaper?.meta.title
})

const vocabCount = ref<number | null>(null)
const vocabError = ref(false)
const practiceLoading = ref(store.sessionReady && !store.hasActiveAttempt)
const practiceError = ref(false)
const practiceReady = computed(() => store.sessionReady && !practiceLoading.value)
let loadVersion = 0
let disposed = false

async function refreshVocabulary() {
  const version = ++loadVersion
  try {
    const words = await getVocabularyList()
    if (!disposed && version === loadVersion) {
      vocabCount.value = words.length
      vocabError.value = false
    }
  } catch {
    if (!disposed && version === loadVersion) vocabError.value = true
  }
}

function handleVisibility() {
  if (document.visibilityState === 'visible') void refreshVocabulary()
}

async function refreshPracticeHistory() {
  if (!store.sessionReady || store.hasActiveAttempt) return
  practiceLoading.value = true
  practiceError.value = false
  try {
    await store.restorePracticeProgress()
  } catch {
    practiceError.value = true
  } finally {
    practiceLoading.value = false
  }
}

onMounted(() => {
  void refreshVocabulary()
  void refreshPracticeHistory()
  window.addEventListener('focus', refreshVocabulary)
  window.addEventListener(VOCABULARY_CHANGED_EVENT, refreshVocabulary)
  document.addEventListener('visibilitychange', handleVisibility)
})

onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('focus', refreshVocabulary)
  window.removeEventListener(VOCABULARY_CHANGED_EVENT, refreshVocabulary)
  document.removeEventListener('visibilitychange', handleVisibility)
})

const resumeListening = computed(() => !store.readingResumeSection && store.listeningAnsweredCount > 0)

function quickStartReading(mode: 'sectionA' | 'sectionB' | 'sectionC') {
  store.setReadingSectionMode(mode)
  store.pushNav('reading')
}

function resumePractice() {
  if (!practiceReady.value) return
  if (practiceError.value) {
    void refreshPracticeHistory()
    return
  }
  if (resumeListening.value) {
    store.pushNav('listening')
  } else {
    store.setReadingSectionMode(store.readingResumeSection || 'sectionC')
    store.pushNav('reading')
  }
}

const progressSummary = computed(() => {
  if (resumeListening.value) {
    return `听力：已答 ${store.listeningAnsweredCount}/${store.allListeningQuestions.length} 题`
  } else if (store.readingResumeSection === 'sectionA') {
    return `选词填空 A：已填 ${store.sectionAAnsweredCount}/${store.currentSectionA?.blanks.length || 0} 空`
  } else if (store.readingResumeSection === 'sectionB') {
    return `长篇匹配 B：已答 ${store.sectionBAnsweredCount}/${store.currentSectionB?.questions.length || 0} 题`
  } else {
    return `仔细阅读 C（两篇）：已答 ${store.answeredCount}/${store.allQuestions.length} 题 · 已答题正确率 ${Math.round((store.correctCount / store.answeredCount) * 100)}%`
  }
})
</script>

<template>
  <div class="dashboard-view">
    <!-- 顶部欢迎与备考目标卡片 -->
    <div class="welcome-header">
      <div class="welcome-top">
        <div class="user-greeting">
          <span class="greeting-badge">CET-6 备考冲刺</span>
          <h2 class="greeting-title">今日备考工作台</h2>
        </div>
        <div class="status-indicator">
          <span class="pulse-dot"></span>
          <span class="indicator-text">真题库已就绪 ({{ store.totalPapersCount }} 套)</span>
        </div>
      </div>

      <!-- 快速继续当前试卷横幅 -->
      <div class="continue-card" @click="resumePractice">
        <div class="continue-left">
          <span class="continue-tag">{{ !practiceReady ? '正在读取练习记录' : practiceError ? '练习记录读取失败' : store.hasActiveAttempt ? '当前练习试卷' : '开启首套真题冲刺' }}</span>
          <h3 class="continue-title">{{ currentPaperTitle || '正在加载真题' }}</h3>
          <div class="continue-meta">
            <span v-if="practiceError">请重试，已有练习记录会保留</span>
            <span v-else-if="practiceReady && store.hasActiveAttempt">{{ progressSummary }}</span>
            <span v-else-if="practiceReady">从仔细阅读开始，两篇共 {{ store.allQuestions.length }} 题，按自己的节奏练习</span>
            <span v-else>正在准备你的备考工作台</span>
          </div>
        </div>
        <button class="continue-action-btn" :disabled="!practiceReady">
          {{ !practiceReady ? '加载中' : practiceError ? '重试' : store.hasActiveAttempt ? '继续练习 ›' : '开始练习 ›' }}
        </button>
      </div>
    </div>

    <!-- 核心四大模块入口网格 (粉笔/猿辅导风格) -->
    <div class="modules-grid-section">
      <div class="section-title-bar">
        <h3 class="sec-title">备考专区</h3>
        <span class="sec-sub">按题型与能力专项突破</span>
      </div>

      <div class="modules-grid">
        <!-- 1. 阅读专区 (选词填空 A / 长篇匹配 B / 仔细阅读 C 并列) -->
        <div class="module-card primary-card">
          <div class="mod-icon-wrapper reading-theme">
            📖
          </div>
          <div class="mod-info">
            <div class="mod-title-row">
              <h4 class="mod-title">阅读 (Reading)</h4>
              <span class="mod-badge hot">高频核心</span>
            </div>
            <p class="mod-desc">涵盖全部三大阅读题型，原汁原味深度精读与即点即查</p>
            <div class="reading-subsections-row">
              <button class="section-pill-btn" @click="quickStartReading('sectionA')">
                <span class="pill-dot red"></span>
                选词填空 A
              </button>
              <button class="section-pill-btn" @click="quickStartReading('sectionB')">
                <span class="pill-dot blue"></span>
                长篇匹配 B
              </button>
              <button class="section-pill-btn" @click="quickStartReading('sectionC')">
                <span class="pill-dot green"></span>
                仔细阅读 C
              </button>
            </div>
          </div>
        </div>

        <!-- 2. 原版真题听力 -->
        <div class="module-card" @click="store.pushNav('listening')">
          <div class="mod-icon-wrapper listening-theme">
            🎧
          </div>
          <div class="mod-info">
            <div class="mod-title-row">
              <h4 class="mod-title">真题听力训练</h4>
              <span class="mod-badge">原声对齐</span>
            </div>
            <p class="mod-desc">精细分段循环精听、中英字幕同屏跟读、逐题答案定位</p>
          </div>
        </div>

        <!-- 3. 十年历年真题库 -->
        <div class="module-card" @click="store.pushNav('library')">
          <div class="mod-icon-wrapper library-theme">
            📚
          </div>
          <div class="mod-info">
            <div class="mod-title-row">
              <h4 class="mod-title">历年真题大厅</h4>
              <span class="mod-badge count">{{ store.totalPapersCount }} 套</span>
            </div>
            <p class="mod-desc">收录 2016-2026 年近十年官方真题卷，支持按年份考期检索</p>
          </div>
        </div>

        <!-- 4. 专属生词本 -->
        <div class="module-card" @click="store.pushNav('vocabulary')">
          <div class="mod-icon-wrapper vocab-theme">
            📝
          </div>
          <div class="mod-info">
            <div class="mod-title-row">
              <h4 class="mod-title">核心词汇与生词本</h4>
              <span class="mod-badge">{{ vocabError ? '生词读取失败' : vocabCount === null ? '读取中' : `${vocabCount} 词已存` }}</span>
            </div>
            <p class="mod-desc">阅读/听力即点即查收录的生词，艾宾浩斯复习与真题例句</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dashboard-view {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  background-color: var(--canvas-bg);
  padding: 16px 14px 40px 14px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* 顶部欢迎区 */
.welcome-header {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.welcome-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.user-greeting {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.greeting-badge {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-terracotta);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.greeting-title {
  font-size: 20px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
  font-family: var(--font-sans);
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--surface-card);
  padding: 4px 10px;
  border-radius: 20px;
  border: 1px solid var(--border-whisper);
}

.pulse-dot {
  width: 6px;
  height: 6px;
  background: #10b981;
  border-radius: 50%;
  box-shadow: 0 0 6px #10b981;
}

.indicator-text {
  font-size: 11px;
  color: var(--ink-muted);
  font-weight: 500;
}

/* 继续做题大卡片 */
.continue-card {
  background: linear-gradient(135deg, #24292f 0%, #1a1e22 100%);
  border-radius: 14px;
  padding: 16px 16px;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.continue-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
}

.continue-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: hidden;
}

.continue-tag {
  font-size: 10px;
  font-weight: 600;
  color: #94a3b8;
  letter-spacing: 0.5px;
  text-transform: uppercase;
}

.continue-title {
  font-size: 15px;
  font-weight: 600;
  color: #ffffff;
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-meta {
  font-size: 11.5px;
  color: #cbd5e1;
  display: flex;
  align-items: center;
  gap: 6px;
}

.split-dot {
  opacity: 0.6;
}

.continue-action-btn {
  background: #ffffff;
  color: #0f172a;
  border: none;
  font-size: 12px;
  font-weight: 700;
  padding: 8px 14px;
  border-radius: 8px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease;
}

.continue-action-btn:hover {
  background: #f1f5f9;
}

/* 模块网格区 */
.modules-grid-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.sec-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.sec-sub {
  font-size: 11.5px;
  color: var(--ink-muted);
}

.modules-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.module-card {
  background: var(--surface-card);
  border-radius: 12px;
  border: 1px solid var(--border-whisper);
  padding: 14px 14px;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.02);
}

.module-card:hover {
  border-color: #cbd5e1;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
}

.mod-icon-wrapper {
  width: 42px;
  height: 42px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
}

.reading-theme {
  background: rgba(194, 94, 64, 0.1);
}

.listening-theme {
  background: rgba(14, 165, 233, 0.1);
}

.library-theme {
  background: rgba(168, 85, 247, 0.1);
}

.vocab-theme {
  background: rgba(16, 185, 129, 0.1);
}

.mod-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mod-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mod-title {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.mod-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--ink-muted);
}

.mod-badge.hot {
  background: #fef2f2;
  color: #dc2626;
}

.mod-badge.count {
  background: #f3e8ff;
  color: #7e22ce;
}

.mod-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-muted);
  margin: 0;
}

.reading-subsections-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  flex-wrap: wrap;
}

.section-pill-btn {
  flex: 1;
  min-width: 82px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-primary);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  padding: 6px 6px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.section-pill-btn:hover {
  background: #f1f5f9;
  border-color: var(--border-subtle);
  transform: translateY(-1px);
}

.section-pill-btn:active {
  transform: translateY(0);
}

.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.pill-dot.red { background: #ef4444; }
.pill-dot.blue { background: #3b82f6; }
.pill-dot.green { background: #10b981; }

.mod-action-links {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.sub-link-btn {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  padding: 3px 8px;
  border-radius: 5px;
  cursor: pointer;
  transition: all 0.12s ease;
}

.sub-link-btn:hover {
  background: #f1f5f9;
  color: var(--ink-primary);
}
</style>
