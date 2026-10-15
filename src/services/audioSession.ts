/** Best-effort browser audio routing; iOS retains control of hardware volume and Now Playing. */
export type AudioSessionMode = 'ambient' | 'playback'
type SessionNavigator = Navigator & { audioSession?: { type: string; state?: string } }
type AudioWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext }

let mode: AudioSessionMode = 'ambient'
let context: AudioContext | null = null
let silence: AudioBufferSourceNode | null = null
let silentGain: GainNode | null = null
let activated = false, pageHidden = false, consumers = 0
let shortSession = false
let nowPlayingCleanup: ReturnType<typeof setTimeout> | undefined
const registeredActions=new Set<MediaSessionAction>()
const decoded = new Map<string, AudioBuffer>()
const pending = new Map<string, { promise: Promise<AudioBuffer | null>; controller: AbortController }>()
const activeBuffers = new Set<() => void>()
const CACHE_ENTRIES = 48, CACHE_BYTES = 16 * 1024 * 1024
let cacheBytes = 0

function browserNavigator(): SessionNavigator | null {
  try { return typeof window !== 'undefined' ? window.navigator as SessionNavigator : null } catch { return null }
}
function visible() { return !pageHidden && (typeof document === 'undefined' || !document.hidden) }
function applyMode() {
  try { const session = browserNavigator()?.audioSession; if (session && session.type !== mode) session.type = mode } catch { /* Older WebKit may reject this type. */ }
}
export function setMediaSessionPlaybackState(state: MediaSessionPlaybackState) {
  try { const session = browserNavigator()?.mediaSession; if (session && session.playbackState!==state) session.playbackState = state } catch {}
}
export function setMediaSessionAction(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
  try {
    const session=browserNavigator()?.mediaSession
    if(session){session.setActionHandler(action,handler);if(handler)registeredActions.add(action);else registeredActions.delete(action)}
  } catch { /* Some actions are unsupported. */ }
}
export function setListeningMediaMetadata(metadata: MediaMetadataInit) {
  try {
    const session = browserNavigator()?.mediaSession
    if (session && typeof MediaMetadata !== 'undefined') {
      if (session.metadata?.title !== metadata.title || session.metadata?.artist !== metadata.artist || session.metadata?.album !== metadata.album) session.metadata = new MediaMetadata(metadata)
    }
  } catch {}
}
export function clearNowPlaying() {
  setMediaSessionPlaybackState('none')
  try { const session = browserNavigator()?.mediaSession; if (session && session.metadata!==null) session.metadata = null } catch {}
  for (const action of [...registeredActions]) setMediaSessionAction(action, null)
}
export function setAudioSessionMode(next: AudioSessionMode) {
  clearTimeout(nowPlayingCleanup)
  shortSession = false; mode = next; applyMode()
  if (mode === 'ambient') {
    clearNowPlaying()
    // WebKit may report "paused" after a listening element is removed from the DOM.
    // Reassert cleanup after that task, but never overwrite a newer playback owner.
    if (consumers) nowPlayingCleanup = setTimeout(() => { if (mode === 'ambient') clearNowPlaying() }, 0)
  }
}

function resumeContext(target: AudioContext) {
  if (!visible() || target.state === 'closed') return
  try {
    if (target.state === 'running') return
    void target.resume().then(() => {
      // A resume may finish after a page-hide event. Do not retain a background keepalive.
      if (context === target && !visible()) suspendContext(target)
    }).catch(() => {})
  } catch { /* Retry on the next user gesture after autoplay or interruption. */ }
}
function suspendContext(target: AudioContext) {
  if (target.state === 'closed') return
  try {
    void target.suspend().then(() => {
      if (context === target && visible() && activated) resumeContext(target)
    }).catch(() => {})
  } catch {}
}
function createContext(): AudioContext | null {
  if (context?.state === 'closed') { silence = null; silentGain = null; context = null }
  if (context || typeof window === 'undefined' || !visible()) return context
  let Constructor:typeof AudioContext|undefined
  try{Constructor=(window as AudioWindow).AudioContext||(window as AudioWindow).webkitAudioContext}catch{return null}
  if (!Constructor) return null
  let candidate: AudioContext | null = null
  try {
    candidate = new Constructor()
    const source = candidate.createBufferSource(), gain = candidate.createGain()
    // A zero-filled loop creates no audible tone. Browsers may optimize silence, so this is not
    // a hardware-volume guarantee: https://www.w3.org/TR/audio-session/#audiocontext
    source.buffer = candidate.createBuffer(1, candidate.sampleRate, candidate.sampleRate)
    source.loop = true; gain.gain.value = 0
    source.connect(gain); gain.connect(candidate.destination); source.start()
    context = candidate; silence = source; silentGain = gain
  } catch {
    try { void candidate?.close().catch(() => {}) } catch {}
  }
  return context
}
/** Called synchronously in the gesture/play path; no await is allowed to lose user activation. */
export function ensureAudioSession(): AudioContext | null {
  applyMode()
  if (mode === 'ambient' || shortSession) clearNowPlaying()
  const current = createContext()
  applyMode()
  if (current && visible()) resumeContext(current)
  return current
}
/** Short recordings and speech must never publish their own Now Playing metadata. */
export function prepareShortAudioSession() {
  clearTimeout(nowPlayingCleanup)
  mode = 'playback'; shortSession = true; ensureAudioSession(); clearNowPlaying()
}

