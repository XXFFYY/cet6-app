<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, BookOpen, Download, FileJson, Leaf, Trash2, Volume2 } from 'lucide-vue-next'
import { isSingleWord, playWordAudio } from '../services/speech'
import { usePaperStore } from '../stores/paperStore'
import { clearAllVocabulary, getVocabularyList, removeWordFromNotebook, type WordEntry } from '../services/storage'
import { formatReviewTime, isWordDue, stageLabel, STAGE_INTERVALS_DAYS, summarizeVocabulary } from '../services/ebbinghaus'
import VocabularyReviewModal from './VocabularyReviewModal.vue'

const store = usePaperStore()
const words = ref<WordEntry[]>([])
const searchQuery = ref('')
const selectedTag = ref<'all' | 'due' | 'learning' | 'mastered'>('all')
const loading = ref(true)
const error = ref('')
const now = ref(Date.now())
const batchSize = ref(15)
const reviewWords = ref<WordEntry[] | null>(null)
const isEarlyReview = ref(false)
const mutating = ref(false)
let refreshTimer: ReturnType<typeof setInterval> | undefined
let loadVersion = 0
let disposed = false

const stats = computed(() => summarizeVocabulary(words.value, now.value))
const dueWords = computed(() => words.value.filter(item => isWordDue(item, now.value))
  .sort((a, b) => (a.next_review_at || 0) - (b.next_review_at || 0) || a.added_at - b.added_at))
const stageNames = ['新词', '1 天', '2 天', '4 天', '7 天', '15 天', '已掌握']
const tags = computed(() => [
  { key: 'all' as const, label: '全部', count: stats.value.total },
  { key: 'due' as const, label: '待复习', count: stats.value.due },
  { key: 'learning' as const, label: '学习中', count: stats.value.learning },
  { key: 'mastered' as const, label: '已掌握', count: stats.value.mastered }
])

async function loadWords() {
  const version = ++loadVersion
  try {
    const entries = await getVocabularyList()
    if (version !== loadVersion || disposed) return
    words.value = entries
    now.value = Date.now()
    error.value = ''
  } catch {
    if (version === loadVersion && !disposed) error.value = '生词本读取失败，请重试。已有的本地记录会保留。'
  } finally {
    if (version === loadVersion && !disposed) loading.value = false
  }
}

function refresh() {
  now.value = Date.now()
  if (!reviewWords.value && !mutating.value) void loadWords()
}

function handleVisibility() {
  if (document.visibilityState === 'visible') refresh()
}

onMounted(() => {
  try {
    const saved = Number(localStorage.getItem('cet6-vocabulary-batch-size'))
    if ([5, 10, 15, 20, 30].includes(saved)) batchSize.value = saved
  } catch { /* Preferences are optional when browser storage is restricted. */ }
  void loadWords()
  refreshTimer = setInterval(refresh, 60_000)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', handleVisibility)
})

onBeforeUnmount(() => {
  disposed = true
  clearInterval(refreshTimer)
  window.removeEventListener('focus', refresh)
  document.removeEventListener('visibilitychange', handleVisibility)
})

watch(batchSize, value => {
  try { localStorage.setItem('cet6-vocabulary-batch-size', String(value)) } catch { /* Keep the session usable without preferences. */ }
})

const filteredWords = computed(() => {
  let list = words.value
  if (selectedTag.value === 'due') list = list.filter(item => isWordDue(item, now.value))
  if (selectedTag.value === 'learning') list = list.filter(item => item.stage! > 0 && item.stage! < 6)
  if (selectedTag.value === 'mastered') list = list.filter(item => item.stage === 6)
  const query = searchQuery.value.trim().toLowerCase()
  if (query) list = list.filter(item => item.word.toLowerCase().includes(query) || item.sense_zh.toLowerCase().includes(query))
  return [...list].sort((a, b) => b.added_at - a.added_at)
})

