import { trackStudyDatabase } from './storageTracking'
import { TOMBSTONE_PREFIX } from './studyMerge'
import { prepareShanbayAdvance, applyShanbayThreePassRating, isShanbaySessionComplete, normalizeShanbayDaily, normalizeShanbayProgress, settleShanbayProgress, validShanbayProgress, seedShanbayInitialProgress, localStudyDate, shanbaySessionDate, expiredShanbaySession, normalizeShanbaySession, shanbaySessionWordKind } from './shanbay'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { UserAnswerRecord, VocabularyItem, VocabularySourceContext, WrongQuestionItem, WrongQuestionRetestRecord } from '../types/paper'
import { questionMetadata, wrongQuestionId, optionLabel, ensureAttemptsContent, ensureQuestionContent } from './questionMetadata'
import { completeSectionAContext, ensureSectionAContext } from './sectionAContext'
import { resolveWordLemma } from './wordLemma'
import type { ShanbayBook, ShanbayProgress, ShanbayRating, ShanbayStudySession, ShanbayDailyState, StudyActionContext, VocabularyBookContext } from '../types/shanbay'
import type { ConfusingWordResult } from '../types/confusingWords'
import { normalizeConfusingWord, normalizeConfusingResult } from './confusingWordsValidation'
import { checkedInDates, eligibleForCheckIn, safeStudySeconds, studyDurationKey, validStudyDate, vocabularyQualificationKey, type StudyDurationKind } from './checkIn'

