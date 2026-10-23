import { ref, watch, nextTick, onUnmounted, type Ref, type ComputedRef } from 'vue'
import type { ListeningQuestion, ListeningTranscriptSentence } from '../types/paper'
import { usePaperStore } from '../stores/paperStore'
import { findListeningLoopSentence, validListeningLoopRange } from '../services/listeningLoop'
import { dismissCustomSelection, customSelectionState } from '../services/customSelection'
import { isTranscriptScrollGesture, type TranscriptTouchPoint } from '../services/transcriptGesture'
import type { useListeningAudio } from './useListeningAudio'

interface TranscriptScrollOptions {
  audio: ReturnType<typeof useListeningAudio>
  transcript: ComputedRef<ListeningTranscriptSentence[]>
  showTranscript: Ref<boolean>
  clueIdFor: (q: ListeningQuestion) => number | undefined
}

export function useTranscriptScroll(opts: TranscriptScrollOptions) {
const store = usePaperStore()
const { transcript, showTranscript } = opts
const { audioElement, activeSentenceId, loopMode, sentenceLoopId, contextAudioStopMs, onAudioTimeUpdate, resetDrag } = opts.audio
const followTranscript = ref(!store.contextView)
const transcriptList = ref<HTMLElement | null>(null)

interface TranscriptViewportAnchor {
  list: HTMLElement
  unitId: string | undefined
  sentenceId: string
  offset: number
}
let translationViewportChanges = 0
let transcriptResumeSuppressedUntil = 0

function captureTranscriptAnchor(): TranscriptViewportAnchor | null {
  const list = transcriptList.value
  if (!list) return null
  const bounds = list.getBoundingClientRect()
  const visible = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    return rect.bottom > bounds.top && rect.top < bounds.bottom
  }
  const active = list.querySelector<HTMLElement>(`[data-sentence-id="${activeSentenceId.value}"]`)
  let anchor = store.audioPlaying && active && visible(active) ? active : null
  if (!anchor) {
    const center = bounds.top + list.clientHeight / 2
    let distance = Infinity
    for (const row of list.querySelectorAll<HTMLElement>('.transcript-sentence')) {
      if (!visible(row)) continue
      const rect = row.getBoundingClientRect()
      const candidateDistance = Math.abs((rect.top + rect.bottom) / 2 - center)
      if (candidateDistance < distance) { anchor = row; distance = candidateDistance }
    }
  }
  return anchor ? { list, unitId: store.currentListeningUnit?.unit_id, sentenceId: anchor.dataset.sentenceId!, offset: anchor.getBoundingClientRect().top - bounds.top } : null
}

async function preserveTranscriptViewport(change: () => void) {
  clearTranscriptOpenAlignment()
  const anchor = captureTranscriptAnchor()
  clearTranscriptResume()
  translationViewportChanges++
  const list = transcriptList.value
  if (list) list.scrollTo({ top: list.scrollTop, behavior: 'instant' })
  try {
    change()
    await nextTick()
    if (!anchor || anchor.list !== transcriptList.value || anchor.unitId !== store.currentListeningUnit?.unit_id) return
    const row = anchor.list.querySelector<HTMLElement>(`[data-sentence-id="${anchor.sentenceId}"]`)
    if (!row) return
    const delta = row.getBoundingClientRect().top - anchor.list.getBoundingClientRect().top - anchor.offset
    // Instant compensation avoids showing an intermediate frame with the sentence pushed away.
    transcriptResumeSuppressedUntil = performance.now() + 350
    anchor.list.scrollTo({ top: anchor.list.scrollTop + delta, behavior: 'instant' })
  } finally {
    translationViewportChanges--
    scheduleTranscriptResume()
  }
}

