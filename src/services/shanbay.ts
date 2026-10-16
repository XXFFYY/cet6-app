import type { ShanbayBook, ShanbayProgress, ShanbayStudySession, ShanbayWord, ShanbayWordStatus, ShanbayRating, ShanbayDailyState, ShanbayStudyRatio, ShanbayThreePassState } from '../types/shanbay'
import { splitReviewContext, type ContextPart } from './reviewContext'
import { localStudyDate, nextStudyReviewAt, startOfLocalStudyDay, isStudyReviewDue } from './studyCalendar'
export { localStudyDate } from './studyCalendar'

export const SHANBAY_BOOK_ID = 'dxyqi'
export function loadShanbayBook(bookId = SHANBAY_BOOK_ID): Promise<ShanbayBook> {
  return import('./vocabularyBooks').then(service => service.loadVocabularyBook(bookId))
}

export function validShanbayProgress(id: string, entry: ShanbayProgress | undefined): entry is ShanbayProgress {
  return !!entry && entry.vocabularyId === id && ['learning','mastered'].includes(entry.status)
    && Number.isInteger(entry.reviewCount) && entry.reviewCount > 0 && Number.isFinite(entry.lastStudiedAt)
    && entry.lastStudiedAt > 0 && Number.isFinite(entry.nextReviewAt) && Number.isFinite(entry.proficiency) && entry.proficiency >= 0
    && ['good','hard','again'].includes(entry.lastRating)
}
export function shanbayStatus(word: ShanbayWord, progress: Record<string, ShanbayProgress>): ShanbayWordStatus {
  const entry = progress[word.vocabulary_id]
  return validShanbayProgress(word.vocabulary_id, entry) ? normalizeShanbayProgress(entry).status : 'unlearned'
}

export function shanbayFrequency(word: ShanbayWord): number | null {
  const values = word.examples.filter(example => example.type === 'exam' && Number.isFinite(example.sense_frequency)).map(example => example.sense_frequency!)
  return values.length ? Math.max(...values) : null
}

export const DAILY_REVIEW_LIMIT = 120
export const DAILY_NEW_LIMIT = 40
export const SHANBAY_INTERVAL_DAYS = [1, 2, 4, 7, 15] as const
export const SHANBAY_DEFAULT_BATCH = 20
export type { ShanbayStudyRatio, ShanbayThreePassState } from '../types/shanbay'
export const DEFAULT_STUDY_RATIO: ShanbayStudyRatio = '1:3'
export const STUDY_RATIO_KEY = 'cet6-shanbay-study-ratio'
export function validStudyRatio(value: unknown): value is ShanbayStudyRatio {
  return value === '1:2' || value === '1:3' || value === '1:4'
}
export function getRatioParts(ratio: ShanbayStudyRatio) {
  const reviewShare = ratio === '1:2' ? 2 : ratio === '1:4' ? 4 : 3
  return { newShare: 1, reviewShare, totalParts: reviewShare + 1 }
}
export function getRatioMultiplier(ratio: ShanbayStudyRatio): number {
  return ratio === '1:2' ? 2 : ratio === '1:4' ? 4 : 3
}
export function calculateBatchSplit(newWordBase: number, ratio: ShanbayStudyRatio = DEFAULT_STUDY_RATIO) {
  const review = Math.round(newWordBase * getRatioMultiplier(ratio))
  const newWords = Math.max(1, newWordBase)
  return { review, newWords, total: review + newWords }
}
const DAY_MS = 86400_000

