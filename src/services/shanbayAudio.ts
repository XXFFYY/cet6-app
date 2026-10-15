import { isSingleWord, stopWordAudio } from './speech'
import { claimMediaFocus, onMediaFocus } from './mediaFocus'
import { prepareShortAudioSession, supportsAudioBuffers, fetchAndDecodeAudio, playAudioBuffer, preloadBatchAudios } from './audioSession'
import { orderedStudyExamples, firstAudibleStudyExample } from './shanbayStudyPresentation'
import type { StudyAccent, StudyAudioVM, ShanbayWord } from '../types/shanbay'

export type ShanbayAudioState = 'idle' | 'loading' | 'playing' | 'fallback' | 'error'
export interface StudyRecording { url: string; accent: StudyAccent }
export const idleStudyAudio = (): StudyAudioVM => ({ key: null, phase: 'idle', source: null, requestedAccent: null, actualAccent: null, message: null })

export function studyPreloadUrls(words:ShanbayWord[],accent:StudyAccent='us'):string[]{
  const recordings:string[]=[],clips:string[]=[]
  for(const word of words){
    const recording=(accent==='us'?word.audio_us_urls[0]:word.audio_uk_urls[0]) || word.audio_us_urls[0] || word.audio_uk_urls[0]
    if(recording)recordings.push(recording)
    const examples=orderedStudyExamples(word),first=firstAudibleStudyExample(examples)?.example,exam=examples.find(item=>item.example.type==='exam'&&(item.example.audio_us||item.example.audio_uk))?.example
    for(const example of [first,exam]){if(example){const url=(accent==='us'?example.audio_us:example.audio_uk)||example.audio_us||example.audio_uk;if(url)clips.push(url)}}
  }
  // A slow example must not consume all three workers before the next words are warmed.
  return [...new Set([...recordings,...clips])]
}
export function preloadStudyWordAudios(words:ShanbayWord[],accent:StudyAccent='us',signal?:AbortSignal):Promise<void>{
  return preloadBatchAudios(studyPreloadUrls(words,accent),3,signal)
}

