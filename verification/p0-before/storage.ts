import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { UserAnswerRecord } from '../types/paper'

export interface WordEntry {
  word: string
  lemma: string
  sentence_context: string
  sense_zh: string
  added_at: number
  review_count: number
  stage?: number
  last_reviewed_at?: number
  next_review_at?: number
  lapse_count?: number
}

/** Older notebooks have no scheduling fields; they are immediately reviewable. */
export function normalizeWordEntry(entry: WordEntry, now = Date.now()): WordEntry {
  const counter = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, Math.floor(value!)) : 0
  const addedAt = Number.isFinite(entry.added_at) ? entry.added_at : now
  return {
    ...entry,
    lemma: entry.lemma || entry.word,
    sentence_context: entry.sentence_context || '',
    sense_zh: entry.sense_zh || '',
    added_at: addedAt,
    review_count: counter(entry.review_count),
    stage: Math.min(6, counter(entry.stage)),
    last_reviewed_at: Number.isFinite(entry.last_reviewed_at) ? entry.last_reviewed_at : undefined,
    next_review_at: Number.isFinite(entry.next_review_at) ? entry.next_review_at : addedAt,
    lapse_count: counter(entry.lapse_count)
  }
}

interface CET6DB extends DBSchema {
  attempts: {
    key: string
    value: {
      attempt_id: string
      paper_id: string
      mode: 'practice' | 'exam'
      start_time: number
      end_time?: number
      answers: Record<string, UserAnswerRecord>
      score?: number
    }
  }
  vocabulary: {
    key: string
    value: WordEntry
  }
  translations: {
    key: string
    value: {
      sentence_id: string
      text_en: string
      translation_zh: string
      created_at: number
    }
  }
  settings: {
    key: string
    value: any
  }
}

