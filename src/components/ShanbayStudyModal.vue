<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CircleCheck } from 'lucide-vue-next'
import { useDashboardStore } from '../stores/dashboardStore'
import { createStudyDurationTracker } from '../services/studyDuration'
import { useShanbayStore } from '../stores/shanbayStore'
import { createStudyAudioPlayer, idleStudyAudio } from '../services/shanbayAudio'
import { claimMediaFocus } from '../services/mediaFocus'
import { plainShanbayExample, shanbayExampleParts, shanbayFrequency, isShanbaySessionComplete } from '../services/shanbay'
import { studySenses, studySessionProgress, formatStudyTime, orderedStudyExamples, firstAudibleStudyExample, nonAgainRatingForUndo } from '../services/shanbayStudyPresentation'
import { saveWordToNotebook } from '../services/storage'
import { useStudyPresentation, studyTextSizes } from '../composables/useStudyPresentation'
import { useVocabularyNotebookStore } from '../stores/vocabularyNotebookStore'
import { useStudySheet } from '../composables/useStudySheet'
import type { StudyActionContext, ShanbayRating, StudyPhase, WordBreakdownVM, StudyAccent } from '../types/shanbay'
import StudyAudioButton from './StudyAudioButton.vue'
import StudyNavBar from './StudyNavBar.vue'
import WordFlashcard from './WordFlashcard.vue'
import WordBreakdownView from './WordBreakdownView.vue'
import StudyActionBar from './StudyActionBar.vue'
import ShanbayBatchReview from './ShanbayBatchReview.vue'
import '../styles/study.css'

const emit = defineEmits<{ notebook: [] }>()
const notebook = useVocabularyNotebookStore()
const store = useShanbayStore(), dialog = ref<HTMLElement | null>(null), scrollBody = ref<HTMLElement | null>(null)
const { accent, textSize, optionsOpen } = useStudyPresentation()
const expanded = ref(false), audio = ref(idleStudyAudio()), notebookSaving = ref(false), notebookMessage = ref(''), notebookError = ref(false)
const pendingRating = ref<ShanbayRating | null>(null), announcement = ref('')
const closeRequested = ref(false), slowSave = ref(false), actionsInFlow = ref(false), rootTextLarge = ref(false), rootTextExtreme = ref(false)
const largeText = computed(() => textSize.value !== 'L' || rootTextLarge.value)
const extremeText = computed(() => ['AX3','AX5'].includes(textSize.value) || rootTextExtreme.value)
const player = createStudyAudioPlayer(state => { audio.value = state })
const isPreview=computed(()=>store.session?.planMode==='preview')
// Keep previews excluded while close restores the previous session before unmount.
const openedAsPreview=isPreview.value
const elapsedSeconds=ref(0)
const formattedTime=computed(()=>formatStudyTime(elapsedSeconds.value))
const classifiedProgress=computed(()=>studySessionProgress(store.session,store.todayDaily,store.progress))
let disposed=false
const dashboard=useDashboardStore()
const duration=createStudyDurationTracker({kind:'vocabulary',active:()=>!openedAsPreview && !disposed && store.showStudy && !closeRequested.value && !document.hidden && !dashboard.checkInOpen,display:seconds=>{if(!disposed)elapsedSeconds.value=seconds}})
function syncDuration(){duration.sync();if(document.hidden)void duration.flush()}
function flushDuration(){void duration.stop()}
watch(()=>[store.showStudy,closeRequested.value,dashboard.checkInOpen],syncDuration)
const phase = computed<StudyPhase>(() => store.session?.checkpointReview ? 'review' : !store.currentWord ? 'complete' : store.session?.revealed ? 'revealed' : 'hidden')
const transitionCooldown=ref(false)
let transitionTimer:ReturnType<typeof setTimeout>|undefined
let transitionVersion=0
watch([phase,()=>store.currentWord?.vocabulary_id],()=>{
  const version=++transitionVersion
  transitionCooldown.value=true;clearTimeout(transitionTimer)
  // Keep the full shield duration after the new action buttons have rendered.
  void nextTick(()=>{if(!disposed&&version===transitionVersion)transitionTimer=setTimeout(()=>{transitionCooldown.value=false},320)})
},{flush:'sync',immediate:true})
function guardTransition(event:Event){
  if(transitionCooldown.value&&(event.target as Element|null)?.closest('.study-actions,.batch-review-actions,.study-recall-space,.study-word-status')){
    event.preventDefault();event.stopImmediatePropagation()
  }
}
const checkpointWords = computed(() => (store.session?.checkpointBatchIds || []).map(id => store.book?.words.find(word => word.vocabulary_id === id)).filter((word): word is NonNullable<typeof word> => !!word))
const finalCheckpoint=computed(()=>isShanbaySessionComplete(store.session))
const checkpointIndex = computed(() => store.session?.checkpointBatchIndex || 1)
const frequency = computed(() => store.currentWord ? shanbayFrequency(store.currentWord) : null)
const selectedAccent = computed(() => audio.value.key === `word:${store.currentWord?.vocabulary_id}` && audio.value.actualAccent && audio.value.actualAccent !== 'unknown' ? audio.value.actualAccent : accent.value)
const ipa = computed(() => { const word = store.currentWord; return word ? (selectedAccent.value === 'us' ? word.ipa_us : word.ipa_uk) || null : null })
// IDs are established BEFORE sorting and remain stable through expansion and media changes.
const examples=computed(()=>store.currentWord?orderedStudyExamples(store.currentWord):[])
const undoRating=computed(()=>nonAgainRatingForUndo(store.session))
const breakdown = computed<WordBreakdownVM>(() => ({ senses: store.currentWord?studySenses(store.currentWord):[], frequency: frequency.value,
  examples: examples.value.map(({ id, example: e }) => ({ id, kind: e.type, sourceLabel: e.source_name || null, englishParts: shanbayExampleParts(e.content_en, store.currentWord!.word), chinese: e.content_cn || null, hasRecording: !!(e.audio_us || e.audio_uk) })) }))