/** Imported account history becomes real local progress; unlearned words stay absent. */
export function seedShanbayInitialProgress(book: ShanbayBook, now = Date.now()): Record<string, ShanbayProgress> {
  const progress: Record<string, ShanbayProgress> = {}
  for (const word of book.words) {
    if (word.category !== 'simple' && word.category !== 'learning') continue
    const mastered = word.category === 'simple'
    progress[word.vocabulary_id] = {
      vocabularyId: word.vocabulary_id,
      status: mastered ? 'mastered' : 'learning',
      proficiency: mastered ? 4 : 1,
      reviewCount: mastered ? 4 : 1,
      lastRating: mastered ? 'good' : 'hard',
      lastStudiedAt: mastered ? now : now - DAY_MS,
      nextReviewAt: mastered ? nextStudyReviewAt(now, 15) : startOfLocalStudyDay(now),
      scheduleVersion: 2,
      ...(mastered ? { lastPromotedDate: localStudyDate(now) } : {})
    }
  }
  return progress
}
export function normalizeShanbayDaily(value: Partial<ShanbayDailyState> | null | undefined, now = Date.now()): ShanbayDailyState {
  const date = localStudyDate(now)
  const ids = (list: unknown, limit: number) => Array.isArray(list) ? [...new Set(list.filter((id): id is string => typeof id === 'string'))].slice(0,limit) : []
  if (value?.date !== date) return { date, reviewedIds:[], newLearnedIds:[], extraCompletedIds:[] }
  const newLearnedIds = ids(value.newLearnedIds, DAILY_NEW_LIMIT)
  return { date, newLearnedIds, reviewedIds:ids(value.reviewedIds,DAILY_REVIEW_LIMIT).filter(id=>!newLearnedIds.includes(id)), extraCompletedIds:ids(value.extraCompletedIds,20_000) }
}
export function normalizeShanbayProgress(entry: ShanbayProgress): ShanbayProgress {
  const proficiency = Math.min(4,Math.max(0,Math.floor(entry.proficiency)))
  const { relearningStep: rawStep, ...rest } = entry
  const relearningStep = Number.isFinite(rawStep) ? Math.min(5,Math.max(0,Math.floor(rawStep!))) : undefined
  const recovered = relearningStep === undefined || relearningStep >= 5
  return { ...rest, proficiency, status:entry.scheduleVersion===2 ? (entry.status==='mastered'&&proficiency>=4&&recovered?'mastered':'learning') : proficiency>=4&&recovered?'mastered':'learning', scheduleVersion:2,
    ...(relearningStep===undefined?{}:{relearningStep}),
    lastPromotedDate:entry.lastPromotedDate || (entry.lastRating==='good' && relearningStep===undefined?localStudyDate(entry.lastStudiedAt):undefined) }
}

/** Grades and corrections both derive from the immutable pre-rating snapshot. */
export function settleShanbayProgress(id: string, previous: ShanbayProgress | null, rating: ShanbayRating, now: number): ShanbayProgress {
  const baseline = previous ? normalizeShanbayProgress(previous) : null
  const level = baseline?.proficiency || 0, date = localStudyDate(now)
  const recovering = baseline?.relearningStep !== undefined
  // An early drill cannot skip any of the five due intervals after forgetting.
  const promoted = rating==='good' && baseline?.lastPromotedDate!==date && (!recovering || isStudyReviewDue(baseline!.nextReviewAt, now))
  const proficiency = rating==='good' ? Math.min(4,level+(promoted?1:0)) : rating==='hard' ? Math.max(1,level) : 0
  const relearningStep = rating==='again' ? 0 : recovering ? Math.min(5,baseline!.relearningStep!+(promoted?1:0)) : undefined
  // Reset -> wait 1 day -> 2 -> 4 -> 7 -> 15; only the fifth due success restores mastery.
  const interval = rating!=='good' ? 1 : relearningStep!==undefined ? SHANBAY_INTERVAL_DAYS[Math.min(4,relearningStep)]!
    : level>=4 ? SHANBAY_INTERVAL_DAYS[4] : SHANBAY_INTERVAL_DAYS[Math.max(0,proficiency-1)]!
  let nextReviewAt = rating==='good' && !promoted && baseline ? baseline.nextReviewAt : nextStudyReviewAt(now, interval)
  // An uncertain early drill must not shorten the outstanding 2/4/7/15-day recovery interval.
  if(rating==='hard' && recovering && baseline!.relearningStep!<5)nextReviewAt=Math.max(nextReviewAt,baseline!.nextReviewAt)
  const mastered = rating==='good' && proficiency>=4 && (relearningStep===undefined || relearningStep>=5)
  return { vocabularyId:id, proficiency, status:mastered?'mastered':'learning',
    reviewCount:(baseline?.reviewCount||0)+1, lastRating:rating, lastStudiedAt:now, nextReviewAt,
    lastPromotedDate:promoted || (rating==='hard'&&proficiency>level) ? date : baseline?.lastPromotedDate,
    ...(relearningStep===undefined?{}:{relearningStep}), scheduleVersion:2 }
}

