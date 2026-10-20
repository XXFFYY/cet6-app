import type { ContentPackManifest, PackChunkRef } from './types'

export type PackIssueCode =
  | 'not_object'
  | 'field_missing'
  | 'field_type'
  | 'schema_unsupported'
  | 'duplicate_paper_id'
  | 'chunk_path_unsafe'
  | 'chunk_sha256_invalid'
  | 'answers_mismatch'

export interface PackIssue {
  code: PackIssueCode
  path: string
  message: string
}

export type ValidateResult =
  | { ok: true; manifest: ContentPackManifest }
  | { ok: false; issues: PackIssue[] }

export class PackValidationError extends Error {
  readonly code: PackIssueCode
  readonly issues: PackIssue[]

  constructor(issues: PackIssue[]) {
    super(issues[0]?.message ?? 'Pack validation failed')
    this.name = 'PackValidationError'
    this.issues = issues
    this.code = issues[0]?.code ?? 'not_object'
    Object.setPrototypeOf(this, PackValidationError.prototype)
  }
}

export function assertValidManifest(raw: unknown): ContentPackManifest {
  const result = validateManifest(raw)
  if (!result.ok) {
    throw new PackValidationError(result.issues)
  }
  return result.manifest
}

function isChunkPathUnsafe(p: string): boolean {
  if (p.length === 0) return true
  if (p.includes('\\')) return true
  if (p.startsWith('/')) return true
  if (p.includes('://')) return true
  const segments = p.split('/')
  return segments.some(seg => seg === '..')
}

function validateChunkRef(chunk: unknown, chunkPath: string, issues: PackIssue[]): void {
  if (typeof chunk !== 'object' || chunk === null || Array.isArray(chunk)) {
    issues.push({ code: 'field_type', path: chunkPath, message: `${chunkPath} must be an object` })
    return
  }
  const obj = chunk as Record<string, unknown>

  // path
  if (!('path' in obj) || obj.path === undefined) {
    issues.push({ code: 'field_missing', path: `${chunkPath}.path`, message: `Missing ${chunkPath}.path` })
  } else if (typeof obj.path !== 'string') {
    issues.push({ code: 'field_type', path: `${chunkPath}.path`, message: `${chunkPath}.path must be a string` })
  } else if (isChunkPathUnsafe(obj.path)) {
    issues.push({ code: 'chunk_path_unsafe', path: `${chunkPath}.path`, message: `Unsafe chunk path: ${obj.path}` })
  }

  // bytes
  if (!('bytes' in obj) || obj.bytes === undefined) {
    issues.push({ code: 'field_missing', path: `${chunkPath}.bytes`, message: `Missing ${chunkPath}.bytes` })
  } else if (typeof obj.bytes !== 'number' || !Number.isInteger(obj.bytes) || obj.bytes < 0) {
    issues.push({ code: 'field_type', path: `${chunkPath}.bytes`, message: `${chunkPath}.bytes must be a non-negative integer` })
  }

  // sha256
  if (!('sha256' in obj) || obj.sha256 === undefined) {
    issues.push({ code: 'field_missing', path: `${chunkPath}.sha256`, message: `Missing ${chunkPath}.sha256` })
  } else if (typeof obj.sha256 !== 'string') {
    issues.push({ code: 'field_type', path: `${chunkPath}.sha256`, message: `${chunkPath}.sha256 must be a string` })
  } else if (!/^[0-9a-f]{64}$/.test(obj.sha256)) {
    issues.push({ code: 'chunk_sha256_invalid', path: `${chunkPath}.sha256`, message: `Invalid sha256: ${obj.sha256}` })
  }
}