export const STUDY_ACTIVITY_CHANGED_EVENT='cet6:study-activity-changed'
function notifyStudyActivity(){if(typeof window!=='undefined')window.dispatchEvent(new Event(STUDY_ACTIVITY_CHANGED_EVENT))}
export async function getStudyDuration(kind:StudyDurationKind,date=localStudyDate()):Promise<number>{
  return safeStudySeconds(await(await getDB()).get('settings',studyDurationKey(kind,date)))
}
/** Add deltas atomically: delayed flushes and another tab cannot overwrite today's total. */
export async function addStudyDuration(kind:StudyDurationKind,date:string,seconds:number):Promise<number>{
  if(!validStudyDate(date))throw new Error('学习日期无效。')
  const db=await getDB(),tx=db.transaction('settings','readwrite'),key=studyDurationKey(kind,date)
  try{const total=Math.min(86400,safeStudySeconds(await tx.store.get(key))+safeStudySeconds(seconds));await tx.store.put(total,key);await tx.done;notifyStudyActivity();return total}
  catch(error){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}
export async function ensureVocabularyDayTargets(bookId:string,wordIds:string[],now=Date.now()):Promise<void>{
  const db=await getDB(),tx=db.transaction('settings','readwrite'),date=localStudyDate(now),key=`shanbay:${bookId}:day-targets:${date}`
  try{if(!await tx.store.get(key))await tx.store.put({date,wordIds:[...new Set(wordIds)]},key);await tx.done}
  catch(error){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}
export async function getCheckInState(now=Date.now()){
  const db=await getDB(),tx=db.transaction('settings','readonly'),date=localStudyDate(now)
  try{
    const [dates,practice,vocabulary,qualified,notebookGood,keys]=await Promise.all([tx.store.get('dashboard:checkedInDates'),tx.store.get(studyDurationKey('practice',date)),tx.store.get(studyDurationKey('vocabulary',date)),tx.store.get(vocabularyQualificationKey(date)),tx.store.get(`dashboard:notebook-good:${date}`),tx.store.getAllKeys(IDBKeyRange.bound('shanbay:','shanbay:\uffff'))])
    const daily=await Promise.all(keys.filter(key=>key.endsWith(':daily')).map(key=>tx.store.get(key)))
    const words=new Set(Array.isArray(notebookGood)?notebookGood:[]).size+daily.filter(value=>value?.date===date).reduce((total,value)=>total+new Set([...(value.reviewedIds||[]),...(value.newLearnedIds||[]),...(value.extraCompletedIds||[])]).size,0)
    await tx.done
    return {date,dates:checkedInDates(dates),practiceSeconds:safeStudySeconds(practice),vocabularySeconds:safeStudySeconds(vocabulary),vocabularyQualified:qualified===true,words,eligible:eligibleForCheckIn(qualified===true,safeStudySeconds(practice))}
  }catch(error){await tx.done.catch(()=>{});throw error}
}
export async function markNotebookDailyCompletion(word:string,date:string):Promise<void>{
  if(date!==localStudyDate())return
  const db=await getDB(),tx=db.transaction('settings','readwrite')
  try{
    const key=`dashboard:notebook-good:${date}`,targets=await tx.store.get(`shanbay:notebook:day-targets:${date}`)
    const good=new Set<string>(await tx.store.get(key)||[]);good.add(word);await tx.store.put([...good],key)
    if(targets?.date===date && targets.wordIds?.length && targets.wordIds.every((id:string)=>good.has(id)))await tx.store.put(true,vocabularyQualificationKey(date))
    await tx.done;notifyStudyActivity()
  }catch(error){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}
/** This is the only application writer for attendance; activity evidence alone never checks a day. */
export async function completeDailyCheckIn():Promise<string[]>{
  const db=await getDB(),tx=db.transaction('settings','readwrite'),date=localStudyDate()
  try{
    const [raw,qualified,practice]=await Promise.all([tx.store.get('dashboard:checkedInDates'),tx.store.get(vocabularyQualificationKey(date)),tx.store.get(studyDurationKey('practice',date))])
    if(date!==localStudyDate())throw new Error('已跨入新的一天，请查看今日专注后再打卡。')
    const dates=checkedInDates(raw)
    if(!dates.includes(date)&&!eligibleForCheckIn(qualified===true,safeStudySeconds(practice)))throw new Error('完成今日单词计划，或阅读/听力专注满20分钟后即可打卡。')
    if(!dates.includes(date))dates.push(date)
    await tx.store.put(dates.sort(),'dashboard:checkedInDates');await tx.done;notifyStudyActivity();return dates
  }catch(error){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}

/** v1 may contain permanently filtered-out spelling items: regenerate rather than copy it. */
export const CONFUSING_WORDS_CACHE_PREFIX='confusing:v2:'
export const confusingWordCacheKey=(word:string)=>`${CONFUSING_WORDS_CACHE_PREFIX}${normalizeConfusingWord(word)}`
/** No TTL within v2: offline reads still validate comparison membership and plain text. */
export async function getConfusingWords(words:readonly string[]):Promise<ConfusingWordResult[]>{
  const db=await getDB(),tx=db.transaction('settings','readonly')
  try{
    const results=await Promise.all([...new Set(words.map(normalizeConfusingWord))].map(async word=>normalizeConfusingResult(await tx.store.get(confusingWordCacheKey(word)),word)))
    await tx.done
    return results.filter((value):value is ConfusingWordResult=>!!value)
  }catch(error){await tx.done.catch(()=>{});throw error}
}
export async function getConfusingWord(word:string):Promise<ConfusingWordResult|null>{return (await getConfusingWords([word]))[0]||null}
/** A batch is committed atomically; only validated plain data crosses into IndexedDB. */
export async function saveConfusingWordsBatch(results:ConfusingWordResult[]):Promise<void>{
  const values=results.map(value=>normalizeConfusingResult(value,typeof value?.word==='string'?value.word:'')).filter((value):value is ConfusingWordResult=>!!value)
  if(!values.length)return
  const db=await getDB(),tx=db.transaction('settings','readwrite')
  try{for(const value of values)await tx.store.put(value,confusingWordCacheKey(value.word));await tx.done}
  catch(error){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}

export interface WordEntry extends VocabularyItem {}

/** Older notebooks have no scheduling fields; they are immediately reviewable. */
export function normalizeWordEntry(entry: WordEntry, now = Date.now()): WordEntry {
  const counter = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, Math.floor(value!)) : 0
  const addedAt = Number.isFinite(entry.added_at) ? entry.added_at : now
  return {
    ...entry,
    lemma: entry.lemma && entry.lemma.toLowerCase() !== entry.word.toLowerCase() ? entry.lemma : resolveWordLemma(entry.word),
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
      sectionAShowResult?: boolean
      sectionBShowResult?: boolean
      sectionABUpdatedAt?: number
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

const LEGACY_DB_NAME = 'cet6_master_db'
const GUEST_DB_NAME = 'cet6_master_db_guest'
export const STUDY_DATA_IMPORTED_EVENT = 'cet6:study-data-imported'
export const STORAGE_USER_CHANGING_EVENT = 'cet6:storage-user-changing'
export const STORAGE_USER_CHANGED_EVENT = 'cet6:storage-user-changed'
export const STORAGE_BLOCKING_EVENT = 'cet6:storage-blocking'
let activeStorageUser: string | null = null
let storageGeneration = 0
export const getActiveStorageUser = () => activeStorageUser
export const getStorageGeneration = () => storageGeneration
export const getActiveStorageName = () => activeStorageUser === null ? GUEST_DB_NAME : `cet6_master_db_user_${activeStorageUser}`
// Only guests may read the original, unscoped browser recovery snapshots.
export const identityStorageKey = (key: string) => activeStorageUser === null ? key : `${getActiveStorageName()}:${key}`
let dbPromise: Promise<IDBPDatabase<CET6DB>> | null = null
const switchHooks = new Set<() => void | Promise<void>>()
export function beforeStorageSwitch(hook: () => void | Promise<void>) { switchHooks.add(hook); return () => { switchHooks.delete(hook) } }
let switchQueue: Promise<void> = Promise.resolve()
export function switchStorageUser(userId: string | null): Promise<void> {
  const work = switchQueue.catch(() => {}).then(async () => {
    if (userId === activeStorageUser) { await getDB(false); return }
    for (const hook of switchHooks) await hook()
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORAGE_USER_CHANGING_EVENT))
    const previous = dbPromise
    activeStorageUser = userId; storageGeneration++
    dbPromise = null; trackedDB = null
    // Existing transactions finish in their original database; no handle is reused.
    await previous?.then(db => db.close()).catch(() => {})
    try { await getDB(false) }
    finally { if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORAGE_USER_CHANGED_EVENT)) }
    if (typeof window !== 'undefined') {
      for (const event of [STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, ATTEMPTS_CHANGED_EVENT, STUDY_DATA_IMPORTED_EVENT]) window.dispatchEvent(new Event(event))
    }
  })
  switchQueue = work
  return work
}
export const setActiveStorageUser = switchStorageUser

/** Copy legacy data once, atomically. The original database is retained as a backup. */
async function migrateLegacyGuest(db: IDBPDatabase<CET6DB>) {
  if (await db.get('settings', '_storage:legacy-migration') !== 'pending') return db
  const legacy = await openDB<CET6DB>(LEGACY_DB_NAME, undefined, {
    upgrade(_db, oldVersion, _newVersion, tx) { if (oldVersion === 0) { void tx.done.catch(() => {}); tx.abort() } }
  }).catch(error => { if (error?.name === 'AbortError') return null; throw error })
  try {
    const names = ['attempts', 'vocabulary', 'translations', 'settings'] as const
    const snapshots = await Promise.all(names.map(async name => {
      if (!legacy?.objectStoreNames.contains(name)) return { keys: [], values: [] }
      const tx = legacy.transaction(name, 'readonly')
      const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]); await tx.done
      return { keys, values }
    }))
    const tx = db.transaction([...names], 'readwrite')
    try {
      // Another tab may already have completed the copy while we read the backup.
      if (await tx.objectStore('settings').get('_storage:legacy-migration') === 'pending') {
        for (const [index, name] of names.entries()) {
          const { keys, values } = snapshots[index]!
          for (const [i, value] of values.entries()) {
            if (name === 'settings') await tx.objectStore(name).put(value, keys[i])
            else await tx.objectStore(name).put(value as any)
          }
        }
        await tx.objectStore('settings').put('complete', '_storage:legacy-migration')
      }
      await tx.done
    } catch (error) { try { tx.abort() } catch {}; await tx.done.catch(() => {}); throw error }
    return db
  } catch (error) { db.close(); throw error }
  finally { legacy?.close() }
}

