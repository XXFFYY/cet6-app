<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, LoaderCircle, Send, Sparkles, Volume2, X } from 'lucide-vue-next'
import type { ListeningTranscriptSentence } from '../types/paper'
import {
  askListeningCoachFollowUp, getCachedListeningCoachReport, getOrGenerateListeningCoachReport,
  type AIListeningCoachReport, type ListeningCoachMessage
} from '../services/aiListeningCoach'
import { renderMarkdown } from '../utils/renderMarkdown'
import { useStudySheet } from '../composables/useStudySheet'

const props = defineProps<{ sentence: ListeningTranscriptSentence }>()
const emit = defineEmits<{ close: []; play: [sentence: ListeningTranscriptSentence] }>()
const dialog = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const conversationEnd = ref<HTMLElement | null>(null)
const report = ref<AIListeningCoachReport | null>(null)
const loading = ref(false)
const error = ref('')
const messages = ref<ListeningCoachMessage[]>([])
const question = ref('')
const asking = ref(false)
const pendingQuestion = ref('')
const answerError = ref('')
const dragY = ref(0)
let dragStart: { id: number; y: number } | null = null
let generation = 0
const chips = ['为什么听不到辅音尾音？', '请标出这句的逻辑重音', '慢速拆解发音连缀']
const renderedMessages = computed(() => messages.value.map(message => ({ ...message, html: renderMarkdown(message.content) })))

async function loadReport() {
  const token = ++generation
  const sentence = { sentence_id: props.sentence.sentence_id, text: props.sentence.text }
  error.value = ''
  report.value = getCachedListeningCoachReport(sentence)
  if (report.value) { loading.value = false; return }
  loading.value = true
  try {
    const result = await getOrGenerateListeningCoachReport(sentence)
    if (token === generation) report.value = result
  } catch {
    if (token === generation) error.value = '暂时没能获取听音分析，请重试。'
  } finally { if (token === generation) loading.value = false }
}

async function revealLastMessage() {
  await nextTick()
  conversationEnd.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function ask(text = question.value) {
  const trimmed = text.trim()
  if (!trimmed || !report.value || asking.value) return
  const token = generation
  asking.value = true
  pendingQuestion.value = trimmed
  question.value = ''
  answerError.value = ''
  void revealLastMessage()
  try {
    const answer = await askListeningCoachFollowUp({ sentenceText: props.sentence.text, report: report.value, history: [...messages.value], userQuestion: trimmed })
    if (token !== generation) return
    messages.value.push({ role: 'user', content: trimmed }, { role: 'assistant', content: answer })
  } catch {
    if (token === generation) {
      answerError.value = '这次回复未能完成，问题已保留，可以重新发送。'
      question.value = trimmed
    }
  } finally {
    if (token === generation) { asking.value = false; pendingQuestion.value = ''; void revealLastMessage() }
  }
}

watch(() => [props.sentence.sentence_id, props.sentence.text], () => {
  messages.value = []; question.value = ''; asking.value = false; pendingQuestion.value = ''; answerError.value = ''
  void loadReport()
}, { immediate: true })
onBeforeUnmount(() => { generation++ })

function startDrag(event: PointerEvent) {
  if (event.button !== 0) return
  dragStart = { id: event.pointerId, y: event.clientY }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function moveDrag(event: PointerEvent) {
  if (event.pointerId === dragStart?.id) dragY.value = Math.max(0, event.clientY - dragStart.y)
}
function endDrag(event: PointerEvent) {
  if (event.pointerId !== dragStart?.id) return
  if (event.type === 'pointerup' && dragY.value > 90) emit('close')
  dragStart = null; dragY.value = 0
}

useStudySheet(dialog, event => {
  if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); emit('close') }
}, () => closeButton.value?.focus({ preventScroll: true }), () => {})
</script>