/** Feature detection stays synchronous so older browsers keep their existing gesture playback. */
export function supportsAudioBuffers(): boolean {
  const current = ensureAudioSession()
  const navigator = browserNavigator()
  const ios = !!navigator && (/iP(?:hone|ad|od)/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  // Before iOS 17, Web Audio can decode successfully yet remain hardware-muted. Use the
  // existing media-element fallback when the required playback category cannot be selected.
  if (ios) { try { if (navigator?.audioSession?.type !== 'playback') return false } catch { return false } }
  return !!current && typeof current.decodeAudioData === 'function' && typeof fetch === 'function' && typeof AbortController !== 'undefined'
}

function bufferBytes(buffer: AudioBuffer) { return buffer.length * buffer.numberOfChannels * 4 }
function remember(url: string, buffer: AudioBuffer) {
  const size = bufferBytes(buffer)
  if (!Number.isFinite(size) || size > CACHE_BYTES) return
  decoded.set(url, buffer); cacheBytes += size
  while (decoded.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) {
    const oldest = decoded.keys().next().value!
    cacheBytes -= bufferBytes(decoded.get(oldest)!); decoded.delete(oldest)
  }
}
/** Only proxy supported recording hosts; same-origin assets retain their original URLs. */
export function audioFetchUrl(url: string): string {
  const base = typeof window !== 'undefined' ? window.location?.href : undefined
  const parsed = new URL(url, base)
  if (!/^https?:$/.test(parsed.protocol)) throw new TypeError('Unsupported audio URL')
  const origin = base ? new URL(base).origin : null
  if (parsed.origin !== origin && (parsed.hostname === 'dict.youdao.com' || parsed.hostname.endsWith('.baydn.com'))) {
    return `/api/audio-proxy?url=${encodeURIComponent(parsed.href)}`
  }
  return parsed.href
}
export const AUDIO_FETCH_TIMEOUT_MS = 5000
export const AUDIO_FETCH_RETRIES = 2

async function decodeAttempt(current:AudioContext,url:string,controller:AbortController):Promise<AudioBuffer|null> {
  let timer:ReturnType<typeof setTimeout>|undefined
  const work=(async()=>{
    try {
      const response=await fetch(url,{signal:controller.signal})
      if(!response.ok || Number(response.headers.get('Content-Length'))>8*1024*1024)return null
      const data=await response.arrayBuffer()
      if(!data.byteLength || data.byteLength>8*1024*1024 || controller.signal.aborted)return null
      const buffer=await new Promise<AudioBuffer>((resolve,reject)=>{
        const result=current.decodeAudioData(data,resolve,reject)
        result?.then(resolve,reject)
      })
      return controller.signal.aborted || context!==current || current.state==='closed' || !visible()?null:buffer
    }catch{return null}
  })()
  try{return await Promise.race([work,new Promise<null>(resolve=>{
    timer=setTimeout(()=>{controller.abort();resolve(null)},AUDIO_FETCH_TIMEOUT_MS)
  })])}finally{clearTimeout(timer)}
}
/** Shared retries and LRU; preloading only decodes and never resumes or changes media ownership. */
export async function fetchAndDecodeAudio(url:string,options:{preload?:boolean}={}):Promise<AudioBuffer|null> {
  const current=options.preload?(context || (activated?createContext():null)):ensureAudioSession()
  if(!current || typeof current.decodeAudioData!=='function' || typeof fetch!=='function' || typeof AbortController==='undefined' || !visible())return null
  let requestUrl:string
  try{requestUrl=audioFetchUrl(url)}catch{return null}
  const cached=decoded.get(requestUrl)
  if(cached){decoded.delete(requestUrl);decoded.set(requestUrl,cached);return cached}
  const existing=pending.get(requestUrl)
  if(existing)return existing.promise
  if(pending.size>=8)return null
  const request={promise:Promise.resolve<AudioBuffer|null>(null),controller:new AbortController()}
  request.promise=(async()=>{
    for(let attempt=0;attempt<=AUDIO_FETCH_RETRIES;attempt++){
      if(context!==current || current.state==='closed' || !visible())return null
      request.controller=new AbortController()
      const buffer=await decodeAttempt(current,requestUrl,request.controller)
      if(buffer){remember(requestUrl,buffer);return buffer}
      if(attempt<AUDIO_FETCH_RETRIES && context===current && visible())await new Promise<void>(resolve=>setTimeout(resolve,300*2**attempt))
    }
    return null
  })().finally(()=>{if(pending.get(requestUrl)===request)pending.delete(requestUrl)})
  pending.set(requestUrl,request)
  return request.promise
}

let preloadActive=0
const preloadWaiters:Array<{limit:number;grant:()=>void;cancel:()=>void}>=[]
function preloadSlot(limit:number,signal?:AbortSignal):Promise<boolean>{
  if(signal?.aborted)return Promise.resolve(false)
  if(preloadActive<limit){preloadActive++;return Promise.resolve(true)}
  return new Promise(resolve=>{
    const waiter={limit,grant:()=>{signal?.removeEventListener('abort',waiter.cancel);preloadActive++;resolve(true)},cancel:()=>{const index=preloadWaiters.indexOf(waiter);if(index>=0)preloadWaiters.splice(index,1);signal?.removeEventListener('abort',waiter.cancel);resolve(false)}}
    preloadWaiters.push(waiter);signal?.addEventListener('abort',waiter.cancel,{once:true})
  })
}
function releasePreloadSlot(){
  preloadActive--
  while(preloadWaiters.length && preloadActive<preloadWaiters[0]!.limit)preloadWaiters.shift()!.grant()
}
/** Global maximum of three quiet workers, including overlapping group/window requests. */
export async function preloadBatchAudios(urls:string[],concurrency=3,signal?:AbortSignal):Promise<void>{
  if(!context && !activated)return
  const unique=[...new Set(urls.filter(Boolean))],limit=Math.max(1,Math.min(3,Number.isFinite(concurrency)?Math.floor(concurrency):3))
  let index=0
  await Promise.all(Array.from({length:Math.min(limit,unique.length)},async()=>{
    while(index<unique.length && !signal?.aborted && visible()){
      const url=unique[index++]!
      if(!await preloadSlot(limit,signal))return
      try{if(!signal?.aborted)await fetchAndDecodeAudio(url,{preload:true})}finally{releasePreloadSlot()}
    }
  }))
}

/** One audible source per call, independent of the zero-gain keepalive. Cancellation never chains audio. */
export function playAudioBuffer(buffer: AudioBuffer, onEnded?: () => void): () => void {
  const current = ensureAudioSession()
  if (!current || current.state !== 'running' || !visible()) throw new Error('Audio context is not ready')
  const source = current.createBufferSource()
  let finished = false
  const dispose = () => {
    if (finished) return false
    finished = true; source.onended = null; activeBuffers.delete(stop)
    try { source.disconnect(); source.buffer = null } catch {}
    return true
  }
  const stop = () => { if (dispose()) { try { source.stop() } catch {} } }
  source.onended = () => { if (dispose()) onEnded?.() }
  activeBuffers.add(stop)
  try { source.buffer = buffer; source.connect(current.destination); source.start() } catch (error) { stop(); throw error }
  return stop
}

function onGesture() { activated = true; ensureAudioSession() }
function onVisibility() {
  if (!visible()) { if (context) suspendContext(context) }
  else if (activated) ensureAudioSession()
}
function onPageHide() { pageHidden = true; onVisibility() }
function onPageShow() { pageHidden = false; onVisibility() }
function closeContext() {
  for (const stop of [...activeBuffers]) stop()
  for (const request of pending.values()) request.controller.abort()
  pending.clear(); decoded.clear(); cacheBytes = 0
  const previous = context; context = null
  try { silence?.stop(); silence?.disconnect(); silentGain?.disconnect() } catch {}
  silence = null; silentGain = null
  try { if (previous && previous.state !== 'closed') void previous.close().catch(() => {}) } catch {}
}
/** Mount once at the app root; a suspended/blocked context is retried by later gestures. */
export function installAudioSession(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  if (++consumers === 1) {
    pageHidden = false; applyMode(); if (mode === 'ambient') clearNowPlaying()
    for (const event of ['pointerdown', 'touchstart', 'click', 'keydown']) window.addEventListener(event, onGesture, { capture: true, passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide); window.addEventListener('pageshow', onPageShow)
  }
  let connected = true
  return () => {
    if (!connected) return
    connected = false
    if (--consumers) return
    for (const event of ['pointerdown', 'touchstart', 'click', 'keydown']) window.removeEventListener(event, onGesture, true)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide); window.removeEventListener('pageshow', onPageShow)
    activated = false; closeContext(); setAudioSessionMode('ambient')
  }
}
/** Read-only diagnostics for automated checks; does not activate an audio device. */
export function getAudioSessionStatus() {
  let type: string | null = null
  try { type = browserNavigator()?.audioSession?.type || null } catch {}
  return { mode, type, contextCreated: !!context, contextState: context?.state || null, activated, visible: visible(), cachedBuffers: decoded.size, cacheBytes, pendingBuffers: pending.size, activeBuffers: activeBuffers.size, preloadActive }
}