export const VOCABULARY_CHANGED_EVENT = 'cet6:vocabulary-changed'
export const ATTEMPTS_CHANGED_EVENT = 'cet6:attempts-changed'
function notifyAttemptsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ATTEMPTS_CHANGED_EVENT))
}

type StoredRetest = WrongQuestionRetestRecord & { sourceTimestamp: number; sourceSelectedOptionId: string }

function deriveWrongQuestions(attempts: CET6DB['attempts']['value'][], markers: Record<string, any> | undefined, retests: Record<string, StoredRetest> | undefined): WrongQuestionItem[] {
  const latest = new Map<string, { item: WrongQuestionItem; wrong: boolean }>()
  for (const attempt of attempts) {
    for (const answer of Object.values(attempt.answers || {})) {
      if (!answer.selected_option_id) continue
      const metadata = questionMetadata(attempt.paper_id, answer.question_id) || {
        paperId: attempt.paper_id, paperTitle: attempt.paper_id, sourceQuestionId: answer.question_id,
        mode: answer.question_id.startsWith('listen_q_') ? 'listening' as const : 'reading' as const,
        sectionMode: answer.question_id.startsWith('secA_') ? 'sectionA' as const : answer.question_id.startsWith('secB_') ? 'sectionB' as const : 'sectionC' as const,
        questionNumber: Number(answer.question_id.match(/(\d+)$/)?.[1]) || undefined,
        correctOptionId: undefined
      }
      const id = wrongQuestionId(metadata.paperId, metadata.sourceQuestionId!)
      const timestamp = Number.isFinite(answer.timestamp) ? answer.timestamp : Number.isFinite(attempt.start_time) ? attempt.start_time : 0
      if ((latest.get(id)?.item.timestamp ?? -Infinity) > timestamp) continue
      // A/B/listening notebooks previously stored false as a placeholder even for correct answers.
      const wrong = answer.is_correct === false && optionLabel(answer.selected_option_id) !== optionLabel(metadata.correctOptionId || '')
      const marker = markers?.[id]
      const retest = retests?.[id]
      const matches = retest?.sourceTimestamp === timestamp && retest.sourceSelectedOptionId === answer.selected_option_id
      latest.set(id, { wrong, item: { ...metadata, id, selectedOptionId: answer.selected_option_id, timestamp,
        retestCount: matches ? retest.retestCount : 0,
        lastRetestCorrect: matches ? retest.lastRetestCorrect : undefined,
        lastRetestOptionId: matches ? retest.lastRetestOptionId : undefined,
        lastRetestAt: matches ? retest.lastRetestAt : undefined,
        reviewed: !!marker?.reviewed && marker.timestamp === timestamp && marker.selectedOptionId === answer.selected_option_id } })
    }
  }
  return [...latest.values()].filter(entry => entry.wrong).map(entry => entry.item).sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id))
}

export async function getWrongQuestionsList(): Promise<WrongQuestionItem[]> {
  return (await getWeaknessAnalysisData()).wrongQuestions
}

/** A single read transaction keeps answer, conquest and retest versions consistent. */
export async function getWeaknessAnalysisData() {
  const db = await getDB()
  const tx = db.transaction(['attempts', 'settings'], 'readonly')
  const settings = tx.objectStore('settings')
  try {
    const [attempts, markers, retests] = await Promise.all([tx.objectStore('attempts').getAll(), settings.get('reviewed_questions'), settings.get('wrong_question_retests')])
    await tx.done
    // 只有错题需要题干/选项（在按需分块里）：事务结束后只预热答错题涉及的分块，失败时错题仍可列出（仅缺题干与选项）。
    await ensureAttemptsContent(attempts, answer => answer.is_correct === false)
    return { attempts, wrongQuestions: deriveWrongQuestions(attempts, markers, retests), retests: (retests || {}) as Record<string, StoredRetest> }
  } catch (error) {
    await tx.done.catch(() => {})
    throw error
  }
}