let dbPromise: Promise<IDBPDatabase<CET6DB>> | null = null

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<CET6DB>('cet6_master_db', 2, {
      upgrade(db, oldVersion) {
        if (!db.objectStoreNames.contains('attempts')) {
          db.createObjectStore('attempts', { keyPath: 'attempt_id' })
        }
        if (!db.objectStoreNames.contains('vocabulary')) {
          db.createObjectStore('vocabulary', { keyPath: 'word' })
        }
        if (!db.objectStoreNames.contains('translations')) {
          db.createObjectStore('translations', { keyPath: 'sentence_id' })
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings')
        }
      }
    }).catch(error => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

export async function clearAttempt(attemptId: string) {
  const db = await getDB()
  await db.delete('attempts', attemptId)
}

export async function saveSectionABAnswers(paperId: string, sectionA: Record<number, string>, sectionB: Record<number, string>) {
  const db = await getDB()
  const tx = db.transaction('attempts', 'readwrite')
  const attemptId = `ab_${paperId}`
  let attempt = await tx.store.get(attemptId)
  if (!attempt) {
    attempt = {
      attempt_id: attemptId,
      paper_id: paperId,
      mode: 'practice',
      start_time: Date.now(),
      answers: {}
    }
  }
  // 转换 sectionA 和 sectionB 为 UserAnswerRecord 结构
  const answers: Record<string, UserAnswerRecord> = {}
  for (const [k, v] of Object.entries(sectionA)) {
    answers[`secA_${k}`] = {
      question_id: `secA_${k}`,
      selected_option_id: String(v),
      is_correct: false,
      timestamp: Date.now()
    }
  }
  for (const [k, v] of Object.entries(sectionB)) {
    answers[`secB_${k}`] = {
      question_id: `secB_${k}`,
      selected_option_id: String(v),
      is_correct: false,
      timestamp: Date.now()
    }
  }
  attempt.answers = answers
  await tx.store.put(attempt)
  await tx.done
}

export async function getSectionABAnswers(paperId: string): Promise<{ sectionA: Record<number, string>; sectionB: Record<number, string> }> {
  const db = await getDB()
  const attemptId = `ab_${paperId}`
  const attempt = await db.get('attempts', attemptId)
  const sectionA: Record<number, string> = {}
  const sectionB: Record<number, string> = {}
  if (!attempt || !attempt.answers) return { sectionA, sectionB }
  for (const [k, v] of Object.entries(attempt.answers)) {
    if (k.startsWith('secA_')) {
      const num = Number(k.replace('secA_', ''))
      if (!isNaN(num)) sectionA[num] = v.selected_option_id
    } else if (k.startsWith('secB_')) {
      const num = Number(k.replace('secB_', ''))
      if (!isNaN(num)) sectionB[num] = v.selected_option_id
    }
  }
  return { sectionA, sectionB }
}

export async function saveAttemptAnswer(attemptId: string, paperId: string, record: UserAnswerRecord) {
  const db = await getDB()
  const tx = db.transaction('attempts', 'readwrite')
  let attempt = await tx.store.get(attemptId)
  if (!attempt) {
    attempt = {
      attempt_id: attemptId,
      paper_id: paperId,
      mode: 'practice',
      start_time: Date.now(),
      answers: {}
    }
  }
  attempt.answers[record.question_id] = record
  await tx.store.put(attempt)
  await tx.done
}

export async function getAttempt(attemptId: string) {
  const db = await getDB()
  return db.get('attempts', attemptId)
}

export async function saveListeningAnswers(paperId: string, answers: Record<number, string>) {
  const db = await getDB()
  const tx = db.transaction('attempts', 'readwrite')
  const attemptId = `listen_${paperId}`
  let attempt = await tx.store.get(attemptId)
  if (!attempt) {
    attempt = {
      attempt_id: attemptId,
      paper_id: paperId,
      mode: 'practice',
      start_time: Date.now(),
      answers: {}
    }
  }
  for (const [qNum, optKey] of Object.entries(answers)) {
    attempt.answers[`listen_q_${qNum}`] = {
      question_id: `listen_q_${qNum}`,
      selected_option_id: optKey,
      is_correct: false,
      timestamp: Date.now()
    }
  }
  await tx.store.put(attempt)
  await tx.done
}

export async function getListeningAnswers(paperId: string): Promise<Record<number, string>> {
  const db = await getDB()
  const attemptId = `listen_${paperId}`
  const attempt = await db.get('attempts', attemptId)
  if (!attempt || !attempt.answers) return {}
  const res: Record<number, string> = {}
  for (const [k, v] of Object.entries(attempt.answers)) {
    const match = k.match(/listen_q_(\d+)/)
    if (match) {
      res[Number(match[1])] = v.selected_option_id
    }
  }
  return res
}

export async function saveWordToNotebook(wordItem: { word: string; lemma?: string; sentence_context: string; sense_zh: string }) {
  const db = await getDB()
  const tx = db.transaction('vocabulary', 'readwrite')
  try {
    const previous = await tx.store.get(wordItem.word)
    const now = Date.now()
    await tx.store.put(normalizeWordEntry({
      ...(previous || { added_at: now, review_count: 0, stage: 0, next_review_at: now, lapse_count: 0 }),
      word: wordItem.word,
      lemma: wordItem.lemma || previous?.lemma || wordItem.word,
      sentence_context: wordItem.sentence_context,
      sense_zh: wordItem.sense_zh
    }, now))
    await tx.done
  } catch (error) {
    await tx.done.catch(() => {})
    throw error
  }
}

export async function clearAllVocabulary() {
  const db = await getDB()
  await db.clear('vocabulary')
}

export async function removeWordFromNotebook(word: string) {
  const db = await getDB()
  await db.delete('vocabulary', word)
}

export async function getVocabularyList(): Promise<WordEntry[]> {
  const db = await getDB()
  return (await db.getAll('vocabulary')).map(item => normalizeWordEntry(item))
}

export async function saveTranslationCache(sentenceId: string, textEn: string, translationZh: string) {
  const db = await getDB()
  await db.put('translations', {
    sentence_id: sentenceId,
    text_en: textEn,
    translation_zh: translationZh,
    created_at: Date.now()
  })
}

export async function saveBatchTranslationCache(items: { sentence_id: string; text_en: string; translation_zh: string }[]) {
  const db = await getDB()
  const tx = db.transaction('translations', 'readwrite')
  const store = tx.objectStore('translations')
  const now = Date.now()
  for (const item of items) {
    await store.put({
      sentence_id: item.sentence_id,
      text_en: item.text_en,
      translation_zh: item.translation_zh,
      created_at: now
    })
  }
  await tx.done
}

export async function getTranslationCache(sentenceId: string, textEn?: string): Promise<string | null> {
  const db = await getDB()
  const record = await db.get('translations', sentenceId)
  if (!record) return null
  // 强校验：如果传入了英文原文，必须与缓存记录的英文原文一致，防止跨试卷同 ID 错乱
  if (textEn && record.text_en && record.text_en.trim() !== textEn.trim()) {
    return null
  }
  return record.translation_zh
}

export async function getBatchTranslationCache(sentenceItems: { id: string; text?: string }[] | string[]): Promise<Record<string, string>> {
  const db = await getDB()
  const tx = db.transaction('translations', 'readonly')
  const store = tx.objectStore('translations')
  const result: Record<string, string> = {}
  
  for (const item of sentenceItems) {
    const id = typeof item === 'string' ? item : item.id
    const expectedText = typeof item === 'string' ? undefined : item.text
    const record = await store.get(id)
    if (record && record.translation_zh) {
      if (expectedText && record.text_en && record.text_en.trim() !== expectedText.trim()) {
        continue // 英文原文不匹配，忽略陈旧脏缓存
      }
      result[id] = record.translation_zh
    }
  }
  await tx.done
  return result
}