/** Exactly one study player owns media; generations invalidate both media and TTS callbacks. */
export function createStudyAudioPlayer(onState: (state: StudyAudioVM) => void) {
  const owner = `study:${Math.random().toString(36).slice(2)}`
  let audio: HTMLAudioElement | null = null, utterance: SpeechSynthesisUtterance | null = null
  let stopBuffer: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0, attempt = 0, state = idleStudyAudio()
  const publish = (patch: Partial<StudyAudioVM>) => { state = { ...state, ...patch }; onState(state) }
  function release() {
    clearTimeout(timer)
    stopBuffer?.(); stopBuffer = null
    if (audio) {
      audio.onplaying = audio.onended = audio.onerror = null
      try { audio.pause(); audio.removeAttribute('src'); audio.load() } catch {}
      audio = null
    }
    if (utterance) {
      utterance.onstart = utterance.onend = utterance.onerror = null
      try { window.speechSynthesis?.cancel() } catch {}
      utterance = null
    }
  }
  function stop() { generation++; attempt++; release(); state = idleStudyAudio(); onState(state) }
  const unsubscribe = onMediaFocus(other => { if (other !== owner) stop() })
  function play(key: string, candidates: StudyRecording[], requestedAccent: StudyAccent, word?: string, onEnded?: () => void) {
    stop(); stopWordAudio(); claimMediaFocus(owner)
    prepareShortAudioSession()
    const id = generation, deadline = Date.now() + 20_000
    const seen = new Set<string>()
    const sources = candidates.filter(item => {
      try {
        const parsed = new URL(item.url)
        const supported = parsed.hostname.endsWith('.baydn.com') || (parsed.hostname === 'dict.youdao.com' && parsed.pathname === '/dictvoice' && !!parsed.searchParams.get('audio'))
        if (parsed.protocol !== 'https:' || !supported || seen.has(item.url)) return false
        seen.add(item.url);return true
      } catch { return false }
    })
    let index = 0
    publish({ key, phase: 'loading', requestedAccent, source: 'recording' })
    function fallback() {
      if (id !== generation) return
      attempt++; release()
      if (!word || !isSingleWord(word) || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
        publish({ phase: 'error', source: null, message: '原声暂不可用，点击重试。' }); return
      }
      const currentAttempt = attempt
      try {
        prepareShortAudioSession()
        const synth = window.speechSynthesis, speech = new SpeechSynthesisUtterance(word)
        utterance = speech; speech.lang = requestedAccent === 'us' ? 'en-US' : 'en-GB'
        const voice = synth.getVoices().find(v => v.lang.toLowerCase() === speech.lang.toLowerCase())
        if (voice) speech.voice = voice
        const valid = () => id === generation && currentAttempt === attempt
        const ended = () => { if (valid()) { attempt++; release(); publish({ phase: 'idle', source: 'speech', message: null }); if(id===generation)onEnded?.() } }
        speech.onstart = () => { if (valid()) { prepareShortAudioSession();clearTimeout(timer); publish({ phase: 'playing', source: 'speech', actualAccent: requestedAccent, message: null }); timer = setTimeout(() => {if(valid()){attempt++;release();publish({phase:'error',source:'speech',message:'系统发音未能结束，请点击喇叭重播。'})}}, 15000) } }
        speech.onend = ended
        speech.onerror = () => { if (valid()) { attempt++; release(); publish({ phase: 'error', source: 'speech', message: '系统发音暂不可用，请重试。' }) } }
        publish({ phase: 'loading', source: 'speech', actualAccent: requestedAccent, message: null })
        timer = setTimeout(() => speech.onerror?.(new Event('error') as SpeechSynthesisErrorEvent), 6000)
        synth.speak(speech)
      } catch { release(); publish({ phase: 'error', source: 'speech', message: '系统发音暂不可用，请重试。' }) }
    }
    function next() {
      if (id !== generation) return
      release()
      if (index >= sources.length || Date.now() >= deadline || window.navigator.onLine === false) { fallback(); return }
      const candidate = sources[index++]!, currentAttempt = ++attempt
      const valid = () => id === generation && currentAttempt === attempt
      const failed = () => { if (valid()) next() }
      const ended = () => { if (valid()) { attempt++; release(); publish({ phase: 'idle', message: null }); if(id===generation)onEnded?.() } }
      const playElement = () => { if (!valid()) return; clearTimeout(timer); try {
        audio = new Audio(candidate.url)
        audio.onerror = failed
        audio.onplaying = () => { if (valid()) { prepareShortAudioSession();clearTimeout(timer); publish({ phase: 'playing', source: 'recording', actualAccent: candidate.accent, message: null }) } }
        audio.onended = ended
        timer = setTimeout(failed, Math.min(3000, deadline - Date.now()))
        audio.play().catch(cause => {
          if(!valid())return
          if(cause?.name==='NotAllowedError') {attempt++;release();publish({phase:'error',source:'recording',message:'请点击喇叭播放原声。'})}
          else failed()
        })
      } catch { failed() } }
      if (!supportsAudioBuffers()) { playElement(); return }
      timer = setTimeout(failed, Math.min(16_000, deadline - Date.now()))
      void fetchAndDecodeAudio(candidate.url).then(buffer => {
        if (!valid()) return
        if (!buffer) { playElement(); return }
        try {
          prepareShortAudioSession()
          stopBuffer = playAudioBuffer(buffer, ended)
          clearTimeout(timer)
          publish({ phase: 'playing', source: 'recording', actualAccent: candidate.accent, message: null })
        } catch { playElement() }
      })
    }
    next()
  }
  return { play, stop, dispose() { stop(); unsubscribe() } }
}

/** Compatibility adapter for existing audio regression callers. */
export function createShanbayAudioPlayer(onState: (state: ShanbayAudioState) => void) {
  const player = createStudyAudioPlayer(state => onState(state.source === 'speech' && state.phase !== 'error' && state.phase !== 'idle' ? 'fallback' : state.phase))
  return { stop: player.stop, dispose: player.dispose, play(urls: string[], word?: string, lang: 'en-US' | 'en-GB' = 'en-US') {
    const accent = lang === 'en-US' ? 'us' : 'uk'
    player.play('legacy', urls.map(url => ({ url, accent })), accent, word)
  } }
}
