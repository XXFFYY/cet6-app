<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import libraryData from '../assets/library_manifest.json'

const store = usePaperStore()
const readingOnlyPapersCount = computed(() => store.totalPapersCount - store.audioPapersCount)

function hasAB(paperId: string): boolean {
  const item = libraryData.find((p: any) => p.paper_id === paperId)
  return !!item?.has_section_ab
}

const savedLibrary = store.activeNavMeta.library
const searchQuery = ref(savedLibrary?.searchQuery || '')
const selectedYear = ref(savedLibrary?.selectedYear || 'all')
const audioOnly = ref(savedLibrary?.audioOnly || false)
const targetMode = ref<'listening' | 'reading' | null>(savedLibrary?.targetMode || null)
const isScoped = ref(savedLibrary?.isScoped || false)
const libraryElement = ref<HTMLElement | null>(null)
let scrollRestoration: ResizeObserver | null = null

onMounted(() => {
  const element = libraryElement.value
  const target = savedLibrary?.scrollTop || 0
  if (!element || !target) return
  // 返回时底栏展开会改变可滚动高度；等空间恢复后再完成列表底部的位置还原。
  const restore = () => {
    element.scrollTop = target
    if (Math.abs(element.scrollTop - target) < 1) scrollRestoration?.disconnect()
  }
  scrollRestoration = new ResizeObserver(restore)
  scrollRestoration.observe(element)
  restore()
})

onBeforeUnmount(() => scrollRestoration?.disconnect())

function rememberLibrary() {
  if (store.activeNav !== 'library') return
  store.activeNavMeta = { library: {
    searchQuery: searchQuery.value,
    selectedYear: selectedYear.value,
    audioOnly: audioOnly.value,
    scrollTop: libraryElement.value?.scrollTop || 0,
    targetMode: targetMode.value,
    isScoped: isScoped.value
  } }
}

watch([searchQuery, selectedYear, audioOnly], rememberLibrary, { flush: 'sync' })

watch(() => store.activeNavMeta.library, (newMeta) => {
  if (!newMeta) return
  searchQuery.value = newMeta.searchQuery || ''
  selectedYear.value = newMeta.selectedYear || 'all'
  audioOnly.value = newMeta.audioOnly || false
  targetMode.value = newMeta.targetMode || null
  isScoped.value = newMeta.isScoped || false
}, { deep: true })

const years = computed(() => {
  const set = new Set<string>()
  libraryData.forEach((item: any) => {
    if (item.exam_session) {
      set.add(item.exam_session.split('-')[0])
    }
  })
  return Array.from(set).sort().reverse()
})

const filteredPapers = computed(() => {
  return libraryData.filter((item: any) => {
    if (audioOnly.value && !item.has_audio) {
      return false
    }
    if (selectedYear.value !== 'all') {
      if (!item.exam_session.startsWith(selectedYear.value)) return false
    }
    if (searchQuery.value.trim()) {
      const q = searchQuery.value.trim().toLowerCase()
      return item.title.toLowerCase().includes(q) || item.exam_session.includes(q)
    }
    return true
  })
})

async function selectPaper(paper: any) {
  rememberLibrary()
  if (targetMode.value === 'listening') {
    if (paper.has_audio) {
      await store.startListening(false, 0, 0, paper.paper_id)
      return
    }
    await store.startReading(store.readingSectionMode, false, paper.paper_id)
    return
  }
  await store.startReading(store.readingSectionMode, false, paper.paper_id)
}

async function selectListeningPaper(paper: any, e: Event) {
  e.stopPropagation()
  rememberLibrary()
  await store.startListening(false, 0, 0, paper.paper_id)
}

async function selectReadingPaper(paper: any, e: Event) {
  e.stopPropagation()
  rememberLibrary()
  await store.startReading(store.readingSectionMode, false, paper.paper_id)
}
</script>

