<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { ANALYSIS_CATEGORIES, ANALYSIS_LABELS, formatAccuracy } from '../services/analysisService'
const store = usePaperStore()
const dialog = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const report = computed(() => store.weaknessAnalysis)
let previousFocus: HTMLElement | null = null
let previousInert = false
let previousOverflow = ''
function close() { if (!store.weaknessAdviceLoading) store.showWeaknessAnalysisModal = false }
function handleKey(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') || [])]
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    else if (!controls.includes(document.activeElement as HTMLElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
  }
}
onMounted(async () => {
  const resumeScrollTop = store.weaknessAnalysisScrollTop
  previousFocus = document.activeElement as HTMLElement | null
  const app = document.getElementById('app')
  if (app) { previousInert = app.inert; app.inert = true }
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', handleKey, true)
  store.weaknessAdviceError = ''
  dialog.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  await store.loadWeaknessAnalysis()
  await nextTick()
  if (body.value) body.value.scrollTop = resumeScrollTop
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKey, true)
  const app = document.getElementById('app')
  if (app) app.inert = previousInert
  document.body.style.overflow = previousOverflow
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <div class="weakness-analysis-overlay" @click.self="close">
      <section ref="dialog" class="weakness-analysis-dialog" role="dialog" aria-modal="true" aria-labelledby="weakness-title" :aria-busy="store.weaknessAnalysisLoading || store.weaknessAdviceLoading">
        <header class="weakness-header"><div><h2 id="weakness-title">备考学情与薄弱诊断</h2><p v-if="report" class="weakness-total">总刷题量 {{ report.totalAnswered }} · 总正确率 {{ report.totalAnswered ? formatAccuracy(report.accuracyRate) : '—' }}</p></div><button class="close-weakness-report" :disabled="store.weaknessAdviceLoading" @click="close">关闭</button></header>
        <div ref="body" class="weakness-scroll-body" @scroll="store.weaknessAnalysisScrollTop = body?.scrollTop || 0">
          <p v-if="store.weaknessAnalysisLoading" role="status">正在分析本地学习记录…</p>
          <div v-else-if="store.weaknessAnalysisError" role="alert">{{ store.weaknessAnalysisError }}<button @click="store.loadWeaknessAnalysis()">重试</button></div>
          <template v-else-if="report">
            <section class="weakness-primary" aria-label="主要薄弱项"><h3>{{ report.primaryWeakness ? `当前核心薄弱：${ANALYSIS_LABELS[report.primaryWeakness]}` : '先积累作答样本' }}</h3><p class="selectable-text">{{ report.diagnosisSummary }}</p><p v-if="report.advantageCategory && report.advantageCategory !== report.primaryWeakness" class="relative-strength">相对优势：{{ ANALYSIS_LABELS[report.advantageCategory] }} · {{ formatAccuracy(report.sections[report.advantageCategory].accuracyRate) }}</p></section>
            <section class="weakness-comparison" aria-label="题型学情对比">
              <article v-for="category in ANALYSIS_CATEGORIES" :key="category" class="weakness-metric-card" :data-analysis-category="category"><div class="metric-heading"><h3>{{ ANALYSIS_LABELS[category] }}</h3><span class="weakness-level" :class="{ urgent: report.sections[category].level === '亟需强化', good: report.sections[category].level === '表现良好' }">{{ report.sections[category].level }}</span></div><div class="metric-accuracy"><strong>{{ report.sections[category].totalAnswered ? formatAccuracy(report.sections[category].accuracyRate) : '—' }}</strong><span>正确 {{ report.sections[category].correctCount }} / 已答 {{ report.sections[category].totalAnswered }}</span></div><div class="accuracy-bar" role="progressbar" :aria-label="`${ANALYSIS_LABELS[category]}正确率`" :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="report.sections[category].accuracyRate"><span :style="{ width: `${report.sections[category].accuracyRate}%` }"></span></div><p class="metric-wrong-counts">待攻克 <b>{{ report.sections[category].pendingWrongCount }}</b> · 顽固错题 <b>{{ report.sections[category].repeatedWrongCount }}</b></p></article>
            </section>
            <section class="weakness-advice" aria-label="提分建议与定向突破"><h3>提分建议与定向突破</h3><article v-for="advice in report.actionableAdvice" :key="advice.id" class="weakness-advice-card" :data-advice-id="advice.id"><h4>{{ advice.title }}</h4><p class="selectable-text">{{ advice.description }}</p><p v-if="advice.kind === 'practice'" class="advice-material">练习材料：{{ store.weaknessAdvicePaper(advice)?.title || '正在准备材料' }}</p><button :disabled="store.weaknessAdviceLoading || !store.sessionReady" @click="store.followWeaknessAdvice(advice)">立即突破 →</button></article></section>
            <p class="analysis-method-note">每份答卷的当前答案各计一次；独立重练不计入答卷正确率。待攻克与顽固错题按当前未攻克题目统计。</p><p class="analysis-method-note">至少 5 条已答记录、相关题型至少 3 条样本后识别主要薄弱项。题型标签：正确率低于 60% 亟需强化，60%–80% 稳步提升，80% 及以上表现良好。</p>
          </template>
          <p v-if="store.weaknessAdviceError" class="weakness-advice-error" role="alert">{{ store.weaknessAdviceError }}</p>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.weakness-analysis-overlay { position: fixed; inset: 0; z-index: 3200; display: flex; align-items: center; justify-content: center; padding: 22px; background: rgba(36,32,28,.4); }
.weakness-analysis-dialog { display: flex; flex-direction: column; width: min(600px,100%); height: min(780px,92dvh); max-height: 92dvh; border-radius: 16px; overflow: hidden; background: var(--canvas-bg); color: var(--ink-primary); }
.weakness-header { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 18px; border-bottom: 1px solid var(--border-subtle); }
h2 { font-family: var(--font-serif); font-size: 19px; }
.weakness-total { margin-top: 8px; font-size: 11px; color: var(--ink-muted); }
button { padding: 9px 12px; min-height: 40px; border-radius: 7px; color: var(--accent-olive); font-size: 12px; }
button:disabled { opacity: .5; }
button:focus-visible { outline: 2px solid var(--accent-olive); outline-offset: -2px; }
.close-weakness-report { flex-shrink: 0; border: 1px solid rgba(90,115,89,.3); }
.weakness-scroll-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px 18px max(20px,env(safe-area-inset-bottom)); }
.weakness-primary { padding: 14px; border: 1px solid rgba(194,94,64,.3); border-radius: 10px; background: var(--surface-subtle); }
.weakness-primary h3 { color: var(--accent-hover); font-size: 16px; }
.weakness-primary p { line-height: 1.7; margin-top: 8px; font-size: 12px; }
.relative-strength { color: var(--accent-olive); }
.weakness-comparison { display: grid; gap: 10px; margin: 16px 0; }
.weakness-metric-card { border: 1px solid var(--border-subtle); border-radius: 10px; padding: 12px; background: var(--surface-subtle); }
.metric-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.metric-heading h3 { font-size: 13px; }
.weakness-level { font-size: 10px; color: var(--ink-muted); }
.weakness-level.urgent { color: var(--status-danger); }
.weakness-level.good { color: var(--accent-olive); }
.metric-accuracy { display: flex; align-items: center; gap: 14px; margin: 10px 0; }
.metric-accuracy strong { font-family: var(--font-serif); font-size: 25px; color: var(--accent-olive); font-weight: 500; }
.metric-accuracy span, .metric-wrong-counts { font-size: 11px; color: var(--ink-muted); }
.accuracy-bar { height: 5px; border-radius: 5px; background: var(--surface-muted); overflow: hidden; }
.accuracy-bar span { display: block; height: 100%; background: var(--accent-olive); }
.metric-wrong-counts { margin-top: 10px; }
.weakness-advice > h3 { margin: 16px 0 10px; font-size: 16px; }
.weakness-advice-card { padding: 14px; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--surface-subtle); margin-bottom: 10px; }
.weakness-advice-card h4 { font-size: 13px; }
.weakness-advice-card p { margin: 8px 0; font-size: 12px; line-height: 1.7; }
.weakness-advice-card button { color: var(--ink-inverse); background: var(--accent-olive); min-height: 44px; }
.weakness-advice-card .advice-material, .analysis-method-note { font-size: 10px; color: var(--ink-muted); line-height: 1.7; }
.analysis-method-note { margin-top: 10px; }
.weakness-advice-error { color: var(--status-danger); font-size: 12px; line-height: 1.7; }
@media (max-width: 640px) { .weakness-analysis-overlay { padding: 0; } .weakness-analysis-dialog { height: 100dvh; max-height: 100dvh; border-radius: 0; } }
</style>
