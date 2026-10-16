import { localStudyDate } from './shanbay'
import { PRACTICE_CHECK_IN_SECONDS, type StudyDurationKind } from './checkIn'
import { beforeStorageSwitch, addStudyDuration, getStudyDuration } from './storage'

interface DurationOptions {
  kind: StudyDurationKind
  active: () => boolean
  display?: (seconds: number, date: string) => void
  now?: () => number
  read?: (kind: StudyDurationKind, date: string) => Promise<number>
  add?: (kind: StudyDurationKind, date: string, seconds: number) => Promise<number>
}
/** Add deltas, never overwrite another tab's saved time. Hidden/suspended time is excluded. */
export function createStudyDurationTracker(options: DurationOptions) {
  const clock = options.now || Date.now, read = options.read || getStudyDuration, add = options.add || addStudyDuration
  const totals = new Map<string, number>(), pending = new Map<string, number>(), fractions = new Map<string, number>()
  const loads = new Map<string, Promise<void>>()
  let disconnectSwitch: (() => void) | undefined
  let last = clock(), wasActive = false, timer: ReturnType<typeof setInterval> | undefined, chain = Promise.resolve(), ticks = 0
  function show() { const date = localStudyDate(clock()); options.display?.((totals.get(date) || 0) + (pending.get(date) || 0), date) }
  function load(date: string) {
    if (!loads.has(date)) loads.set(date, read(options.kind, date).then(value => { totals.set(date, value); show() }).catch(() => { loads.delete(date) }))
    return loads.get(date)!
  }
  function sample() {
    const now = clock()
    // A delayed timer after device sleep must not award hours of unattended focus.
    let cursor = Math.max(last, now - 2500)
    if (wasActive && now > last) while (cursor < now) {
      const date = localStudyDate(cursor), midnight = new Date(cursor); midnight.setHours(24, 0, 0, 0)
      const end = Math.min(now, midnight.getTime()), ms = (fractions.get(date) || 0) + end - cursor
      fractions.set(date, ms % 1000); pending.set(date, (pending.get(date) || 0) + Math.floor(ms / 1000)); void load(date)
      cursor = end
    }
    last = now; wasActive = options.active(); void load(localStudyDate(now)); show()
  }
  function flush() {
    const work = chain.then(async () => {
      for (const [date, seconds] of pending) {
        if (!seconds) continue
        await load(date)
        // Sampled seconds may have grown while the read was pending.
        const amount = pending.get(date) || 0; pending.set(date, 0)
        try { totals.set(date, await add(options.kind, date, amount)) }
        catch { pending.set(date, (pending.get(date) || 0) + amount) }
      }
      show()
    })
    chain = work; return work
  }
  function sync() {
    if (!disconnectSwitch) disconnectSwitch = beforeStorageSwitch(stop)
    sample()
    if (wasActive && !timer) timer = setInterval(() => {
      sample(); ticks++
      const date = localStudyDate(clock()), seconds = (totals.get(date) || 0) + (pending.get(date) || 0)
      if (ticks % 5 === 0 || (options.kind === 'practice' && seconds >= PRACTICE_CHECK_IN_SECONDS && (totals.get(date) || 0) < PRACTICE_CHECK_IN_SECONDS)) void flush()
    }, 1000)
    else if (!wasActive && timer) { clearInterval(timer); timer = undefined; void flush() }
  }
  async function stop() { disconnectSwitch?.(); disconnectSwitch = undefined; sample(); wasActive = false; clearInterval(timer); timer = undefined; await flush() }
  return { start: sync, sync, flush, stop }
}
