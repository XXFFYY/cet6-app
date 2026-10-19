import { openDB, type IDBPDatabase } from 'idb'

/**
 * 内容包分块的本地持久化缓存。独立于用户数据库（CET6DB）：它只是可随时丢弃的派生数据，
 * 不参与同步，也不应让 Schema 升级牵连用户学习记录。所有失败一律降级为「没有缓存」。
 */
const DB_NAME = 'cet6-content-packs'
const STORE = 'chunks'

interface CachedChunk { key: string; packId: string; path: string; sha256: string; data: unknown; savedAt: number }

let dbPromise: Promise<IDBPDatabase | null> | null = null
function db(): Promise<IDBPDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  dbPromise ||= openDB(DB_NAME, 1, {
    upgrade(database) { database.createObjectStore(STORE, { keyPath: 'key' }).createIndex('packId', 'packId') }
  }).catch(() => null)
  return dbPromise
}

const cacheKey = (packId: string, path: string) => `${packId}/${path}`

export async function readCachedChunk(packId: string, path: string, sha256: string): Promise<unknown | undefined> {
  try {
    const record = await (await db())?.get(STORE, cacheKey(packId, path)) as CachedChunk | undefined
    return record && record.sha256 === sha256 ? record.data : undefined
  } catch { return undefined }
}

export async function writeCachedChunk(packId: string, path: string, sha256: string, data: unknown): Promise<void> {
  try {
    const record: CachedChunk = { key: cacheKey(packId, path), packId, path, sha256, data, savedAt: Date.now() }
    await (await db())?.put(STORE, record)
  } catch { /* 配额/隐私模式：缓存只是加速，不影响功能 */ }
}

/** 清掉该包里清单已不再引用（被删除或换了版本）的分块，避免旧版本内容长期占用配额。 */
export async function pruneCachedChunks(packId: string, live: Map<string, string>): Promise<number> {
  try {
    const database = await db()
    if (!database) return 0
    const tx = database.transaction(STORE, 'readwrite')
    let removed = 0
    for (let cursor = await tx.store.index('packId').openCursor(packId); cursor; cursor = await cursor.continue()) {
      const record = cursor.value as CachedChunk
      if (live.get(record.path) !== record.sha256) { await cursor.delete(); removed++ }
    }
    await tx.done
    return removed
  } catch { return 0 }
}

export async function clearCachedChunks(packId?: string): Promise<void> {
  try {
    const database = await db()
    if (!database) return
    if (!packId) { await database.clear(STORE); return }
    const tx = database.transaction(STORE, 'readwrite')
    for (let cursor = await tx.store.index('packId').openCursor(packId); cursor; cursor = await cursor.continue()) await cursor.delete()
    await tx.done
  } catch { /* ignore */ }
}