<template>
  <Teleport to="body">
    <Transition name="coach-sheet" appear>
    <div class="listening-coach-overlay" @click.self="emit('close')">
      <section ref="dialog" class="listening-coach-sheet" role="dialog" aria-modal="true" aria-labelledby="listening-coach-title"
        :class="{ dragging: dragY > 0 }" :style="dragY ? { transform: `translateY(${dragY}px)` } : undefined">
        <div class="coach-drag-area" aria-hidden="true" @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="endDrag" @lostpointercapture="endDrag"><span></span></div>
        <header class="coach-header">
          <h2 id="listening-coach-title"><Sparkles :size="18" /> 原声透镜</h2>
          <button ref="closeButton" class="coach-icon-button" aria-label="关闭原声透镜" @click="emit('close')"><X :size="20" /></button>
        </header>
        <div class="coach-scroll">
          <div class="coach-sentence-card">
            <p lang="en">{{ sentence.text }}</p>
            <button class="coach-replay" @click="emit('play', sentence)"><Volume2 :size="17" /> 听原句</button>
          </div>
          <div v-if="loading" class="coach-status" role="status"><LoaderCircle :size="18" class="coach-spinner" /> 原声透镜正在剖析…</div>
          <div v-else-if="error" class="coach-status" role="alert"><p>{{ error }}</p><button class="coach-retry" @click="loadReport">重新分析</button></div>
          <template v-else-if="report">
            <section class="coach-section">
              <h3>连读与听音线索</h3>
              <p class="coach-caption">以下是基于原文的常见读法，实际发音以录音为准。</p>
              <div class="coach-phenomena">
                <details v-for="(item, index) in report.phonetics" :key="index" class="coach-phenomenon" :class="`phenomenon-${item.type}`">
                  <summary><span class="coach-phonetic-badge">{{ item.label }}</span><span lang="en">{{ item.tokens }}</span><span v-if="item.ipa" class="coach-ipa">{{ item.ipa }}</span><ChevronDown :size="14" /></summary>
                  <p>{{ item.explanation }}</p>
                </details>
                <p v-if="!report.phonetics.length" class="coach-caption">这句可先抓住重读词，再跟随录音模仿节奏。</p>
              </div>
            </section>
            <section class="coach-section coach-tip-card"><h3>这句怎么听</h3><p>{{ report.listening_key_tips }}</p></section>
            <section class="coach-section"><h3>按意群拆开</h3><ol class="coach-chunks"><li v-for="(chunk, index) in report.chunk_breakdown" :key="index"><p lang="en">{{ chunk.en }}</p><span>{{ chunk.zh }}</span></li></ol></section>
            <section class="coach-section coach-conversation" aria-label="原声透镜答疑">
              <h3>深入追问</h3>
              <div class="coach-question-chips"><button v-for="chip in chips" :key="chip" :disabled="asking" @click="ask(chip)">{{ chip }}</button></div>
              <div class="coach-messages" aria-live="polite" aria-relevant="additions text">
                <article v-for="(message, index) in renderedMessages" :key="index" class="coach-message" :class="message.role"><strong>{{ message.role === 'user' ? '你' : '原声透镜' }}</strong><div class="coach-markdown" v-html="message.html"></div></article>
                <article v-if="asking" class="coach-message user"><strong>你</strong><p>{{ pendingQuestion }}</p></article>
                <p v-if="asking" class="coach-answer-status" role="status"><LoaderCircle :size="14" class="coach-spinner" /> 原声透镜正在剖析…</p>
              </div>
              <p v-if="answerError" class="coach-answer-error" role="alert">{{ answerError }}</p>
              <span ref="conversationEnd"></span>
            </section>
          </template>
        </div>
        <form class="coach-composer" @submit.prevent="ask()">
          <label class="coach-input-label" for="listening-coach-question">关于这句，你想问什么？</label>
          <div><textarea id="listening-coach-question" v-model="question" rows="2" maxlength="2000" :disabled="!report || asking" placeholder="向原声透镜提问，例如：为什么这里听不到 t？" @keydown.ctrl.enter.prevent="ask()" @keydown.meta.enter.prevent="ask()"></textarea><button type="submit" :disabled="!report || asking || !question.trim()" aria-label="发送给原声透镜"><Send :size="19" /></button></div>
        </form>
      </section>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.listening-coach-overlay { position: fixed; inset: 0; z-index: 1600; display: flex; align-items: flex-end; justify-content: center; background: rgba(25,29,25,.32); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); padding: 20px 20px 0; }
