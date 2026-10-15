<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, Check, ChevronRight, RotateCcw, Sparkles, Volume2 } from 'lucide-vue-next'
import { createStudyDurationTracker } from '../services/studyDuration'
import { formatStudyTime } from '../services/shanbayStudyPresentation'
import { useDashboardStore } from '../stores/dashboardStore'
import { localStudyDate } from '../services/shanbay'
import { isSingleWord, playWordAudio, stopWordAudio } from '../services/speech'
import { calcNextReview, formatReviewTime, saveReviewResult, stageLabel, STAGE_INTERVALS_DAYS, type ReviewAction } from '../services/ebbinghaus'
import { normalizeWordEntry, getDB, markNotebookDailyCompletion, type WordEntry } from '../services/storage'
import { clozeMask, splitReviewContext } from '../services/reviewContext'
import { parseDictionaryDefinitions } from '../services/definitions'
import { usePaperStore, type ReviewResumeState } from '../stores/paperStore'
import type { VocabularySourceContext } from '../types/paper'
import { vocabularyContextLabel, vocabularyContexts } from '../services/vocabularyContext'

const props = defineProps<{ words: WordEntry[]; isEarly?: boolean; resumeState?: ReviewResumeState | null }>()
const emit = defineEmits<{ close: []; reviewed: [entry: WordEntry]; context: [] }>()
const store = usePaperStore()
const resume = props.resumeState
const sessionDate=resume?.date || localStudyDate()
const elapsedSeconds=ref(0),dashboard=useDashboardStore()
let durationStopped=false
const duration=createStudyDurationTracker({kind:'vocabulary',active:()=>!durationStopped&&!document.hidden&&!dashboard.checkInOpen,display:seconds=>elapsedSeconds.value=seconds})
function syncDuration(){duration.sync()}
function stopDuration(){void duration.stop()}
watch(()=>dashboard.checkInOpen,syncDuration)
const sessionId = resume?.sessionId || `review_${Date.now()}_${Math.random().toString(36).slice(2)}`
const queue = ref((resume?.queue || props.words).map(item => normalizeWordEntry({ ...item })))
const batchTotal = resume?.batchTotal ?? queue.value.length
const mode = ref<'flashcard' | 'cloze'>(resume?.mode || 'flashcard')
const revealed = ref(resume?.revealed || false)
const saving = ref(false)
const error = ref(resume?.error || '')
const retryWords = ref(new Set<string>(resume?.retryWords))
const completedEntries = ref<WordEntry[]>(resume?.completedEntries || [])
const attempts = ref(resume?.attempts || 0)
const feedback = ref(resume?.feedback || '')
const dialog = ref<HTMLElement | null>(null)
const card = ref<HTMLElement | null>(null)
const completionButton = ref<HTMLButtonElement | null>(null)
const current = computed(() => queue.value[0])
const completed = computed(() => completedEntries.value.length)
const finished = computed(() => !current.value)
const progress = computed(() => batchTotal ? Math.round(completed.value / batchTotal * 100) : 100)
const parts = computed(() => current.value ? splitReviewContext(current.value.sentence_context, current.value.word, current.value.lemma) : [])
const hasTarget = computed(() => parts.value.some(part => part.isTarget))
const pos = computed(() => [...new Set(parseDictionaryDefinitions(current.value?.sense_zh || '').map(item => item.pos).filter(Boolean))].join(' / ') || '未标注')
const nextDue = computed(() => {
  const times = completedEntries.value.filter(item => item.stage! < 6).map(item => item.next_review_at!)
  return times.length ? Math.min(...times) : null
})
const mastered = computed(() => completedEntries.value.filter(item => item.stage === 6).length)
const contexts = computed(() => current.value ? vocabularyContexts(current.value) : [])
let previousFocus: HTMLElement | null = null
let previousOverflow = ''
let backgroundElements: { element: HTMLElement; inert: boolean }[] = []

function playCurrentWord() {
  if (current.value) playWordAudio(current.value.word)
}

// A one-word retry queue also replaces the card and should pronounce it again.
watch(current, entry => {
  if (entry && isSingleWord(entry.word)) playCurrentWord()
  else stopWordAudio()
}, { immediate: true })