function scrollToActiveSentence(instant = false, allowFocused = false) {
  if (translationViewportChanges) return
  const list = transcriptList.value
  const contextSentenceId = allowFocused && store.contextView && !followTranscript.value ? store.contextView.source.sentenceId : null
  const sentenceId = contextSentenceId ?? activeSentenceId.value ?? (allowFocused ? store.focusedListeningSentenceId : null)
  const sentence = list?.querySelector<HTMLElement>(`[data-sentence-id="${sentenceId}"]`)
  if (!list || !sentence) return
  const listBounds = list.getBoundingClientRect()
  const sentenceBounds = sentence.getBoundingClientRect()
  const targetTop = Math.min(list.scrollHeight - list.clientHeight,
    Math.max(0, list.scrollTop + sentenceBounds.top - listBounds.top - Math.max(8, list.clientHeight * 0.36)))
  if (Math.abs(targetTop - list.scrollTop) < 2) return
  list.scrollTo({
    top: targetTop,
    behavior: instant ? 'instant' : window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  })
}

let transcriptOpenTimer: ReturnType<typeof setTimeout> | null = null
let aligningTranscriptOpen = false
let transcriptOpenGeneration = 0

function clearTranscriptOpenAlignment() {
  if (transcriptOpenTimer !== null) clearTimeout(transcriptOpenTimer)
  transcriptOpenTimer = null
  aligningTranscriptOpen = false
  transcriptOpenGeneration++
}

async function alignTranscriptOnOpen() {
  clearTranscriptOpenAlignment()
  const generation = transcriptOpenGeneration
  aligningTranscriptOpen = true
  clearTranscriptResume()
  if (!store.contextView) followTranscript.value = true
  await nextTick()
  if (!showTranscript.value || generation !== transcriptOpenGeneration) return
  if (audioElement.value && audioElement.value.readyState >= 1) onAudioTimeUpdate()
  updateTranscriptLayout()
  scrollToActiveSentence(true, true)
  // The sheet has a 220ms height transition; calibrate after its final layout settles.
  transcriptOpenTimer = setTimeout(finishTranscriptOpenAlignment, 240)
}

function finishTranscriptOpenAlignment() {
  if (showTranscript.value && aligningTranscriptOpen) {
    updateTranscriptLayout()
    scrollToActiveSentence(true, true)
  }
  clearTranscriptOpenAlignment()
}

function handleTranscriptSheetTransition(event: TransitionEvent) {
  if (event.propertyName === 'height' && locatedClueId.value !== null) {
    centerLocatedClue()
    return
  }
  if (event.propertyName === 'height' && aligningTranscriptOpen) finishTranscriptOpenAlignment()
}

let transcriptResumeTimer: ReturnType<typeof setTimeout> | null = null
let transcriptTouchActive = false
let transcriptLayoutObserver: ResizeObserver | null = null
const locatedClueId = ref<number | null>(null)
let clueHighlightTimer: ReturnType<typeof setTimeout> | null = null
let clueLocationGeneration = 0

function clearLocatedClue() {
  if (clueHighlightTimer !== null) clearTimeout(clueHighlightTimer)
  clueHighlightTimer = null
  locatedClueId.value = null
  clueLocationGeneration++
}

function centerLocatedClue() {
  if (locatedClueId.value === null || !showTranscript.value) return
  transcriptList.value?.querySelector<HTMLElement>(`#transcript-sentence-${locatedClueId.value}`)?.scrollIntoView({
    behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'center'
  })
}

async function locateListeningClue(q: ListeningQuestion) {
  const id = opts.clueIdFor(q)
  if (id === undefined || !transcript.value.some(s => s.sentence_id === id)) return
  clearLocatedClue()
  clearTranscriptOpenAlignment()
  clearTranscriptResume()
  dismissCustomSelection()
  followTranscript.value = false
  locatedClueId.value = id
  const generation = clueLocationGeneration
  showTranscript.value = true
  await nextTick()
  if (generation !== clueLocationGeneration) return
  centerLocatedClue()
  clueHighlightTimer = setTimeout(() => {
    clearLocatedClue()
    scheduleTranscriptResume()
  }, 2500)
}

function clearTranscriptResume() {
  if (transcriptResumeTimer !== null) clearTimeout(transcriptResumeTimer)
  transcriptResumeTimer = null
}