.listening-coach-sheet { width: min(680px,100%); max-height: min(90dvh,960px); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--border-subtle); border-bottom: 0; border-radius: 24px 24px 0 0; background: var(--surface-subtle,#faf9f6); color: var(--ink-primary,#292d27); box-shadow: 0 -12px 70px rgba(20,30,20,.2); transition: transform .22s ease; }
.listening-coach-sheet.dragging { transition: none; }
.coach-sheet-enter-active, .coach-sheet-leave-active { transition: opacity .22s ease; }
.coach-sheet-enter-active .listening-coach-sheet, .coach-sheet-leave-active .listening-coach-sheet { transition: transform .22s ease; }
.coach-sheet-enter-from, .coach-sheet-leave-to { opacity: 0; }
.coach-sheet-enter-from .listening-coach-sheet, .coach-sheet-leave-to .listening-coach-sheet { transform: translateY(100%); }
.coach-drag-area { display: grid; place-items: center; height: 24px; flex-shrink: 0; touch-action: none; cursor: grab; }
.coach-drag-area span { width: 38px; height: 4px; border-radius: 8px; background: var(--control-track); }
.coach-header { display: flex; align-items: center; justify-content: space-between; padding: 0 20px 10px; flex-shrink: 0; }
.coach-header h2 { display: flex; align-items: center; gap: 8px; font-size: 17px; font-weight: 650; color: var(--accent-olive,#5a7359); }
.coach-icon-button { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: rgba(90,115,89,.07); }
.coach-scroll { overflow-y: auto; overscroll-behavior: contain; min-height: 0; padding: 0 22px 12px; }
.coach-sentence-card { padding: 17px; background: rgba(90,115,89,.07); border-radius: 16px; }
.coach-sentence-card > p { font-family: var(--font-serif,Georgia,serif); font-size: 18px; line-height: 1.65; overflow-wrap: anywhere; }
.coach-replay { display: inline-flex; gap: 7px; align-items: center; min-height: 44px; color: var(--accent-olive,#5a7359); font-size: 13px; }
.coach-status { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 30px 0; font-size: 14px; color: var(--ink-secondary,#666); }
.coach-spinner { animation: coach-spin 1.2s linear infinite; flex-shrink: 0; }
@keyframes coach-spin { to { transform: rotate(360deg); } }
.coach-retry { min-height: 44px; padding: 8px 14px; border-radius: 10px; background: rgba(90,115,89,.1); color: var(--accent-olive,#5a7359); }
.coach-section { margin-top: 22px; }
.coach-section h3 { margin-bottom: 8px; font-size: 14px; font-weight: 650; }
.coach-caption { font-size: 12px; line-height: 1.6; color: var(--ink-secondary,#666); }
.coach-phenomena { display: grid; gap: 8px; margin-top: 12px; }
.coach-phenomenon { border: 1px solid var(--border-whisper,#e3e5dc); border-radius: 12px; overflow: hidden; }
.coach-phenomenon summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; min-height: 48px; padding: 9px 11px; cursor: pointer; list-style: none; font-size: 14px; }
.coach-phenomenon summary::-webkit-details-marker { display: none; }
.coach-phenomenon summary > svg { margin-left: auto; }
.coach-phenomenon[open] summary > svg { transform: rotate(180deg); }
.coach-phenomenon > p { padding: 0 13px 13px; font-size: 13px; line-height: 1.8; color: var(--ink-secondary,#666); white-space: pre-wrap; }
.coach-phonetic-badge { padding: 3px 8px; border-radius: 20px; background: var(--accent-olive-bg); color: var(--accent-olive); font-size: 11px; }
.phenomenon-weak .coach-phonetic-badge { background: var(--accent-amber-bg); color: var(--accent-amber); }
.phenomenon-loss_of_plosion .coach-phonetic-badge, .phenomenon-elision .coach-phonetic-badge { background: var(--accent-terracotta-bg); color: var(--status-danger); }
.phenomenon-assimilation .coach-phonetic-badge { background: var(--accent-purple-bg); color: var(--accent-purple); }
.phenomenon-stress .coach-phonetic-badge { background: var(--accent-blue-bg); color: var(--accent-blue); }
.coach-ipa { font-family: 'Arial',sans-serif; color: var(--ink-secondary,#666); overflow-wrap: anywhere; }
.coach-tip-card { padding: 15px; border-radius: 14px; background: rgba(214,179,92,.1); }
.coach-tip-card > p { font-size: 14px; line-height: 1.8; white-space: pre-wrap; }
.coach-chunks { display: grid; gap: 9px; list-style: none; padding: 0; }
.coach-chunks li { border-left: 2px solid var(--accent-olive-border); padding-left: 12px; font-size: 14px; line-height: 1.65; }
.coach-chunks li p { font-family: var(--font-serif,Georgia,serif); }
.coach-chunks li span { color: var(--ink-secondary,#666); font-size: 12px; }
.coach-question-chips { display: flex; flex-wrap: wrap; gap: 7px; }
.coach-question-chips button { min-height: 44px; padding: 8px 11px; border-radius: 12px; background: rgba(90,115,89,.07); color: var(--accent-olive,#5a7359); text-align: left; font-size: 12px; }
.coach-messages { display: grid; gap: 12px; margin-top: 15px; }
.coach-message { border-radius: 13px; padding: 13px; background: var(--surface-card); font-size: 14px; overflow-wrap: anywhere; }
.coach-message.user { background: rgba(90,115,89,.07); }
.coach-message > strong { display: block; color: var(--accent-olive,#5a7359); font-size: 11px; margin-bottom: 7px; }
.coach-markdown { line-height: 1.8; white-space: pre-wrap; }
.coach-markdown :deep(p + p), .coach-markdown :deep(ul), .coach-markdown :deep(ol), .coach-markdown :deep(h4) { margin-top: 8px; }
.coach-markdown :deep(ul), .coach-markdown :deep(ol) { padding-left: 22px; }
.coach-markdown :deep(code) { background: rgba(90,115,89,.08); border-radius: 4px; padding: 2px 4px; }
.coach-markdown :deep(pre) { white-space: pre-wrap; }
.coach-answer-status { display: flex; align-items: center; gap: 7px; color: var(--ink-secondary,#666); font-size: 12px; }
.coach-answer-error { color: var(--accent-terracotta,#a0503d); font-size: 12px; line-height: 1.6; margin-top: 10px; }
.coach-composer { border-top: 1px solid var(--border-whisper,#e3e5dc); padding: 12px 22px max(16px,env(safe-area-inset-bottom)); flex-shrink: 0; background: var(--surface-subtle,#faf9f6); }
.coach-input-label { font-size: 11px; color: var(--ink-secondary,#666); }
.coach-composer > div { display: flex; gap: 9px; align-items: flex-end; margin-top: 7px; }
.coach-composer textarea { width: 100%; min-width: 0; min-height: 60px; max-height: 120px; resize: vertical; border-radius: 12px; padding: 10px 12px; border: 1px solid var(--border-whisper,#e3e5dc); background: var(--surface-card); font: inherit; font-size: 16px; line-height: 1.5; color: inherit; }
.coach-composer button { display: grid; place-items: center; width: 44px; height: 44px; flex-shrink: 0; border-radius: 12px; background: var(--accent-olive,#5a7359); color: var(--ink-inverse); }
.coach-composer button:disabled, .coach-question-chips button:disabled { opacity: .4; }
.coach-icon-button:focus-visible, .coach-replay:focus-visible, .coach-phenomenon summary:focus-visible, .coach-question-chips button:focus-visible, .coach-composer textarea:focus-visible { outline: 2px solid var(--accent-olive,#5a7359); outline-offset: 3px; }
@media (max-width: 600px) { .listening-coach-overlay { padding: 0; } .listening-coach-sheet { max-height: 92dvh; } .coach-header { padding-inline: 16px; } .coach-scroll { padding-inline: 16px; } .coach-composer { padding-inline: 16px; } }
@media (prefers-reduced-motion: reduce) { .listening-coach-sheet, .coach-spinner, .coach-sheet-enter-active, .coach-sheet-leave-active, .coach-sheet-enter-active .listening-coach-sheet, .coach-sheet-leave-active .listening-coach-sheet { animation: none; transition: none; } }
</style>