function startReview(early = false) {
  if (loading.value || error.value || mutating.value || !words.value.length) return
  now.value = Date.now()
  isEarlyReview.value = early
  const source = early
    ? [...words.value].sort((a, b) => Number(a.stage === 6) - Number(b.stage === 6) || (a.last_reviewed_at || 0) - (b.last_reviewed_at || 0) || a.added_at - b.added_at)
    : dueWords.value
  if (!source.length) return
  reviewWords.value = source.slice(0, batchSize.value)
}

function handleReviewed(entry: WordEntry) {
  ++loadVersion // Discard any older read that was in progress when this rating saved.
  words.value = words.value.map(item => item.word === entry.word ? entry : item)
  now.value = Date.now()
}

function closeReview() {
  reviewWords.value = null
  void loadWords()
}

async function handleDelete(word: string) {
  if (mutating.value) return
  mutating.value = true
  try {
    await removeWordFromNotebook(word)
    await loadWords()
  } catch { error.value = '删除失败，请重试。' }
  finally { mutating.value = false }
}

function download(content: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function exportAnkiTSV() {
  if (!words.value.length) return
  const escapeHTML = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\t\r\n]+/g, ' ')
  const lines = words.value.map(item => `${escapeHTML(item.word)}\t${escapeHTML(item.sense_zh)}<br><br><i>例句语境：</i>${escapeHTML(item.sentence_context)}\tCET6_Master`)
  download(lines.join('\n'), 'text/tab-separated-values;charset=utf-8', `CET6_Vocabulary_${new Date().toISOString().slice(0, 10)}.tsv`)
}

function exportJSON() {
  if (!words.value.length) return
  download(JSON.stringify(words.value, null, 2), 'application/json', `CET6_Vocabulary_Backup_${new Date().toISOString().slice(0, 10)}.json`)
}

async function handleClearAll() {
  if (!words.value.length || mutating.value) return
  if (!confirm(`确定要清空全部 ${words.value.length} 个生词及复习进度吗？此操作无法撤销。`)) return
  mutating.value = true
  try {
    await clearAllVocabulary()
    await loadWords()
  } catch { error.value = '清空失败，请重试。' }
  finally { mutating.value = false }
}
</script>

