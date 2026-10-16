<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { calculateBatchSplit, type ShanbayStudyRatio } from '../services/shanbay'
import { estimateBookCompletion } from '../services/shanbayStudyPresentation'

const props = withDefaults(defineProps<{ batchSize: number; ratio?: ShanbayStudyRatio; disabled: boolean; unlearnedWords?: number; mode?: 'core' | 'notebook' }>(), { unlearnedWords: 0, ratio: '1:3', mode: 'core' })
const emit = defineEmits<{ batch: [size: number]; ratio: [ratio: ShanbayStudyRatio] }>()
const open = ref(false), trigger = ref<HTMLButtonElement | null>(null), panel = ref<HTMLElement | null>(null)
const id = useId(), panelId = `batch-panel-${id}`, descriptionId = `batch-description-${id}`
const placement = ref({ top: '12px', left: '12px', width: '250px' })
const ratios: ShanbayStudyRatio[] = ['1:2', '1:3', '1:4']
const sizes = computed(() => props.mode === 'notebook' ? [5, 10, 15, 20, 30, 40] : [10, 15, 20, 30, 40])
const split = computed(() => calculateBatchSplit(props.batchSize, props.ratio))
const today = ref(Date.now())
const options = computed(() => sizes.value.map(size => ({
  size, review: calculateBatchSplit(size, props.ratio).review,
  completion: estimateBookCompletion(props.unlearnedWords, size, today.value)
})))
let observer: ResizeObserver | undefined
watch(panel, node => { observer?.disconnect(); if (node) { observer = new ResizeObserver(position); observer.observe(node) } })

function position() {
  if (!open.value || !trigger.value || !panel.value) return
  const bounds = trigger.value.getBoundingClientRect(), margin = 12
  const width = Math.min(250, window.innerWidth - margin * 2), height = panel.value.getBoundingClientRect().height
  const below = bounds.bottom + 8
  const top = below + height <= window.innerHeight - margin ? below : Math.max(margin, bounds.top - height - 8)
  placement.value = { top: `${Math.min(top, Math.max(margin, window.innerHeight - height - margin))}px`, left: `${Math.max(margin, Math.min(bounds.right - width, window.innerWidth - width - margin))}px`, width: `${width}px` }
}
async function toggle() {
  if (props.disabled) return
  if (open.value) { close(true); return }
  today.value = Date.now()
  open.value = true; await nextTick(); position(); await nextTick()
  panel.value?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"], [role="option"][aria-selected="true"]')?.focus({ preventScroll: true })
}
function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) void nextTick(() => trigger.value?.focus({ preventScroll: true }))
}
function outside(event: Event) {
  const target = event.target as Node | null
  if (open.value && target && !panel.value?.contains(target) && !trigger.value?.contains(target)) close()
}
function escape(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
}
function chooseBatch(size: number) { if (!props.disabled) { emit('batch', size); close(true) } }
function chooseRatio(ratio: ShanbayStudyRatio) { if (!props.disabled) emit('ratio', ratio) }
function navigate(event: KeyboardEvent, kind: 'ratio' | 'batch', index: number) {
  const keys = kind === 'ratio' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  if (![...keys, 'Home', 'End'].includes(event.key)) return
  event.preventDefault(); if (props.disabled) return
  const length = kind === 'ratio' ? ratios.length : sizes.value.length
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : (index + (event.key === keys[0] ? -1 : 1) + length) % length
  panel.value?.querySelectorAll<HTMLButtonElement>(kind === 'ratio' ? '[role="radio"]' : '[role="option"]')[target]?.focus()
  if (kind === 'ratio') chooseRatio(ratios[target]!)
}
onMounted(() => {
  document.addEventListener('pointerdown', outside, true); document.addEventListener('focusin', outside)
  document.addEventListener('keydown', escape, true); document.addEventListener('scroll', position, true); window.addEventListener('resize', position)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside)
  document.removeEventListener('keydown', escape, true); document.removeEventListener('scroll', position, true); window.removeEventListener('resize', position)
})
</script>