/** Grade and update conquest/retest state in one transaction; attempts are only read. */
export async function recordWrongQuestionRetest(questionId: string, isCorrect: boolean, selectedOptionId: string,
  expectedSource?: { timestamp: number; selectedOptionId: string }): Promise<void> {
  const db = await getDB()
  // 事务里要用到该题的选项：id 形如 `${paperId}:${sourceQuestionId}`，事务外先把对应分块备好。
  const separator = questionId.indexOf(':')
  if (separator > 0) await ensureQuestionContent([{ paperId: questionId.slice(0, separator), questionId: questionId.slice(separator + 1) }])
  const tx = db.transaction(['attempts', 'settings'], 'readwrite')
  const settings = tx.objectStore('settings')
  try {
    const [attempts, markersValue, retestsValue] = await Promise.all([tx.objectStore('attempts').getAll(), settings.get('reviewed_questions'), settings.get('wrong_question_retests')])
    const markers = markersValue || {}
    const retests: Record<string, StoredRetest> = retestsValue || {}
    const item = deriveWrongQuestions(attempts, markers, retests).find(item => item.id === questionId)
    if (!item || (expectedSource && (item.timestamp !== expectedSource.timestamp || item.selectedOptionId !== expectedSource.selectedOptionId))) {
      throw new Error('该题原作答已更新，请刷新错题列表后重新挑战。')
    }
    const option = item.options?.find(option => option.id === selectedOptionId || option.label === optionLabel(selectedOptionId))
    if (!option || !item.correctOptionId) throw new Error('暂无可用于重练的选项或标准答案。')
    if (isCorrect !== (option.label === optionLabel(item.correctOptionId))) throw new Error('判分信息已更新，请重新挑战。')
    retests[questionId] = {
      sourceTimestamp: item.timestamp, sourceSelectedOptionId: item.selectedOptionId,
      retestCount: (item.retestCount || 0) + 1, lastRetestCorrect: isCorrect,
      lastRetestOptionId: option.id, lastRetestAt: Date.now()
    }
    markers[questionId] = { reviewed: isCorrect, timestamp: item.timestamp, selectedOptionId: item.selectedOptionId }
    await settings.put(retests, 'wrong_question_retests')
    await settings.put(markers, 'reviewed_questions')
    await tx.done
    notifyAttemptsChanged()
  } catch (error) {
    // Abort a partially written marker/retest pair and consume the transaction rejection.
    try { tx.abort() } catch { /* It may already have aborted. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

export async function markQuestionReviewed(questionId: string, reviewed: boolean): Promise<void> {
  const item = (await getWrongQuestionsList()).find(item => item.id === questionId)
  if (!item) throw new Error('该题作答记录已更新，请刷新错题列表。')
  const db = await getDB()
  const tx = db.transaction('settings', 'readwrite')
  try {
    const markers = await tx.store.get('reviewed_questions') || {}
    markers[questionId] = { reviewed, timestamp: item.timestamp, selectedOptionId: item.selectedOptionId }
    await tx.store.put(markers, 'reviewed_questions')
    await tx.done
    notifyAttemptsChanged()
  } catch (error) {
    await tx.done.catch(() => {})
    throw error
  }
}

function notifyVocabularyChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(VOCABULARY_CHANGED_EVENT))
}

let trackedDB: Promise<IDBPDatabase<CET6DB>> | null = null
let persistRequested = false
/** Ask the browser not to evict our data under disk pressure. Best effort; silently ignored where unsupported. */
export function requestPersistentStorage() {
  if (persistRequested) return
  persistRequested = true
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(error => console.warn('[storage] 持久化存储申请失败', error))
    }
  } catch (error) { console.warn('[storage] 持久化存储申请失败', error) }
}
export function getDB(tracked = true) {
  requestPersistentStorage()
  if (!dbPromise) {
    const name = getActiveStorageName()
    const opening = openDB<CET6DB>(name, 2, {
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
          const settings = db.createObjectStore('settings')
          if (name === GUEST_DB_NAME && oldVersion === 0) settings.put('pending', '_storage:legacy-migration')
        }
      },
      blocked(currentVersion, blockedVersion) {
        console.warn(`[storage] ${name} v${blockedVersion} 的升级被其他标签页持有的 v${currentVersion} 连接阻塞，请关闭其他标签页`)
      },
      blocking(currentVersion, blockedVersion) {
        // Another tab wants to upgrade: release this connection so it is not deadlocked, and reopen lazily afterwards.
        console.warn(`[storage] 其他标签页请求将 ${name} 升级到 v${blockedVersion}，当前 v${currentVersion} 连接已关闭`)
        const closing = opening
        void closing.then(db => db.close()).catch(() => {})
        if (dbPromise === closing) { dbPromise = null; trackedDB = null }
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORAGE_BLOCKING_EVENT))
      },
      terminated() {
        if (dbPromise === opening) { dbPromise = null; trackedDB = null }
      }
    }).then(db => name === GUEST_DB_NAME ? migrateLegacyGuest(db) : db)
    dbPromise = opening
    void opening.catch(() => { if (dbPromise === opening) { dbPromise = null; trackedDB = null } })
  }
  if (!tracked) return dbPromise
  if (!trackedDB) trackedDB = dbPromise.then(trackStudyDatabase).catch(error => { trackedDB = null; throw error })
  return trackedDB
}

export async function clearAttempt(attemptId: string) {
  const db = await getDB(), tx = db.transaction(['attempts', 'settings'], 'readwrite')
  await Promise.all([tx.objectStore('attempts').delete(attemptId), tx.objectStore('settings').put(Date.now(), `${TOMBSTONE_PREFIX}attempts:${attemptId}`), tx.done])
  notifyAttemptsChanged()
}

export async function saveSectionABAnswers(paperId: string, sectionA: Record<number, string>, sectionB: Record<number, string>, state: {sectionAShowResult?:boolean;sectionBShowResult?:boolean;updatedAt?:number} = {}) {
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
      is_correct: optionLabel(String(v)) === optionLabel(questionMetadata(paperId, `secA_${k}`)?.correctOptionId || ''),
      timestamp: attempt.answers[`secA_${k}`]?.selected_option_id === String(v) ? attempt.answers[`secA_${k}`]!.timestamp : Date.now()
    }
  }
  for (const [k, v] of Object.entries(sectionB)) {
    answers[`secB_${k}`] = {
      question_id: `secB_${k}`,
      selected_option_id: String(v),
      is_correct: optionLabel(String(v)) === optionLabel(questionMetadata(paperId, `secB_${k}`)?.correctOptionId || ''),
      timestamp: attempt.answers[`secB_${k}`]?.selected_option_id === String(v) ? attempt.answers[`secB_${k}`]!.timestamp : Date.now()
    }
  }
  attempt.answers = answers
  attempt.sectionAShowResult = state.sectionAShowResult ?? attempt.sectionAShowResult ?? false
  attempt.sectionBShowResult = state.sectionBShowResult ?? attempt.sectionBShowResult ?? false
  attempt.sectionABUpdatedAt = state.updatedAt ?? Date.now()
  await tx.store.put(attempt)
  await tx.done
  notifyAttemptsChanged()
}