export function shanbayDailyPlan(book: ShanbayBook, progress: Record<string,ShanbayProgress>, value?: ShanbayDailyState, now=Date.now()) {
  const daily=normalizeShanbayDaily(value,now), completed=new Set([...daily.reviewedIds,...daily.newLearnedIds])
  const frequency=(a:ShanbayWord,b:ShanbayWord)=>(shanbayFrequency(b)||0)-(shanbayFrequency(a)||0)||a.vocabulary_id.localeCompare(b.vocabulary_id)
  const due=book.words.filter(word=>validShanbayProgress(word.vocabulary_id,progress[word.vocabulary_id]) && isStudyReviewDue(progress[word.vocabulary_id]!.nextReviewAt, now) && !completed.has(word.vocabulary_id))
    .sort((a,b)=>progress[a.vocabulary_id]!.nextReviewAt-progress[b.vocabulary_id]!.nextReviewAt||frequency(a,b))
  const unlearned=book.words.filter(word=>shanbayStatus(word,progress)==='unlearned'&&!completed.has(word.vocabulary_id)).sort(frequency)
  const reviewRemaining=Math.max(0,DAILY_REVIEW_LIMIT-daily.reviewedIds.length),newRemaining=Math.max(0,DAILY_NEW_LIMIT-daily.newLearnedIds.length)
  const candidates=[...due.slice(0,reviewRemaining),...unlearned.slice(0,newRemaining)]
  return {daily,dueCount:due.length,reviewRemaining,newRemaining,candidates,extra:!candidates.length}
}

/** Review and new-word quotas are independent; a shortage never expands the other pool. */
function selectBatchWords(book: ShanbayBook, progress: Record<string, ShanbayProgress>, targets: { review: number; newWords: number }, daily: ShanbayDailyState | undefined, now: number, preferredIds: string[] = [], reserved = { review: 0, newWords: 0 }): ShanbayWord[] {
  const plan = shanbayDailyPlan(book, progress, daily, now)
  const kind = (word: ShanbayWord) => validShanbayProgress(word.vocabulary_id, progress[word.vocabulary_id]) ? 'review' : 'new'
  const preferred = new Map(preferredIds.map((id, index) => [id, index]))
  const priority = (a: ShanbayWord, b: ShanbayWord) => (preferred.get(a.vocabulary_id) ?? Infinity) - (preferred.get(b.vocabulary_id) ?? Infinity) || 0
  const scheduledReviews = plan.candidates.filter(word => kind(word) === 'review').sort(priority).slice(0, Math.max(0, plan.reviewRemaining - reserved.review))
  const scheduledNew = plan.candidates.filter(word => kind(word) === 'new').sort(priority).slice(0, Math.max(0, plan.newRemaining - reserved.newWords))
  const review: ShanbayWord[] = [], newWords: ShanbayWord[] = [], included = new Set<string>()
  const count = targets.review + targets.newWords
  const take = (pool: ShanbayWord[], limit: number) => {
    let taken = 0
    for (const word of pool) {
      if (taken >= limit || included.size >= count) break
      if (included.has(word.vocabulary_id)) continue
      included.add(word.vocabulary_id); (kind(word) === 'review' ? review : newWords).push(word); taken++
    }
  }
  take(scheduledReviews, targets.review); take(scheduledNew, targets.newWords)
  if (included.size < count) {
    const frequency = (a: ShanbayWord, b: ShanbayWord) => (shanbayFrequency(b) || 0) - (shanbayFrequency(a) || 0) || a.vocabulary_id.localeCompare(b.vocabulary_id)
    const completedToday=new Set([...plan.daily.reviewedIds,...plan.daily.newLearnedIds])
    // Automatic daily batches must not refill their review barrier with yesterday's newly
    // completed, not-yet-due words. Early consolidation remains available in explicit extra mode.
    const extraReviews = book.words.filter(word => kind(word) === 'review' && (plan.extra || (isStudyReviewDue(progress[word.vocabulary_id]!.nextReviewAt, now)&&!completedToday.has(word.vocabulary_id))))
      .sort((a, b) => priority(a, b) || Number(shanbayStatus(a, progress) === 'mastered') - Number(shanbayStatus(b, progress) === 'mastered') || frequency(a, b))
    const extraNew = book.words.filter(word => kind(word) === 'new').sort((a, b) => priority(a, b) || frequency(a, b))
    take(extraReviews, Math.max(0, targets.review - review.length)); take(extraNew, Math.max(0, targets.newWords - newWords.length))
  }
  return [...review, ...newWords]
}

