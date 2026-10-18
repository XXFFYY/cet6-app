/** Portable, deterministic merge rules shared by IndexedDB import and contract tests. */
export interface StudyData {
  vocabulary: Record<string, any>[]
  attempts: Record<string, any>[]
  settings: Record<string, any>
  settings_updated_at: Record<string, number>
  /** `${store}:${id}` -> deleted_at (ms). A record survives only if it was updated after its tombstone. */
  tombstones?: Record<string, number>
}
export const emptyStudyData = (): StudyData => ({ vocabulary: [], attempts: [], settings: {}, settings_updated_at: {}, tombstones: {} })
export const TOMBSTONE_PREFIX = '_sync:tombstone:'
export const isStudySetting = (key: string) => !/^_sync:|token|password|secret|api.?key/i.test(key) && /^(shanbay:|dashboard:|study-duration:|studyDuration$|reviewed_questions$|wrong_question_retests$|daily[_:-]|goal|target)/.test(key)
export function recordTime(value: any): number {
  if (!value || typeof value !== 'object') return 0
  return Math.max(0, ...['updated_at','updatedAt','last_reviewed_at','added_at','end_time','start_time','sectionABUpdatedAt','timestamp','lastStudiedAt','lastRetestAt'].map(k => Number.isFinite(value[k]) ? value[k] : 0))
}
const union = (a: any[] = [], b: any[] = []) => [...new Map([...a, ...b].map(v => [JSON.stringify(v), v])).values()]
function mergeValue(key: string, a: any, b: any, ta = 0, tb = 0): any {
  if (a == null) return b
  if (b == null) return a
  if (key === 'dashboard:checkedInDates' || key === 'dashboard:learningDays' || key.startsWith('dashboard:notebook-good:')) return union(a, b).sort()
  if (/^(study-duration:|shanbay:daily-duration:)/.test(key)) return Math.max(a, b)
  if (key.startsWith('dashboard:vocabulary-qualified:')) return a === true || b === true
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    if (['reviewed_questions', 'wrong_question_retests', 'studyDuration'].includes(key)) return Object.fromEntries(keys.map(k => [k, key === 'studyDuration' ? Math.max(a[k] || 0, b[k] || 0) : mergeValue(k, a[k], b[k], recordTime(a[k]) || ta, recordTime(b[k]) || tb)]))
    if (key.includes(':progress:')) {
      const order: Record<string, number> = {unlearned: 0, learning: 1, mastered: 2}
      return {...a, ...b, ...(recordTime(b) > recordTime(a) ? b : a), status: (order[b.status] || 0) > (order[a.status] || 0) ? b.status : a.status, proficiency: Math.max(a.proficiency || 0, b.proficiency || 0), reviewCount: Math.max(a.reviewCount || 0, b.reviewCount || 0)}
    }
    if (/(?:daily$|:daily-archive:|:day-targets:)/.test(key) && a.date === b.date) {
      const result = {...a, ...b}
      for (const field of ['reviewedIds', 'newLearnedIds', 'extraCompletedIds', 'wordIds']) if (field in a || field in b) result[field] = union(a[field], b[field]).sort()
      return result
    }
  }
  return (tb || recordTime(b)) > (ta || recordTime(a)) ? b : a
}
export function mergeStudyData(local: Partial<StudyData>, remote: Partial<StudyData>): StudyData {
  const result = emptyStudyData(), tombstones = result.tombstones!
  for (const source of [local.tombstones, remote.tombstones]) for (const [id, at] of Object.entries(source || {})) if (Number.isFinite(at) && at > 0) tombstones[id] = Math.max(tombstones[id] || 0, at)
  for (const [store, key] of [['vocabulary','word'], ['attempts','attempt_id']] as const) {
    const normalize = (v: Record<string, any>): Record<string, any> => store === 'vocabulary' ? {...v, stage: v.stage || 0, review_count: v.review_count || 0} : {...v, answers: v.answers || {}}
    // Records not updated after their tombstone are deleted, from either side, before they can contribute fields.
    const alive = (v: Record<string, any>) => !(tombstones[`${store}:${v[key]}`] >= recordTime(v))
    const records = new Map((local[store] || []).filter(alive).map(v => [v[key], normalize(v)]))
    for (const value of remote[store] || []) {
      if (!value || typeof value[key] !== 'string' || !alive(value)) continue
      const old = records.get(value[key])
      if (!old) { records.set(value[key], normalize(value)); continue }
      const merged = {...old, ...value, ...(recordTime(value) > recordTime(old) ? value : old)}
      if (store === 'vocabulary') {
        for (const field of ['stage', 'review_count']) merged[field] = Math.max(old[field] || 0, value[field] || 0)
        for (const field of ['contextSources', 'bookContexts']) if (field in old || field in value) merged[field] = union(old[field], value[field])
      } else merged.answers = Object.fromEntries([...new Set([...Object.keys(old.answers || {}), ...Object.keys(value.answers || {})])].map(k => [k, mergeValue(k, old.answers?.[k], value.answers?.[k])]))
      records.set(value[key], merged)
    }
    result[store] = [...records.values()].sort((a, b) => a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0)
  }
  const a = local.settings || {}, b = remote.settings || {}, ma = local.settings_updated_at || {}, mb = remote.settings_updated_at || {}
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!isStudySetting(key)) continue
    result.settings[key] = mergeValue(key, a[key], b[key], ma[key], mb[key])
    result.settings_updated_at[key] = Math.max(ma[key] || 0, mb[key] || 0)
  }
  return result
}