const locked = computed(() => store.saving || notebookSaving.value || closeRequested.value || transitionCooldown.value)
const membership = computed(() => store.currentWord ? notebook.membership(store.currentWord,store.activeBookId) : { saved:false, associated:false, entry:undefined })
const notebookStatus = computed(() => membership.value.saved ? 'saved' : notebookSaving.value ? 'saving' : notebookError.value ? 'error' : 'idle')
const actionProps = computed(() => ({ isPreview:isPreview.value, phase: phase.value, context: store.actionContext, mutation: store.mutation, pendingRating: pendingRating.value, error: store.error || null, isFinalCandidate: store.session?.queueIds.length === 1 && store.session.rating === 'good' && (!store.session.threePassTracker?.[store.currentWord?.vocabulary_id || ''] || store.session.threePassTracker[store.currentWord?.vocabulary_id || '']!.passCount===3), locked: locked.value, hintShown:!!store.session?.hintShown }))
let saveTimer: ReturnType<typeof setTimeout> | undefined, slowTimer: ReturnType<typeof setTimeout> | undefined, resizeObserver: ResizeObserver | undefined, optionsScroll = 0
function valid(context: StudyActionContext) { const current = store.actionContext; return !!current && current.sessionId === context.sessionId && current.vocabularyId === context.vocabularyId && current.revision === context.revision }
function focus(selector: string) { dialog.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }) }
function currentFocus() { focus(phase.value === 'complete' ? '.study-completion-title' : phase.value === 'review' ? '.shanbay-batch-review' : '.shanbay-study-word') }
async function grade(context: StudyActionContext, rating: ShanbayRating, correcting = false) {
  if (isPreview.value || !valid(context) || locked.value) return false
  if(!correcting)player.stop()
  pendingRating.value = rating
  const result = await (correcting ? store.correctRating(rating, context) : store.rate(rating, context))
  pendingRating.value = null
  if (!result.ok) return false
  announcement.value = `已记录：${({good:'认识',hard:'不确定',again:'不认识'})[rating]}，词义已展开。`
  if (!correcting) { await nextTick(); focus('#study-breakdown-title') }
  return true
}
async function correctRating(context:StudyActionContext,rating:ShanbayRating){
  if(!await grade(context,rating,true))return
  await nextTick();focus(store.session?.rating==='again'?'.study-word-undo':'.study-word-mark-again')
}
async function requestHint(context:StudyActionContext) {
  if(!valid(context)||locked.value)return
  player.stop()
  if(!examples.value[0]?.example.content_en.trim()){await grade(context,'hard');return}
  const result=await store.showHint(context)
  if(result.ok){announcement.value='英文例句已展开，请根据语境回忆词义。';await nextTick();focus('.study-hint-title');const current=store.actionContext;if(current && current.vocabularyId===context.vocabularyId && phase.value==='hidden')playExample(current,examples.value[0]!.id)}
}
async function advance(context: StudyActionContext) {
  if(isPreview.value){await requestClose();return}
  if (!valid(context) || locked.value) return
  player.stop(); clearTimeout(saveTimer)
  const pending=store.advance(context)
  expanded.value = false; notebookMessage.value = ''; notebookError.value = false
  await nextTick(); if (scrollBody.value) scrollBody.value.scrollTop = 0; currentFocus()
  if(!(await pending).ok){await nextTick();currentFocus()}
}
async function continueCheckpoint(){
  if(locked.value)return
  player.stop();clearTimeout(saveTimer)
  const pending=store.checkpointContinue()
  expanded.value=false;await nextTick();if(scrollBody.value)scrollBody.value.scrollTop=0;currentFocus()
  if(!(await pending).ok){await nextTick();currentFocus()}
}
async function finishTodayVocabulary(){
  if(locked.value||!finalCheckpoint.value)return
  if(isPreview.value){await requestClose();return}
  if(!dashboard.beginVocabularyFinish())return
  player.stop();clearTimeout(saveTimer)
  const timeSave=duration.stop(),result=await store.finishStudy(timeSave)
  await dashboard.endVocabularyFinish(result.ok)
  if(!result.ok){await nextTick();currentFocus()}
}
function canPlay(){return !disposed && !document.hidden && !optionsOpen.value && !closeRequested.value}
function playWord(context: StudyActionContext, value: StudyAccent, onEnded?:()=>void) {
  if (!valid(context) || !canPlay()) return
  const word = store.currentWord!
  const preferred = value === 'us' ? word.audio_us_urls : word.audio_uk_urls, alternate = value === 'us' ? word.audio_uk_urls : word.audio_us_urls
  player.play(`word:${word.vocabulary_id}`, [...preferred.map(url => ({ url, accent:value })), ...alternate.map(url => ({ url, accent: value === 'us' ? 'uk' as const : 'us' as const }))], value, word.word, onEnded)
}
function playExample(context: StudyActionContext, id: string) {
  if (!valid(context) || !canPlay()) return
  const example = examples.value.find(e => e.id === id)?.example
  if (!example || !(example.audio_us || example.audio_uk)) return
  const sources = [{ url:example.audio_us, accent:'us' as const }, { url:example.audio_uk, accent:'uk' as const }].sort((a,b) => Number(b.accent === accent.value) - Number(a.accent === accent.value))
  player.play(id, sources, accent.value)
}
function playCheckpointWord(word: NonNullable<typeof checkpointWords.value[number]>) {
  if (!canPlay()) return
  const sources = [{ url: word.audio_us_urls[0], accent:'us' as const }, { url: word.audio_uk_urls[0], accent:'uk' as const }].filter(source => !!source.url)
  if (!sources.length) return
  player.play(`checkpoint-word:${word.vocabulary_id}`, sources, accent.value, word.word)
}
function playConfusingWord(context:StudyActionContext,word:string){
  if(!valid(context)||!canPlay()||!store.confusingAnalysis.result?.items.some(item=>item.confusedWith===word))return
  const sources=([accent.value,accent.value==='us'?'uk':'us'] as StudyAccent[]).map(value=>({url:`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${value==='us'?2:1}`,accent:value}))
  player.play(`confusing:${context.vocabularyId}:${word}`,sources,accent.value,word)
}
function startStageAudio(){
  const context=store.actionContext
  if(!context || !canPlay()){player.stop();return}
  const firstExample=firstAudibleStudyExample(examples.value)
  playWord(context,accent.value,phase.value==='revealed' && firstExample ? ()=>{
    const current=store.actionContext
    // Corrections change the grade revision, not the audible word or its example chain.
    if(current?.sessionId===context.sessionId && current.vocabularyId===context.vocabularyId && canPlay() && phase.value==='revealed')playExample(current,firstExample.id)
  }:undefined)
}
async function addNotebook(context: StudyActionContext) {
  if (!valid(context) || notebookSaving.value || membership.value.associated) return
  const word = store.currentWord!, book = store.book!, example = examples.value[0]?.example
  notebookSaving.value = true; notebookMessage.value = ''; notebookError.value = false
  try {
    const snippet = plainShanbayExample(example?.content_en || '')
    await saveWordToNotebook({ word:membership.value.entry?.word || word.word, lemma:membership.value.entry?.lemma || word.word, sentence_context:snippet, sense_zh:word.senses.map(s => `${s.pos} ${s.definition_cn}`).join('；'),
      bookContext: { bookId:book.book_id, bookTitle:book.book_name, vocabularyId:word.vocabulary_id, definitionZh:word.senses.map(s => `${s.pos} ${s.definition_cn}`).join('；'), sourceName:example?.source_name || book.book_name, snippet, translation:example?.content_cn || '', audioUrl:example?.audio_us || undefined } })
    await notebook.refresh(); notebookMessage.value = '可在生词本进行间隔复习。'; emit('notebook')
  } catch { notebookError.value = true; notebookMessage.value = '收藏未能保存，请重试。' }
  finally { notebookSaving.value = false }
}
async function saveView() {
  clearTimeout(saveTimer)
  if (!store.currentWord || optionsOpen.value || store.saving) return
  try { await store.savePresentation({ vocabularyId:store.currentWord.vocabulary_id, expanded:expanded.value, scrollTop:scrollBody.value?.scrollTop || 0, updatedAt:Date.now() }) } catch { /* Grades remain atomic even when a viewport snapshot cannot be saved. */ }
}
function scheduleView() { if (!optionsOpen.value) { clearTimeout(saveTimer); saveTimer = setTimeout(() => void saveView(), 200) } }
async function requestClose() {
  if (closeRequested.value) return
  player.stop(); closeRequested.value = true
  if (store.saving || notebookSaving.value) { slowTimer = setTimeout(() => { slowSave.value = true }, 5000); return }
  await finishClose()
}
async function finishClose() {
  clearTimeout(slowTimer); slowSave.value = false
  await duration.stop()
  await saveView()
  const result = await store.close()
  if (!result.ok) closeRequested.value = false
}
watch(() => store.saving || notebookSaving.value, busy => {
  if (!busy && closeRequested.value) {
    if (store.error || notebookError.value) { closeRequested.value = false; clearTimeout(slowTimer); slowSave.value = false }
    else void finishClose()
  }
})
async function toggleOptions() {
  if (!optionsOpen.value) { player.stop(); await saveView(); optionsScroll = scrollBody.value?.scrollTop || 0 }
  optionsOpen.value = !optionsOpen.value
  await nextTick()
  if (optionsOpen.value) { if (scrollBody.value) scrollBody.value.scrollTop = 0; focus('.study-options-title') }
  else { if (scrollBody.value) scrollBody.value.scrollTop = optionsScroll; currentFocus() }
}
async function toggleExamples(value: boolean) {
  const list = scrollBody.value, bounds = list?.getBoundingClientRect()
  const anchor = [...(dialog.value?.querySelectorAll<HTMLElement>('.shanbay-study-word,.shanbay-meanings,.shanbay-example,.more-examples-btn') || [])].find(el => bounds && el.getBoundingClientRect().bottom > bounds.top && el.getBoundingClientRect().top < bounds.bottom)
  const before = anchor?.getBoundingClientRect().top
  expanded.value = value; await nextTick()
  if (list && before !== undefined && anchor?.isConnected) list.scrollTop += anchor.getBoundingClientRect().top - before
  scheduleView()
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); optionsOpen.value && !isPreview.value ? void toggleOptions() : void requestClose(); return }
  if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || locked.value || optionsOpen.value || !dialog.value?.contains(document.activeElement) || window.getSelection()?.toString()) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input,textarea,select,[contenteditable="true"]')) return
  const value = ({'1':'again','2':'good'} as const)[event.key as '1'|'2']
  if (phase.value === 'review' && (event.key === 'Enter' || event.code === 'Space')) {
    const target = event.target as HTMLElement | null
    if (target?.closest('button,summary')) return
    event.preventDefault(); event.stopPropagation(); void (finalCheckpoint.value?finishTodayVocabulary():continueCheckpoint()); return
  }
  if (phase.value==='hidden' && value && store.actionContext) {
    event.preventDefault();event.stopPropagation()
    void grade(store.actionContext,value)
  }
  else if (phase.value === 'revealed' && (event.key === 'Enter' || event.code === 'Space') && target?.matches('.shanbay-study-word,#study-breakdown-title') && store.actionContext) { event.preventDefault(); event.stopPropagation(); void advance(store.actionContext) }
}
useStudySheet(dialog, key, currentFocus, () => player.stop())
watch([()=>store.currentWord?.vocabulary_id,phase],()=>startStageAudio(),{flush:'post'})
watch(() => audio.value.message, message => { if (message) announcement.value = message })
watch(accent,value=>store.preloadAudios(value))
onMounted(async () => {
  document.addEventListener('visibilitychange',syncDuration);window.addEventListener('pagehide',flushDuration)
  duration.start()
  await store.refreshDaily()
  if(disposed||!store.showStudy)return
  store.preloadAudios(accent.value)
  claimMediaFocus('study-open')
  startStageAudio()
  const saved = store.session?.presentation
  if (saved && saved.vocabularyId === store.currentWord?.vocabulary_id) { expanded.value = saved.expanded; await nextTick(); if (scrollBody.value) scrollBody.value.scrollTop = saved.scrollTop }
  resizeObserver = new ResizeObserver(updateLayout)
  if (scrollBody.value) resizeObserver.observe(scrollBody.value)
  resizeObserver.observe(document.documentElement); updateLayout()
  void notebook.refresh()
})
function updateLayout() {
  rootTextLarge.value = parseFloat(getComputedStyle(document.documentElement).fontSize) > 20
  rootTextExtreme.value = parseFloat(getComputedStyle(document.documentElement).fontSize) >= 32
  const workspace = dialog.value, nav = workspace?.querySelector('.study-nav'), footer = workspace?.querySelector('.study-actions')
  const available = (workspace?.clientHeight || window.innerHeight) - (nav?.getBoundingClientRect().height || 60) - (footer?.getBoundingClientRect().height || 68)
  actionsInFlow.value = window.innerHeight < 600 || extremeText.value || available < 160
}
watch(textSize, () => { void nextTick(updateLayout) })
onBeforeUnmount(() => { disposed=true;transitionVersion++;void duration.stop();document.removeEventListener('visibilitychange',syncDuration);window.removeEventListener('pagehide',flushDuration);player.dispose(); clearTimeout(saveTimer); clearTimeout(slowTimer);clearTimeout(transitionTimer); resizeObserver?.disconnect() })
</script>