function changeMode(value: 'flashcard' | 'cloze') {
  if (saving.value || store.contextJumpLoading || mode.value === value) return
  mode.value = value
  revealed.value = false
  void nextTick(() => card.value?.focus({ preventScroll: true }))
}

function reveal() {
  if (saving.value || store.contextJumpLoading || finished.value) return
  const wasRevealed = revealed.value
  // Flashcards can be flipped back; a cloze answer stays visible once revealed.
  revealed.value = mode.value === 'flashcard' ? !revealed.value : true
  if (!wasRevealed && revealed.value) playCurrentWord()
}
function clickCard(){if(!revealed.value)reveal()}

function intervalHint(action: ReviewAction): string {
  if (!current.value) return ''
  const result = calcNextReview(current.value.stage || 0, action, 0)
  if (result.isMastered && action === 'good') return '进入已掌握'
  const hours = result.nextReviewAt / 3_600_000
  return `${hours < 24 ? `${hours} 小时` : `${hours / 24} 天`}后复习`
}

async function rate(action: ReviewAction) {
  const entry = current.value
  if (!entry || !revealed.value || saving.value || store.contextJumpLoading) return
  saving.value = true
  error.value = ''
  try {
    const ratingDate=localStudyDate()
    const updated = await saveReviewResult(entry.word, action)
    queue.value.shift()
    attempts.value++
    if (action === 'good') {
      completedEntries.value.push(updated)
      void markNotebookDailyCompletion(entry.word,ratingDate).catch(()=>{})
      feedback.value = `「${entry.word}」已掌握，本组还剩 ${queue.value.length} 个词。`
    } else {
      retryWords.value.add(entry.word)
      queue.value.push(updated)
      feedback.value = `「${entry.word}」已放回组末，稍后再练。`
    }
    revealed.value = false
    void saveResume()
    emit('reviewed', updated)
    await nextTick()
    if (finished.value) completionButton.value?.focus()
    else card.value?.focus({ preventScroll: true })
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存失败，请重试；当前卡片会保留'
  } finally {
    saving.value = false
  }
}

function close() {
  if (!saving.value && !store.contextJumpLoading) {durationStopped=true;void duration.stop();void saveResume();emit('close')}
}

function snapshot(modalOpen=false):ReviewResumeState {
  return JSON.parse(JSON.stringify({sessionId,date:sessionDate,updatedAt:Date.now(),currentCardIndex:attempts.value,queue:queue.value,batchTotal,completedEntries:completedEntries.value,retryWords:[...retryWords.value],attempts:attempts.value,mode:mode.value,revealed:revealed.value,isEarly:!!props.isEarly,feedback:feedback.value,error:error.value,scrollTop:dialog.value?.querySelector('.review-scroll-body')?.scrollTop||0,modalOpen}))
}
async function saveResume(){const state=snapshot();try{const db=await getDB();await db.put('settings',state,'dashboard:notebook-resume')}catch{/* The saved word score remains authoritative. */}}
async function viewContext(source: VocabularySourceContext) {
  if (!current.value || saving.value || store.contextJumpLoading) return
  emit('context')
  store.reviewResumeState = snapshot(true)
  void saveResume()
  if (!await store.jumpToContextSource(source, current.value.word)) {
    store.reviewResumeState = null
    store.vocabularyReturnState = null
    error.value = store.contextLocationError
  }
}

function handleKey(event: KeyboardEvent) {
  if(document.querySelector('dialog[open]'))return
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') || [])]
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    return
  }
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
  const target = event.target instanceof HTMLElement ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if(window.getSelection()?.toString())return
  const action = ({ '1': 'again', '2': 'hard', '3': 'good' } as const)[event.key as '1' | '2' | '3']
  if (action) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) void rate(action)
  } else if (event.code === 'Space' || event.key === 'Enter') {
    // Buttons keep their native keyboard activation (mode, return, rating).
    if (target?.closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) reveal()
  }
}

onMounted(() => {
  duration.start();document.addEventListener('visibilitychange',syncDuration);window.addEventListener('pagehide',stopDuration)
  previousFocus = document.activeElement as HTMLElement | null
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  // The modal is teleported outside #app so background navigation can be inert.
  const app = document.getElementById('app')
  if (app) {
    backgroundElements = [{ element: app, inert: app.inert }]
    app.inert = true
  }
  window.addEventListener('keydown', handleKey, true)
  if (finished.value) completionButton.value?.focus()
  else card.value?.focus({ preventScroll: true })
  if (resume) {
    const body = dialog.value?.querySelector('.review-scroll-body')
    if (body) body.scrollTop = resume.scrollTop
  }
})