function validateQuestionSummary(set: unknown, path: string, issues: PackIssue[]): void {
  if (typeof set !== 'object' || set === null || Array.isArray(set)) {
    issues.push({ code: 'field_type', path, message: `${path} must be an object` })
    return
  }
  const obj = set as Record<string, unknown>
  let numbersValid = false
  let answersValid = false

  // numbers
  if (!('numbers' in obj) || obj.numbers === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.numbers`, message: `Missing ${path}.numbers` })
  } else if (!Array.isArray(obj.numbers) || !obj.numbers.every(n => typeof n === 'number' && Number.isInteger(n))) {
    issues.push({ code: 'field_type', path: `${path}.numbers`, message: `${path}.numbers must be an array of integers` })
  } else {
    numbersValid = true
  }

  // answers
  if (!('answers' in obj) || obj.answers === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.answers`, message: `Missing ${path}.answers` })
  } else if (typeof obj.answers !== 'string') {
    issues.push({ code: 'field_type', path: `${path}.answers`, message: `${path}.answers must be a string` })
  } else {
    answersValid = true
  }

  if (numbersValid && answersValid) {
    if ((obj.numbers as number[]).length !== (obj.answers as string).length) {
      issues.push({ code: 'answers_mismatch', path, message: `${path} numbers and answers length mismatch` })
    }
  }
}