<template>
  <Teleport to="body">
    <div class="shanbay-study-overlay study-theme" :data-text-size="textSize" :data-large-text="largeText" :data-extreme-text="extremeText">
      <section ref="dialog" data-testid="study-dialog" class="shanbay-study-dialog" role="dialog" aria-modal="true" aria-labelledby="shanbay-study-title" :data-session-id="store.session?.id" :data-phase="phase" :data-elapsed-seconds="elapsedSeconds" :data-transition-cooldown="transitionCooldown" :aria-busy="store.saving" @pointerdown.capture="guardTransition" @click.capture="guardTransition">
        <StudyNavBar :title="store.book?.book_name || '核心词汇学习'" :completed="store.session?.completedIds.length || 0" :total="store.session?.wordIds.length || 0" :study-stage="store.session?.studyStage || 'new'" :close-pending="closeRequested" :options-open="optionsOpen" :phase="phase" :review-index="checkpointIndex" v-bind="classifiedProgress" :formatted-time="formattedTime" @request-close="requestClose" @open-options="toggleOptions" />
        <div ref="scrollBody" class="shanbay-study-scroll" :class="{ 'is-recall': phase === 'hidden' && !optionsOpen, 'is-batch-review': phase === 'review' && !optionsOpen }" @scroll.passive="scheduleView">
          <section v-if="optionsOpen" class="study-options" aria-labelledby="study-options-title"><h2 id="study-options-title" class="study-options-title" tabindex="-1">学习选项</h2><fieldset><legend>首选发音</legend><label><input v-model="accent" type="radio" value="us" />美音</label><label><input v-model="accent" type="radio" value="uk" />英音</label></fieldset><label class="study-text-option">文字大小<select v-model="textSize" aria-label="学习文字大小"><option v-for="size in studyTextSizes" :key="size" :value="size">{{ size === 'L' ? '标准' : size === 'xxxL' ? '较大' : size }}</option></select></label><p v-if="isPreview" class="study-notice">查看完整释义后，点击“返回词书”或按 ESC 返回词表。点击喇叭可从头重播。</p><p v-else class="study-notice">1：不认识，2：认识（看例句后为想起来了）。词义标题聚焦时，Space / Enter 进入下一词。点击喇叭可从头重播。</p><p class="study-notice">沿用词汇中心的暖纸显示。</p><button class="study-button study-filled" @click="toggleOptions"><span class="study-button-visual">返回学习</span></button></section>
          <div v-show="!optionsOpen" class="study-content" :class="{ 'is-recall-content': phase === 'hidden' }">
            <ShanbayBatchReview v-if="phase === 'review'" :is-final="finalCheckpoint" :finish-label="isPreview?'返回词书':'完成今日单词学习'" :batch-index="checkpointIndex" :batch-ids="store.session?.checkpointBatchIds || []" :completed-ids="store.session?.completedIds || []" :words="checkpointWords" :audio="audio" :locked="locked" :error="store.error" @play="playCheckpointWord" @continue="continueCheckpoint" @finish="finishTodayVocabulary" />
            <WordFlashcard v-else-if="store.currentWord && store.actionContext" :key="store.currentWord.vocabulary_id" :is-preview="isPreview" :context="store.actionContext" :phase="phase === 'hidden' ? 'hidden' : 'revealed'" :word="store.currentWord.word" :ipa="ipa" :accent="selectedAccent" :frequency="frequency" :proficiency="store.currentProficiency" :hint-shown="!!store.session?.hintShown" :hint-disabled="locked" :rating="store.session?.rating || null" :undo-rating="undoRating" :correction-disabled="locked || !store.session?.ratingEvent" :audio="audio" @request-word-audio="playWord" @request-stop-audio="player.stop" @request-hint="requestHint" @request-correct-rating="correctRating">
              <template #hint><section v-if="examples[0]" class="study-hint-example" data-testid="study-hint"><h3 class="study-hint-title" tabindex="-1">根据{{ examples[0].example.type==='exam'?'真题例句':'例句' }}回忆词义</h3><div class="hint-source" :class="{'is-standard':examples[0].example.type==='general'}"><span v-if="examples[0].example.type==='exam'">{{ examples[0].example.source_name }}</span><StudyAudioButton :audio="audio" :audio-key="examples[0].id" :available="!!(examples[0].example.audio_us||examples[0].example.audio_uk)" :label="examples[0].example.type==='exam'?`播放真题例句原声 · ${examples[0].example.source_name}`:'播放例句原声'" @play="playExample(store.actionContext!,examples[0].id)" @stop="player.stop" /></div><p class="study-hint-english selectable-text" lang="en"><template v-for="(part,index) in shanbayExampleParts(examples[0].example.content_en,store.currentWord!.word)" :key="index"><mark v-if="part.isTarget">{{ part.text }}</mark><span v-else>{{ part.text }}</span></template></p></section></template>
              <template #breakdown><WordBreakdownView :word="store.currentWord!.word" :confusing="store.confusingAnalysis" :context="store.actionContext" :data="breakdown" :three-pass-count="store.session?.threePassTracker?.[store.currentWord!.vocabulary_id]?.passCount" :repeated="store.session!.repeatedIds.includes(store.currentWord!.vocabulary_id)" :correcting="store.saving" :examples-expanded="expanded" :audio="audio" :notebook-status="notebookStatus" :notebook-has-book-context="membership.associated" :notebook-message="notebookMessage || null" @update:examples-expanded="toggleExamples" @request-confusing-audio="playConfusingWord" @request-example-audio="playExample" @request-stop-audio="player.stop" @request-add-notebook="addNotebook" /></template>
            </WordFlashcard>
            <section v-else class="shanbay-study-summary"><CircleCheck :size="44" aria-hidden="true" /><h2 class="study-completion-title" tabindex="-1">本组 {{ store.session?.wordIds.length || 0 }} 词已完成</h2><p>完成 {{ store.session?.attempts || 0 }} 次自评，{{ store.session?.repeatedIds.length || 0 }} 词曾再次回忆</p><p class="study-notice">{{store.saving?'正在保存学习进度…':'学习进度已保存'}}</p></section>
          </div>
          <StudyActionBar v-if="actionsInFlow && !optionsOpen && phase !== 'review'" v-bind="actionProps" @request-rate="grade" @request-advance="advance" @request-finish="requestClose" />
          <div v-if="closeRequested" class="study-close-notice" role="status"><p>{{ slowSave ? '保存尚未完成' : '正在保存，完成后退出' }}</p><button v-if="slowSave && store.saving" class="study-plain" @click="store.abortPending()">取消未提交操作</button><button v-if="slowSave" class="study-plain" @click="closeRequested = false; slowSave = false">继续学习并等待</button></div>
        </div>
        <StudyActionBar v-if="!actionsInFlow && !optionsOpen && phase !== 'review'" v-bind="actionProps" @request-rate="grade" @request-advance="advance" @request-finish="requestClose" />
        <p class="study-sr-only" aria-live="polite" aria-atomic="true">{{ announcement }}</p>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.shanbay-study-scroll.is-batch-review { overflow: hidden; padding: 0; }
