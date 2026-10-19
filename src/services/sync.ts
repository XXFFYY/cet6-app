import { readonly, ref } from 'vue'
import { getDB, STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, ATTEMPTS_CHANGED_EVENT, getActiveStorageUser, getStorageGeneration, STORAGE_USER_CHANGING_EVENT, STUDY_DATA_IMPORTED_EVENT } from './storage'
import { ApiError, apiRequest, AUTH_CHANGED_EVENT, currentUser, getAuthToken } from './auth'
import { emptyStudyData, isStudySetting, mergeStudyData, TOMBSTONE_PREFIX, type StudyData } from './studyMerge'
export { mergeStudyData } from './studyMerge'
export type { StudyData } from './studyMerge'
const state = ref<'idle' | 'syncing' | 'synced' | 'error'>('idle'), syncedAt = ref<number | null>(null), error = ref('')
export const syncState = readonly(state), lastSyncedAt = readonly(syncedAt), syncError = readonly(error)
export { STUDY_DATA_IMPORTED_EVENT } from './storage'
// Set once the server answers 426: this page's code is outdated, so only a reload (new bundle) may sync again.
let schemaUpgradeRequired = false
const canSync = () => !schemaUpgradeRequired && !!getAuthToken() && !!currentUser.value && getActiveStorageUser() === currentUser.value.id
function readSnapshot(tx: any): Promise<StudyData> {
  return Promise.all([tx.objectStore('vocabulary').getAll(), tx.objectStore('attempts').getAll(), tx.objectStore('settings').getAllKeys(), tx.objectStore('settings').getAll()]).then(([vocabulary, attempts, keys, values]) => {
    const data = {...emptyStudyData(), vocabulary, attempts}
    keys.forEach((key: string, i: number) => {
      if (isStudySetting(key)) data.settings[key] = values[i]
      if (key.startsWith('_sync:timestamp:')) data.settings_updated_at[key.slice(16)] = values[i]
      if (key.startsWith(TOMBSTONE_PREFIX) && Number.isFinite(values[i]) && values[i] > 0) data.tombstones![key.slice(TOMBSTONE_PREFIX.length)] = values[i]
    })
    return data
  })
}
export async function exportLocalStudyData(): Promise<StudyData> {
  const tx = (await getDB(false)).transaction(['vocabulary','attempts','settings'], 'readonly')
  const data = await readSnapshot(tx)
  await tx.done
  return data
}
let broadcastingImport = false
export async function importAndMergeStudyData(remoteData: Partial<StudyData>, stillCurrent = () => true) {
  const storageVersion = getStorageGeneration()
  const current = () => storageVersion === getStorageGeneration() && stillCurrent()
  const database = await getDB(false)
  if (!current()) return
  const tx = database.transaction(['vocabulary','attempts','settings'], 'readwrite')
  try {
    const local = await readSnapshot(tx)
    if (!current()) { tx.abort(); await tx.done.catch(() => {}); return }
    const merged = mergeStudyData(local, remoteData)
    const writes: Promise<unknown>[] = []
    for (const [store, key] of [['vocabulary','word'], ['attempts','attempt_id']] as const) {
      const previous = new Map(local[store].map(value => [value[key], JSON.stringify(value)]))
      for (const value of merged[store]) if (previous.get(value[key]) !== JSON.stringify(value)) writes.push(tx.objectStore(store).put(value as any))
    }
    for (const [key, value] of Object.entries(merged.settings)) {
      if (JSON.stringify(local.settings[key]) !== JSON.stringify(value)) writes.push(tx.objectStore('settings').put(value, key))
      if ((local.settings_updated_at[key] || 0) !== (merged.settings_updated_at[key] || 0)) writes.push(tx.objectStore('settings').put(merged.settings_updated_at[key] || 0, `_sync:timestamp:${key}`))
    }
    // Tombstones win over local copies: physically remove anything the merge dropped.
    for (const [store, key] of [['vocabulary','word'], ['attempts','attempt_id']] as const) {
      const kept = new Set(merged[store].map(value => value[key]))
      for (const value of local[store]) if (!kept.has(value[key])) writes.push(tx.objectStore(store).delete(value[key]))
    }
    for (const [id, deletedAt] of Object.entries(merged.tombstones || {})) if ((local.tombstones?.[id] || 0) !== deletedAt) writes.push(tx.objectStore('settings').put(deletedAt, TOMBSTONE_PREFIX + id))
    await Promise.all(writes)
    if (!current()) { tx.abort(); await tx.done.catch(() => {}); return }
    await tx.done
    if (!writes.length || !current()) return
    broadcastingImport = true
    try { for (const event of [STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, ATTEMPTS_CHANGED_EVENT, STUDY_DATA_IMPORTED_EVENT]) window.dispatchEvent(new Event(event)) }
    finally { broadcastingImport = false }
  } catch (error) { try { tx.abort() } catch {}; await tx.done.catch(() => {}); throw error }
}
let running: Promise<void> | null = null, requested = false, generation = 0, timer: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined, retryDelay = 5000
export function syncNow(): Promise<void> {
  if (!canSync()) return Promise.resolve()
  requested = true
  if (running) return running
  clearTimeout(timer); clearTimeout(retry)
  const runVersion = generation
  const task = (async () => {
    while (requested && canSync() && generation === runVersion) {
      requested = false
      const token = getAuthToken(), version = generation, storageVersion = getStorageGeneration(), userId = currentUser.value!.id
      const current = () => canSync() && token === getAuthToken() && generation === version && storageVersion === getStorageGeneration() && currentUser.value?.id === userId
      state.value = 'syncing'; error.value = ''
      try {
        const pulled = await apiRequest('/api/sync/pull', undefined, token)
        if (!current()) continue
        await importAndMergeStudyData(pulled.data, current)
        if (!current()) continue
        const data = await exportLocalStudyData()
        if (!current()) continue
        await apiRequest('/api/sync/push', {data, client_time: Date.now()/1000}, token)
        if (!current()) continue
        syncedAt.value = Date.now(); state.value = 'synced'; retryDelay = 5000
      } catch (reason) {
        if (!current()) continue
        if (reason instanceof ApiError && (reason.status === 426 || reason.code === 'SCHEMA_UPGRADE_REQUIRED')) {
          schemaUpgradeRequired = true; clearTimeout(timer); clearTimeout(retry)
          console.error('[sync] 服务端要求同步协议版本升级 (SCHEMA_UPGRADE_REQUIRED)，已停止同步；请刷新页面加载最新版本', reason)
          state.value = 'error'; error.value = '客户端版本过低，请刷新页面后重试，学习记录仍在本机'
          break
        }
        state.value = 'error'; error.value = reason instanceof Error ? reason.message : '同步失败，学习记录仍在本机'
        // Bounded exponential retries also recover from a temporary server failure while online.
        if (navigator.onLine) { retry = setTimeout(() => { void syncNow() }, retryDelay); retryDelay = Math.min(60000, retryDelay * 2) }
        break
      }
    }
  })().finally(() => {
    if (running !== task) return
    running = null
    if (requested && state.value !== 'error') void syncNow()
  })
  running = task
  return task
}
// Every push first reconciles cloud state; stale devices can never replace it with an empty snapshot.
export const syncPull = syncNow, syncPush = syncNow
let initialized = false
export function initializeSync() {
  if (initialized) return
  initialized = true
  const changed = () => {
    if (broadcastingImport || !canSync()) return
    if (state.value !== 'syncing') state.value = 'idle'
    clearTimeout(timer); timer = setTimeout(() => { void syncNow() }, 3000)
  }
  for (const event of [STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, ATTEMPTS_CHANGED_EVENT]) window.addEventListener(event, changed)
  window.addEventListener('online', () => { void syncNow() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncNow() })
  for (const event of [AUTH_CHANGED_EVENT, STORAGE_USER_CHANGING_EVENT]) window.addEventListener(event, () => { generation++; running = null; requested = false; clearTimeout(timer); clearTimeout(retry); state.value = 'idle'; syncedAt.value = null; error.value = '' })
}
