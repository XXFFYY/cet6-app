import { ref, computed, watch, onUnmounted, onBeforeUnmount, type ComputedRef } from 'vue'
import type { ListeningTranscriptSentence } from '../types/paper'
import { claimMediaFocus, onMediaFocus } from '../services/mediaFocus'
import { ensureAudioSession, setAudioSessionMode, setListeningMediaMetadata, setMediaSessionPlaybackState, setMediaSessionAction } from '../services/audioSession'
import { usePaperStore } from '../stores/paperStore'
import { findListeningLoopSentence, listeningLoopRestartMs, nextListeningLoopMode, type LoopMode, type ListeningLoopRange } from '../services/listeningLoop'
import { dismissCustomSelection } from '../services/customSelection'
import { createAudioSeekGuard } from '../services/audioSeekGuard'

interface ListeningAudioOptions {
  transcript: ComputedRef<ListeningTranscriptSentence[]>
  shortUnitLabel: ComputedRef<string>
  onPause: () => void
  onPlay: () => void
}

export function useListeningAudio(opts: ListeningAudioOptions) {
const store = usePaperStore()
const { transcript, onPause, onPlay } = opts
const audioElement = ref<HTMLAudioElement | null>(null)
const audioSeekGuard = createAudioSeekGuard()
const isDragging = ref(false)
const dragPercent = ref(0)
let dragPointerId: number | null = null
let dragTarget: HTMLElement | null = null
let dragUnitRange: { startMs: number; durationMs: number } | null = null
const audioMuted = ref(false)
const audioError = ref(false)
const fallbackAttempted = ref(false)
const loopMode = ref<LoopMode>('none')
const loopUnit = computed(() => loopMode.value === 'unit')
const sentenceLoopId = ref<number | null>(null)
const contextAudioStopMs = ref<number | null>(null)
const currentSentence = computed(() => transcript.value.find(sentence => sentence.sentence_id === sentenceLoopId.value) ?? null)
const activeSentenceId = computed(() => (loopMode.value === 'sentence' ? currentSentence.value?.sentence_id : null) ?? transcript.value.find(sentence =>
  store.audioCurrentTimeMs >= sentence.start_ms && store.audioCurrentTimeMs < sentence.end_ms
)?.sentence_id ?? null)
const loopLabel = computed(() => loopMode.value === 'sentence' ? '单句循环' : loopUnit.value ? '篇章循环' : '循环关闭')
const loopTooltip = computed(() => `${loopLabel.value} · 点击切换为${loopMode.value === 'none' ? '篇章循环' : loopMode.value === 'unit' ? '单句循环' : '无循环'}`)

function cycleLoopMode() {
  const next = nextListeningLoopMode(loopMode.value)
  // Untimed transcripts cannot define a safe sentence loop; keep ordinary controls usable.
  const sentence = findListeningLoopSentence(transcript.value, store.audioCurrentTimeMs)
  loopMode.value = next === 'sentence' && !sentence ? 'none' : next
  sentenceLoopId.value = loopMode.value === 'sentence' ? sentence!.sentence_id : null
  contextAudioStopMs.value = store.contextView && loopMode.value === 'none'
    ? findListeningLoopSentence(transcript.value, store.audioCurrentTimeMs, store.focusedListeningSentenceId)?.end_ms ?? null : null
  if (loopMode.value === 'sentence' && sentence && (store.audioCurrentTimeMs < sentence.start_ms || store.audioCurrentTimeMs >= sentence.end_ms)) setAudioPosition(sentence.start_ms, true)
}

// Question navigation changes focus; replay stays an explicit audio action.
let userBrowsingQuestionNumber: number | null = null
let browsingAudioQuestionNumber: number | null = null
let lastAudioQuestionNumber: number | null = null
let lastAudioUnitKey: string | null = null

function audioQuestionAt(ms: number) {
  return store.allListeningQuestions.find(q => q.audio_start_ms !== null && q.audio_end_ms !== null
    && ms >= q.audio_start_ms && ms < q.audio_end_ms) || null
}

function clearQuestionBrowsing() {
  userBrowsingQuestionNumber = null
  browsingAudioQuestionNumber = null
}

watch(() => store.currentListeningPaper?.paper_id, () => {
  clearQuestionBrowsing()
  lastAudioQuestionNumber = null
  lastAudioUnitKey = null
})
function beginQuestionBrowsing(qNum: number) {
  userBrowsingQuestionNumber = qNum
  browsingAudioQuestionNumber = audioQuestionAt((audioElement.value?.currentTime ?? store.audioCurrentTimeMs / 1000) * 1000)?.number ?? lastAudioQuestionNumber
}

const currentAudioSrc = computed(() => {
  if (!store.currentListeningPaper) return ''
  // 优先使用本机带 HTTP 206 Range 支持的高速原版音频，发生错误自动回退 CDN
  if (!fallbackAttempted.value) {
    return `/audio/${store.currentListeningPaper.paper_id}.mp3`
  }
  return store.currentListeningPaper.audio_url || `/audio/${store.currentListeningPaper.paper_id}.mp3`
})

let audioRequestVersion=0,playbackDisposed=false
function prepareListeningSession(){
  claimMediaFocus('listening')
  setAudioSessionMode('playback');ensureAudioSession()
  setListeningMediaMetadata({title:store.currentListeningPaper?.meta.title||'真题听力训练',artist:opts.shortUnitLabel.value,album:'CET-6 备考工作台'})
  setMediaSessionAction('play',()=>{void playListeningAudio()})
  setMediaSessionAction('pause',pauseListeningAudio)
  setMediaSessionAction('stop',pauseListeningAudio)
  setMediaSessionAction('seekbackward',details=>skipSeconds(-(details.seekOffset||5)))
  setMediaSessionAction('seekforward',details=>skipSeconds(details.seekOffset||5))
  setMediaSessionAction('seekto',details=>{
    if(details.seekTime===undefined||!audioElement.value)return
    const {startMs,endMs}=store.listeningUnitTiming
    setAudioPosition(Math.max(startMs,Math.min(endMs,details.seekTime*1000)))
  })
}
function pauseListeningAudio(){
  audioRequestVersion++
  audioElement.value?.pause();store.audioPlaying=false
  setAudioSessionMode('ambient')
}
async function playListeningAudio(){
  const audio=audioElement.value;if(!audio||playbackDisposed)return
  const version=++audioRequestVersion
  prepareListeningSession()
  try{
    await audio.play()
    if(playbackDisposed||version!==audioRequestVersion||audio!==audioElement.value)return
    store.audioPlaying=true;setMediaSessionPlaybackState('playing')
  }catch(err){
    if(playbackDisposed||version!==audioRequestVersion)return
    pauseListeningAudio();console.warn('Playback blocked or failed:',err)
  }
}
function onAudioPlay(){
  if(playbackDisposed||!audioElement.value||audioElement.value.paused)return
  prepareListeningSession();store.audioPlaying=true;setMediaSessionPlaybackState('playing')
}
function onAudioPause(){
  // A queued pause event from a source replacement must not cancel a newer play request.
  if (audioElement.value?.ended && loopMode.value !== 'none') return
  if(!playbackDisposed&&audioElement.value?.paused)pauseListeningAudio()
}
// 音频播放控制
function togglePlay() {
  if (!audioElement.value) return
  if (store.audioPlaying) pauseListeningAudio()
  else void playListeningAudio()
}

function playbackLoopRange(): ListeningLoopRange | null {
  if (loopMode.value === 'sentence') return currentSentence.value
  const unit = userBrowsingQuestionNumber !== null
    ? store.currentListeningPaper?.sections.flatMap(section => section.units).find(unit => unit.questions.some(q => q.number === browsingAudioQuestionNumber)) || store.currentListeningUnit
    : store.currentListeningUnit
  return unit?.audio_start_ms != null && unit.audio_end_ms != null ? { start_ms: unit.audio_start_ms, end_ms: unit.audio_end_ms } : null
}

function restartLoopAtBoundary(currentMs: number, ended = false): boolean {
  if (playbackDisposed) return false
  const target = listeningLoopRestartMs(loopMode.value, playbackLoopRange(), currentMs, ended || store.audioPlaying)
  if (target === null || isDragging.value) return false
  setAudioPosition(target, true)
  if (ended) void playListeningAudio()
  return true
}

// Native timeupdate can be 250ms apart. Frame checks keep short loops close to their
// boundary while the existing seek guard still rejects old queued media events.
let loopFrame: number | null = null
// Between assigning currentTime and the media `seeked` event, currentTime may still report the
// old position; the boundary monitor stays suspended so it cannot bounce a sentence switch back.
let loopSeekPending = false
let loopSeekTimer: ReturnType<typeof setTimeout> | null = null
function settleLoopSeek() {
  loopSeekPending = false
  if (loopSeekTimer !== null) clearTimeout(loopSeekTimer)
  loopSeekTimer = null
}
function suspendLoopMonitorUntilSeeked() {
  settleLoopSeek()
  loopSeekPending = true
  // Some engines skip `seeked` when the target equals the current position; never stay suspended.
  loopSeekTimer = setTimeout(settleLoopSeek, 1200)
}
function stopLoopMonitor() {
  if (loopFrame !== null) cancelAnimationFrame(loopFrame)
  loopFrame = null
}
function monitorLoopBoundary() {
  loopFrame = null
  if (playbackDisposed || !store.audioPlaying || loopMode.value === 'none') return
  const audio = audioElement.value
  if (audio && !audio.paused && !isDragging.value && !loopSeekPending && !audio.seeking) {
    const currentMs = Math.floor(audio.currentTime * 1000)
    if (audioSeekGuard.accepts(currentMs, store.audioPlaybackRate)) restartLoopAtBoundary(currentMs)
  }
  loopFrame = requestAnimationFrame(monitorLoopBoundary)
}
watch([loopMode, () => store.audioPlaying], () => {
  stopLoopMonitor()
  if (store.audioPlaying && loopMode.value !== 'none') loopFrame = requestAnimationFrame(monitorLoopBoundary)
})

function onAudioTimeUpdate() {
  if (isDragging.value) return
  if (!audioElement.value) return
  const currentMs = Math.floor(audioElement.value.currentTime * 1000)
  if (!audioSeekGuard.accepts(currentMs, store.audioPlaybackRate)) return
  // Test the pinned sentence before publishing the new timestamp or applying context stops.
  if (restartLoopAtBoundary(currentMs)) return
  store.audioCurrentTimeMs = currentMs
  if (contextAudioStopMs.value !== null && currentMs >= contextAudioStopMs.value) {
    pauseListeningAudio()
    contextAudioStopMs.value = null
    return
  }

  // 自动根据当前播放时间判断高亮题目
  if (store.currentListeningPaper && !store.workspaceWrongChallenge && (!store.contextView || store.audioPlaying)) {
    if (store.audioPlaying) {
      // Material narration belongs to the unit even before its first question is read.
      for (const [sectionIndex, section] of store.currentListeningPaper.sections.entries()) {
        const unitIndex = section.units.findIndex(unit => unit.audio_start_ms !== null && unit.audio_end_ms !== null
          && currentMs >= unit.audio_start_ms && currentMs < unit.audio_end_ms)
        if (unitIndex < 0) continue
        const key = `${sectionIndex}:${unitIndex}`
        if (key !== lastAudioUnitKey) {
          const crossedUnit = lastAudioUnitKey !== null
          lastAudioUnitKey = key
          if ((crossedUnit || userBrowsingQuestionNumber === null)
            && (sectionIndex !== store.currentListeningSectionIndex || unitIndex !== store.currentListeningUnitIndex)) {
            clearQuestionBrowsing()
            store.setListeningUnit(sectionIndex, unitIndex)
          }
        }
        break
      }
    }
    const q = audioQuestionAt(currentMs)
    // A paused scrub to exactly 100% belongs to the selected unit, even at a shared boundary.
    const pausedAtUnitEnd = !store.audioPlaying && Math.abs(currentMs - store.listeningUnitTiming.endMs) < 2
    if (q && !pausedAtUnitEnd) {
      // Gaps between questions never clear the override; entering another real interval does.
      if (userBrowsingQuestionNumber !== null && q.number !== browsingAudioQuestionNumber) clearQuestionBrowsing()
      if (userBrowsingQuestionNumber === null) store.setListeningQuestionNumber(q.number)
      lastAudioQuestionNumber = q.number
    }
  }
  const sentence = loopMode.value === 'sentence' ? currentSentence.value
    : transcript.value.find(s => currentMs >= s.start_ms && currentMs < s.end_ms)
  if (sentence && (!store.contextView || store.audioPlaying)) store.focusedListeningSentenceId = sentence.sentence_id
}

function setAudioPosition(targetMs: number, preserveSentenceLoop = false) {
  dismissCustomSelection()
  const target = Math.max(0, Math.min(targetMs, store.audioDurationMs || targetMs))
  audioSeekGuard.begin(target)
  store.audioCurrentTimeMs = Math.floor(target)
  const sentence = preserveSentenceLoop && currentSentence.value?.start_ms === target
    ? currentSentence.value : transcript.value.find(item => target >= item.start_ms && target < item.end_ms)
  if (loopMode.value === 'sentence' && !preserveSentenceLoop) sentenceLoopId.value = findListeningLoopSentence(transcript.value, target)?.sentence_id ?? null
  if (sentence) store.focusedListeningSentenceId = sentence.sentence_id
  if (audioElement.value && audioElement.value.readyState >= 1) {
    if (loopMode.value !== 'none') suspendLoopMonitorUntilSeeked()
    audioElement.value.currentTime = target / 1000
  }
}

function onAudioSeeked() {
  settleLoopSeek()
  if (!audioElement.value) return
  audioSeekGuard.settled(Math.floor(audioElement.value.currentTime * 1000), store.audioPlaybackRate)
  onAudioTimeUpdate()
}

function onAudioLoadedMetadata() {
  if (!audioElement.value) return
  if (audioElement.value.duration && !isNaN(audioElement.value.duration)) {
    store.audioDurationMs = Math.floor(audioElement.value.duration * 1000)
  }
  audioElement.value.playbackRate = store.audioPlaybackRate
  // A new media element starts at zero; apply the checkpoint only after metadata is ready.
  const target = store.audioSeekTargetMs ?? store.audioCurrentTimeMs
  setAudioPosition(target)
  store.audioSeekTargetMs = null
}

function onAudioError() {
  console.warn('Audio load error for:', currentAudioSrc.value)
  const shouldResume=store.audioPlaying
  if (!fallbackAttempted.value && store.currentListeningPaper?.audio_url) {
    fallbackAttempted.value = true
    audioError.value = false
    if (audioElement.value) {
      audioElement.value.src = store.currentListeningPaper.audio_url
      audioElement.value.load()
      if (shouldResume) void playListeningAudio()
    }
  } else {
    audioError.value = true
    pauseListeningAudio()
  }
}

function onAudioEnded() {
  if (audioElement.value && restartLoopAtBoundary(Math.floor(audioElement.value.currentTime * 1000), true)) return
  pauseListeningAudio()
}

// 快进 / 快退 5 秒
function skipSeconds(sec: number) {
  if (!audioElement.value) return
  clearQuestionBrowsing()
  const { startMs, endMs } = store.listeningUnitTiming
  const newTime = Math.max(startMs / 1000, Math.min(endMs / 1000, audioElement.value.currentTime + sec))
  setAudioPosition(newTime * 1000)
}

// 切换倍速
const speedMenuOpen = ref(false)
const speedOptions = [0.75, 1.0, 1.25, 1.5]

function toggleSpeedMenu() {
  speedMenuOpen.value = !speedMenuOpen.value
}

function setSpeed(rate: number) {
  store.audioPlaybackRate = rate
  if (audioElement.value) {
    audioElement.value.playbackRate = rate
  }
  speedMenuOpen.value = false
}

// 监听倍速变化，确保原生音频同步生效
watch(() => store.audioPlaybackRate, (newRate) => {
  if (audioElement.value) {
    audioElement.value.playbackRate = newRate
  }
})

// Keep the drag preview independent of the playing audio until release.
function calculateRatio(e: PointerEvent, target: HTMLElement): number {
  const rect = target.getBoundingClientRect()
  return rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0
}

function resetDrag() {
  const target = dragTarget
  const pointerId = dragPointerId
  isDragging.value = false
  dragTarget = null
  dragPointerId = null
  dragUnitRange = null
  try {
    if (target && pointerId !== null && target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  } catch { /* The browser may already have released a cancelled pointer. */ }
}

function handlePointerDown(e: PointerEvent) {
  if (e.button !== 0 || isDragging.value) return
  dismissCustomSelection()
  dragTarget = e.currentTarget as HTMLElement
  dragPointerId = e.pointerId
  const { startMs, durationMs } = store.listeningUnitTiming
  dragUnitRange = { startMs, durationMs }
  isDragging.value = true
  dragPercent.value = calculateRatio(e, dragTarget) * 100
  try { dragTarget.setPointerCapture(e.pointerId) } catch {}
  e.preventDefault()
}

function handlePointerMove(e: PointerEvent) {
  if (!isDragging.value || e.pointerId !== dragPointerId || !dragTarget) return
  dragPercent.value = calculateRatio(e, dragTarget) * 100
}

function handlePointerUp(e: PointerEvent) {
  if (!isDragging.value || e.pointerId !== dragPointerId || !dragTarget) return
  if (e.type === 'pointercancel') { resetDrag(); return }
  dragPercent.value = calculateRatio(e, dragTarget) * 100
  const range = dragUnitRange
  try {
    if (range) {
      clearQuestionBrowsing()
      const targetMs = range.startMs + dragPercent.value / 100 * range.durationMs
      setAudioPosition(targetMs)
    }
  } finally {
    resetDrag()
  }
}

function handleLostPointerCapture(e: PointerEvent) {
  if (e.pointerId === dragPointerId) resetDrag()
}

onBeforeUnmount(() => {
  stopLoopMonitor()
  settleLoopSeek()
  dismissCustomSelection()
  audioSeekGuard.clear()
  resetDrag()
  playbackDisposed=true;pauseListeningAudio()
  // Release the media backend before the leaving DOM finishes its transition. WebKit can
  // otherwise publish a late paused state when that still-loaded element is removed.
  audioElement.value?.removeAttribute('src');audioElement.value?.load()
  setAudioSessionMode('ambient')
})

// 监听换卷，重置 fallback 状态
watch(() => store.currentListeningPaper?.paper_id, () => {
  sentenceLoopId.value = null
  loopMode.value = 'none'
  dismissCustomSelection()
  audioSeekGuard.clear()
  settleLoopSeek()
  pauseListeningAudio()
  resetDrag()
  fallbackAttempted.value = false
  audioError.value = false
})

// 监听外界主动发起的 seek 请求 (例如点选特定题目跳转)
watch(() => store.audioSeekTargetMs, (newMs) => {
  if (newMs !== null) {
    clearQuestionBrowsing()
    setAudioPosition(newMs, loopMode.value === 'sentence' && currentSentence.value?.start_ms === newMs)
    if (!audioElement.value || audioElement.value.readyState < 1) return
    store.audioSeekTargetMs = null
    if (!store.contextView) {
      void playListeningAudio()
    }
  }
}, { flush: 'sync' })

// 监听播放状态
const releaseMediaFocus = onMediaFocus(owner => { if (owner !== 'listening') pauseListeningAudio() })
onUnmounted(releaseMediaFocus)
watch(() => store.audioPlaying, (playing) => {
  if(playbackDisposed)return
  if(!playing){
    onPause()
    pauseListeningAudio();return
  }
  onPlay()
  if (!audioElement.value) {setAudioSessionMode('ambient');return}
  if (playing && audioElement.value.paused) {
    void playListeningAudio()
  } else {
    prepareListeningSession();setMediaSessionPlaybackState('playing')
  }
}, { flush: 'sync' })
watch(opts.shortUnitLabel,()=>{if(store.audioPlaying)prepareListeningSession()})

// 计算进度百分比
const progressPercent = computed(() => {
  const { currentTimeMs, durationMs } = store.listeningUnitTiming
  return currentTimeMs / durationMs * 100
})
const displayedPercent = computed(() => isDragging.value ? dragPercent.value : progressPercent.value)

return {
  audioElement, isDragging, audioMuted, audioError, loopMode, loopUnit, sentenceLoopId, contextAudioStopMs,
  currentSentence, activeSentenceId, loopLabel, loopTooltip, cycleLoopMode, beginQuestionBrowsing,
  currentAudioSrc, onAudioPlay, onAudioPause, onAudioTimeUpdate, onAudioSeeked, onAudioLoadedMetadata, onAudioError, onAudioEnded,
  togglePlay, skipSeconds, speedMenuOpen, speedOptions, toggleSpeedMenu, setSpeed,
  handlePointerDown, handlePointerMove, handlePointerUp, handleLostPointerCapture, resetDrag, setAudioPosition,
  progressPercent, displayedPercent, playListeningAudio, pauseListeningAudio
}
}