export async function getSectionABAnswers(paperId: string) {
  const db = await getDB()
  const attemptId = `ab_${paperId}`
  const attempt = await db.get('attempts', attemptId)
  const sectionA: Record<number, string> = {}
  const sectionB: Record<number, string> = {}
  for (const [k, v] of Object.entries(attempt?.answers || {})) {
    if (k.startsWith('secA_')) {
      const num = Number(k.replace('secA_', ''))
      if (!isNaN(num)) sectionA[num] = v.selected_option_id
    } else if (k.startsWith('secB_')) {
      const num = Number(k.replace('secB_', ''))
      if (!isNaN(num)) sectionB[num] = v.selected_option_id
    }
  }
  return { sectionA, sectionB, sectionAShowResult:attempt?.sectionAShowResult===true, sectionBShowResult:attempt?.sectionBShowResult===true, updatedAt:attempt?.sectionABUpdatedAt || 0, exists:!!attempt }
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
  notifyAttemptsChanged()
}

export async function getAttempt(attemptId: string) {
  const db = await getDB()
  return db.get('attempts', attemptId)
}

// Empty records created by reset/preload do not constitute practice history.
export async function getLatestPracticeProgress() {
  const db = await getDB()
  const progress = (await db.getAll('attempts')).flatMap(attempt =>
    Object.values(attempt.answers).filter(answer => !!answer.selected_option_id).map(answer => ({
      paperId: attempt.paper_id === 'cet6_2023_12_set1' ? 'cet6_2023-12_01' : attempt.paper_id,
      section: answer.question_id.startsWith('secA_') ? 'sectionA' as const
        : answer.question_id.startsWith('secB_') ? 'sectionB' as const
        : answer.question_id.startsWith('listen_q_') ? 'listening' as const : 'sectionC' as const,
      timestamp: answer.timestamp
    }))
  )
  return progress.sort((a, b) => b.timestamp - a.timestamp)[0] || null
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
      is_correct: optionLabel(optKey) === optionLabel(questionMetadata(paperId, `listen_q_${qNum}`)?.correctOptionId || ''),
      timestamp: attempt.answers[`listen_q_${qNum}`]?.selected_option_id === optKey ? attempt.answers[`listen_q_${qNum}`]!.timestamp : Date.now()
    }
  }
  await tx.store.put(attempt)
  await tx.done
  notifyAttemptsChanged()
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

// Optional context fields need no new object store or destructive database migration.
// Version 1/2 notebooks retain their records and are normalized lazily when read.
export const normalizeVocabularyKey = (value: string) => value.trim().toLowerCase().replace(/[’‘]/g, "'")

export async function saveWordToNotebook(wordItem: { word: string; lemma?: string; sentence_context: string; sense_zh: string; contextSource?: VocabularySourceContext; bookContext?: VocabularyBookContext }) {
  const db = await getDB()
  // 事务内不能 await 非 IndexedDB 操作：先把新旧语境涉及的选词填空分块备好，事务里只做同步补全。
  const existing = await db.get('vocabulary', wordItem.word).catch(() => undefined)
  await ensureSectionAContext([wordItem.contextSource, existing?.contextSource, ...(existing?.contextSources || [])])
  const tx = db.transaction('vocabulary', 'readwrite')
  try {
    let previous = await tx.store.get(wordItem.word)
    if (wordItem.bookContext && !previous) {
      const entries = await tx.store.getAll()
      previous = entries.find(entry => normalizeVocabularyKey(entry.word) === normalizeVocabularyKey(wordItem.word)
        || (entry.bookContexts || (entry.bookContext ? [entry.bookContext] : [])).some(context => context.bookId === wordItem.bookContext!.bookId && context.vocabularyId === wordItem.bookContext!.vocabularyId))
    }
    const now = Date.now()
    // Vue wraps selection coordinates in a Proxy, which IndexedDB cannot clone.
    const completeSource = (context: VocabularySourceContext): VocabularySourceContext => ({
      ...context, snippet: context.snippet === undefined ? undefined : completeSectionAContext(context.snippet, context)
    })
    const source = wordItem.contextSource ? completeSource(wordItem.contextSource) : undefined
    const contexts = (previous?.contextSources || (previous?.contextSource ? [previous.contextSource] : [])).map(completeSource)
    if (source) {
      const key = (item: VocabularySourceContext) => JSON.stringify([item.paperId, item.mode, item.readingSectionMode, item.passageIndex, item.questionId, item.sentenceId, item.snippet])
      const index = contexts.findIndex(item => key(item) === key(source))
      if (index >= 0) contexts[index] = source
      else contexts.push(source)
    }
    await tx.store.put(normalizeWordEntry({
      ...(previous || { added_at: now, review_count: 0, stage: 0, next_review_at: now, lapse_count: 0 }),
      word: wordItem.bookContext && previous ? previous.word : wordItem.word,
      lemma: wordItem.lemma || previous?.lemma || wordItem.word,
      sentence_context: wordItem.bookContext && previous?.sentence_context
        ? completeSectionAContext(previous.sentence_context, previous.contextSource)
        : source?.snippet || completeSectionAContext(wordItem.sentence_context, source),
      sense_zh: wordItem.bookContext && previous?.sense_zh ? previous.sense_zh : wordItem.sense_zh,
      bookContext: wordItem.bookContext ? { ...wordItem.bookContext } : previous?.bookContext,
      bookContexts: wordItem.bookContext ? [...(previous?.bookContexts || (previous?.bookContext ? [previous.bookContext] : [])).filter(context => JSON.stringify([context.bookId, context.vocabularyId, context.sourceName, context.snippet]) !== JSON.stringify([wordItem.bookContext!.bookId, wordItem.bookContext!.vocabularyId, wordItem.bookContext!.sourceName, wordItem.bookContext!.snippet])), { ...wordItem.bookContext }] : previous?.bookContexts,
      // A later unlocated collection must not pair new text with an old locator.
      contextSource: wordItem.bookContext && previous ? (previous.contextSource ? completeSource(previous.contextSource) : undefined) : source,
      contextSources: contexts.length ? contexts : undefined
    }, now))
    await tx.done
    notifyVocabularyChanged()
  } catch (error) {
    await tx.done.catch(() => {})
    throw error
  }
}