export function createShanbaySession(book: ShanbayBook, progress: Record<string, ShanbayProgress>, count = SHANBAY_DEFAULT_BATCH, wordId?: string, daily?: ShanbayDailyState, now = Date.now(), ratio: ShanbayStudyRatio = DEFAULT_STUDY_RATIO): ShanbayStudySession {
  const plan = shanbayDailyPlan(book, progress, daily, now)
  const size = [10, 15, 20, 30, 40].includes(count) ? count : SHANBAY_DEFAULT_BATCH
  const ids = wordId ? [wordId] : selectBatchWords(book, progress, calculateBatchSplit(size, ratio), daily, now).map(word => word.vocabulary_id)
  return { id: `shanbay_${now}_${Math.random().toString(36).slice(2)}`, date:localStudyDate(now), bookId: book.book_id, wordIds: ids, queueIds: [...ids], completedIds: [], repeatedIds: [], revealed: !!wordId, rating: wordId ? 'good' : null, attempts: 0, revision: 0, checkpointBatchIndex: 1, checkpointReview:false,
    recallVersion:2,threePassTracker:{},studyStage:ids.some(id=>validShanbayProgress(id,progress[id]))?'review':'new',introducedIds:[],firstPassComplete:false,checkpointAdvanceCount:0,
    strategyVersion: 2, studyRatio: ratio, newWordBase: size, batchSemantics: 'new-base-v1', planMode: wordId ? 'preview' : plan.extra ? 'extra' : 'daily', hintShown: false, firstRounds: {},
    wordKinds: Object.fromEntries(ids.map(id => [id, validShanbayProgress(id, progress[id]) ? 'review' : 'new'])) }
}

export function shanbaySessionWordKind(session: ShanbayStudySession, id: string, progress: Record<string, ShanbayProgress>): 'review' | 'new' {
  if (session.wordKinds?.[id]) return session.wordKinds[id]
  const firstRound = session.firstRounds?.[id]
  return firstRound ? (firstRound.baseline ? 'review' : 'new') : validShanbayProgress(id, progress[id]) ? 'review' : 'new'
}

