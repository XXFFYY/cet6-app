<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { optionLabel } from '../services/questionMetadata'
import WrongQuestionChallengeForm from './WrongQuestionChallengeForm.vue'

const store = usePaperStore()
const dialog = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const batchSize = ref(5)
const distribution = [
  { key: 'sectionC' as const, label: '仔细阅读 C' }, { key: 'listening' as const, label: '听力' },
  { key: 'sectionA' as const, label: '选词 A' }, { key: 'sectionB' as const, label: '长篇 B' }
]
const pendingForFilter = computed(() => store.wrongQuestionsFilter === 'all' ? store.pendingReviewCount : store.wrongQuestionsStats[store.wrongQuestionsFilter].pending)
const availableForFilter = computed(() => store.wrongQuestions.filter(item => !item.reviewed && item.options?.length && item.correctOptionId && (store.wrongQuestionsFilter === 'all' || (item.mode === 'listening' ? 'listening' : item.sectionMode) === store.wrongQuestionsFilter)).length)
function selectType(key: 'sectionA' | 'sectionB' | 'sectionC' | 'listening') {
  store.wrongQuestionsFilter = key
  store.wrongQuestionsScrollTop = 0
  list.value?.scrollTo({ top: 0 })
}
const filters = [
  { key: 'all' as const, label: '全部' }, { key: 'sectionC' as const, label: '仔细阅读' },
  { key: 'listening' as const, label: '听力' }, { key: 'sectionA' as const, label: '选词' }, { key: 'sectionB' as const, label: '长篇' }
]
const items = computed(() => store.wrongQuestions.filter(item =>
  (store.wrongQuestionsFilter === 'all' || (item.mode === 'listening' ? 'listening' : item.sectionMode) === store.wrongQuestionsFilter)
  && (store.wrongQuestionsStatusFilter === 'all' || (store.wrongQuestionsStatusFilter === 'reviewed' ? !!item.reviewed : !item.reviewed))))