function validateListeningUnit(unit: unknown, path: string, issues: PackIssue[]): void {
  if (typeof unit !== 'object' || unit === null || Array.isArray(unit)) {
    issues.push({ code: 'field_type', path, message: `${path} must be an object` })
    return
  }
  const obj = unit as Record<string, unknown>
  let numbersValid = false
  let answersValid = false

  // numbers
  if (!('numbers' in obj) || obj.numbers === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.numbers`, message: `Missing ${path}.numbers` })
  } else if (!Array.isArray(obj.numbers) || !obj.numbers.every(n => typeof n === 'number' && Number.isInteger(n))) {
    issues.push({ code: 'field_type', path: `${path}.numbers`, message: `${path}.numbers must be an array of integers` })
  } else {
    numbersValid = true
  }

  // answers
  if (!('answers' in obj) || obj.answers === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.answers`, message: `Missing ${path}.answers` })
  } else if (typeof obj.answers !== 'string') {
    issues.push({ code: 'field_type', path: `${path}.answers`, message: `${path}.answers must be a string` })
  } else {
    answersValid = true
  }

  if (numbersValid && answersValid) {
    if ((obj.numbers as number[]).length !== (obj.answers as string).length) {
      issues.push({ code: 'answers_mismatch', path, message: `${path} numbers and answers length mismatch` })
    }
  }

  // startMs
  if (!('startMs' in obj) || obj.startMs === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.startMs`, message: `Missing ${path}.startMs` })
  } else if (!Array.isArray(obj.startMs) || !obj.startMs.every(x => x === null || (typeof x === 'number' && Number.isFinite(x)))) {
    issues.push({ code: 'field_type', path: `${path}.startMs`, message: `${path}.startMs must be an array of number or null` })
  }

  // sentenceIds
  if (!('sentenceIds' in obj) || obj.sentenceIds === undefined) {
    issues.push({ code: 'field_missing', path: `${path}.sentenceIds`, message: `Missing ${path}.sentenceIds` })
  } else if (
    obj.sentenceIds !== null &&
    (!Array.isArray(obj.sentenceIds) ||
      obj.sentenceIds.length !== 2 ||
      typeof obj.sentenceIds[0] !== 'number' ||
      !Number.isFinite(obj.sentenceIds[0]) ||
      typeof obj.sentenceIds[1] !== 'number' ||
      !Number.isFinite(obj.sentenceIds[1]))
  ) {
    issues.push({ code: 'field_type', path: `${path}.sentenceIds`, message: `${path}.sentenceIds must be null or [number, number]` })
  }
}

export function validateManifest(raw: unknown): ValidateResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      issues: [{ code: 'not_object', path: '', message: 'Manifest root must be an object' }]
    }
  }

  const issues: PackIssue[] = []
  const obj = raw as Record<string, unknown>

  // Order of top-level fields: schema, id, name, exam, version, stats, papers
  // 1. schema
  if (!('schema' in obj) || obj.schema === undefined) {
    issues.push({ code: 'field_missing', path: 'schema', message: 'Missing schema' })
  } else if (typeof obj.schema !== 'string') {
    issues.push({ code: 'field_type', path: 'schema', message: 'schema must be a string' })
  } else if (obj.schema !== 'cet-content-pack/1') {
    issues.push({ code: 'schema_unsupported', path: 'schema', message: `Unsupported schema: ${obj.schema}` })
  }

  // 2. id
  if (!('id' in obj) || obj.id === undefined) {
    issues.push({ code: 'field_missing', path: 'id', message: 'Missing id' })
  } else if (typeof obj.id !== 'string') {
    issues.push({ code: 'field_type', path: 'id', message: 'id must be a string' })
  }

  // 3. name
  if (!('name' in obj) || obj.name === undefined) {
    issues.push({ code: 'field_missing', path: 'name', message: 'Missing name' })
  } else if (typeof obj.name !== 'string') {
    issues.push({ code: 'field_type', path: 'name', message: 'name must be a string' })
  }

  // 4. exam
  if (!('exam' in obj) || obj.exam === undefined) {
    issues.push({ code: 'field_missing', path: 'exam', message: 'Missing exam' })
  } else if (typeof obj.exam !== 'string') {
    issues.push({ code: 'field_type', path: 'exam', message: 'exam must be a string' })
  }

  // 5. version
  if (!('version' in obj) || obj.version === undefined) {
    issues.push({ code: 'field_missing', path: 'version', message: 'Missing version' })
  } else if (typeof obj.version !== 'string') {
    issues.push({ code: 'field_type', path: 'version', message: 'version must be a string' })
  }

  // 6. stats
  if (!('stats' in obj) || obj.stats === undefined) {
    issues.push({ code: 'field_missing', path: 'stats', message: 'Missing stats' })
  } else if (typeof obj.stats !== 'object' || obj.stats === null || Array.isArray(obj.stats)) {
    issues.push({ code: 'field_type', path: 'stats', message: 'stats must be an object' })
  } else {
    const statsObj = obj.stats as Record<string, unknown>
    const statKeys = ['papers', 'reading', 'sectionAB', 'listening', 'chunks', 'chunkBytes'] as const
    for (const k of statKeys) {
      if (!(k in statsObj) || statsObj[k] === undefined) {
        issues.push({ code: 'field_missing', path: `stats.${k}`, message: `Missing stats.${k}` })
      } else if (typeof statsObj[k] !== 'number' || !Number.isInteger(statsObj[k]) || (statsObj[k] as number) < 0) {
        issues.push({ code: 'field_type', path: `stats.${k}`, message: `stats.${k} must be a non-negative integer` })
      }
    }
  }

  // 7. papers
  if (!('papers' in obj) || obj.papers === undefined) {
    issues.push({ code: 'field_missing', path: 'papers', message: 'Missing papers' })
  } else if (!Array.isArray(obj.papers)) {
    issues.push({ code: 'field_type', path: 'papers', message: 'papers must be an array' })
  } else {
    const seenPaperIds = new Set<string>()
    for (let i = 0; i < obj.papers.length; i++) {
      const paper = obj.papers[i]
      const paperPath = `papers[${i}]`
      if (typeof paper !== 'object' || paper === null || Array.isArray(paper)) {
        issues.push({ code: 'field_type', path: paperPath, message: `${paperPath} must be an object` })
        continue
      }
      const paperObj = paper as Record<string, unknown>

      // Order: id, title, session, set, reading, sectionAB, listening
      // id
      if (!('id' in paperObj) || paperObj.id === undefined) {
        issues.push({ code: 'field_missing', path: `${paperPath}.id`, message: `Missing ${paperPath}.id` })
      } else if (typeof paperObj.id !== 'string') {
        issues.push({ code: 'field_type', path: `${paperPath}.id`, message: `${paperPath}.id must be a string` })
      } else if (seenPaperIds.has(paperObj.id)) {
        issues.push({ code: 'duplicate_paper_id', path: `${paperPath}.id`, message: `Duplicate paper id: ${paperObj.id}` })
      } else {
        seenPaperIds.add(paperObj.id)
      }

      // title
      if (!('title' in paperObj) || paperObj.title === undefined) {
        issues.push({ code: 'field_missing', path: `${paperPath}.title`, message: `Missing ${paperPath}.title` })
      } else if (typeof paperObj.title !== 'string') {
        issues.push({ code: 'field_type', path: `${paperPath}.title`, message: `${paperPath}.title must be a string` })
      }

      // session
      if (!('session' in paperObj) || paperObj.session === undefined) {
        issues.push({ code: 'field_missing', path: `${paperPath}.session`, message: `Missing ${paperPath}.session` })
      } else if (typeof paperObj.session !== 'string') {
        issues.push({ code: 'field_type', path: `${paperPath}.session`, message: `${paperPath}.session must be a string` })
      }

      // set
      if (!('set' in paperObj) || paperObj.set === undefined) {
        issues.push({ code: 'field_missing', path: `${paperPath}.set`, message: `Missing ${paperPath}.set` })
      } else if (typeof paperObj.set !== 'number' || !Number.isInteger(paperObj.set)) {
        issues.push({ code: 'field_type', path: `${paperPath}.set`, message: `${paperPath}.set must be an integer` })
      }

      // reading
      if ('reading' in paperObj && paperObj.reading !== undefined) {
        const readingPath = `${paperPath}.reading`
        if (typeof paperObj.reading !== 'object' || paperObj.reading === null || Array.isArray(paperObj.reading)) {
          issues.push({ code: 'field_type', path: readingPath, message: `${readingPath} must be an object` })
        } else {
          const readingObj = paperObj.reading as Record<string, unknown>
          if (!('chunk' in readingObj) || readingObj.chunk === undefined) {
            issues.push({ code: 'field_missing', path: `${readingPath}.chunk`, message: `Missing ${readingPath}.chunk` })
          } else {
            validateChunkRef(readingObj.chunk, `${readingPath}.chunk`, issues)
          }
          if (!('units' in readingObj) || readingObj.units === undefined) {
            issues.push({ code: 'field_missing', path: `${readingPath}.units`, message: `Missing ${readingPath}.units` })
          } else if (!Array.isArray(readingObj.units)) {
            issues.push({ code: 'field_type', path: `${readingPath}.units`, message: `${readingPath}.units must be an array` })
          } else {
            for (let u = 0; u < readingObj.units.length; u++) {
              validateQuestionSummary(readingObj.units[u], `${readingPath}.units[${u}]`, issues)
            }
          }
        }
      }

      // sectionAB
      if ('sectionAB' in paperObj && paperObj.sectionAB !== undefined) {
        const sectionABPath = `${paperPath}.sectionAB`
        if (typeof paperObj.sectionAB !== 'object' || paperObj.sectionAB === null || Array.isArray(paperObj.sectionAB)) {
          issues.push({ code: 'field_type', path: sectionABPath, message: `${sectionABPath} must be an object` })
        } else {
          const sectionABObj = paperObj.sectionAB as Record<string, unknown>
          if (!('chunk' in sectionABObj) || sectionABObj.chunk === undefined) {
            issues.push({ code: 'field_missing', path: `${sectionABPath}.chunk`, message: `Missing ${sectionABPath}.chunk` })
          } else {
            validateChunkRef(sectionABObj.chunk, `${sectionABPath}.chunk`, issues)
          }
          if ('sectionA' in sectionABObj && sectionABObj.sectionA !== undefined) {
            validateQuestionSummary(sectionABObj.sectionA, `${sectionABPath}.sectionA`, issues)
          }
          if ('sectionB' in sectionABObj && sectionABObj.sectionB !== undefined) {
            validateQuestionSummary(sectionABObj.sectionB, `${sectionABPath}.sectionB`, issues)
          }
        }
      }

      // listening
      if ('listening' in paperObj && paperObj.listening !== undefined) {
        const listeningPath = `${paperPath}.listening`
        if (typeof paperObj.listening !== 'object' || paperObj.listening === null || Array.isArray(paperObj.listening)) {
          issues.push({ code: 'field_type', path: listeningPath, message: `${listeningPath} must be an object` })
        } else {
          const listeningObj = paperObj.listening as Record<string, unknown>
          if (!('chunk' in listeningObj) || listeningObj.chunk === undefined) {
            issues.push({ code: 'field_missing', path: `${listeningPath}.chunk`, message: `Missing ${listeningPath}.chunk` })
          } else {
            validateChunkRef(listeningObj.chunk, `${listeningPath}.chunk`, issues)
          }
          if (!('audioUrl' in listeningObj) || listeningObj.audioUrl === undefined) {
            issues.push({ code: 'field_missing', path: `${listeningPath}.audioUrl`, message: `Missing ${listeningPath}.audioUrl` })
          } else if (typeof listeningObj.audioUrl !== 'string') {
            issues.push({ code: 'field_type', path: `${listeningPath}.audioUrl`, message: `${listeningPath}.audioUrl must be a string` })
          }
          if (!('sections' in listeningObj) || listeningObj.sections === undefined) {
            issues.push({ code: 'field_missing', path: `${listeningPath}.sections`, message: `Missing ${listeningPath}.sections` })
          } else if (!Array.isArray(listeningObj.sections)) {
            issues.push({ code: 'field_type', path: `${listeningPath}.sections`, message: `${listeningPath}.sections must be an array` })
          } else {
            for (let s = 0; s < listeningObj.sections.length; s++) {
              const sec = listeningObj.sections[s]
              const secPath = `${listeningPath}.sections[${s}]`
              if (typeof sec !== 'object' || sec === null || Array.isArray(sec)) {
                issues.push({ code: 'field_type', path: secPath, message: `${secPath} must be an object` })
                continue
              }
              const secObj = sec as Record<string, unknown>
              if (!('title' in secObj) || secObj.title === undefined) {
                issues.push({ code: 'field_missing', path: `${secPath}.title`, message: `Missing ${secPath}.title` })
              } else if (typeof secObj.title !== 'string') {
                issues.push({ code: 'field_type', path: `${secPath}.title`, message: `${secPath}.title must be a string` })
              }
              if (!('units' in secObj) || secObj.units === undefined) {
                issues.push({ code: 'field_missing', path: `${secPath}.units`, message: `Missing ${secPath}.units` })
              } else if (!Array.isArray(secObj.units)) {
                issues.push({ code: 'field_type', path: `${secPath}.units`, message: `${secPath}.units must be an array` })
              } else {
                for (let u = 0; u < secObj.units.length; u++) {
                  validateListeningUnit(secObj.units[u], `${secPath}.units[${u}]`, issues)
                }
              }
            }
          }
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }
  return { ok: true, manifest: raw as ContentPackManifest }
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function verifyChunkBytes(
  data: string | Uint8Array,
  ref: PackChunkRef
): Promise<{ ok: true } | { ok: false; code: 'chunk_size_mismatch' | 'chunk_hash_mismatch' }> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  if (bytes.byteLength !== ref.bytes) {
    return { ok: false, code: 'chunk_size_mismatch' }
  }
  const hash = await sha256Hex(bytes)
  if (hash !== ref.sha256) {
    return { ok: false, code: 'chunk_hash_mismatch' }
  }
  return { ok: true }
}