onBeforeUnmount(() => {
  durationStopped=true;void duration.stop();document.removeEventListener('visibilitychange',syncDuration);window.removeEventListener('pagehide',stopDuration)
  void saveResume()
  stopWordAudio()
  window.removeEventListener('keydown', handleKey, true)
  backgroundElements.forEach(({ element, inert }) => { element.inert = inert })
  document.body.style.overflow = previousOverflow
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <div class="review-overlay study-theme">
      <section ref="dialog" class="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title" :aria-busy="saving || store.contextJumpLoading" :data-session-id="sessionId" :data-card-index="attempts">
        <header class="review-header">
          <button class="return-button" :disabled="saving" @click="close"><ArrowLeft :size="16" /> 返回词本</button>
          <time class="review-brand" :aria-label="`今日背单词累计时长 ${formatStudyTime(elapsedSeconds)}`">今日累计 {{ formatStudyTime(elapsedSeconds) }}</time>
        </header>

        <template v-if="current">
          <div class="review-scroll-body">
            <div class="session-heading">
              <div>
                <p class="eyebrow">{{ isEarly ? '自由复习' : '今日复习' }}</p>
                <h2 id="review-title">让原句唤醒记忆</h2>
              </div>
              <span class="session-count">本组掌握 <strong>{{ completed }}</strong> / {{ batchTotal }}</span>
            </div>
            <div class="session-progress" role="progressbar" :aria-valuenow="completed" :aria-valuemax="batchTotal" :aria-valuemin="0" aria-label="本组掌握进度">
              <span :style="{ width: `${progress}%` }"></span>
            </div>

            <div class="mode-switch" aria-label="复习模式">
              <button :aria-pressed="mode === 'flashcard'" :class="{ active: mode === 'flashcard' }" :disabled="saving" @click="changeMode('flashcard')">语境翻转闪卡</button>
              <button :aria-pressed="mode === 'cloze'" :class="{ active: mode === 'cloze' }" :disabled="saving" @click="changeMode('cloze')">原句挖空召回</button>
            </div>

            <div class="stage-overview">
              <div class="stage-nodes" :aria-label="stageLabel(current.stage)">
                <span v-for="(days, index) in STAGE_INTERVALS_DAYS.slice(1)" :key="days" class="stage-node" :class="{ reached: (current.stage || 0) >= index + 1, current: current.stage === index + 1 }" :title="`Stage ${index + 1} · ${days}天`"><span>{{ days }}</span></span>
              </div>
              <p class="stage-caption">{{ stageLabel(current.stage) }}</p>
            </div>

            <div ref="card" class="recall-card" :class="{ 'is-revealed': revealed }" :role="revealed?'group':'button'" tabindex="0" :aria-label="revealed?'单词释义与原句':mode === 'flashcard'?'翻转查看释义':'查看原句答案'" :aria-expanded="revealed" :aria-disabled="saving" @click="clickCard">
              <div class="card-content" :key="`${current.word}-${mode}-${revealed}`">
                <p class="card-kicker">{{ mode === 'cloze' ? 'CONTEXT RECALL · 原句召回' : revealed ? 'MEANING · 语境释义' : 'WORD IN CONTEXT · 真题语境' }}</p>
                <div v-if="mode === 'flashcard' || revealed" class="recall-word-heading"><h3 class="recall-word" :class="{'selectable-text':revealed}">{{ current.word }}</h3><button v-if="isSingleWord(current.word)" class="word-audio-button" :aria-label="`播放 ${current.word} 发音`" title="单词发音" @click.stop="playCurrentWord"><Volume2 :size="21" /></button></div>
                <div v-if="mode === 'cloze' && !revealed" class="meaning-hint"><span>词义提示</span><p>{{ current.sense_zh || '暂无释义，请根据原句回忆' }}</p></div>
                <div v-if="revealed" class="answer-panel">
                  <p v-if="current.sense_zh" class="answer-meaning selectable-text">{{ current.sense_zh }}</p>
                  <p v-else class="answer-meaning selectable-text">暂无释义，可先结合原句记忆</p>
                  <dl class="word-details">
                    <div><dt>原形</dt><dd>{{ current.lemma || current.word }}</dd></div>
                    <div><dt>词性</dt><dd>{{ pos }}</dd></div>
                    <div><dt>阶段</dt><dd>{{ stageLabel(current.stage) }}</dd></div>
                  </dl>
                </div>
                <p class="context-label">真题原句</p>
                <p v-if="current.sentence_context" class="recall-context" :class="{'selectable-text':revealed}" lang="en"><template v-for="(part, index) in parts" :key="index"><span v-if="part.isTarget" :class="mode === 'cloze' && !revealed ? 'cloze-blank' : 'target-word'">{{ mode === 'cloze' && !revealed ? clozeMask(part.text) : part.text }}</span><template v-else>{{ part.text }}</template></template></p>
                <p v-else class="missing-context">这条收藏尚未附带原句，可先用词义提示记忆。</p>
                <p v-if="mode === 'cloze' && !hasTarget && !revealed" class="fallback-blank">[ 填空 ]<span v-if="current.sentence_context">原句未含目标词，请按释义回忆</span></p>
                <button v-if="revealed&&mode==='flashcard'" type="button" class="flip-back-button" :disabled="saving" @click.stop="reveal">翻回单词正面</button>
                <p class="flip-hint">{{ revealed ? '可长按复制正文 · 请按记忆程度自评' : '点击卡片，或按 Space / Enter 揭晓' }}</p>
              </div>
            </div>

            <div class="review-meta">
              <span>累计复习 {{ current.review_count }} 次 · 待巩固 {{ current.lapse_count || 0 }} 次</span>
              <span v-if="retryWords.has(current.word)" class="retry-badge"><RotateCcw :size="12" /> 组末再练</span>
            </div>
            <div v-if="revealed && contexts.length" class="review-context-links">
              <button v-for="(source, index) in contexts" :key="index" class="view-context-button" :disabled="saving || store.contextJumpLoading" @click="viewContext(source)">📖 查看真题语境<span>{{ vocabularyContextLabel(source) }}</span></button>
            </div>
            <p v-else-if="revealed" class="missing-context">暂无原文定位</p>
            <button v-if="!revealed" class="reveal-button" :disabled="saving" @click="reveal">{{ revealed ? (mode === 'flashcard' ? '翻回正面' : '答案已揭晓') : '查看答案' }}<ChevronRight :size="15" /></button>
          </div>

          <footer class="review-controls">
            <p class="rating-guide">{{ saving ? '正在保存复习记录…' : revealed ? '根据刚才的回忆，自评一次' : '先回忆，再揭晓答案并自评' }}</p>
            <div class="rating-buttons">
              <button class="rating-button again" :disabled="!revealed || saving" @click="rate('again')"><span><kbd>1</kbd> 忘记</span><small>组末再练 · 明天复习</small></button>
              <button class="rating-button hard" :disabled="!revealed || saving" @click="rate('hard')"><span><kbd>2</kbd> 模糊</span><small>组末再练 · {{ intervalHint('hard') }}</small></button>
              <button class="rating-button good" :disabled="!revealed || saving" @click="rate('good')"><span><kbd>3</kbd> 掌握</span><small>{{ intervalHint('good') }}</small></button>
            </div>
            <p class="loop-note">标记忘记的词会在组末再次巩固。</p>
            <p v-if="error" class="review-error" role="alert">{{ error }}。请重试，当前卡片已保留。</p>
          </footer>
          <p class="sr-only" role="status" aria-live="polite">{{ feedback }}</p>
        </template>

        <div v-else class="completion-card">
          <div class="completion-seal"><Check :size="36" :stroke-width="1.5" /></div>
          <p class="eyebrow">SESSION COMPLETE</p>
          <h2 id="review-title">{{ batchTotal ? '恭喜，本组全绿！' : '这一组没有待复习词' }}</h2>
          <p class="completion-description">{{ batchTotal ? '每一个词，都在原句里重新记住了。' : '返回词本，收藏单词或选择自由复习。' }}</p>
          <div class="completion-stats">
            <div><strong>{{ completed }}</strong><span>本组掌握</span></div>
            <div><strong>{{ attempts }}</strong><span>回忆次数</span></div>
            <div><strong>{{ retryWords.size }}</strong><span>攻克难词</span></div>
          </div>
          <div v-if="batchTotal" class="next-review-preview">
            <Sparkles :size="18" />
            <div><p v-if="nextDue">本组下次复习：{{ formatReviewTime(nextDue) }}</p><p v-else>本组单词已全部进入「已掌握」阶段</p><span>{{ mastered ? `${mastered} 个词已完成周期复习。` : '今日进度已记录。' }} 可以在词本自由复习，继续巩固。</span></div>
          </div>
          <button ref="completionButton" class="finish-button" @click="close">返回词本 <ArrowLeft :size="16" /></button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.review-overlay { position: fixed; inset: 0; z-index: 10000; background: var(--study-scrim); display: flex; justify-content: center; align-items: center; padding: 24px; overflow: hidden; overscroll-behavior: contain; }
.review-dialog { display: flex; flex-direction: column; width: 100%; height: 100%; max-width: 720px; max-height: calc(100dvh - 48px); overflow: hidden; background: var(--study-surface); color: var(--study-label); border-radius: 22px; padding: 24px 32px 28px; box-shadow: 0 20px 70px rgba(46, 43, 39, .18); }
.review-scroll-body { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding: 4px 4px 8px; }
.review-controls { flex-shrink: 0; position: sticky; bottom: 0; background: var(--study-surface); z-index: 10; border-top: 1px solid rgba(0, 0, 0, .06); padding-top: 12px; }
.review-header { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 24px; }
.return-button { display: inline-flex; align-items: center; gap: 6px; color: var(--study-secondary-label); font-size: 0.8125rem; min-height: 44px; }
.review-brand { color: var(--study-secondary-label); font-size: 0.8125rem; letter-spacing: 1.5px; }
.session-heading { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
.eyebrow { color: var(--study-secondary-label); font-size: 0.8125rem; letter-spacing: 1.6px; margin-bottom: 7px; }
.session-heading h2 { font-family: var(--font-serif); font-size: 1.5625rem; font-weight: 600; }
.session-count { font-size: 0.8125rem; color: var(--study-secondary-label); white-space: nowrap; }
.session-count strong { font-size: 1.25rem; color: var(--study-good); }
.session-progress { height: 4px; background: var(--study-fill); border-radius: 8px; overflow: hidden; margin: 14px 0 22px; }
.session-progress span { display: block; height: 100%; background: var(--study-good); transition: width .2s; }
.mode-switch { display: flex; padding: 4px; gap: 4px; background: var(--study-surface-2); border: 1px solid rgba(0, 0, 0, .05); border-radius: 11px; }
.mode-switch button { flex: 1; min-height: 44px; border-radius: 8px; font-size: 0.8125rem; color: var(--study-secondary-label); }
.mode-switch button.active { background: var(--study-card); color: var(--study-label); font-weight: 600; box-shadow: 0 1px 4px rgba(0, 0, 0, .05); }
.stage-overview { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 22px 0 12px; }
.stage-nodes { display: flex; gap: 5px; }
.stage-node { width: 27px; height: 17px; display: flex; align-items: center; justify-content: center; border-radius: 20px; border: 1px solid #d7d9cd; background: var(--study-surface-2); color: var(--study-secondary-label); font-size: 0.8125rem; }
.stage-node.reached { border-color: var(--study-good); background: var(--study-good); color: white; }
.stage-node.current { outline: 2px solid rgba(90, 115, 89, .18); outline-offset: 2px; }
.stage-caption { font-size: 0.8125rem; color: var(--study-secondary-label); }
.recall-card { background: var(--study-card); border: 1px solid rgba(0, 0, 0, .08); border-radius: 14px; padding: 30px; cursor: pointer; min-height: 240px; box-shadow: 0 4px 18px rgba(0, 0, 0, .025); overflow-wrap: anywhere; }
.card-content { animation: card-appear .16s ease-out; }
.card-kicker { color: var(--study-secondary-label); font-size: 0.8125rem; letter-spacing: 1.6px; margin-bottom: 12px; }
.recall-word-heading { display: flex; align-items: center; gap: 12px; margin-bottom: 22px; }
.recall-word { color: var(--study-link); font-family: var(--font-serif); font-size: clamp(30px, 6vw, 44px); font-weight: 600; line-height: 1.2; min-width: 0; }
.context-label { color: var(--study-secondary-label); font-size: 0.8125rem; margin-bottom: 6px; }
.recall-context { font-family: var(--font-serif); font-size: 1.1875rem; line-height: 1.72; color: var(--study-label); white-space: pre-wrap; }
.target-word { color: var(--study-link); font-weight: 700; background: var(--study-highlight); border-radius: 3px; }
.cloze-blank { color: var(--study-link); font-weight: 700; letter-spacing: 1px; background: var(--study-highlight); padding: 0 4px; border-bottom: 1px solid rgba(194, 94, 64, .3); }
.meaning-hint { margin-bottom: 22px; padding: 12px 14px; border-left: 2px solid var(--study-link); background: rgba(194, 94, 64, .04); }
.meaning-hint span { font-size: 0.8125rem; color: var(--study-secondary-label); }
.meaning-hint p { font-size: 1.0rem; line-height: 1.6; margin-top: 4px; }
.answer-panel { border-bottom: 1px solid rgba(0, 0, 0, .06); margin-bottom: 20px; padding-bottom: 18px; }
.answer-meaning { font-size: 1.1875rem; line-height: 1.65; font-weight: 600; }
.word-details { display: flex; flex-wrap: wrap; gap: 10px 22px; margin-top: 14px; }
.word-details div { display: flex; gap: 6px; align-items: baseline; font-size: 0.8125rem; }
.word-details dt { color: var(--study-secondary-label); }
.word-details dd { color: var(--study-label); }
.missing-context { color: var(--study-secondary-label); font-size: 0.8125rem; line-height: 1.72; }
.fallback-blank { color: var(--study-link); font-size: 1.375rem; font-family: var(--font-serif); margin-top: 18px; }
.fallback-blank span { display: block; font-size: 0.8125rem; color: var(--study-secondary-label); margin-top: 6px; font-family: var(--font-sans); }
.flip-hint { margin-top: 26px; color: var(--study-secondary-label); font-size: 0.8125rem; }
.review-meta { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin: 12px 0; font-size: 0.8125rem; color: var(--study-secondary-label); }
.retry-badge { display: inline-flex; align-items: center; gap: 4px; color: var(--study-link); }
.reveal-button { display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 0.8125rem; color: var(--study-label); padding: 8px 18px; min-height: 44px; margin: 4px auto 12px; }
.rating-guide { font-size: 0.8125rem; color: var(--study-secondary-label); text-align: center; margin-bottom: 10px; }
.rating-buttons { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.rating-button { border: 1px solid rgba(0, 0, 0, .08); border-radius: 10px; background: var(--study-card); padding: 12px 6px; min-height: 66px; color: var(--study-label); }
.rating-button > span { font-size: 0.875rem; font-weight: 600; }
kbd { font: inherit; font-size: 0.8125rem; opacity: .7; border: 1px solid currentColor; border-radius: 3px; padding: 1px 4px; margin-right: 4px; }
.rating-button small { display: block; font-size: 0.8125rem; margin-top: 5px; color: var(--study-secondary-label); }
.rating-button.again { color: var(--study-link); border-color: rgba(194, 94, 64, .22); }
.rating-button.good { background: var(--study-good-fill); color: var(--study-label); border-color: var(--study-border); }
.rating-button.good small { color: var(--study-secondary-label); }
button:disabled { cursor: default; color:var(--study-secondary-label); }
.loop-note { font-size: 0.8125rem; color: var(--study-secondary-label); text-align: center; line-height: 1.7; margin-top: 12px; }
.review-error { color: var(--study-link); font-size: 0.8125rem; line-height: 1.6; margin-top: 12px; text-align: center; }
.completion-card { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; text-align: center; padding: 32px 0 28px; }
.completion-seal { width: 76px; height: 76px; background: rgba(90, 115, 89, .09); border: 1px solid rgba(90, 115, 89, .2); border-radius: 50%; display: grid; place-items: center; color: var(--study-good); margin: 0 auto 24px; }
.completion-card h2 { font-family: var(--font-serif); font-size: 1.8125rem; font-weight: 600; margin: 12px 0; }
.completion-description { font-size: 0.8125rem; color: var(--study-secondary-label); }
.completion-stats { display: grid; grid-template-columns: repeat(3, 1fr); margin: 30px 0; padding: 24px 8px; border-top: 1px solid rgba(0, 0, 0, .08); border-bottom: 1px solid rgba(0, 0, 0, .08); }
.completion-stats div { display: grid; gap: 6px; }
.completion-stats strong { font: 2.25rem var(--study-font-serif); color: var(--study-good); }
.completion-stats span { font-size: 0.8125rem; color: var(--study-secondary-label); }
.next-review-preview { display: flex; text-align: left; gap: 12px; padding: 18px; border: 1px solid rgba(90, 115, 89, .15); background: var(--study-card); border-radius: 12px; color: var(--study-good); }
.next-review-preview svg { flex-shrink: 0; margin-top: 2px; }
.next-review-preview p { font-size: 0.8125rem; font-weight: 600; }
.next-review-preview span { display: block; color: var(--study-secondary-label); font-size: 0.8125rem; margin-top: 6px; line-height: 1.7; }
.finish-button { display: inline-flex; align-items: center; justify-content: center; gap: 16px; border-radius: 10px; background: var(--study-primary); color: var(--study-primary-text); min-height: 50px; padding: 10px 36px; margin-top: 28px; font-size: 0.875rem; }
button:focus-visible, .recall-card:focus-visible { outline: 2px solid var(--study-link); outline-offset: 3px; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes card-appear { from { opacity: .6; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 600px) {
  .review-overlay { padding: 0; align-items: stretch; }
  .review-dialog { max-width: none; height: 100dvh; max-height: 100dvh; border-radius: 0; padding: max(16px, env(safe-area-inset-top)) 18px 0; }
  .review-controls { padding-bottom: max(14px, env(safe-area-inset-bottom)); }
  .completion-card { padding-bottom: max(28px, env(safe-area-inset-bottom)); }
  .review-header { margin-bottom: 18px; }
  .review-brand { font-size: 0.8125rem; letter-spacing: 1px; }
  .session-heading h2 { font-size: 1.375rem; }
  .session-count { font-size: 0.8125rem; }
  .recall-card { padding: 23px 20px; }
  .recall-context { font-size: 1.125rem; }
  .rating-button { padding: 12px 3px; }
  .rating-button > span { font-size: 0.8125rem; }
  .rating-button small { font-size: 0.8125rem; }
}
@media (prefers-reduced-motion: reduce) { .card-content { animation: none; } .session-progress span { transition: none; } }
</style>

<style scoped>
.review-context-links { display: grid; gap: 8px; margin: 12px 0; }
.view-context-button { display: grid; gap: 6px; width: 100%; min-height: 44px; padding: 12px; border: 1px solid var(--study-good); border-radius: 8px; background: var(--study-surface-2); color: var(--study-good); font-size: 0.875rem; text-align: left; }
.view-context-button span { font-size: 0.8125rem; line-height: 1.6; }
</style>

<style scoped>
.return-button {min-width:44px;}.word-audio-button {min-width:44px;min-height:44px;} .view-context-button {color:var(--study-link);border-color:var(--study-border);} .rating-button {color:var(--study-label);}.rating-button.again {color:var(--study-label);background:var(--study-again-fill);}.rating-button.hard {background:var(--study-hard-fill);}.rating-button>span{font-size:1.0625rem;} .target-word{color:var(--study-label);text-decoration:underline;}.rating-button small{font-size:.8125rem;}.finish-button:focus-visible,.return-button:focus-visible{outline:2px solid var(--study-focus);}.finish-button:hover{background:var(--study-primary-hover);}.review-dialog button {touch-action:manipulation;}.review-scroll-body {overflow-x:hidden;}
@media(max-height:600px){.review-dialog{padding:12px 16px;}.review-scroll-body{min-height:160px;}.review-dialog{overflow-y:auto;}.review-controls{position:static;}.review-scroll-body{overflow:visible;flex:none;}}
</style>

<style scoped>
.recall-card.is-revealed{cursor:default;}
.flip-back-button{min-height:44px;margin-top:12px;padding:8px 12px;border:1px solid var(--study-border);border-radius:10px;background:var(--study-surface-2);color:var(--study-link);font-size:.875rem;}
</style>
