import type { ContentPackManifest, PackChunkKind, PackChunkRef, PackPaperEntry } from './types'
import { validateManifest, verifyChunkBytes, type PackIssue } from './packValidator'

export interface PackTextSource {
  readText(relPath: string): Promise<string>
}

export interface QuestionLocation {
  paperId: string
  kind: 'sectionA' | 'sectionB' | 'sectionC' | 'listening'
  unitIndex: number
  questionIndex: number
  number: number
  answer: string
}

export interface PackIndex {
  readonly packId: string
  readonly version: string
  readonly counts: { papers: number; questions: number }
  paperIds(): string[]
  getPaper(id: string): PackPaperEntry | null
  findQuestion(paperId: string, number: number): QuestionLocation | null
  chunkRef(paperId: string, kind: PackChunkKind): PackChunkRef | null
}

export function buildPackIndex(manifest: ContentPackManifest): PackIndex {
  const paperMap = new Map<string, PackPaperEntry>()
  const paperQuestionMaps = new Map<string, Map<number, QuestionLocation>>()
  const paperIdsList: string[] = []

  let totalQuestions = 0

  for (const paper of manifest.papers) {
    paperMap.set(paper.id, paper)
    paperIdsList.push(paper.id)

    const questionMap = new Map<number, QuestionLocation>()

    if (paper.reading?.units) {
      for (let unitIdx = 0; unitIdx < paper.reading.units.length; unitIdx++) {
        const unit = paper.reading.units[unitIdx]
        for (let qIdx = 0; qIdx < unit.numbers.length; qIdx++) {
          const num = unit.numbers[qIdx]
          const ans = unit.answers[qIdx] ?? ''
          if (!questionMap.has(num)) {
            questionMap.set(num, {
              paperId: paper.id,
              kind: 'sectionC',
              unitIndex: unitIdx,
              questionIndex: qIdx,
              number: num,
              answer: ans
            })
          }
        }
      }
    }

    if (paper.sectionAB) {
      if (paper.sectionAB.sectionA) {
        const sa = paper.sectionAB.sectionA
        for (let qIdx = 0; qIdx < sa.numbers.length; qIdx++) {
          const num = sa.numbers[qIdx]
          const ans = sa.answers[qIdx] ?? ''
          if (!questionMap.has(num)) {
            questionMap.set(num, {
              paperId: paper.id,
              kind: 'sectionA',
              unitIndex: 0,
              questionIndex: qIdx,
              number: num,
              answer: ans
            })
          }
        }
      }
      if (paper.sectionAB.sectionB) {
        const sb = paper.sectionAB.sectionB
        for (let qIdx = 0; qIdx < sb.numbers.length; qIdx++) {
          const num = sb.numbers[qIdx]
          const ans = sb.answers[qIdx] ?? ''
          if (!questionMap.has(num)) {
            questionMap.set(num, {
              paperId: paper.id,
              kind: 'sectionB',
              unitIndex: 0,
              questionIndex: qIdx,
              number: num,
              answer: ans
            })
          }
        }
      }
    }

    if (paper.listening?.sections) {
      let flatUnitIndex = 0
      for (const section of paper.listening.sections) {
        for (const unit of section.units) {
          for (let qIdx = 0; qIdx < unit.numbers.length; qIdx++) {
            const num = unit.numbers[qIdx]
            const ans = unit.answers[qIdx] ?? ''
            if (!questionMap.has(num)) {
              questionMap.set(num, {
                paperId: paper.id,
                kind: 'listening',
                unitIndex: flatUnitIndex,
                questionIndex: qIdx,
                number: num,
                answer: ans
              })
            }
          }
          flatUnitIndex++
        }
      }
    }

    paperQuestionMaps.set(paper.id, questionMap)
    totalQuestions += questionMap.size
  }

  return {
    packId: manifest.id,
    version: manifest.version,
    counts: {
      papers: manifest.papers.length,
      questions: totalQuestions
    },
    paperIds(): string[] {
      return [...paperIdsList]
    },
    getPaper(id: string): PackPaperEntry | null {
      return paperMap.get(id) ?? null
    },
    findQuestion(paperId: string, number: number): QuestionLocation | null {
      const qMap = paperQuestionMaps.get(paperId)
      return qMap?.get(number) ?? null
    },
    chunkRef(paperId: string, kind: PackChunkKind): PackChunkRef | null {
      const paper = paperMap.get(paperId)
      if (!paper) return null
      if (kind === 'reading') return paper.reading?.chunk ?? null
      if (kind === 'sectionAB') return paper.sectionAB?.chunk ?? null
      if (kind === 'listening') return paper.listening?.chunk ?? null
      return null
    }
  }
}

