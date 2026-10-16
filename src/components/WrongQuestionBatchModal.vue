<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { optionLabel } from '../services/questionMetadata'
import { wrongQuestionReviewDetails } from '../services/wrongQuestionReviewDetails'

const store = usePaperStore()
const dialog = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const title = ref<HTMLElement | null>(null)
const current = computed(() => store.currentBatchRetestQuestion)
const total = computed(() => store.batchRetestQueue.length)
const completed = computed(() => store.batchRetestOutcomes.length)
const details = computed(() => current.value ? wrongQuestionReviewDetails(current.value) : { explanation: '', evidence: [] })
const labels = { all: '全部题型', sectionC: '仔细阅读 C', listening: '听力', sectionA: '选词填空 A', sectionB: '长篇匹配 B' }
let autoAdvance: ReturnType<typeof setTimeout> | undefined
let previousFocus: HTMLElement | null = null
let previousInert = false
let previousOverflow = ''

function cancelAdvance() { clearTimeout(autoAdvance); autoAdvance = undefined }
function next() { cancelAdvance(); store.nextBatchRetestQuestion() }
function close() {
  if (store.wrongRetestSaving) return
  cancelAdvance()
  void store.closeBatchRetest()
}
watch(() => store.batchRetestResult, result => {
  cancelAdvance()
  if (result === true) autoAdvance = setTimeout(() => { if (store.showWrongBatchModal && store.batchRetestResult === true) next() }, 650)
}, { immediate: true })
watch(() => store.batchRetestIndex, async () => {
  await nextTick()
  if (body.value) body.value.scrollTop = 0
  title.value?.focus({ preventScroll: true })
})
function handleKey(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') || [])]
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    else if (!controls.includes(document.activeElement as HTMLElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
  }
}
onMounted(() => {
  previousFocus = document.activeElement as HTMLElement | null
  const app = document.getElementById('app')
  if (app) { previousInert = app.inert; app.inert = true }
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', handleKey, true)
  title.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  cancelAdvance()
  window.removeEventListener('keydown', handleKey, true)
  const app = document.getElementById('app')
  if (app) app.inert = previousInert
  document.body.style.overflow = previousOverflow
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <div class="wrong-batch-overlay">
      <section ref="dialog" class="wrong-batch-dialog" role="dialog" aria-modal="true" aria-labelledby="batch-title" :aria-busy="store.wrongRetestSaving">
        <header class="batch-header"><div><h2 id="batch-title" ref="title" tabindex="-1">{{ labels[store.batchRetestFilter] }} · 专项批刷</h2><p class="batch-location">{{ store.batchRetestFinished ? '本组已完成' : `第 ${store.batchRetestIndex + 1}/${total} 题` }} · 已攻克 {{ store.batchRetestConqueredCount }} 题</p></div><button class="exit-batch" :disabled="store.wrongRetestSaving" @click="close">退出</button></header>
        <div class="batch-progress" role="progressbar" aria-label="专项批刷进度" :aria-valuemin="0" :aria-valuemax="total" :aria-valuenow="completed"><span :style="{ width: `${total ? completed / total * 100 : 0}%` }"></span></div>
        <div ref="body" class="batch-scroll-body">
          <template v-if="store.batchRetestFinished">
            <section class="batch-settlement" aria-label="本次闯关战报"><p class="batch-eyebrow">本次闯关战报</p><h3>本次挑战 {{ completed }} 题，成功攻克 {{ store.batchRetestConqueredCount }} 题！</h3><dl><div><dt>已挑战</dt><dd>{{ completed }}</dd></div><div><dt>已攻克</dt><dd>{{ store.batchRetestConqueredCount }}</dd></div><div><dt>待巩固</dt><dd>{{ completed - store.batchRetestConqueredCount }}</dd></div></dl><p>已提交的重练结果已保存。</p></section>
          </template>
          <template v-else-if="current">
            <p class="batch-paper">{{ current.paperTitle }} · 第 {{ current.questionNumber }} 题</p>
            <p class="batch-question-text">{{ current.questionText || '请结合题目选项作答。' }}</p>
            <fieldset class="batch-options" :disabled="store.wrongRetestSaving || store.batchRetestResult !== null">
              <legend class="sr-only">本题答案</legend>
              <label v-for="option in current.options" :key="`${current.id}:${option.id}`" class="batch-option" :class="{ selected: store.batchRetestSelectedOptionId === option.id, correct: store.batchRetestResult !== null && option.label === optionLabel(current.correctOptionId || ''), wrong: store.batchRetestResult === false && store.batchRetestSelectedOptionId === option.id && option.label !== optionLabel(current.correctOptionId || '') }"><input v-model="store.batchRetestSelectedOptionId" type="radio" :name="`batch-${current.id}`" :value="option.id" :aria-label="`选项 ${option.label}`" /><b>{{ option.label }}</b><span>{{ option.text }}</span></label>
            </fieldset>
            <section v-if="store.batchRetestResult === false" class="batch-analysis selectable-text" aria-label="本题解析"><h3>本次未通过 · 标准答案 {{ optionLabel(current.correctOptionId || '') }}</h3><p>{{ details.explanation }}</p><blockquote v-for="(text, index) in details.evidence" :key="index" lang="en">{{ text }}</blockquote><button :disabled="store.wrongRetestSaving" @click="store.reviewWrongQuestion(current)">查看原位解析 ›</button></section>
          </template>
        </div>
        <footer class="batch-controls">
          <p v-if="store.batchRetestError" class="batch-error" role="alert">{{ store.batchRetestError }}</p>
          <p v-if="store.batchRetestFeedback" class="batch-feedback" :class="{ conquered: store.batchRetestFeedback === '攻克成功！' }" role="status" aria-live="polite">{{ store.batchRetestFeedback }}</p>
          <button v-if="store.batchRetestFinished" class="finish-batch" @click="close">返回错题大厅</button>
          <button v-else-if="store.batchRetestResult === null" class="submit-batch" :disabled="!store.batchRetestSelectedOptionId || store.wrongRetestSaving" @click="store.submitBatchRetest()">{{ store.wrongRetestSaving ? '正在保存…' : '提交核对' }}</button>
          <button v-else class="next-batch" :disabled="store.wrongRetestSaving" @click="next">{{ store.batchRetestResult ? '下一题 ›' : '看解析后下一题 ›' }}</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.wrong-batch-overlay { position: fixed; inset: 0; z-index: 3100; display: flex; justify-content: center; align-items: center; padding: 22px; background: rgba(36,32,28,.4); }
.wrong-batch-dialog { width: min(600px, 100%); height: min(780px, 92dvh); max-height: 92dvh; display: flex; flex-direction: column; border-radius: 16px; overflow: hidden; background: var(--canvas-bg); color: var(--ink-primary); }
.batch-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 18px; }
h2 { font-size: 19px; font-family: var(--font-serif); }
.batch-location, .batch-paper { font-size: 11px; color: var(--ink-muted); margin-top: 8px; line-height: 1.6; }
button { min-height: 40px; padding: 9px 12px; border-radius: 7px; font-size: 12px; }
button:disabled { opacity: .5; }
button:focus-visible, input:focus-visible, [tabindex]:focus-visible { outline: 2px solid var(--accent-olive); outline-offset: -2px; }
.exit-batch { color: var(--accent-olive); border: 1px solid rgba(90,115,89,.3); }
.batch-progress { margin: 0 18px 12px; height: 4px; flex-shrink: 0; border-radius: 4px; background: var(--surface-muted); }
.batch-progress span { display: block; height: 100%; border-radius: inherit; background: var(--accent-olive); }
.batch-scroll-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 18px 18px; }
.batch-question-text { font-family: var(--font-serif); line-height: 1.65; font-size: 18px; margin: 15px 0; overflow-wrap: anywhere; }
.batch-options { display: grid; gap: 8px; padding: 0; border: 0; }
.batch-option { display: flex; gap: 9px; align-items: flex-start; padding: 12px; border: 1px solid var(--border-subtle); border-radius: 8px; background: var(--surface-subtle); font-size: 13px; line-height: 1.65; cursor: pointer; }
.batch-option input { flex-shrink: 0; margin-top: 4px; accent-color: var(--accent-olive); }
.batch-option span { overflow-wrap: anywhere; }
.batch-option.selected { border-color: var(--ink-muted); background: var(--surface-muted); }
.batch-option.correct { border-color: var(--accent-olive); background: var(--accent-olive-bg); }
.batch-option.wrong { border-color: var(--accent-terracotta); background: var(--accent-terracotta-bg); }
.batch-controls { flex-shrink: 0; border-top: 1px solid var(--border-subtle); padding: 12px 18px max(14px, env(safe-area-inset-bottom)); background: var(--canvas-bg); }
.batch-controls button { width: 100%; min-height: 44px; color: var(--ink-inverse); background: var(--accent-olive); }
.batch-feedback, .batch-error { font-size: 12px; margin-bottom: 8px; line-height: 1.6; color: var(--status-danger); }
.batch-feedback.conquered { color: var(--accent-olive); }
.batch-analysis { margin-top: 16px; padding: 12px; border-radius: 8px; background: var(--surface-warm); font-size: 12px; line-height: 1.7; }
.batch-analysis h3 { font-size: 13px; color: var(--status-danger); }
.batch-analysis p { margin-top: 8px; }
.batch-analysis blockquote { margin: 10px 0; border-left: 2px solid var(--border-subtle); padding-left: 10px; }
.batch-analysis button { color: var(--accent-olive); }
.batch-settlement { text-align: center; padding: 28px 0; }
.batch-settlement h3 { font-family: var(--font-serif); font-size: 22px; line-height: 1.6; margin: 16px 0; }
.batch-settlement p { font-size: 12px; color: var(--ink-muted); }
.batch-settlement dl { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 24px 0; }
.batch-settlement dt { font-size: 11px; color: var(--ink-muted); }
.batch-settlement dd { font-size: 34px; color: var(--accent-olive); margin-top: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0,0,0,0); }
@media (max-width: 640px) { .wrong-batch-overlay { padding: 0; } .wrong-batch-dialog { height: 100dvh; max-height: 100dvh; border-radius: 0; width: min(600px, 100%); } }
</style>