const statusFilters = [{ key: 'all' as const, label: '全部状态' }, { key: 'pending' as const, label: '待攻克' }, { key: 'reviewed' as const, label: '已攻克' }]
watch(() => store.hallWrongChallenge?.result, async result => {
  if (result === false && store.wrongQuestionsStatusFilter === 'reviewed') {
    store.wrongQuestionsStatusFilter = 'pending'
    store.wrongQuestionsScrollTop = 0
    await nextTick()
    const failedCard = [...(list.value?.querySelectorAll<HTMLElement>('.wrong-question-card') || [])].find(card => card.dataset.questionId === store.hallWrongChallenge?.item.id)
    failedCard?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  if (result === true) { await nextTick(); list.value?.focus({ preventScroll: true }) }
})
let previousFocus: HTMLElement | null = null
let previousInert = false
let previousOverflow = ''
function close() { if (!store.wrongReviewLoading && !store.wrongReviewSaving && !store.wrongRetestSaving) store.showWrongQuestions = false }
function handleKey(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') || [])]
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
}
onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement | null
  const app = document.getElementById('app')
  if (app) { previousInert = app.inert; app.inert = true }
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', handleKey, true)
  await nextTick()
  if (list.value) list.value.scrollTop = store.wrongQuestionsScrollTop
  dialog.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  const app = document.getElementById('app')
  if (app) app.inert = previousInert
  document.body.style.overflow = previousOverflow
  window.removeEventListener('keydown', handleKey, true)
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <div class="wrong-questions-overlay" @click.self="close">
      <section ref="dialog" class="wrong-questions-dialog" role="dialog" aria-modal="true" aria-labelledby="wrong-questions-title">
        <header><div><h2 id="wrong-questions-title">错题大厅</h2><p>待攻克 {{ store.pendingReviewCount }} 道 · 共 {{ store.wrongQuestions.length }} 道错题</p></div><button class="wrong-list-close" :disabled="store.wrongReviewLoading || store.wrongReviewSaving || store.wrongRetestSaving" @click="close">返回首页</button></header>
        <section class="wrong-distribution" aria-label="题型薄弱分布"><p>题型分布 · 待攻克 / 总错题</p><div class="distribution-cards"><button v-for="category in distribution" :key="category.key" :data-category="category.key" :aria-pressed="store.wrongQuestionsFilter === category.key" @click="selectType(category.key)"><strong>{{ category.label }}</strong><span class="distribution-count">{{ store.wrongQuestionsStats[category.key].pending }} / {{ store.wrongQuestionsStats[category.key].total }}</span><span class="distribution-ratio">{{ store.wrongQuestionsStats[category.key].total ? `已攻克 ${Math.round(store.wrongQuestionsStats[category.key].ratio * 100)}%` : '暂无错题' }}</span></button></div></section>
        <nav class="wrong-question-filters" aria-label="错题题型筛选"><button v-for="filter in filters" :key="filter.key" :aria-pressed="store.wrongQuestionsFilter === filter.key" @click="store.wrongQuestionsFilter = filter.key; store.wrongQuestionsScrollTop = 0; list?.scrollTo({ top: 0 })">{{ filter.label }}</button></nav>
        <nav class="wrong-status-filters" aria-label="错题攻克状态筛选"><button v-for="filter in statusFilters" :key="filter.key" :aria-pressed="store.wrongQuestionsStatusFilter === filter.key" @click="store.wrongQuestionsStatusFilter = filter.key; store.wrongQuestionsScrollTop = 0; list?.scrollTo({ top: 0 })">{{ filter.label }}</button></nav>
        <div class="batch-start-row"><button class="start-wrong-batch" :disabled="!availableForFilter || store.wrongQuestionsLoading || store.wrongRetestSaving || store.wrongReviewSaving || !store.sessionReady" @click="store.openBatchRetest(store.wrongQuestionsFilter, batchSize || undefined)">⚡ 开始专项批刷（{{ pendingForFilter }}题待攻克）</button><label>每组<select v-model.number="batchSize" aria-label="专项批刷批次"><option :value="5">5 题</option><option :value="10">10 题</option><option :value="0">全部</option></select></label></div>
        <p v-if="!pendingForFilter" class="batch-start-note">当前题型暂无待攻克错题。</p><p v-else-if="availableForFilter < pendingForFilter" class="batch-start-note">{{ pendingForFilter - availableForFilter }} 题暂缺选项或标答，批刷将选取可重练的题目。</p>
        <p v-if="store.hallWrongChallenge?.result === true" class="retest-success" role="status">攻克成功！已移出待攻克。</p>
        <p v-if="store.wrongQuestionsError || store.wrongReviewError" class="wrong-error" role="alert">{{ store.wrongQuestionsError || store.wrongReviewError }}<button v-if="store.wrongQuestionsError" @click="store.loadWrongQuestions()">重试</button></p>
        <div ref="list" class="wrong-questions-list" tabindex="0" aria-label="错题列表" @scroll="store.wrongQuestionsScrollTop = list?.scrollTop || 0">
          <p v-if="store.wrongQuestionsLoading && !items.length" role="status">正在读取错题记录…</p>
          <article v-for="item in items" :key="item.id" class="wrong-question-card" :data-question-id="item.id" :class="{ reviewed: item.reviewed }">
            <div class="wrong-item-heading"><strong>{{ item.paperTitle }}</strong><span>{{ item.mode === 'listening' ? '听力' : item.sectionMode === 'sectionA' ? '选词填空 A' : item.sectionMode === 'sectionB' ? '长篇匹配 B' : '仔细阅读 C' }} · 第 {{ item.questionNumber }} 题</span></div>
            <p class="wrong-question-text">{{ item.questionText || '暂无题干摘要' }}</p>
            <WrongQuestionChallengeForm v-if="store.hallWrongChallenge?.item.id === item.id && store.hallWrongChallenge.result !== true" />
            <p v-else class="answer-comparison">你选了 <b>{{ optionLabel(item.selectedOptionId) }}</b><span>标准答案 <b>{{ optionLabel(item.correctOptionId || '') || '暂无' }}</b></span></p>
            <p v-if="item.retestCount" class="retest-summary">重练 {{ item.retestCount }} 次 · {{ item.lastRetestCorrect ? '上次已通过' : '上次未通过' }}<span v-if="item.lastRetestAt"> · {{ new Date(item.lastRetestAt).toLocaleString('zh-CN') }}</span></p>
            <time :datetime="new Date(item.timestamp).toISOString()">{{ new Date(item.timestamp).toLocaleString('zh-CN') }} 作答</time>
            <div v-if="store.hallWrongChallenge?.item.id !== item.id || store.hallWrongChallenge.result === true" class="wrong-item-actions"><button class="in-place-review-button" :disabled="store.wrongReviewLoading || store.wrongReviewSaving || store.wrongRetestSaving || !store.sessionReady" @click="store.reviewWrongQuestion(item)">原位复盘 ›</button><button class="start-hall-retest" :disabled="store.wrongRetestSaving || store.wrongReviewSaving || !item.options?.length || !item.correctOptionId" @click="store.beginHallWrongChallenge(item)">重新挑战</button><button class="mark-reviewed-button" :disabled="store.wrongReviewSaving || store.wrongReviewLoading || store.wrongRetestSaving" :aria-pressed="!!item.reviewed" @click="store.setWrongQuestionReviewed(item, !item.reviewed)">{{ item.reviewed ? '✓ 已攻克 · 撤销' : '标为已攻克' }}</button></div>
          </article>
          <p v-if="!items.length && !store.wrongQuestionsLoading" class="wrong-empty">当前题型没有错题。</p>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.wrong-distribution { flex-shrink: 0; padding: 0 18px 12px; }
.wrong-distribution > p { font-size: 10px; color: var(--ink-muted); margin-bottom: 7px; }
.distribution-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.distribution-cards button { display: grid; justify-items: start; gap: 5px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); min-width: 0; padding: 9px 7px; }
.distribution-cards [aria-pressed="true"] { border-color: var(--accent-olive); background: var(--accent-olive-bg); }
.distribution-cards strong { font-size: 10px; white-space: nowrap; }
.distribution-count { font-size: 17px; font-family: var(--font-serif); color: var(--accent-olive); }
.distribution-ratio { font-size: 9px; color: var(--ink-muted); }
.batch-start-row { display: flex; flex-shrink: 0; align-items: center; gap: 8px; padding: 0 18px 12px; }
.start-wrong-batch { flex: 1; min-height: 44px; background: var(--accent-olive); color: var(--ink-inverse); font-size: 12px; }
.batch-start-row label { display: grid; gap: 3px; font-size: 10px; color: var(--ink-muted); }
.batch-start-row select { min-height: 30px; padding: 3px; border-radius: 5px; background: var(--surface-subtle); border: 1px solid var(--border-subtle); }
.batch-start-note { font-size: 10px; color: var(--ink-muted); margin: 0 18px 10px; }
.wrong-status-filters { display: flex; gap: 8px; padding: 0 18px 12px; }
.wrong-status-filters [aria-pressed="true"] { background: var(--accent-olive-bg); color: var(--accent-olive); }
.start-hall-retest { border: 1px solid rgba(90,115,89,.4); color: var(--accent-olive); }
.retest-summary { color: var(--ink-muted); font-size: 10px; line-height: 1.6; margin: 10px 0 6px; }
.retest-success { padding: 8px 18px; font-size: 12px; color: var(--accent-olive); background: var(--accent-olive-bg); animation: conquered .5s ease-out; }
@keyframes conquered { from { opacity: .5; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) { .retest-success { animation: none; } }
.wrong-questions-overlay { position: fixed; inset: 0; z-index: 3000; background: rgba(36,32,28,.35); display: flex; align-items: center; justify-content: center; padding: 24px; }
.wrong-questions-dialog { display: flex; flex-direction: column; width: min(760px, 100%); max-height: 90dvh; border-radius: 16px; background: var(--canvas-bg); color: var(--ink-primary); overflow: hidden; }
header { padding: 18px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
h2 { font-size: 21px; font-family: var(--font-serif); }
header p { font-size: 11px; color: var(--ink-muted); margin-top: 7px; }
button { min-height: 38px; padding: 8px 10px; border-radius: 6px; font-size: 12px; }
button:disabled { opacity: .5; }
button:focus-visible, [tabindex]:focus-visible { outline: 2px solid var(--accent-olive); outline-offset: -2px; }
.wrong-list-close { color: var(--accent-olive); border: 1px solid rgba(90,115,89,.3); }
.wrong-question-filters { display: flex; gap: 5px; padding: 0 16px 12px; }
.wrong-question-filters button { flex: 1; white-space: nowrap; }
.wrong-question-filters [aria-pressed="true"] { background: var(--accent-olive-bg); color: var(--accent-olive); }
.wrong-questions-list { min-height: 0; overflow-y: auto; padding: 0 18px 18px; overscroll-behavior: contain; }
.wrong-question-card { border: 1px solid var(--border-whisper); background: var(--surface-subtle); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
.wrong-question-card.reviewed { border-color: rgba(90,115,89,.3); }
.wrong-item-heading { display: grid; gap: 7px; font-size: 13px; }
.wrong-item-heading span { color: var(--ink-muted); font-size: 11px; }
.wrong-question-text { font-family: var(--font-serif); font-size: 15px; line-height: 1.6; margin: 13px 0; overflow-wrap: anywhere; }
.answer-comparison { display: flex; gap: 24px; font-size: 12px; color: var(--status-danger); margin: 8px 0; }
.answer-comparison span { color: var(--accent-olive); }
time { color: var(--ink-muted); font-size: 10px; }
.wrong-item-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-top: 12px; }
.in-place-review-button { background: var(--accent-olive); color: var(--ink-inverse); }
.mark-reviewed-button { color: var(--accent-olive); border: 1px solid rgba(90,115,89,.3); }
.wrong-empty { text-align: center; padding: 30px; font-size: 13px; color: var(--ink-muted); }
.wrong-error { color: var(--status-danger); font-size: 12px; padding: 8px 18px; }
@media (max-width: 640px) { .wrong-questions-overlay { padding: 0; } .wrong-questions-dialog { width: 100%; height: 100dvh; max-height: 100dvh; border-radius: 0; } .wrong-question-filters { gap: 2px; padding-left: 12px; padding-right: 12px; } }
</style>