<template>
  <div class="vocab-container">
    <div class="vocab-content">
      <header class="vocab-header">
        <p class="notebook-eyebrow">WORDS WORTH KEEPING</p>
        <div class="header-main"><h2 class="title">语境生词本</h2><span class="total-badge">{{ words.length }} 词</span></div>
        <p class="subtitle">留住真题里的原句，让每一次回忆都有语境。</p>
        <div class="export-actions">
          <button class="export-btn" :disabled="!words.length || loading" @click="exportAnkiTSV"><Download :size="13" /> 导出 Anki</button>
          <button class="export-btn" :disabled="!words.length || loading" @click="exportJSON"><FileJson :size="13" /> 备份 JSON</button>
          <button v-if="words.length" class="export-btn clear" :disabled="mutating" @click="handleClearAll"><Trash2 :size="13" /> 清空</button>
        </div>
      </header>

      <section class="review-overview" aria-label="艾宾浩斯复习总览">
        <div class="overview-heading"><span>艾宾浩斯 · 间隔复习</span><span class="offline-label"><span></span> 离线可用</span></div>
        <div class="overview-main">
          <div class="due-count"><strong>{{ loading ? '—' : stats.due }}</strong><div><span class="due-badge">今日待复习</span><p>{{ stats.due ? '趁记忆淡去之前，再回忆一次。' : words.length ? '今日待复习已清零，记忆在慢慢扎根。' : '收藏第一个词，开启记忆旅程。' }}</p></div></div>
          <div class="overview-stats"><span>新词 <b>{{ stats.stageDistribution[0] }}</b></span><span>学习中 <b>{{ stats.learning }}</b></span><span class="mastered-stat">已掌握 <b>{{ stats.mastered }}</b></span></div>
        </div>
        <div class="stage-distribution" aria-label="各复习阶段词数">
          <div v-for="(count, index) in stats.stageDistribution" :key="index" class="distribution-step" :class="{ 'has-words': count > 0, 'is-mastered': index === 6 }" :title="`Stage ${index} · ${STAGE_INTERVALS_DAYS[index]}天 · ${count}个词`"><span>{{ stageNames[index] }}</span><strong>{{ count }}</strong></div>
        </div>
        <div class="review-start-row">
          <button class="start-review-button" :disabled="loading || !!error || !words.length || mutating" @click="startReview(stats.due === 0)"><BookOpen :size="17" /><span>{{ stats.due ? '开始艾宾浩斯复习' : '自由复习 / 提前复习' }}</span><ArrowRight :size="17" /></button>
          <label class="batch-select">每组<select v-model.number="batchSize" aria-label="每组复习词数"><option v-for="size in [5, 10, 15, 20, 30]" :key="size" :value="size">{{ size }} 词</option></select></label>
        </div>
        <p class="schedule-note">1 → 2 → 4 → 7 → 15 → 30 天 · 每次掌握，向长期记忆迈进一步。</p>
      </section>

      <div v-if="error" class="load-error" role="alert">{{ error }}<button @click="loadWords">重试</button></div>
      <p v-if="loading" class="loading-message" role="status">正在读取本地词本…</p>
      <template v-else>
        <div class="search-bar"><label class="sr-only" for="vocabulary-search">搜索生词或中文释义</label><input id="vocabulary-search" v-model="searchQuery" type="search" placeholder="搜索生词或中文释义…" class="search-input" /></div>
        <div class="word-filters" aria-label="筛选生词"><button v-for="tag in tags" :key="tag.key" :aria-pressed="selectedTag === tag.key" :class="{ active: selectedTag === tag.key }" @click="selectedTag = tag.key">{{ tag.label }} <span>{{ tag.count }}</span></button></div>

        <div v-if="filteredWords.length" class="word-list">
          <article v-for="item in filteredWords" :key="item.word" class="word-card">
            <div class="card-head"><div class="word-title"><h3 class="word-text">{{ item.word }}</h3><button v-if="isSingleWord(item.word)" class="word-audio-button" :aria-label="`播放 ${item.word} 发音`" title="单词发音" @click.stop="playWordAudio(item.word)"><Volume2 :size="17" /></button><span class="stage-badge" :class="{ mastered: item.stage === 6 }">{{ stageLabel(item.stage) }}</span></div><button class="del-btn" :disabled="mutating" :aria-label="`删除 ${item.word}`" @click="handleDelete(item.word)"><Trash2 :size="14" /></button></div>
            <p class="word-sense">{{ item.sense_zh || '暂无释义' }}</p>
            <div v-if="item.sentence_context" class="word-context"><span class="context-label">真题原句</span><p class="context-text" lang="en">{{ item.sentence_context }}</p></div>
            <div class="word-footer"><span>{{ new Date(item.added_at).toLocaleDateString('zh-CN') }} 收藏 · 复习 {{ item.review_count }} 次</span><span v-if="item.stage === 6" class="mastered-label">已完成六阶段</span><span v-else-if="isWordDue(item, now)" class="due-label">待复习</span><span v-else>下次 {{ formatReviewTime(item.next_review_at!) }}</span></div>
          </article>
        </div>
        <div v-else-if="words.length" class="empty-state"><BookOpen :size="30" :stroke-width="1.3" /><p class="empty-title">没有符合条件的单词</p><p class="empty-desc">换个关键词，或查看全部收藏。</p><button class="empty-action" @click="searchQuery = ''; selectedTag = 'all'">查看全部单词</button><button v-if="selectedTag === 'due' && !stats.due" class="empty-action" @click="startReview(true)">自由复习 / 提前复习</button></div>
        <div v-else-if="!error" class="empty-state"><Leaf :size="36" :stroke-width="1.2" /><p class="empty-title">从真题里，种下第一个词</p><p class="empty-desc">阅读或听力中划选单词，收藏释义与原句，就能开始语境复习。</p><button class="go-reading-btn" @click="store.activeNav = 'reading'">前往仔细阅读 <ArrowRight :size="15" /></button></div>
      </template>
    </div>
    <VocabularyReviewModal v-if="reviewWords" :words="reviewWords" :is-early="isEarlyReview" @reviewed="handleReviewed" @close="closeReview" />
  </div>