function scheduleTranscriptResume() {
  clearTranscriptResume()
  if (locatedClueId.value !== null || translationViewportChanges || followTranscript.value || transcriptTouchActive
    || !showTranscript.value || !store.audioPlaying || store.contextView) return
  transcriptResumeTimer = setTimeout(() => {
    transcriptResumeTimer = null
    if (locatedClueId.value !== null || translationViewportChanges || performance.now() < transcriptResumeSuppressedUntil
      || followTranscript.value || transcriptTouchActive || !showTranscript.value || !store.audioPlaying
      || store.contextView || customSelectionState.active || store.globalLookupModal) return
    resumeTranscriptFollow()
  }, 3000)
}

function handleTranscriptScroll() {
  if (translationViewportChanges || performance.now() < transcriptResumeSuppressedUntil) return
  scheduleTranscriptResume()
}

let transcriptTouchStart: TranscriptTouchPoint | null = null
const transcriptGestureMoved = ref(false)
function beginTranscriptTouch(event: TouchEvent) {
  const touch = event.touches[0]
  transcriptTouchStart = touch ? { x: touch.clientX, y: touch.clientY, scrollTop: transcriptList.value?.scrollTop ?? 0 } : null
  transcriptGestureMoved.value = false
  transcriptTouchActive = true
  pauseTranscriptFollow()
}

function moveTranscriptTouch(event: TouchEvent) {
  const touch = event.touches[0]
  if (!touch || !transcriptTouchStart) return
  if (isTranscriptScrollGesture(transcriptTouchStart, touch.clientX, touch.clientY, transcriptList.value?.scrollTop ?? 0)) {
    transcriptGestureMoved.value = true
    pauseTranscriptFollow()
  }
}

function endTranscriptTouch(event: TouchEvent) {
  if (event.type === 'touchcancel') transcriptGestureMoved.value = true
  transcriptTouchActive = false
  transcriptTouchStart = null
  scheduleTranscriptResume()
}

function guardTranscriptClick(event: MouseEvent) {
  if (transcriptGestureMoved.value && event.detail !== 0) {
    transcriptGestureMoved.value = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }
}

function updateTranscriptLayout() {
  const list = transcriptList.value
  if (!list || locatedClueId.value !== null) return
  // Fixed CSS padding keeps the first/last rows natural; middle sentences still follow at 36%.
  if (aligningTranscriptOpen || (followTranscript.value && store.audioPlaying && !transcriptTouchActive)) scrollToActiveSentence(aligningTranscriptOpen, aligningTranscriptOpen)
}

watch(transcriptList, (list, previous) => {
  clearTranscriptResume()
  transcriptTouchActive = false
  if (previous) transcriptLayoutObserver?.unobserve(previous)
  if (!list) return
  transcriptLayoutObserver ??= new ResizeObserver(updateTranscriptLayout)
  transcriptLayoutObserver.observe(list)
  updateTranscriptLayout()
}, { flush: 'post' })

function pauseTranscriptFollow() {
  clearLocatedClue()
  clearTranscriptOpenAlignment()
  transcriptResumeSuppressedUntil = 0
  clearTranscriptResume()
  dismissCustomSelection()
  followTranscript.value = false
  const list = transcriptList.value
  // Stop a pending smooth scroll so a user's wheel/touch gesture takes over.
  if (list) list.scrollTo({ top: list.scrollTop, behavior: 'instant' })
  scheduleTranscriptResume()
}

// A long press owns lookup without emitting the row's short-tap playback event.
watch(()=>customSelectionState.active,active=>{
  if(!active || !showTranscript.value || customSelectionState.contextSource?.mode!=='listening')return
  clearTranscriptResume();clearTranscriptOpenAlignment();followTranscript.value=false
  const list=transcriptList.value
  if(list)list.scrollTo({top:list.scrollTop,behavior:'instant'})
})

function handleTranscriptNavigation(event: KeyboardEvent) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
    || (event.code === 'Space' && event.target === transcriptList.value)) pauseTranscriptFollow()
}

function resumeTranscriptFollow() {
  clearLocatedClue()
  clearTranscriptResume()
  followTranscript.value = true
  scrollToActiveSentence()
}

function interruptTranscriptScroll(event?: PointerEvent) {
  if (event) transcriptGestureMoved.value = false
  clearTranscriptOpenAlignment()
  const list = transcriptList.value
  if (list) list.scrollTo({ top: list.scrollTop, behavior: 'instant' })
}

