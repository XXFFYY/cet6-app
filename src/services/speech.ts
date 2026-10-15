import { claimMediaFocus, onMediaFocus } from './mediaFocus'
import { prepareShortAudioSession, supportsAudioBuffers, fetchAndDecodeAudio, playAudioBuffer } from './audioSession'
/** English words and phrases shared by lookup, notebooks and review cards. */
export function isSpeakableText(text: string | null | undefined): boolean {
  return !!text && /^[a-zA-Z]+(?:['’-][a-zA-Z]+)*(?:[ \t]+[a-zA-Z]+(?:['’-][a-zA-Z]+)*)*$/.test(text.trim())
}

/** Retained for callers that specifically need to validate a single word. */
export function isSingleWord(text: string | null | undefined): boolean {
  return !!text && /^[a-zA-Z]+(?:['’-][a-zA-Z]+)*$/.test(text.trim())
}

let activeAudio: HTMLAudioElement | null = null
let stopBuffer: (() => void) | null = null
let loadTimer: ReturnType<typeof setTimeout> | undefined
let playbackId = 0

export function stopWordAudio(): void {
  playbackId++
  stopBuffer?.(); stopBuffer = null
  clearTimeout(loadTimer)
  loadTimer = undefined
  if (activeAudio) {
    activeAudio.onerror = activeAudio.onplaying = activeAudio.onended = null
    try { activeAudio.pause(); activeAudio.removeAttribute('src'); activeAudio.load() } catch {}
    activeAudio = null
  }
  try {
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
  } catch { /* Speech synthesis may be unavailable. */ }
}

/** Direct system pronunciation when a word or phrase recording fails. */
export function playWordSpeech(text: string, lang: 'en-US' | 'en-GB' = 'en-US'): boolean {
  if (!isSpeakableText(text) || typeof window === 'undefined') return false
  claimMediaFocus('dictionary')
  stopWordAudio()
  prepareShortAudioSession()
  try {
    const synth = window.speechSynthesis
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false
    const utterance = new SpeechSynthesisUtterance(text.trim())
    utterance.lang = lang
    const voices = synth.getVoices(), locale = new RegExp(`^${lang.replace('-', '[-_]')}$`, 'i')
    const voice = voices.find(item => item.localService && locale.test(item.lang)) || voices.find(item => locale.test(item.lang))
      || voices.find(item => item.localService && /^en\b/i.test(item.lang)) || voices.find(item => /^en\b/i.test(item.lang))
    if (voice) utterance.voice = voice
    utterance.onerror = () => {}
    synth.speak(utterance)
    return true
  } catch { return false }
}

export function playWordAudio(text: string | null | undefined): void {
  if (!isSpeakableText(text) || typeof window === 'undefined') return
  const word = text!.trim()
  claimMediaFocus('dictionary')
  stopWordAudio()
  prepareShortAudioSession()
  const id = playbackId
  let fellBack = false
  const fallback = () => {
    if (id !== playbackId || fellBack) return
    fellBack = true
    clearTimeout(loadTimer)
    loadTimer = undefined
    if (activeAudio) {
      activeAudio.onerror = activeAudio.onplaying = activeAudio.onended = null
      try { activeAudio.pause(); activeAudio.removeAttribute('src'); activeAudio.load() } catch {}
      activeAudio = null
    }
    try {
      prepareShortAudioSession()
      const synth = window.speechSynthesis
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return
      const utterance = new SpeechSynthesisUtterance(word)
      utterance.lang = 'en-US'
      const voices = synth.getVoices()
      const voice = voices.find(item => item.localService && /^en[-_]US$/i.test(item.lang))
        || voices.find(item => /^en[-_]US$/i.test(item.lang))
        || voices.find(item => item.localService && /^en\b/i.test(item.lang))
        || voices.find(item => /^en\b/i.test(item.lang))
      if (voice) utterance.voice = voice
      utterance.onerror = () => {}
      synth.speak(utterance)
    } catch { /* Autoplay restrictions must never interrupt reviewing. */ }
  }
  if (window.navigator.onLine === false) { fallback(); return }
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`
  const playElement = () => { if (id !== playbackId || fellBack) return; try {
    const audio = new Audio(url)
    activeAudio = audio
    audio.onerror = fallback
    audio.onplaying = () => {
      if (id === playbackId) { prepareShortAudioSession();clearTimeout(loadTimer); loadTimer = undefined }
    }
    audio.onended = () => {
      if (id === playbackId) {
        clearTimeout(loadTimer)
        loadTimer = undefined
        activeAudio = null
        audio.onerror = audio.onplaying = audio.onended = null
      }
    }
    loadTimer = setTimeout(fallback, 5000)
    audio.play().catch(() => { fallback() })
  } catch { fallback() } }
  if (!supportsAudioBuffers()) { playElement(); return }
  void fetchAndDecodeAudio(url).then(buffer => {
    if (id !== playbackId || fellBack) return
    if (!buffer) { playElement(); return }
    try {
      prepareShortAudioSession()
      stopBuffer = playAudioBuffer(buffer, () => { if (id === playbackId) stopBuffer = null })
    } catch { playElement() }
  })
}

onMediaFocus(owner => { if (owner !== 'dictionary') stopWordAudio() })