export interface LoadFailure {
  code: 'read_failed' | 'invalid_json' | 'invalid_manifest' | 'pack_id_mismatch'
  message: string
  issues?: PackIssue[]
}

export type LoadPackResult =
  | { ok: true; manifest: ContentPackManifest; index: PackIndex; source: 'primary' | 'fallback'; primaryError?: LoadFailure }
  | { ok: false; error: LoadFailure; fallbackError?: LoadFailure }

async function loadSingle(
  source: PackTextSource,
  expectedPackId?: string
): Promise<{ ok: true; manifest: ContentPackManifest; index: PackIndex } | { ok: false; error: LoadFailure }> {
  let text: string
  try {
    text = await source.readText('pack.json')
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'read_failed',
        message: err instanceof Error ? err.message : 'Failed to read pack.json'
      }
    }
  }

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'invalid_json',
        message: err instanceof Error ? err.message : 'Invalid JSON'
      }
    }
  }

  const result = validateManifest(raw)
  if (!result.ok) {
    return {
      ok: false,
      error: {
        code: 'invalid_manifest',
        message: 'Invalid manifest',
        issues: result.issues
      }
    }
  }

  if (expectedPackId !== undefined && result.manifest.id !== expectedPackId) {
    return {
      ok: false,
      error: {
        code: 'pack_id_mismatch',
        message: `Pack id mismatch: expected ${expectedPackId}, got ${result.manifest.id}`
      }
    }
  }

  const index = buildPackIndex(result.manifest)
  return { ok: true, manifest: result.manifest, index }
}

export async function loadContentPack(
  source: PackTextSource,
  options?: { fallback?: PackTextSource; expectedPackId?: string }
): Promise<LoadPackResult> {
  const primaryResult = await loadSingle(source, options?.expectedPackId)
  if (primaryResult.ok) {
    return {
      ok: true,
      manifest: primaryResult.manifest,
      index: primaryResult.index,
      source: 'primary'
    }
  }

  if (options?.fallback) {
    const fallbackResult = await loadSingle(options.fallback, options?.expectedPackId)
    if (fallbackResult.ok) {
      return {
        ok: true,
        manifest: fallbackResult.manifest,
        index: fallbackResult.index,
        source: 'fallback',
        primaryError: primaryResult.error
      }
    }
    return {
      ok: false,
      error: primaryResult.error,
      fallbackError: fallbackResult.error
    }
  }

  return {
    ok: false,
    error: primaryResult.error
  }
}

export type LoadChunkResult =
  | { ok: true; data: unknown; verified: boolean }
  | { ok: false; code: 'chunk_not_listed' | 'read_failed' | 'chunk_size_mismatch' | 'chunk_hash_mismatch' | 'invalid_json' }

export async function loadChunk(
  source: PackTextSource,
  index: PackIndex,
  paperId: string,
  kind: PackChunkKind,
  options?: { integrity?: 'strict' | 'warn' }
): Promise<LoadChunkResult> {
  const ref = index.chunkRef(paperId, kind)
  if (!ref) {
    return { ok: false, code: 'chunk_not_listed' }
  }

  let text: string
  try {
    text = await source.readText(ref.path)
  } catch {
    return { ok: false, code: 'read_failed' }
  }

  const integrity = options?.integrity ?? 'strict'
  const bytes = new TextEncoder().encode(text)

  let verified = true
  if (bytes.byteLength !== ref.bytes) {
    if (integrity === 'strict') {
      return { ok: false, code: 'chunk_size_mismatch' }
    }
    verified = false
  } else if (!globalThis.crypto?.subtle) {
    if (integrity === 'strict') {
      return { ok: false, code: 'chunk_hash_mismatch' }
    }
    verified = false
  } else {
    const check = await verifyChunkBytes(bytes, ref)
    if (!check.ok) {
      if (integrity === 'strict') {
        return { ok: false, code: check.code }
      }
      verified = false
    }
  }

  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, code: 'invalid_json' }
  }

  return { ok: true, data, verified }
}