const shanbayPrefix = (bookId: string) => `shanbay:${bookId}:progress:`

/** Book progress lives in its own settings keys; imported history and existing notebooks stay intact. */
export async function getShanbayStudyData(bookId: string, assetBook?: ShanbayBook) {
  if (assetBook && assetBook.book_id !== bookId) throw new Error('词书档案不匹配。')
  const db = await getDB()
  const tx = db.transaction('settings', 'readwrite')
  try {
  const prefix = shanbayPrefix(bookId)
  const [entries, session, suspendedSession, daily, seededValue] = await Promise.all([
    tx.store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`)),
    tx.store.get(`shanbay:${bookId}:session`), tx.store.get(`shanbay:${bookId}:suspended-session`), tx.store.get(`shanbay:${bookId}:daily`), tx.store.get(`shanbay:${bookId}:seeded`)
  ])
  const progress: Record<string, ShanbayProgress> = {}
  for (const entry of entries) {
    if (entry?.vocabularyId && validShanbayProgress(entry.vocabularyId, entry)) {
      const normalized = normalizeShanbayProgress(entry)
      progress[entry.vocabularyId] = normalized
      if (JSON.stringify(normalized) !== JSON.stringify(entry)) await tx.store.put(normalized, `${prefix}${entry.vocabularyId}`)
    }
  }
  let seeded = seededValue === true
  if (!seeded && !entries.length && assetBook) {
    Object.assign(progress, seedShanbayInitialProgress(assetBook))
    for (const [id, entry] of Object.entries(progress)) await tx.store.put(entry, `${prefix}${id}`)
    await tx.store.put(true, `shanbay:${bookId}:seeded`)
    seeded = true
  }
  const now=Date.now(),todayDate=localStudyDate(now)
  const validSession=(value:ShanbayStudySession|null|undefined):value is ShanbayStudySession=>!!value&&value.bookId===bookId&&typeof value.id==='string'&&Array.isArray(value.wordIds)&&Array.isArray(value.queueIds)&&Array.isArray(value.completedIds)&&Array.isArray(value.repeatedIds)
  if(daily?.date&&daily.date!==todayDate)await tx.store.put(daily,`shanbay:${bookId}:daily-archive:${daily.date}`)
  async function refreshSession(value:ShanbayStudySession|null|undefined,key:string):Promise<ShanbayStudySession|null> {
    if(!validSession(value))return null
    const date=shanbaySessionDate(value,daily?.date||todayDate)
    if(expiredShanbaySession(value,now,date)){
      const archiveKey=`shanbay:${bookId}:archive:${value.id}`
      if(!await tx.store.get(archiveKey)){
        let archived={...value,date}
        // Ratings already settled progress atomically. Only a pending good card still needs
        // its advance counted in that day's archived checklist; never re-grade it today.
        const ratedAt=value.ratingEvent?.ratedAt
        if(value.revealed&&value.rating==='good'&&ratedAt&&localStudyDate(ratedAt)===date){
          const dailyKey=`shanbay:${bookId}:daily-archive:${date}`
          const projection=prepareShanbayAdvance(archived,await tx.store.get(dailyKey),ratedAt)
          archived={...projection.session,date};await tx.store.put(projection.daily,dailyKey)
        }
        await tx.store.put({session:structuredClone(archived),date,archivedAt:now,reason:'day-rollover'},archiveKey)
      }
      await tx.store.delete(key)
      return null
    }
    const normalized=normalizeShanbaySession(value,progress,date)
    if(normalized!==value)await tx.store.put(structuredClone(normalized),key)
    return normalized
  }
  const current=await refreshSession(session,`shanbay:${bookId}:session`),suspended=await refreshSession(suspendedSession,`shanbay:${bookId}:suspended-session`)
  const today=normalizeShanbayDaily(daily,now)
  await tx.store.put(today,`shanbay:${bookId}:daily`)
  await tx.done
  return { progress, seeded, session:current, suspendedSession:suspended, daily:today }
  } catch(error) {try{tx.abort()}catch{}await tx.done.catch(()=>{});throw error}
}

/** Default is a lossless merge. Explicit reset only resets this book's study state. */
export async function syncShanbayInitialProgress(book: ShanbayBook, options: { reset?: boolean } = {}): Promise<Record<string, ShanbayProgress>> {
  const db = await getDB(), tx = db.transaction('settings', 'readwrite')
  try {
    const prefix = shanbayPrefix(book.book_id)
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
    const entries = options.reset ? [] : await tx.store.getAll(range)
    if (options.reset) {
      await tx.store.delete(range)
      for (const suffix of ['session', 'suspended-session', 'daily']) await tx.store.delete(`shanbay:${book.book_id}:${suffix}`)
    }
    const progress: Record<string, ShanbayProgress> = {}
    for (const entry of entries) {
      if (entry?.vocabularyId && validShanbayProgress(entry.vocabularyId, entry)) {
        const normalized = normalizeShanbayProgress(entry)
        progress[entry.vocabularyId] = normalized
        if (JSON.stringify(normalized) !== JSON.stringify(entry)) await tx.store.put(normalized, `${prefix}${entry.vocabularyId}`)
      }
    }
    for (const [id, entry] of Object.entries(seedShanbayInitialProgress(book))) {
      if (progress[id]) continue
      await tx.store.put(entry, `${prefix}${id}`)
      progress[id] = entry
    }
    await tx.store.put(true, `shanbay:${book.book_id}:seeded`)
    await tx.done
    return progress
  } catch (error) { try { tx.abort() } catch {} await tx.done.catch(() => {}); throw error }
}

export class StaleStudyAction extends Error {
  constructor(message='学习现场已在其他页面更新，请关闭后重新打开。') { super(message); this.name = 'StaleStudyAction' }
}
function matchesStudyContext(saved: ShanbayStudySession | undefined, context: StudyActionContext) {
  return saved?.id === context.sessionId && (saved.queueIds[0] || '') === context.vocabularyId && (saved.revision || 0) === context.revision
}

export async function saveShanbayStudySession(session: ShanbayStudySession, suspended?: ShanbayStudySession | null, context?: StudyActionContext | null, signal?: AbortSignal): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('settings', 'readwrite')
  const abort = () => { try { tx.abort() } catch { /* Already committed. */ } }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) throw new DOMException('已取消未提交操作', 'AbortError')
    if (context !== undefined) {
      const current = await tx.store.get(`shanbay:${session.bookId}:session`)
      if (context === null ? !!current : !matchesStudyContext(current, context)) throw new StaleStudyAction()
    }
    if(expiredShanbaySession(session))throw new StaleStudyAction('已跨入新的一天，请开始今日学习。')
    await tx.store.put(structuredClone(session), `shanbay:${session.bookId}:session`)
    if (suspended) await tx.store.put(structuredClone(suspended), `shanbay:${session.bookId}:suspended-session`)
    else if (suspended === null) await tx.store.delete(`shanbay:${session.bookId}:suspended-session`)
    await tx.done
  } catch (error) {
    abort(); await tx.done.catch(() => {}); throw error
  } finally { signal?.removeEventListener('abort', abort) }
}

/** Replacing a rating always derives from the first rating's persisted baseline. */
export function deriveShanbayProgress(id: string, previous: ShanbayProgress | null, rating: ShanbayRating, now: number): ShanbayProgress {
  return settleShanbayProgress(id, previous, rating, now)
}

export async function getShanbayDailyState(bookId: string): Promise<ShanbayDailyState> {
  // Read/rollover together so a daily refresh cannot erase yesterday's checklist before archival.
  return (await getShanbayStudyData(bookId)).daily
}

/** Hint state has the same revision protection as rating but never writes a score. */
export async function saveShanbayHint(session: ShanbayStudySession,context:StudyActionContext):Promise<ShanbayStudySession> {
  const next={...session,hintShown:true,revision:context.revision+1}
  await saveShanbayStudySession(next,undefined,context)
  return next
}

/** Queue completion and today's checklist are committed together, including abort/stale protection. */
export async function commitShanbayAdvance(session:ShanbayStudySession,context:StudyActionContext,signal?:AbortSignal) {
  const db=await getDB(),tx=db.transaction('settings','readwrite')
  const abort=()=>{try{tx.abort()}catch{}}
  signal?.addEventListener('abort',abort,{once:true})
  try {
    if(signal?.aborted)throw new DOMException('已取消未提交操作','AbortError')
    const key=`shanbay:${session.bookId}:session`,saved=await tx.store.get(key) as ShanbayStudySession|undefined
    if(!matchesStudyContext(saved,context)||!saved?.revealed)throw new StaleStudyAction()
    const dailyKey=`shanbay:${session.bookId}:daily`
    const previousDaily=await tx.store.get(dailyKey),now=Date.now()
    if(expiredShanbaySession(saved,now))throw new StaleStudyAction('已跨入新的一天，请开始今日学习。')
    const {session:next,daily}=prepareShanbayAdvance(saved,previousDaily,now)
    const dayTargets=await tx.store.get(`shanbay:${session.bookId}:day-targets:${localStudyDate(now)}`)
    const completed=new Set([...daily.reviewedIds,...daily.newLearnedIds,...daily.extraCompletedIds])
    if(dayTargets?.date===localStudyDate(now)&&Array.isArray(dayTargets.wordIds)&&dayTargets.wordIds.length&&dayTargets.wordIds.every((id:string)=>completed.has(id)))await tx.store.put(true,vocabularyQualificationKey(localStudyDate(now)))
    await tx.store.put(structuredClone(next),key);await tx.store.put(daily,dailyKey);await tx.done
    window.dispatchEvent(new Event(VOCABULARY_CHANGED_EVENT))
    return {session:next,daily}
  }catch(error){abort();await tx.done.catch(()=>{});throw error}
  finally{signal?.removeEventListener('abort',abort)}
}

/** Explicit final-summary acknowledgement is the only session shortcut to vocabulary check-in. */
export async function finishShanbayStudySession(session:ShanbayStudySession,context:StudyActionContext,signal?:AbortSignal):Promise<ShanbayStudySession> {
  const db=await getDB(),tx=db.transaction('settings','readwrite'),abort=()=>{try{tx.abort()}catch{}}
  signal?.addEventListener('abort',abort,{once:true})
  try{
    if(signal?.aborted)throw new DOMException('已取消未提交操作','AbortError')
    const key=`shanbay:${session.bookId}:session`,saved=await tx.store.get(key) as ShanbayStudySession|undefined,now=Date.now()
    if(!matchesStudyContext(saved,context)||!isShanbaySessionComplete(saved)||saved?.planMode==='preview'||expiredShanbaySession(saved,now))throw new StaleStudyAction('请先完成本组单词，再结束今日学习。')
    const next={...saved!,finishedAt:now,checkpointReview:false,revision:(saved!.revision||0)+1}
    await tx.store.put(true,vocabularyQualificationKey(localStudyDate(now)));await tx.store.put(structuredClone(next),key);await tx.done;notifyStudyActivity()
    return next
  }catch(error){abort();await tx.done.catch(()=>{});throw error}
  finally{signal?.removeEventListener('abort',abort)}
}

/** Baseline, progress and revealed session share one revision-checked transaction. */
export async function recordShanbayStudyRating(session: ShanbayStudySession, rating: ShanbayRating, context: StudyActionContext, correcting = false, signal?: AbortSignal) {
  const id = session.queueIds[0]
  if (!id) throw new StaleStudyAction()
  const db = await getDB()
  const tx = db.transaction('settings', 'readwrite')
  const abort = () => { try { tx.abort() } catch { /* Already committed. */ } }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) throw new DOMException('已取消未提交操作', 'AbortError')
    const saved = await tx.store.get(`shanbay:${session.bookId}:session`) as ShanbayStudySession | undefined
    if (!matchesStudyContext(saved, context) || saved?.checkpointReview || (!correcting && (saved?.threePassTracker?.[id]?.targetBatch || 0)>(saved?.checkpointBatchIndex || 1)) || Boolean(saved?.revealed) !== correcting) throw new StaleStudyAction()
    if(expiredShanbaySession(saved))throw new StaleStudyAction('已跨入新的一天，请开始今日学习。')
    if(shanbaySessionWordKind(saved!,id,{})==='new'&&saved!.queueIds.some(value=>shanbaySessionWordKind(saved!,value,{})==='review'&&!saved!.completedIds.includes(value)))throw new StaleStudyAction('请先完成本组复习。')
    const key = `${shanbayPrefix(session.bookId)}${id}`
    const raw = await tx.store.get(key) as ShanbayProgress | undefined
    const now=Date.now()
    if(expiredShanbaySession(saved,now))throw new StaleStudyAction('已跨入新的一天，请开始今日学习。')
    const previous = validShanbayProgress(id,raw) ? normalizeShanbayProgress(raw) : null
    const existing = saved!.firstRounds?.[id]
    const repeated = saved!.repeatedIds.includes(id)
    const event = correcting ? saved!.ratingEvent : { id: `${session.id}:${context.revision}:${id}`, vocabularyId: id,
      baseline: existing ? existing.baseline : previous, originalRating: rating, ratedAt: now, repeated }
    if (!event || event.vocabularyId !== id) throw new Error('此记录暂不支持修正。')
    const isRepeat = event.repeated ?? repeated
    // Never use the current (possibly reset-to-zero) row to correct this rating.
    const settlement = deriveShanbayProgress(id,event.baseline,saved!.hintShown?'again':rating,event.ratedAt)
    // A repeated success only closes the group. Forgetting must still reset, and an explicit
    // correction must restore the snapshot even if this word was already retried in the group.
    const repeatClosure = isRepeat && !correcting && !saved!.hintShown && rating!=='again'
    const entry = repeatClosure ? previous || existing?.settlement || settlement : settlement
    const firstRound = repeatClosure && existing ? existing : { baseline:event.baseline, settlement:entry, rating, ratedAt:event.ratedAt }
    const scored: ShanbayStudySession = { ...saved!, revealed:true, rating,
      previousNonAgainRating:rating==='again' ? saved!.rating && saved!.rating!=='again' ? saved!.rating : saved!.previousNonAgainRating : rating, ratingEvent:event, hintShown:saved!.hintShown || false,
      firstRounds:{...saved!.firstRounds,[id]:firstRound}, wordKinds:{...saved!.wordKinds,[id]:saved!.wordKinds?.[id] || (firstRound.baseline===null?'new':'review')},
      strategyVersion:2, revision:context.revision+1, attempts:saved!.attempts+(correcting?0:1) }
    const next=applyShanbayThreePassRating(scored,rating,correcting)
    await tx.store.put(entry, key)
    await tx.store.put(structuredClone(next), `shanbay:${session.bookId}:session`)
    await tx.done
    return { entry, session: next }
  } catch (error) {
    abort(); await tx.done.catch(() => {}); throw error
  } finally { signal?.removeEventListener('abort', abort) }
}

/** Presentation writes merge into the current revision, never overwrite a later grade. */
export async function saveShanbayPresentation(bookId: string, context: StudyActionContext, presentation: NonNullable<ShanbayStudySession['presentation']>) {
  const db = await getDB(), tx = db.transaction('settings', 'readwrite')
  try {
    const key = `shanbay:${bookId}:session`, saved = await tx.store.get(key) as ShanbayStudySession | undefined
    if (matchesStudyContext(saved, context)) await tx.store.put({ ...saved!, presentation }, key)
    await tx.done
  } catch (error) { try { tx.abort() } catch {} await tx.done.catch(() => {}); throw error }
}

export async function clearAllVocabulary() {
  const db = await getDB(), tx = db.transaction(['vocabulary', 'settings'], 'readwrite')
  const words = await tx.objectStore('vocabulary').getAllKeys(), deletedAt = Date.now()
  await Promise.all([...words.map(word => tx.objectStore('settings').put(deletedAt, `${TOMBSTONE_PREFIX}vocabulary:${word}`)), tx.objectStore('vocabulary').clear(), tx.done])
  notifyVocabularyChanged()
}

export async function removeWordFromNotebook(word: string) {
  const db = await getDB(), tx = db.transaction(['vocabulary', 'settings'], 'readwrite')
  await Promise.all([tx.objectStore('vocabulary').delete(word), tx.objectStore('settings').put(Date.now(), `${TOMBSTONE_PREFIX}vocabulary:${word}`), tx.done])
  notifyVocabularyChanged()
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
