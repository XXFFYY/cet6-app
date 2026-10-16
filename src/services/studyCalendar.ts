export function localStudyDate(now = Date.now()): string {
  const date = new Date(now)
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
}

export function startOfLocalStudyDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** Calendar arithmetic keeps midnight correct across month, year and DST changes. */
export function nextStudyReviewAt(now: number, intervalDays: number): number {
  const date = new Date(now)
  date.setDate(date.getDate() + Math.max(1, Math.ceil(intervalDays)))
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** Older records may still have an afternoon deadline; their whole due day counts. */
export function isStudyReviewDue(timestamp: number, now = Date.now()): boolean {
  return startOfLocalStudyDay(timestamp) <= startOfLocalStudyDay(now)
}