/** Legacy IDs embed the creation timestamp; unknown legacy IDs inherit the saved daily date. */
export function shanbaySessionDate(session: ShanbayStudySession, fallback = localStudyDate()): string {
  if (session.date && /^\d{4}-\d{2}-\d{2}$/.test(session.date)) return session.date
  const timestamp = /^shanbay_(\d+)_/.exec(session.id)?.[1]
  const value = timestamp ? Number(timestamp) : NaN
  return Number.isFinite(value) && value > 0 && Number.isFinite(new Date(value).getTime()) ? localStudyDate(value) : fallback
}
export function expiredShanbaySession(session: ShanbayStudySession | null | undefined, now=Date.now(), fallback=localStudyDate(now)): boolean {
  return !!session && shanbaySessionDate(session,fallback)!==localStudyDate(now)
}
function sessionIds(session:ShanbayStudySession) {
  return session.wordIds || [...new Set([...session.queueIds,...session.completedIds])]
}
function stagedQueue(session:ShanbayStudySession,queue:string[]) {
  const kind=(id:string)=>shanbaySessionWordKind(session,id,{})
  const reviews=queue.filter(id=>kind(id)==='review'),fresh=queue.filter(id=>kind(id)==='new')
  return {reviews,fresh,queue:[...reviews,...fresh],stage:reviews.length?'review' as const:'new' as const}
}
const currentBatch=(session:ShanbayStudySession)=>Math.max(1,session.checkpointBatchIndex||1)
function batchAdvanceCount(session:ShanbayStudySession):number {
  const count=session.checkpointAdvanceCount??session.checkpointBatchIds?.length??0
  return Number.isFinite(count)?Math.max(0,Math.floor(count)):0
}
/** Session ID contains a random seed. A stable draw keeps optimistic/atomic projections identical. */
function recallGap(session:ShanbayStudySession,id:string,count:number):number {
  let hash=2166136261
  for(const char of `${session.id}:${session.ratingEvent?.id || session.revision || 0}:${id}:${count}`)hash=Math.imul(hash^char.charCodeAt(0),16777619)
  return 2+((hash>>>16)&1)
}
function orderRecallQueue(session:ShanbayStudySession,queue:string[],batch=currentBatch(session),preserveRevealed=false):string[] {
  const parts=stagedQueue(session,[...new Set(queue)].filter(id=>!session.completedIds.includes(id)))
  const order=(ids:string[])=>ids.map((id,index)=>({id,index,state:session.threePassTracker?.[id]})).sort((a,b)=>{
    const rank=(state:ShanbayThreePassState|undefined)=>state?(state.targetBatch<=batch?0:2):1
    return rank(a.state)-rank(b.state)||(rank(a.state)===2?a.state!.targetBatch-b.state!.targetBatch:0)||a.index-b.index
  }).map(item=>item.id)
  const result=[...order(parts.reviews),...order(parts.fresh)],active=session.queueIds[0]
  if(preserveRevealed && session.revealed && !session.checkpointReview && active && result.includes(active) && shanbaySessionWordKind(session,active,{})===shanbaySessionWordKind(session,result[0]!,{}))return [active,...result.filter(id=>id!==active)]
  return result
}
function waitingForRound(session:ShanbayStudySession,queue:string[],batch=currentBatch(session)):boolean {
  const next=queue[0];return !!next && (session.threePassTracker?.[next]?.targetBatch||0)>batch
}
export function isShanbaySessionComplete(session:ShanbayStudySession|null|undefined):boolean {
  if(!session || !session.wordIds.length || session.queueIds.length)return false
  const completed=new Set(session.completedIds)
  return new Set(session.wordIds).size===session.wordIds.length && completed.size===session.wordIds.length && session.wordIds.every(id=>completed.has(id)&&(!session.threePassTracker?.[id]||session.threePassTracker[id]!.passCount===3))
}
export function isTailShanbayRecall(session:ShanbayStudySession,queue=session.queueIds):boolean {
  const parts=stagedQueue(session,queue.filter(id=>!session.completedIds.includes(id)))
  const active=parts.reviews.length?parts.reviews:parts.fresh
  return active.length>0 && (active.length<10 || (!!session.firstPassComplete && active.every(id=>!!session.threePassTracker?.[id] || session.repeatedIds.includes(id))))
}
/** Tail cards keep a fair FIFO; booked rounds remain separate from the ten-advance gate. */
function rotateTailRecall(session:ShanbayStudySession,queue:string[],lastId?:string) {
  const parts=stagedQueue(session,[...new Set(queue)].filter(id=>!session.completedIds.includes(id))),pool=parts.reviews.length?parts.reviews:parts.fresh
  const next=pool.find(id=>id!==lastId)||pool[0]
  const queueIds=next?[next,...parts.queue.filter(id=>id!==next)]:[]
  return {queueIds,batch:Math.max(currentBatch(session),next?session.threePassTracker?.[next]?.targetBatch||0:0)}
}
/** Grade-time projection, reversible against this card's snapshot; never count an undo twice. */
export function applyShanbayThreePassRating(session:ShanbayStudySession,rating:ShanbayRating,correcting=false):ShanbayStudySession {
  const id=session.queueIds[0];if(!id)return session
  const tracker={...session.threePassTracker},event=session.ratingEvent
  const baseline=correcting && event?.threePassBaseline!==undefined?event.threePassBaseline:tracker[id] || null
  if(session.hintShown)tracker[id]={passCount:rating==='again'?0:1,targetBatch:currentBatch(session)+1}
  else if(rating==='again' || (baseline && rating==='hard'))tracker[id]={passCount:0,targetBatch:currentBatch(session)+1}
  else if(baseline){const passCount=Math.min(3,baseline.passCount+1);tracker[id]={passCount,targetBatch:passCount===3?currentBatch(session):currentBatch(session)+recallGap(session,id,passCount)}}
  else delete tracker[id]
  return {...session,recallVersion:2,threePassTracker:tracker,...(event?{ratingEvent:{...event,threePassBaseline:baseline,threePassApplied:true as const}}:{})}
}
/** Migrate only unfinished legacy forgotten words; already completed history is not reopened. */
export function normalizeShanbaySession(session:ShanbayStudySession,progress:Record<string,ShanbayProgress>,fallbackDate=localStudyDate()):ShanbayStudySession {
  const ids=sessionIds(session),completed=new Set(session.completedIds),batch=currentBatch(session)
  const tracker:Record<string,ShanbayThreePassState>={}
  for(const id of ids){
    const state=session.threePassTracker?.[id]
    if(state)tracker[id]={passCount:Number.isInteger(state.passCount)&&state.passCount>=0&&state.passCount<=3?state.passCount:0,targetBatch:Number.isInteger(state.targetBatch)&&state.targetBatch>0&&state.targetBatch<=batch+3?state.targetBatch:batch+1}
    else if(session.recallVersion!==2 && !completed.has(id) && (session.firstRounds?.[id]?.rating==='again'||progress[id]?.lastRating==='again'||(session.queueIds[0]===id&&session.rating==='again')))
      tracker[id]={passCount:0,targetBatch:session.queueIds[0]===id?batch:batch+1}
  }
  const wordKinds=Object.fromEntries(ids.map(id=>[id,shanbaySessionWordKind(session,id,progress)])),next={...session,wordKinds,threePassTracker:tracker}
  const pending=[...new Set([...session.queueIds,...ids.filter(id=>!completed.has(id))])].filter(id=>ids.includes(id)&&!completed.has(id))
  const introducedIds=[...new Set(session.introducedIds || [...session.completedIds,...session.repeatedIds,...Object.keys(session.firstRounds||{})])].filter(id=>ids.includes(id))
  const firstPassComplete=session.firstPassComplete??ids.every(id=>introducedIds.includes(id)),tail=isTailShanbayRecall({...next,firstPassComplete},pending)
  const checkpointAdvanceCount=batchAdvanceCount(session)
  const rotated=tail&&!session.revealed&&!session.checkpointReview&&checkpointAdvanceCount<10?rotateTailRecall(next,pending):{queueIds:tail?stagedQueue(next,pending).queue:orderRecallQueue(next,pending,batch,true),batch}
  const queue=rotated.queueIds,ordered=stagedQueue(next,queue),changedCard=queue[0]!==session.queueIds[0]
  const normalized:ShanbayStudySession={...next,date:shanbaySessionDate(session,fallbackDate),recallVersion:2,queueIds:queue,studyStage:ordered.stage,introducedIds,
    ...(rotated.batch!==batch?{checkpointBatchIndex:rotated.batch}:{}),
    checkpointReview:!session.finishedAt && (!!session.checkpointReview || checkpointAdvanceCount>=10 || (!queue.length&&ids.length>0) || (!tail && !session.revealed && waitingForRound(next,queue))),
    firstPassComplete,checkpointAdvanceCount,
    ...(changedCard?{revealed:false,rating:null,ratingEvent:undefined,previousNonAgainRating:undefined,presentation:undefined,hintShown:false}:{})}
  if(JSON.stringify(normalized)===JSON.stringify(session))return session
  return {...normalized,revision:(session.revision||0)+1}
}
/** Space retries within their own stage. At an exhausted stage, use all remaining cards as spacing. */
function interleavePending(session:ShanbayStudySession,queue:string[],retryIds:string[],seed=0):string[] {
  const pending=[...new Set(retryIds)].filter(id=>!session.completedIds.includes(id))
  const parts=stagedQueue(session,queue.filter(id=>!pending.includes(id)))
  for(const kind of ['review','new'] as const){
    const pool=kind==='review'?parts.reviews:parts.fresh
    let cursor=0
    pending.filter(id=>shanbaySessionWordKind(session,id,{})===kind).forEach((id,index)=>{
      const position=Math.min(pool.length,cursor+5+(seed+index)%4)
      pool.splice(position,0,id);cursor=position+1
    })
  }
  return [...parts.reviews,...parts.fresh]
}