function playTranscriptSentence(sentence: ListeningTranscriptSentence) {
  dismissCustomSelection()
  interruptTranscriptScroll()
  clearLocatedClue()
  clearTranscriptResume()
  clearTranscriptOpenAlignment()
  resetDrag()
  store.focusedListeningSentenceId = sentence.sentence_id
  followTranscript.value = true
  // Retarget the pinned loop before seeking so a stale end-of-sentence time can't bounce back.
  if (loopMode.value === 'sentence' && validListeningLoopRange(sentence)) sentenceLoopId.value = sentence.sentence_id
  contextAudioStopMs.value = store.contextView && loopMode.value === 'none' ? sentence.end_ms : null
  // Reuse the player seek path, which also starts paused audio and catches play errors.
  store.seekAudioToMs(sentence.start_ms)
  store.audioPlaying = true
  void nextTick(() => scrollToActiveSentence(false, true))
}
function clickTranscriptRow(sentence:ListeningTranscriptSentence,event:MouseEvent){
  if(window.getSelection()?.toString()||(event.target as Element|null)?.closest('.transcript-translation'))return
  playTranscriptSentence(sentence)
}

watch(showTranscript, visible => {
  if (visible && locatedClueId.value === null) void alignTranscriptOnOpen()
  else if (!visible) { clearLocatedClue(); clearTranscriptOpenAlignment(); clearTranscriptResume() }
}, { immediate: true })

watch(activeSentenceId, async sentenceId => {
  if (customSelectionState.active && customSelectionState.contextSource?.mode === 'listening') dismissCustomSelection()
  if (!showTranscript.value || sentenceId === null || !followTranscript.value || !store.audioPlaying || transcriptTouchActive) return
  await nextTick()
  if (store.audioPlaying && !transcriptTouchActive && followTranscript.value && showTranscript.value && activeSentenceId.value === sentenceId) scrollToActiveSentence(aligningTranscriptOpen)
})

watch(() => store.currentListeningUnit, async () => {
  contextAudioStopMs.value = null
  sentenceLoopId.value = loopMode.value === 'sentence' ? findListeningLoopSentence(transcript.value, store.audioCurrentTimeMs)?.sentence_id ?? null : null
  if (loopMode.value === 'sentence' && sentenceLoopId.value === null) loopMode.value = 'none'
  dismissCustomSelection()
  clearLocatedClue()
  clearTranscriptResume()
  transcriptTouchActive = false
  followTranscript.value = true
  if (!transcript.value.length) showTranscript.value = false
  await nextTick()
  if (store.audioPlaying && transcriptList.value) transcriptList.value.scrollTop = 0
  if (store.audioPlaying && showTranscript.value) scrollToActiveSentence(true)
})

onUnmounted(() => {
  clearLocatedClue()
  clearTranscriptResume()
  clearTranscriptOpenAlignment()
  transcriptLayoutObserver?.disconnect()
})

// Hooks for the audio state machine: freeze the list on pause, resume following on play.
function freezeTranscript() {
  clearTranscriptResume()
  clearTranscriptOpenAlignment()
  const list = transcriptList.value
  if (list) list.scrollTo({ top: list.scrollTop, behavior: 'instant' })
}
function followOnPlay() {
  scheduleTranscriptResume()
  if (followTranscript.value && showTranscript.value) void nextTick(() => {
    if (store.audioPlaying && followTranscript.value && !transcriptTouchActive) scrollToActiveSentence()
  })
}

return {
  followTranscript, transcriptList, locatedClueId, transcriptGestureMoved, preserveTranscriptViewport, scrollToActiveSentence,
  alignTranscriptOnOpen, handleTranscriptSheetTransition, locateListeningClue, clearLocatedClue, scheduleTranscriptResume,
  handleTranscriptScroll, beginTranscriptTouch, moveTranscriptTouch, endTranscriptTouch, guardTranscriptClick,
  handleTranscriptNavigation, interruptTranscriptScroll, playTranscriptSentence, clickTranscriptRow,
  resumeTranscriptFollow, pauseTranscriptFollow, freezeTranscript, followOnPlay
}
}
