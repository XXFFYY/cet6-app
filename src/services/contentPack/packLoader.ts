import { BUILTIN_PACK_ID, builtinManifest } from './packIndex'
import { pruneCachedChunks, readCachedChunk, writeCachedChunk } from './packCache'
import type { ContentPackManifest, PackChunkKind, PackChunkRef, PackChunkTypes, PackPaperEntry } from './types'

/**
 * 内容包分块的异步加载运行时。读取顺序：内存 → IndexedDB（按 sha256 校验）→ 网络（校验后回填 IDB）。
 * 下游同步代码（题目元数据、查词语境等）通过 peekPaperUnit 读取已就绪的分块；
 * 进入试卷 / 模块的异步入口负责先 loadPaperUnit，再向 Store 注入数据。
 */
export interface PackSource {
  manifest: ContentPackManifest
  /** 分块 URL 前缀，以 / 结尾。 */
  baseUrl: string
  /** warn：摘要不符仍采用（内置包与应用分开部署时旧客户端会遇到）但不落缓存；strict：直接拒绝（外部/导入包）。 */
  integrity: 'warn' | 'strict'
}

export class PackLoadError extends Error {
  constructor(public readonly kind: PackChunkKind, public readonly paperId: string, message: string, public readonly cause?: unknown) {
    super(`content pack ${kind}/${paperId}: ${message}`)
    this.name = 'PackLoadError'
  }
}

const FETCH_TIMEOUT_MS = 20000
const sources = new Map<string, PackSource>([[BUILTIN_PACK_ID, { manifest: builtinManifest, baseUrl: '/data/packs/cet6-builtin/', integrity: 'warn' }]])
const memory = new Map<string, unknown>()
const inflight = new Map<string, Promise<unknown>>()
const pruned = new Set<string>()

/** 挂载一个内容包（内置包以外的来源，如用户导入的 .cetpack 解包后的静态目录）。 */
export function registerPackSource(source: PackSource) {
  sources.set(source.manifest.id, source)
}

const memoryKey = (packId: string, ref: PackChunkRef) => `${packId}/${ref.path}@${ref.sha256}`

function chunkRef(kind: PackChunkKind, paperId: string, packId: string): { source: PackSource; ref: PackChunkRef } | null {
  const source = sources.get(packId)
  const entry: PackPaperEntry | undefined = source?.manifest.papers.find(paper => paper.id === paperId)
  const ref = entry?.[kind]?.chunk
  return source && ref ? { source, ref } : null
}

/** 同步读取已就绪的分块；未加载时返回 undefined（不会触发网络）。 */
export function peekPaperUnit<K extends PackChunkKind>(kind: K, paperId: string, packId = BUILTIN_PACK_ID): PackChunkTypes[K] | undefined {
  const found = chunkRef(kind, paperId, packId)
  return found ? memory.get(memoryKey(packId, found.ref)) as PackChunkTypes[K] | undefined : undefined
}

/** 直接注入一个分块（单测夹具 / 导入包挂载时预热）。 */
export function primePaperUnit<K extends PackChunkKind>(kind: K, paperId: string, data: PackChunkTypes[K], packId = BUILTIN_PACK_ID) {
  const found = chunkRef(kind, paperId, packId)
  if (found) memory.set(memoryKey(packId, found.ref), data)
}

export function resetPackMemory() {
  memory.clear()
  inflight.clear()
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined
  if (!subtle) return null
  return [...new Uint8Array(await subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function fetchBytes(url: string, reload: boolean): Promise<ArrayBuffer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal, cache: reload ? 'reload' : 'default' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.arrayBuffer()
  } finally { clearTimeout(timer) }
}

async function fetchChunk(kind: PackChunkKind, paperId: string, source: PackSource, ref: PackChunkRef): Promise<{ data: unknown; verified: boolean }> {
  // 不加版本查询串：过期的 HTTP/SW 缓存由 sha256 校验识别，并立即以 cache: 'reload' 重取。
  const url = `${source.baseUrl}${ref.path}`
  let lastError: unknown
  for (const reload of [false, true]) {
    try {
      const bytes = await fetchBytes(url, reload)
      const digest = await sha256Hex(bytes)
      // 无 crypto.subtle（非安全上下文）时无法校验：内置包放行，严格模式一律拒绝。
      const verified = digest === null ? source.integrity === 'warn' : digest === ref.sha256
      if (!verified && (source.integrity === 'strict' || !reload)) { lastError = new Error('sha256 mismatch'); if (source.integrity === 'strict') break; continue }
      if (!verified) console.warn(`[content-pack] ${source.manifest.id}/${ref.path} differs from the bundled index; using the deployed copy without caching`)
      return { data: JSON.parse(new TextDecoder().decode(bytes)), verified }
    } catch (error) { lastError = error }
  }
  throw new PackLoadError(kind, paperId, 'fetch failed', lastError)
}

function schedulePrune(source: PackSource) {
  if (pruned.has(source.manifest.id)) return
  pruned.add(source.manifest.id)
  const live = new Map(source.manifest.papers.flatMap(paper => [paper.reading, paper.sectionAB, paper.listening]).flatMap(entry => entry ? [[entry.chunk.path, entry.chunk.sha256] as const] : []))
  setTimeout(() => { void pruneCachedChunks(source.manifest.id, live) }, 5000)
}

/** 异步加载一个分块。清单里没有该卷/题型时返回 null；网络与缓存都不可用时抛 PackLoadError。 */
export async function loadPaperUnit<K extends PackChunkKind>(kind: K, paperId: string, packId = BUILTIN_PACK_ID): Promise<PackChunkTypes[K] | null> {
  const found = chunkRef(kind, paperId, packId)
  if (!found) return null
  const { source, ref } = found
  const key = memoryKey(packId, ref)
  if (memory.has(key)) return memory.get(key) as PackChunkTypes[K]
  let pending = inflight.get(key)
  if (!pending) {
    pending = (async () => {
      let data = await readCachedChunk(packId, ref.path, ref.sha256)
      if (data === undefined) {
        const fetched = await fetchChunk(kind, paperId, source, ref)
        data = fetched.data
        if (fetched.verified) void writeCachedChunk(packId, ref.path, ref.sha256, data)
      }
      memory.set(key, data)
      schedulePrune(source)
      return data
    })().finally(() => inflight.delete(key))
    inflight.set(key, pending)
  }
  return await pending as PackChunkTypes[K]
}

export interface PaperUnitRequest { kind: PackChunkKind; paperId: string; packId?: string }

/** 批量预热：尽力而为，单个失败不影响其余（下游同步代码对缺失分块有降级路径）。返回失败条数。 */
export async function ensurePaperUnits(requests: PaperUnitRequest[]): Promise<number> {
  const results = await Promise.allSettled(requests.map(r => loadPaperUnit(r.kind, r.paperId, r.packId)))
  return results.filter(r => r.status === 'rejected').length
}