/** Only unseen words may be rebalanced; the active card and all learning history stay intact. */
export function resizeShanbaySession(book: ShanbayBook, progress: Record<string, ShanbayProgress>, session: ShanbayStudySession, count: number, daily?: ShanbayDailyState, now = Date.now(), ratio: ShanbayStudyRatio = DEFAULT_STUDY_RATIO): ShanbayStudySession {
  if (![10, 15, 20, 30, 40].includes(count)) throw new Error('每组新学词数应为 10、15、20、30 或 40。')
  if(!session.queueIds.length)return normalizeShanbaySession(session,progress,localStudyDate(now))
  const requested=calculateBatchSplit(count,ratio),existingReviews=session.wordIds.filter(id=>shanbaySessionWordKind(session,id,progress)==='review').length
  const withinQuotas=existingReviews<=requested.review && session.wordIds.length-existingReviews<=requested.newWords
  if(session.newWordBase===count && session.batchSemantics==='new-base-v1' && session.studyRatio===ratio && withinQuotas)return normalizeShanbaySession(session,progress,localStudyDate(now))
  const protectedIds = new Set([...Object.keys(session.threePassTracker||{}),session.queueIds[0]!, ...session.completedIds, ...session.repeatedIds, ...Object.keys(session.firstRounds || {}), ...(session.ratingEvent ? [session.ratingEvent.vocabularyId] : [])])
  const locked = session.wordIds.filter(id => protectedIds.has(id)), lockedSet = new Set(locked)
  const kind = (id: string) => shanbaySessionWordKind(session, id, progress)
  const lockedReviews = locked.filter(id => kind(id) === 'review').length
  const lockedNew=locked.length-lockedReviews
  const split = calculateBatchSplit(count, ratio)
  const slots=Math.max(0,split.total-locked.length)
  const targetReview=Math.min(slots,Math.max(0,split.review-lockedReviews)),targetNew=Math.min(Math.max(0,slots-targetReview),Math.max(0,split.newWords-lockedNew))
  const today = normalizeShanbayDaily(daily, now), completedToday = new Set([...today.reviewedIds, ...today.newLearnedIds])
  const pendingLocked = locked.filter(id => !session.completedIds.includes(id) && !completedToday.has(id))
  const reserved = { review: pendingLocked.filter(id => kind(id) === 'review').length, newWords: pendingLocked.filter(id => kind(id) === 'new').length }
  const preferred = session.queueIds.filter(id => !lockedSet.has(id))
  const selected = selectBatchWords({ ...book, words: book.words.filter(word => !lockedSet.has(word.vocabulary_id)) }, progress, { review: targetReview, newWords: targetNew }, daily, now, preferred, reserved).map(word => word.vocabulary_id)
  const kept = new Set([...locked, ...selected])
  const wordIds = [...session.wordIds.filter(id => kept.has(id)), ...selected.filter(id => !session.wordIds.includes(id))]
  const wordKinds: Record<string, 'review' | 'new'> = Object.fromEntries(wordIds.map(id => [id, lockedSet.has(id) ? kind(id) : validShanbayProgress(id, progress[id]) ? 'review' : 'new']))
  const current = session.queueIds[0]!, retries = new Set(session.repeatedIds)
  const lockedPending = session.queueIds.filter(id => id !== current && lockedSet.has(id) && !retries.has(id))
  const retryTail = session.queueIds.filter(id => id !== current && retries.has(id))
  const projected={...session,wordIds,wordKinds,firstPassComplete:wordIds.every(id=>session.introducedIds?.includes(id))}
  const queueIds = session.recallVersion===2 && isTailShanbayRecall(projected)?stagedQueue(projected,[current,...lockedPending,...selected,...retryTail]).queue:session.recallVersion===2?orderRecallQueue(projected,[current,...lockedPending,...selected,...retryTail],currentBatch(session),true):interleavePending(projected,[current,...lockedPending,...selected,...retryTail],retryTail)
  const ordered=stagedQueue(projected,queueIds)
  const changedCard=ordered.queue[0]!==current
  return { ...session, wordIds, queueIds:ordered.queue, wordKinds,studyStage:ordered.stage,
    checkpointReview:!session.finishedAt && (!!session.checkpointReview || batchAdvanceCount(session)>=10 || !ordered.queue.length || (!isTailShanbayRecall(projected,ordered.queue) && !session.revealed && waitingForRound(projected,ordered.queue))),firstPassComplete:wordIds.every(id=>session.introducedIds?.includes(id)),
    ...(changedCard?{revealed:false,rating:null,ratingEvent:undefined,presentation:undefined,hintShown:false}:{}),
    studyRatio: ratio, newWordBase: count, batchSemantics: 'new-base-v1', revision: (session.revision || 0) + 1 }
}

