/** Ignore queued media timestamps until an explicit seek has reached its new playback range. */
export function createAudioSeekGuard(now = () => performance.now()) {
  let pending: { targetMs: number; startedAt: number; expiresAt: number } | null = null
  function accepts(currentMs: number, playbackRate = 1): boolean {
    if (!pending) return true
    const time = now()
    if (time >= pending.expiresAt) { pending = null; return true }
    // Permit normal forward playback after the target, but never the preceding sentence.
    const advance = Math.max(0, time - pending.startedAt) * Math.max(0, playbackRate)
    return currentMs >= pending.targetMs - 1 && currentMs <= pending.targetMs + advance + 250
  }
  return {
    begin(targetMs: number) {
      const time = now()
      pending = { targetMs, startedAt: time, expiresAt: time + 2500 }
    },
    accepts,
    settled(currentMs: number, playbackRate = 1) {
      if (pending && accepts(currentMs, playbackRate)) {
        // A few queued events can arrive even after seeked; keep a short grace period.
        pending.expiresAt = Math.min(pending.expiresAt, now() + 350)
      }
    },
    clear() { pending = null }
  }
}