</template>

<style scoped>
.vocab-container { flex: 1; min-height: 0; overflow-y: auto; padding: 24px 18px 32px; background: #f5f4ed; color: #2e2b27; -webkit-overflow-scrolling: touch; }
.vocab-content { max-width: 780px; margin: 0 auto; }
.vocab-header { margin-bottom: 24px; }
.notebook-eyebrow { color: #78716c; font-size: 9px; letter-spacing: 1.7px; margin-bottom: 9px; }
.header-main { display: flex; align-items: center; gap: 12px; }
.title { font-family: var(--font-serif); font-size: 25px; font-weight: 600; }
.total-badge { color: #78716c; font-size: 11px; background: #eeede6; border-radius: 20px; padding: 3px 9px; }
.subtitle { font-size: 12px; color: #78716c; line-height: 1.7; margin: 8px 0 14px; }
.export-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.export-btn { display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px; min-height: 32px; border-radius: 6px; font-size: 11px; border: 1px solid rgba(0, 0, 0, .08); background: #faf9f5; color: #78716c; }
.export-btn.clear { margin-left: auto; color: #c25e40; }
.review-overview { border: 1px solid rgba(0, 0, 0, .08); background: #faf9f5; border-radius: 14px; padding: 18px; margin-bottom: 24px; box-shadow: 0 4px 18px rgba(0, 0, 0, .025); }
.overview-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11px; color: #78716c; }
.offline-label { font-size: 10px; display: flex; align-items: center; gap: 4px; }
.offline-label > span { width: 5px; height: 5px; background: #5a7359; border-radius: 50%; }
.overview-main { margin: 18px 0; }
.due-count { display: flex; align-items: center; gap: 18px; }
.due-count > strong { font-family: var(--font-serif); font-size: 58px; line-height: 1; font-weight: 500; color: #c25e40; }
.due-badge { display: inline-block; font-size: 11px; font-weight: 600; color: #c25e40; background: rgba(194, 94, 64, .08); border-radius: 5px; padding: 3px 7px; }
.due-count p { font-size: 11px; color: #78716c; line-height: 1.7; margin-top: 7px; }
.overview-stats { display: flex; flex-wrap: wrap; gap: 18px; margin-top: 16px; color: #78716c; font-size: 11px; }
.overview-stats b { margin-left: 4px; color: #2e2b27; font-weight: 600; }
.overview-stats .mastered-stat b { color: #5a7359; }
.stage-distribution { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; margin: 16px 0 20px; }
.distribution-step { padding: 8px 1px 6px; display: grid; justify-items: center; gap: 4px; border-radius: 5px; background: #f1f0ea; border-top: 2px solid #deddd5; color: #78716c; }
.distribution-step span { font-size: 9px; white-space: nowrap; }
.distribution-step strong { font-family: var(--font-serif); font-size: 17px; font-weight: 500; }
.distribution-step.has-words { border-color: rgba(194, 94, 64, .6); color: #2e2b27; }
.distribution-step.is-mastered.has-words { border-color: #5a7359; color: #5a7359; background: rgba(90, 115, 89, .06); }
.review-start-row { display: flex; gap: 10px; align-items: center; }
.start-review-button { display: flex; align-items: center; justify-content: center; gap: 8px; flex: 1; min-height: 44px; background: #5a7359; color: #fff; border-radius: 9px; padding: 10px; font-size: 13px; font-weight: 500; }
.start-review-button > svg:last-child { margin-left: auto; }
.batch-select { color: #78716c; font-size: 10px; display: grid; gap: 4px; text-align: center; }
.batch-select select { border: 1px solid rgba(0, 0, 0, .08); border-radius: 5px; background: #faf9f5; color: #2e2b27; font-size: 11px; padding: 5px 3px; max-width: 72px; }
.schedule-note { font-size: 9px; color: #78716c; line-height: 1.7; text-align: center; margin-top: 12px; }
.load-error { color: #c25e40; font-size: 12px; padding: 12px; border: 1px solid rgba(194, 94, 64, .15); border-radius: 8px; margin-bottom: 16px; }
.load-error button { margin-left: 10px; color: #c25e40; text-decoration: underline; }
.loading-message { font-size: 13px; color: #78716c; text-align: center; padding: 24px; }
.search-bar { margin-bottom: 12px; }
.search-input { width: 100%; min-height: 40px; padding: 10px 12px; border-radius: 8px; border: 1px solid rgba(0, 0, 0, .08); background: #faf9f5; font-size: 13px; color: #2e2b27; }
.word-filters { display: flex; gap: 6px; margin-bottom: 16px; }
.word-filters button { font-size: 11px; padding: 7px 9px; min-height: 32px; border-radius: 6px; color: #78716c; }
.word-filters button span { margin-left: 3px; font-size: 10px; opacity: .75; }
.word-filters button.active { background: rgba(194, 94, 64, .08); color: #c25e40; font-weight: 600; }
.word-list { display: flex; flex-direction: column; gap: 12px; }
.word-card { background: #faf9f5; border: 1px solid rgba(0, 0, 0, .08); border-radius: 10px; padding: 16px; }
.card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 10px; }
.word-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-width: 0; }
.word-text { font-size: 22px; font-weight: 600; color: #c25e40; font-family: var(--font-serif); overflow-wrap: anywhere; }
.stage-badge { color: #78716c; background: #eeede6; border-radius: 5px; padding: 3px 6px; font-size: 9px; white-space: nowrap; }
.stage-badge.mastered { color: #5a7359; background: rgba(90, 115, 89, .08); }
.del-btn { color: #78716c; padding: 6px; flex-shrink: 0; border-radius: 5px; }
.del-btn:hover { color: #c25e40; background: rgba(194, 94, 64, .05); }
.word-sense { font-size: 13px; color: #2e2b27; line-height: 1.7; margin-bottom: 12px; }
.word-context { border-left: 2px solid rgba(194, 94, 64, .35); padding-left: 11px; }
.context-label { font-size: 9px; color: #78716c; }
.context-text { font-family: var(--font-serif); font-size: 15px; color: #2e2b27; line-height: 1.72; margin-top: 4px; overflow-wrap: anywhere; white-space: pre-wrap; }
.word-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px 10px; margin-top: 14px; color: #78716c; font-size: 9px; }
.due-label { color: #c25e40; }
.mastered-label { color: #5a7359; }
.empty-state { text-align: center; padding: 38px 20px; color: #5a7359; }
.empty-state > svg { margin-bottom: 16px; }
.empty-title { font-family: var(--font-serif); font-size: 18px; font-weight: 600; color: #2e2b27; margin-bottom: 9px; }
.empty-desc { font-size: 12px; color: #78716c; margin-bottom: 20px; line-height: 1.8; }
.go-reading-btn { display: inline-flex; align-items: center; gap: 12px; background: #5a7359; color: #fff; border-radius: 8px; padding: 10px 18px; font-size: 12px; }
.empty-action { display: block; margin: 10px auto; color: #c25e40; font-size: 12px; text-decoration: underline; }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #c25e40; outline-offset: 2px; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 360px) { .vocab-container { padding-left: 12px; padding-right: 12px; } .review-overview { padding: 14px; } .word-filters { gap: 1px; } .word-filters button { padding: 7px; } .start-review-button { font-size: 12px; gap: 5px; } }
</style>