export function completeShanbayDaily(value:ShanbayDailyState|undefined,id:string,kind:'new'|'review',now=Date.now()):ShanbayDailyState {
  const daily=normalizeShanbayDaily(value,now)
  const already=daily.reviewedIds.includes(id)||daily.newLearnedIds.includes(id)
  const list=kind==='new'?daily.newLearnedIds:daily.reviewedIds,limit=kind==='new'?DAILY_NEW_LIMIT:DAILY_REVIEW_LIMIT
  if(!already&&list.length<limit)list.push(id)
  else if(!daily.extraCompletedIds.includes(id))daily.extraCompletedIds.push(id)
  return daily
}

export function advanceShanbaySession(session: ShanbayStudySession): ShanbayStudySession {
  if (!session.checkpointReview && batchAdvanceCount(session)>=10) return normalizeShanbaySession(session,{})
  if (session.checkpointReview || !session.revealed || !session.rating || !session.queueIds.length) return session
  const [id, ...rest] = session.queueIds,originalStage=shanbaySessionWordKind(session,id!,{})
  if(originalStage==='new'&&rest.some(value=>shanbaySessionWordKind(session,value,{})==='review'&&!session.completedIds.includes(value)))return normalizeShanbaySession(session,{})
  const graded=session.ratingEvent?.threePassApplied && !session.hintShown?session:applyShanbayThreePassRating(session,session.rating)
  const completedIds=[...session.completedIds],repeatedIds=[...session.repeatedIds],state=graded.threePassTracker?.[id!]
  const passed=!session.hintShown && session.rating==='good' && (!state || state.passCount===3)
  if(passed){if(!completedIds.includes(id!))completedIds.push(id!)}else if(!repeatedIds.includes(id!))repeatedIds.push(id!)
  const projected={...graded,completedIds,repeatedIds}
  const remaining=[...new Set([...rest,...sessionIds(session).filter(value=>!completedIds.includes(value))])].filter(value=>!completedIds.includes(value))
  // Uncertain-only words retain card spacing; forgotten words obey their booked round.
  const spaced=!passed&&!state?interleavePending(projected,remaining,[id!],(session.attempts||0)%4):remaining
  const checkpointBatchIds=[...new Set([...(session.checkpointBatchIds||[]),id!])]
  const introducedIds=[...new Set([...(session.introducedIds||[...session.completedIds,...session.repeatedIds]),id!])]
  const firstPassComplete=sessionIds(session).every(value=>introducedIds.includes(value)),checkpointAdvanceCount=batchAdvanceCount(session)+1
  const tail=isTailShanbayRecall({...projected,firstPassComplete},remaining)
  const rotated=tail?rotateTailRecall(projected,remaining,id):{queueIds:orderRecallQueue(projected,spaced),batch:currentBatch(session)}
  const queueIds=rotated.queueIds,ordered=stagedQueue(projected,queueIds)
  // Each advance consumes one pending recognition. A short stage keeps rotating until
  // all its required recognitions are done, or ten advances have filled this group.
  // First introductions and booked-round gaps must not cut that group short.
  const stageComplete=ordered.stage!==originalStage
  const shouldReview=checkpointAdvanceCount>=10 || !queueIds.length || stageComplete
    || (!tail && (waitingForRound(projected,queueIds,rotated.batch) || (!session.firstPassComplete&&firstPassComplete)))
  return {...projected,queueIds,checkpointBatchIds,introducedIds,firstPassComplete,checkpointAdvanceCount,studyStage:ordered.stage,recallVersion:2,
    ...(rotated.batch!==currentBatch(session)?{checkpointBatchIndex:rotated.batch}:{}),
    checkpointReview:shouldReview,revealed:false,rating:null,revision:(session.revision||0)+1,ratingEvent:undefined,previousNonAgainRating:undefined,presentation:undefined,hintShown:false}
}