<template>
  <div class="book-batch">
    <button type="button" ref="trigger" class="batch-trigger" :data-testid="mode==='notebook'?'notebook-batch-trigger':'batch-setting-trigger'" :aria-label="mode==='notebook'?'每组复习词数':'词书每组词数'" aria-haspopup="dialog" :aria-expanded="open" :aria-controls="panelId" :aria-describedby="descriptionId" :aria-disabled="disabled" @click="toggle">
      <span>{{ mode==='notebook' ? `每组 ${batchSize} 词` : `新学 ${batchSize} 词 · ${ratio}` }}</span><ChevronDown :size="13" aria-hidden="true" :class="{ expanded: open }" /><span :id="descriptionId" class="study-sr-only">{{ mode==='notebook' ? `每组复习 ${batchSize} 词` : `每组新学 ${split.newWords} 词，复习 ${split.review} 词，共 ${split.total} 词` }}</span>
    </button>
    <Teleport to="body">
      <section v-if="open" :id="panelId" ref="panel" class="shanbay-batch-popover study-theme" :class="{'notebook-batch':mode==='notebook'}" :data-testid="mode==='notebook'?'notebook-batch-panel':'batch-setting-panel'" role="dialog" :aria-label="mode==='notebook'?'生词复习批次设置':'学习批次设置'" :aria-busy="disabled" :style="placement">
        <div v-if="mode==='core'" role="radiogroup" aria-label="新学 : 复习 比例" class="ratio-section"><div class="ratio-chips"><button type="button" v-for="(value, index) in ratios" :key="value" role="radio" :aria-label="`新学与复习 ${value}${value==='1:3'?' 推荐':''}`" :aria-checked="ratio===value" :aria-disabled="disabled" :tabindex="ratio===value?0:-1" @click="chooseRatio(value)" @keydown="navigate($event,'ratio',index)"><strong>{{ value }}</strong><small v-if="value==='1:3'">推荐</small></button></div></div>
        <div role="listbox" aria-label="每组词数" class="batch-options"><button type="button" v-for="({size,review,completion},index) in options" :key="size" role="option" :aria-selected="batchSize===size" :aria-disabled="disabled" :tabindex="batchSize===size?0:-1" @click="chooseBatch(size)" @keydown="navigate($event,'batch',index)"><strong>{{ size }} 词</strong><span v-if="mode==='core'" class="batch-option-details"><span>新 {{ size }} · 复 {{ review }}</span><span class="batch-estimate">{{ completion.label }}</span></span><Check :size="14" aria-hidden="true" :class="{ 'check-hidden': batchSize!==size }" /></button></div>
        <p v-if="mode==='core' && unlearnedWords > 0" class="completion-note">剩余 {{ unlearnedWords }} 词 · 按每天新学估算</p>
      </section>
    </Teleport>
  </div>
</template>

<style scoped>
.book-batch{flex:0 1 auto;min-width:0;max-width:100%;margin-left:auto;}
.batch-trigger{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;max-width:100%;padding:8px 12px;border:1px solid var(--study-border);border-radius:999px;background:var(--study-surface-2);color:var(--study-secondary-label);font-size:.8125rem;line-height:1.5;text-align:left;}
.batch-trigger>span:not(.study-sr-only){min-width:0;overflow-wrap:anywhere;}.batch-trigger>svg{flex-shrink:0;color:var(--study-link);}.batch-trigger .expanded{transform:rotate(180deg);}
.shanbay-batch-popover{position:fixed;z-index:180;padding:8px;border:1px solid var(--study-border);border-radius:12px;background:var(--study-surface);box-shadow:0 4px 16px rgba(0,0,0,.08);max-height:calc(100dvh - 24px - env(safe-area-inset-bottom,0px));overflow-y:auto;overscroll-behavior:contain;}
.ratio-section{margin-bottom:6px;}.ratio-chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;padding:2px;border-radius:8px;background:var(--study-surface-2);}.ratio-chips button{min-height:28px;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:3px;padding:3px 4px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--study-secondary-label);font-size:.75rem;line-height:1.5;}.ratio-chips strong{font-weight:600;}.ratio-chips small{font-size:.5625rem;line-height:1.5;color:var(--study-link);}
.ratio-chips [aria-checked="true"]{border-color:var(--study-border);background:var(--study-card);color:var(--study-link);box-shadow:0 1px 2px rgba(28,25,23,.04);}
.batch-options{display:grid;gap:0;}.batch-options button{display:grid;grid-template-columns:auto minmax(0,1fr) 14px;align-items:center;gap:6px;min-height:44px;width:100%;padding:5px 8px;border:0;border-radius:7px;background:transparent;color:var(--study-label);text-align:left;}.batch-options strong{font-size:.8125rem;line-height:1.5;font-weight:600;}.batch-options span{font-size:.6875rem;line-height:1.5;text-align:right;color:var(--study-tertiary-label);overflow-wrap:anywhere;}.notebook-batch .batch-options button{grid-template-columns:1fr 14px;}.batch-option-details{display:grid;gap:1px;min-width:0;}.batch-option-details>span{white-space:nowrap;}.completion-note{margin:6px 8px 2px;font-size:.6875rem;line-height:1.5;color:var(--study-secondary-label);}.batch-options [aria-selected="true"]{background:var(--study-again-fill);color:var(--study-link);}.check-hidden{visibility:hidden;}
[aria-disabled="true"]{opacity:.6;cursor:wait;}button:active:not([aria-disabled="true"]){transform:scale(.985);}
@media(prefers-reduced-motion:no-preference){.batch-trigger>svg{transition:transform .16s ease;}button{transition:background .16s ease;}}
</style>