.is-batch-review .study-content { height: 100%; max-width: none; display: flex; }
.shanbay-study-scroll { container-type:size; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:0 max(20px,env(safe-area-inset-right,0px)) 24px max(20px,env(safe-area-inset-left,0px)); }.is-recall .study-content { min-height:100%; display:flex; }.study-content { min-width:0; max-width:680px; margin:0 auto; }.shanbay-study-summary { min-height:100%; display:flex; flex-direction:column; justify-content:center; gap:20px; padding:32px 0; text-align:center; }.shanbay-study-summary svg { align-self:center; color:var(--study-link); }.study-completion-title { font-family:var(--study-font-serif);font-size:var(--study-title-size); line-height:var(--study-title-leading); font-weight:700; outline:none; }.shanbay-study-summary > p { font-size:var(--study-subhead-size); line-height:1.467; color:var(--study-secondary-label); }
.study-hint-example {padding:16px;border:1px solid var(--study-border);border-radius:16px;background:var(--study-surface-2);}.study-hint-title {font-size:var(--study-footnote-size);line-height:1.5;outline:none;}.hint-source {display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:var(--study-footnote-size);line-height:1.5;color:var(--study-secondary-label);margin:8px 0;}.hint-source.is-standard {justify-content:flex-end;}.hint-source>span {min-width:0;overflow-wrap:anywhere;}.study-hint-english {font:var(--study-body-size)/1.72 var(--study-font-serif);overflow-wrap:anywhere;}.study-hint-english mark {color:var(--study-label);background:var(--study-highlight);font-weight:600;text-decoration:underline;}
.study-options { max-width:680px; margin:0 auto; padding:24px 0; display:grid; gap:24px; }.study-options-title { font-size:1.375rem; line-height:1.273; outline:none; }.study-options fieldset { border:0; display:flex; flex-wrap:wrap; gap:16px; }.study-options legend { margin-bottom:12px; }.study-options label { display:flex; align-items:center; gap:8px; min-height:50px; font-size:var(--study-body-size); }.study-options input { width:20px; height:20px; accent-color:var(--study-primary); }.study-options select { max-width:100%; min-height:50px; padding:8px; background:var(--study-surface-2); color:var(--study-label); border:1px solid var(--study-border); border-radius:12px; font-size:var(--study-body-size); }.study-text-option { flex-wrap:wrap; justify-content:space-between; }.study-close-notice { padding:16px 0; font-size:var(--study-footnote-size); }
@media(max-height:599px) {.shanbay-study-scroll .study-actions {margin-top:24px;}.is-recall .study-content {min-height:0;}}
[data-extreme-text="true"] .is-recall .study-content {min-height:0;}
[data-extreme-text="true"] .shanbay-study-scroll .study-actions {margin-top:24px;}
@media(prefers-reduced-transparency:reduce), (prefers-contrast:more) { .shanbay-study-dialog {backdrop-filter:none;} }
</style>