/** The optimistic view and the atomic commit use the same queue/checklist projection. */
export function prepareShanbayAdvance(previous: ShanbayStudySession, value: ShanbayDailyState | undefined, now = Date.now()) {
  const session = advanceShanbaySession(previous), id = previous.queueIds[0]
  let daily = normalizeShanbayDaily(value, now)
  if (session !== previous && id && previous.rating === 'good' && session.completedIds.includes(id) && !previous.completedIds.includes(id)) {
    session.completedAtById = { ...previous.completedAtById, [id]: now }
    const round = previous.firstRounds?.[id], legacy = previous.ratingEvent
    const kind = previous.wordKinds?.[id] || (round ? round.baseline === null ? 'new' : 'review' : legacy?.baseline === null ? 'new' : 'review')
    daily = completeShanbayDaily(daily, id, kind, now)
  }
  return { session, daily }
}

export function continueShanbayBatch(session: ShanbayStudySession): ShanbayStudySession {
  if (!session.checkpointReview) return session
  const normalized=normalizeShanbaySession(session,{})
  let batch=currentBatch(normalized)+1
  let queueIds=orderRecallQueue(normalized,normalized.queueIds,batch)
  // Empty intervening rounds have no cards to study: extend directly to the next booked round.
  if(waitingForRound(normalized,queueIds,batch)){batch=normalized.threePassTracker![queueIds[0]!]!.targetBatch;queueIds=orderRecallQueue(normalized,queueIds,batch)}
  return {...normalized,queueIds,studyStage:stagedQueue(normalized,queueIds).stage,checkpointBatchIds:[],checkpointAdvanceCount:0,checkpointBatchIndex:batch,
    checkpointReview:false,revealed:false,rating:null,revision:(session.revision||0)+1}
}

export function reviewWeakShanbayWords(session: ShanbayStudySession): ShanbayStudySession {
  // Legacy callers share the single interleaving action; summaries never rate or front-load words.
  return continueShanbayBatch(session)
}
export const continueNextBatch = continueShanbayBatch
export const reviewWeakWords = reviewWeakShanbayWords

export function plainShanbayExample(text: string): string { return text.replace(/<\/?vocab>/gi, '') }

export function shanbayExampleParts(text: string, word: string): ContextPart[] {
  const parts: ContextPart[] = []
  let offset = 0
  for (const match of text.matchAll(/<vocab>([\s\S]*?)<\/vocab>/gi)) {
    if (match.index! > offset) parts.push({ text: text.slice(offset, match.index), isTarget: false })
    parts.push({ text: match[1]!, isTarget: true })
    offset = match.index! + match[0].length
  }
  if (!parts.length) return splitReviewContext(text, word)
  if (offset < text.length) parts.push({ text: text.slice(offset), isTarget: false })
  return parts
}