<template>
  <div ref="libraryElement" class="library-view" @scroll="rememberLibrary">
    <div class="library-header">
      <div class="header-banner">
        <h2>近十年真题题库</h2>
        <span class="total-badge">共收录 {{ store.totalPapersCount }} 套真题</span>
      </div>
      <p class="header-desc">覆盖 2016—2026 年历次考期，含官方原声听力（{{ store.audioPapersCount }}套）与纯阅读真题卷（{{ readingOnlyPapersCount }}套）。全部试卷提供阅读 A/B/C；纯阅读卷在本库仅提供阅读。</p>

      <div v-if="targetMode === 'listening'" class="mode-context-banner">
        <span>🎧 正在为听力专区挑选试卷：点击真题卡片将直接进入听力训练</span>
      </div>

      <div class="search-bar">
        <input 
          v-model="searchQuery" 
          type="text" 
          placeholder="搜索年份、考期或卷次 (如 2023.12)..." 
          class="search-input"
        />
      </div>

      <div class="year-pills">
        <button
          class="year-pill audio-filter-pill"
          :class="{ active: audioOnly }"
          @click="audioOnly = !audioOnly"
        >
          🎧 含官方原声听力（{{ store.audioPapersCount }}套）
        </button>
        <button
          class="year-pill"
          :class="{ active: selectedYear === 'all' }"
          @click="selectedYear = 'all'"
        >
          全部
        </button>
        <button 
          v-for="year in years" 
          :key="year"
          class="year-pill"
          :class="{ active: selectedYear === year }"
          @click="selectedYear = year"
        >
          {{ year }}
        </button>
      </div>
    </div>

    <p class="header-desc">当前筛选 {{ filteredPapers.length }} 套</p>
    <div class="papers-list">
      <div 
        v-for="paper in filteredPapers" 
        :key="paper.paper_id"
        class="paper-card"
        @click="selectPaper(paper)"
      >
        <div class="card-main">
          <div class="card-title-row">
            <span class="session-tag">{{ paper.exam_session }}</span>
            <span class="set-tag">第 {{ paper.set_num }} 套</span>
            <span v-if="paper.paper_id === 'cet6_2023-12_01'" class="featured-tag">精读精析</span>
          </div>
          <h3 class="paper-title">{{ paper.title }}</h3>
        </div>

        <div class="card-footer">
          <div class="meta-badges">
            <span class="badge" :class="{ ok: paper.has_pdf }">
              {{ paper.has_pdf ? '📄 试卷' : '待载' }}
            </span>
            <span class="badge" :class="{ ok: paper.has_audio }">
              {{ paper.has_audio ? '🎧 含官方原声听力' : '📖 纯阅读真题卷（本库仅提供阅读）' }}
            </span>
            <span class="badge ok">
              📖 仔细阅读 {{ paper.total_questions }}题
            </span>
            <span v-if="hasAB(paper.paper_id)" class="badge ab-badge">
              📑 选词+长篇 (20题)
            </span>
          </div>
          <div class="action-buttons-group">
            <button 
              v-if="paper.has_audio"
              class="open-btn listening-btn"
              :class="{ 'primary-target-btn': targetMode === 'listening' }"
              @click="selectListeningPaper(paper, $event)"
            >
              🎧 听力 →
            </button>
            <button
              class="open-btn reading-btn"
              :class="{ 'primary-target-btn': targetMode === 'reading' }"
              @click="selectReadingPaper(paper, $event)"
            >
              📖 精读 →
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.library-view {
  height: 100%;
  overflow-y: auto;
  padding: 16px 14px 80px 14px;
  background-color: var(--canvas-bg);
  -webkit-overflow-scrolling: touch;
}

.library-header {
  margin-bottom: 16px;
}

.header-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.header-banner h2 {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  color: var(--ink-primary);
}

.total-badge {
  font-size: 11px;
  background: var(--surface-card);
  color: var(--ink-secondary);
  border: 1px solid var(--border-whisper);
  padding: 2px 8px;
  border-radius: 12px;
}

.header-desc {
  font-size: 12px;
  color: var(--ink-muted);
  margin-bottom: 12px;
}

.search-bar {
  margin-bottom: 10px;
}

.search-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  font-size: 13px;
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-card);
  color: var(--ink-primary);
  outline: none;
}

.search-input:focus {
  border-color: var(--ink-primary);
}

.year-pills {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.year-pill {
  flex-shrink: 0;
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 14px;
  background: var(--surface-card);
  color: var(--ink-secondary);
  border: 1px solid var(--border-whisper);
  cursor: pointer;
}

.year-pill.active {
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
}

.audio-filter-pill.active {
  background: var(--accent-blue);
  border-color: var(--accent-blue);
  color: var(--ink-inverse);
}

.papers-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.paper-card {
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  border-radius: 8px;
  padding: 12px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
  cursor: pointer;
  transition: transform 0.1s ease;
}

.paper-card:active {
  transform: scale(0.99);
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.session-tag {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-terracotta);
  background: rgba(194, 94, 64, 0.1);
  padding: 1px 6px;
  border-radius: 4px;
}

.set-tag {
  font-size: 11px;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  padding: 1px 6px;
  border-radius: 4px;
}

.featured-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-inverse);
  background: var(--accent-olive);
  padding: 1px 6px;
  border-radius: 4px;
}

.paper-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
  line-height: 1.4;
  margin-bottom: 10px;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--border-whisper);
  padding-top: 8px;
}

.meta-badges {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.badge {
  font-size: 10px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  padding: 2px 5px;
  border-radius: 3px;
}

.badge.ok {
  color: var(--ink-primary);
  background: var(--surface-muted);
}

.badge.ab-badge {
  background: rgba(194, 94, 64, 0.1);
  color: var(--accent-terracotta);
}

.action-buttons-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.open-btn {
  font-size: 12px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.open-btn.reading-btn {
  color: var(--accent-blue);
  background: rgba(0, 117, 222, 0.06);
}
.open-btn.reading-btn:hover {
  background: rgba(0, 117, 222, 0.12);
}

.open-btn.listening-btn {
  color: var(--accent-olive);
  background: rgba(90, 115, 89, 0.1);
}
.open-btn.listening-btn:hover {
  background: rgba(90, 115, 89, 0.18);
}

.mode-context-banner {
  background: rgba(90, 115, 89, 0.12);
  border: 1px solid rgba(90, 115, 89, 0.25);
  color: var(--accent-olive);
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  margin-top: 10px;
  display: flex;
  align-items: center;
}

.open-btn.primary-target-btn {
  font-weight: 700;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
.open-btn.listening-btn.primary-target-btn {
  background: rgba(90, 115, 89, 0.24);
  border: 1px solid rgba(90, 115, 89, 0.4);
}
.open-btn.reading-btn.primary-target-btn {
  background: rgba(0, 117, 222, 0.18);
  border: 1px solid rgba(0, 117, 222, 0.35);
}
</style>
