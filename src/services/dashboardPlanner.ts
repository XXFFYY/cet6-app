import manifest from '../assets/library_manifest.json'
import papers from '../assets/all_papers_bundle.json'
import listening from '../assets/all_listening_bundle.json'
import sections from '../assets/all_sections_ab_bundle.json'
import { canonicalPaperId, questionMetadata } from './questionMetadata'
import { createShanbaySession, localStudyDate, SHANBAY_BOOK_ID, expiredShanbaySession, isShanbaySessionComplete } from './shanbay'
import { isWordDue } from './ebbinghaus'
import { isStudyReviewDue } from './studyCalendar'
import type { ListeningPaper, SectionABBundleItem, UserAnswerRecord } from '../types/paper'
import type { DashboardDailyPlan, DashboardResume, DashboardSources, DashboardTask, TimeBudget } from '../types/dashboard'
import type { ReadingTaskAnchor, ListeningTaskAnchor } from '../stores/paperStore'

type ReadingBundle = Record<string, { passages: { questions: { number: number }[] }[] }>
export const readingUnits = manifest.flatMap(p => ((papers as ReadingBundle)[p.paper_id]?.passages || []).flatMap((unit, unitIndex) => unit.questions.length ? [{ paperId: p.paper_id, title: p.title, unitIndex, numbers: unit.questions.map(q => q.number) }] : []))
export const listeningUnits = manifest.filter(p => p.has_audio).flatMap(p => {
  const paper = (listening as unknown as Record<string, ListeningPaper>)[p.paper_id]
  if (!paper?.audio_url) return []
  return paper.sections.flatMap((section, sectionIndex) => section.units.flatMap((unit, unitIndex) => unit.questions.length ? [{ paperId: p.paper_id, title: p.title, sectionIndex, unitIndex, numbers: unit.questions.map(q => q.number) }] : []))
})
const answerIndexes = new WeakMap<DashboardSources, Map<string, Map<number, UserAnswerRecord>>>()
export function savedAnswers(sources: DashboardSources, paperId: string, mode: 'sectionA' | 'sectionB' | 'sectionC' | 'listening') {
  let indexes=answerIndexes.get(sources)
  if(!indexes){indexes=new Map();answerIndexes.set(sources,indexes)}
  const key=`${paperId}:${mode}`
  if(indexes.has(key))return indexes.get(key)!
  const result = new Map<number, UserAnswerRecord>()
  for (const attempt of sources.attempts) {
    if (canonicalPaperId(attempt.paper_id) !== paperId) continue
    for (const answer of Object.values(attempt.answers)) {
      if (!answer.selected_option_id || !Number.isFinite(answer.timestamp)) continue
      const meta = questionMetadata(paperId, answer.question_id)
      const category = meta?.mode === 'listening' ? 'listening' : meta?.sectionMode
      if (category !== mode || meta?.questionNumber === undefined) continue
      if ((result.get(meta.questionNumber)?.timestamp || 0) <= answer.timestamp) result.set(meta.questionNumber, answer)
    }
  }
  indexes.set(key,result)
  return result
}
function task(kind: DashboardTask['kind'], sourceKey: string, data: Partial<DashboardTask>, now: number): DashboardTask {
  return { id: `${localStudyDate(now)}:${kind}:${sourceKey}`, kind, sourceKey, title: '', detail: '', minutes: 10, target: 1, status: 'pending', createdAt: now, completionRuleVersion: 1, ...data }
}
export function readingTask(unit: typeof readingUnits[number], now: number) {
  return task('reading', `${unit.paperId}:sectionC:${unit.unitIndex}`, { paperId: unit.paperId, unitIndex: unit.unitIndex, sectionMode: 'sectionC', questionNumbers: unit.numbers, title: `仔细阅读 · 第 ${unit.unitIndex + 1} 篇`, detail: `${unit.title} · ${unit.numbers.length} 题`, minutes: 15, target: unit.numbers.length }, now)
}
export function vocabularyTask(sources: DashboardSources, now = Date.now()) {
    const due = sources.notebook.filter(w => isWordDue(w, now)).sort((a,b) => (a.next_review_at || 0) - (b.next_review_at || 0)).slice(0,10)
    if (due.length) return task('vocabulary', `notebook:daily:${localStudyDate(now)}`, { track: 'notebook', wordIds: due.map(w => w.word), title: `复习到期生词 · ${due.length} 词`, detail: '在熟悉的真题语境里，再回忆一次。', minutes: 6, target: due.length }, now)
    if (!sources.book?.words.length) return undefined
    const group = createShanbaySession(sources.book, sources.progress, 10, undefined, sources.daily, now)
    const ids = group.wordIds.slice(0,10)
    if (!ids.length) return undefined
    const dueCount = ids.filter(id => sources.progress[id]?.nextReviewAt && isStudyReviewDue(sources.progress[id]!.nextReviewAt, now)).length
    return task('vocabulary', `core:${sources.book.book_id}:daily:${localStudyDate(now)}`, { track: 'core', bookId:sources.book.book_id, wordIds: ids, title: dueCount === ids.length ? `复习到期核心词 · ${ids.length} 词` : `高频核心词 · ${ids.length} 词`, detail: dueCount ? `含 ${dueCount} 个到期词 · 完成回忆与自评` : '从当前词书开始，完成一组主动回忆。', minutes: 6, target: ids.length }, now)
  }
export function generateDailyPlan(budget: TimeBudget, sources: DashboardSources, revision = 0, now = Date.now()): DashboardDailyPlan {
  const rotate = <T>(items: T[]) => items.length ? items[revision % items.length]! : undefined
  const unfinished = readingUnits.filter(u => !u.numbers.every(n => savedAnswers(sources, u.paperId, 'sectionC').has(n)))
  const reading = rotate(unfinished.length ? unfinished : readingUnits)
  const audio = listeningUnits.filter(u => !u.numbers.every(n => savedAnswers(sources, u.paperId, 'listening').has(n)))
  const listen = rotate(audio.length ? audio : listeningUnits)
  const wrong = sources.wrongQuestions.filter(w => !w.reviewed && w.options?.length && w.correctOptionId && (w.mode !== 'listening' || listeningUnits.some(u => u.paperId === w.paperId)))
  const tasks: DashboardTask[] = []
  const retest = () => {
    const selected = wrong.slice(0,3)
    return selected.length ? task('retest', selected.map(w=>w.id).join(','), { wrongIds: selected.map(w=>w.id), title: `错题复测 · ${selected.length} 题`, detail: '重做一次，答错也算完成练习。', target: selected.length, minutes: 5 }, now) : undefined
  }
  const add = (item?: DashboardTask) => { if (item && !tasks.some(t=>t.sourceKey===item.sourceKey || (item.kind==='vocabulary' && t.kind==='vocabulary'))) tasks.push(item) }
  if (budget === '10min') {
    add(revision % 2 ? retest() || (reading ? {...readingTask(reading,now),minutes:10} : undefined) : vocabularyTask(sources,now))
    if (!tasks.length) add(retest() || vocabularyTask(sources,now))
    if (!tasks.length && reading) add({...readingTask(reading, now),minutes:10})
  } else if (budget === '25min') {
    add(vocabularyTask(sources,now)); if (reading) add(readingTask(reading, now))
    if (tasks.length < 2) add(retest())
  } else {
    if (reading) add(readingTask(reading, now))
    if (listen) add(task('listening', `${listen.paperId}:${listen.sectionIndex}:${listen.unitIndex}`, { paperId: listen.paperId, sectionIndex: listen.sectionIndex, unitIndex: listen.unitIndex, questionNumbers: listen.numbers, title: `听力训练 · 第 ${listen.unitIndex + 1} 单元`, detail: `${listen.title} · ${listen.numbers.length} 题 · 按需复听`, target: listen.numbers.length, minutes: 18 }, now))
    add(retest() || vocabularyTask(sources,now))
    if (tasks.length < 3) {
      const extra = unfinished.find(u => !tasks.some(t=>t.sourceKey===`${u.paperId}:sectionC:${u.unitIndex}`))
      if (extra) add(readingTask(extra, now))
    }
  }
  return { version: 1, date: localStudyDate(now), budget, revision, tasks: tasks.slice(0,3), createdAt: now, updatedAt: now }
}
export function extractResumeCandidates(sources: DashboardSources, readingAnchors: ReadingTaskAnchor[], listeningAnchors: ListeningTaskAnchor[], now = Date.now(), allowPendingBook = false): DashboardResume[] {
  const candidates: DashboardResume[] = []
  // Answer timestamps also recover a breakpoint when older sessions have no saved anchor.
  const readings = new Map<string, ReadingTaskAnchor>()
  const audios = new Map<string, ListeningTaskAnchor>()
  const readingKey = (a: ReadingTaskAnchor) => `${a.paperId}:${a.sectionMode}:${a.unitIndex}`
  const audioKey = (a: ListeningTaskAnchor) => `${a.paperId}:${a.sectionIndex}:${a.unitIndex}`
  for (const a of readingAnchors) if (Number.isFinite(a.updatedAt) && (!readings.has(readingKey(a)) || readings.get(readingKey(a))!.updatedAt < a.updatedAt)) readings.set(readingKey(a), a)
  for (const a of listeningAnchors) if (Number.isFinite(a.updatedAt) && (!audios.has(audioKey(a)) || audios.get(audioKey(a))!.updatedAt < a.updatedAt)) audios.set(audioKey(a), a)
  for (const attempt of sources.attempts) for (const answer of Object.values(attempt.answers)) {
    if (!answer.selected_option_id || !Number.isFinite(answer.timestamp)) continue
    const paperId = canonicalPaperId(attempt.paper_id), meta = questionMetadata(paperId, answer.question_id)
    if (!meta || meta.questionNumber === undefined) continue
    if (meta.mode === 'listening') {
      const unit = listeningUnits.find(u => u.paperId === paperId && u.numbers.includes(meta.questionNumber!))
      if (!unit) continue
      const key = `${paperId}:${unit.sectionIndex}:${unit.unitIndex}`
      if ((audios.get(key)?.updatedAt || 0) >= answer.timestamp) continue
      const question = (listening as unknown as Record<string, ListeningPaper>)[paperId]?.sections[unit.sectionIndex]?.units[unit.unitIndex]?.questions.find(q => q.number === meta.questionNumber)
      audios.set(key, {paperId,sectionIndex:unit.sectionIndex,unitIndex:unit.unitIndex,timeMs:question?.audio_start_ms || 0,questionNumber:meta.questionNumber,sentenceId:null,updatedAt:answer.timestamp})
    } else if (meta.sectionMode) {
      const unitIndex = meta.sectionMode === 'sectionC' ? readingUnits.find(u => u.paperId === paperId && u.numbers.includes(meta.questionNumber!))?.unitIndex : 0
      if (unitIndex === undefined) continue
      const key = `${paperId}:${meta.sectionMode}:${unitIndex}`
      if ((readings.get(key)?.updatedAt || 0) >= answer.timestamp) continue
      readings.set(key, {paperId,sectionMode:meta.sectionMode,unitIndex,questionNumber:meta.questionNumber,sentenceId:null,paragraphLetter:null,answered:0,correct:0,total:0,updatedAt:answer.timestamp})
    }
  }
  for (const a of readings.values()) {
    if (!Number.isFinite(a.updatedAt) || !Number.isInteger(a.unitIndex)) continue
    let item: DashboardTask | undefined
    if (a.sectionMode === 'sectionC') {
      const unit = readingUnits.find(u=>u.paperId===a.paperId && u.unitIndex===a.unitIndex)
      if (unit) item = readingTask(unit, now)
    } else {
      const ab = (sections as Record<string, SectionABBundleItem>)[a.paperId]
      const numbers = a.sectionMode === 'sectionA' ? ab?.sectionA?.blanks.map(q=>q.id) : a.sectionMode === 'sectionB' ? ab?.sectionB?.questions.map(q=>q.id) : undefined
      if (numbers?.length) item = task('reading', `${a.paperId}:${a.sectionMode}:0`, { paperId: a.paperId, sectionMode: a.sectionMode, unitIndex: 0, questionNumbers: numbers, target: numbers.length, title: a.sectionMode === 'sectionA' ? '选词填空' : '长篇匹配', detail: manifest.find(p=>p.paper_id===a.paperId)?.title || '', minutes: 12 }, now)
    }
    if (!item) continue
    const answers = savedAnswers(sources, a.paperId, a.sectionMode)
    const count = item.questionNumbers!.filter(n=>answers.has(n)).length
    const complete = count >= item.target
    item.status = complete ? 'completed' : 'in-progress'
    candidates.push({ task: item, updatedAt: a.updatedAt, button: complete ? '重新练习' : '接着练习', summary: complete ? '已完成全部题目 · 支持重做巩固' : `已答 ${count}/${item.target} 题 · 从第 ${a.questionNumber || item.questionNumbers![0]} 题接着学`, readingAnchor: a })
  }
  for (const a of audios.values()) {
    if (!Number.isFinite(a.updatedAt) || !Number.isFinite(a.timeMs) || a.timeMs < 0) continue
    const unit = listeningUnits.find(u=>u.paperId===a.paperId && u.sectionIndex===a.sectionIndex && u.unitIndex===a.unitIndex)
    if (!unit) continue
    const count = unit.numbers.filter(n=>savedAnswers(sources,a.paperId,'listening').has(n)).length
    const complete = count >= unit.numbers.length
    const item = task('listening', `${a.paperId}:${a.sectionIndex}:${a.unitIndex}`, { paperId:a.paperId, sectionIndex:a.sectionIndex,unitIndex:a.unitIndex,questionNumbers:unit.numbers,target:unit.numbers.length,title:`听力训练 · 第 ${a.unitIndex+1} 单元`,detail:unit.title,minutes:18,status:complete?'completed':'in-progress' },now)
    const seconds = Math.floor(a.timeMs/1000)
    candidates.push({ task:item, updatedAt:a.updatedAt,button: complete ? '重新练习' : '接着练习',summary:complete?'已完成全部题目 · 支持重做巩固':`已答 ${count}/${item.target} 题 · 上次听到 ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`,listeningAnchor:a })
  }
  for (const session of [sources.session,sources.suspendedSession]) {
    const bookId=sources.book?.book_id || (allowPendingBook?sources.activeBookId||SHANBAY_BOOK_ID:undefined)
    if (!bookId || !session || expiredShanbaySession(session, now) || typeof session.id!=='string' || !Array.isArray(session.queueIds) || !session.queueIds.length || !Array.isArray(session.wordIds) || !Array.isArray(session.completedIds) || session.bookId!==bookId
      || session.completedIds.length>=session.wordIds.length || !session.queueIds.some(id=>!session.completedIds.includes(id))
      || !session.wordIds.every(id=>typeof id==='string') || !session.queueIds.every(id=>session.wordIds.includes(id)) || !session.completedIds.every(id=>session.wordIds.includes(id)))continue
    if (sources.book && !session.wordIds.every(id=>sources.book!.words.some(w=>w.vocabulary_id===id)))continue
    const updatedAt = Math.max(Number.isFinite(session.lastOpenedAt)?session.lastOpenedAt!:0,Number.isFinite(session.presentation?.updatedAt)?session.presentation!.updatedAt!:0,Number(session.id.match(/^shanbay_(\d+)/)?.[1]) || 0, ...session.wordIds.map(id=>sources.progress[id]?.lastStudiedAt || 0))
    if (!updatedAt) continue
    const item = task('vocabulary', `core:${bookId}:session:${session.id}`, {track:'core',bookId,wordIds:session.wordIds,sessionId:session.id,target:session.wordIds.length,title:'核心词书',detail:'已记录上次学习进度',minutes:6,status:'in-progress'},now)
    candidates.push({task:item,updatedAt,button:'继续这组词',summary:`本组已完成 ${session.completedIds.length}/${session.wordIds.length} 词`})
  }
  const notebook=sources.notebookResume
  if(Array.isArray(notebook?.queue) && notebook.queue.length && Array.isArray(notebook.completedEntries) && notebook.completedEntries.length<notebook.batchTotal && notebook.completedEntries.every(w=>w&&typeof w.word==='string') && notebook.date===localStudyDate(now) && Number.isFinite(notebook.updatedAt) && Number.isInteger(notebook.batchTotal) && notebook.batchTotal>0 && notebook.queue.every(w=>w&&typeof w.word==='string'&&sources.notebook.some(saved=>saved.word===w.word))) {
    const ids=[...new Set([...notebook.completedEntries.map(w=>w.word),...notebook.queue.map(w=>w.word)])]
    const item=task('vocabulary',`notebook:session:${notebook.sessionId}`,{track:'notebook',wordIds:ids,sessionId:notebook.sessionId,title:'语境生词',detail:'已记录上次复习进度',target:ids.length,minutes:6,status:'in-progress'},now)
    candidates.push({task:item,updatedAt:notebook.updatedAt!,button:'继续复习生词',summary:`本组已完成 ${notebook.completedEntries.length}/${notebook.batchTotal} 词`})
  }
  return candidates.sort((a,b)=>b.updatedAt-a.updatedAt)
}
export function extractResume(...args: Parameters<typeof extractResumeCandidates>): DashboardResume | null {
  return extractResumeCandidates(...args)[0] || null
}
export function listeningTask(unit: typeof listeningUnits[number], now = Date.now()) {
  return task('listening', `${unit.paperId}:${unit.sectionIndex}:${unit.unitIndex}`, { paperId:unit.paperId,sectionIndex:unit.sectionIndex,unitIndex:unit.unitIndex,questionNumbers:unit.numbers,target:unit.numbers.length,title:`听力训练 · 第 ${unit.unitIndex+1} 单元`,detail:`${unit.title} · ${unit.numbers.length} 题`,minutes:18 }, now)
}
// Keep the task ledger ID while migrating mutable word-list keys and old duplicates.
export function healVocabularyPlan(plan: DashboardDailyPlan, sources?: DashboardSources, now = Date.now()): DashboardDailyPlan {
  const active = sources ? extractResumeCandidates(sources, [], [], now, true).find(r=>r.task.kind==='vocabulary')?.task : undefined
  const tasks=plan.tasks.map(original=>{
    if(original.kind!=='vocabulary')return original
    let item={...original}
    if(item.status!=='completed' && sources && plan.date===localStudyDate(now) && item.track!=='notebook') {
      const finished=[sources.session,sources.suspendedSession].find(s=>s && s.planMode!=='preview' && !expiredShanbaySession(s,now) && s.bookId===(item.bookId||SHANBAY_BOOK_ID) && s.wordIds?.length && Array.isArray(s.queueIds) && Array.isArray(s.completedIds) && (!s.queueIds.length || s.completedIds.length>=s.wordIds.length) && (s.id===item.sessionId || (item.wordIds?.length && item.wordIds.every(id=>s.wordIds.includes(id)))))
      if(finished) {
        const at=finished.finishedAt || Math.max(plan.createdAt,...Object.values(finished.completedAtById || {}))
        item={...item,sessionId:finished.id,wordIds:[...finished.wordIds],target:finished.wordIds.length,status:'completed',completedAt:at,result:`这一组 ${finished.wordIds.length} 词已完成，进度已保存。`}
      }
    }
    if(item.status!=='completed' && active && item.track===active.track && (item.track==='notebook' || (item.bookId||SHANBAY_BOOK_ID)===active.bookId) && (item.status==='in-progress' || item.sessionId===active.sessionId || item.wordIds?.every(id=>active.wordIds?.includes(id)))) {
      item={...item,...active,id:item.id,createdAt:item.createdAt,startedAt:item.startedAt || Number(active.sessionId?.match(/^shanbay_(\d+)/)?.[1]) || now}
    } else {
      item.sourceKey=item.track==='notebook' ? `notebook:${item.sessionId?'session:'+item.sessionId:'daily:'+plan.date}` : `core:${item.bookId||SHANBAY_BOOK_ID}:${item.sessionId?'session:'+item.sessionId:'daily:'+plan.date}`
    }
    return item
  })
  const vocabulary=tasks.filter(t=>t.kind==='vocabulary')
  const keep=vocabulary.find(t=>t.status==='completed') || vocabulary.find(t=>t.sessionId && t.sessionId===active?.sessionId) || vocabulary.find(t=>t.status==='in-progress') || vocabulary[0]
  let inserted=false
  return {...plan,tasks:tasks.flatMap(item=>{
    if(item.kind!=='vocabulary')return [item]
    if(inserted || !keep)return []
    inserted=true;return [keep]
  })}
}
export function moduleTasks(sources: DashboardSources, resumes: DashboardResume[], plan: DashboardDailyPlan | null, now = Date.now()) {
  const reading = readingUnits.find(u=>!u.numbers.every(n=>savedAnswers(sources,u.paperId,'sectionC').has(n))) || readingUnits[0]
  const audio = listeningUnits.find(u=>!u.numbers.every(n=>savedAnswers(sources,u.paperId,'listening').has(n))) || listeningUnits[0]
  const recommendations = { vocabulary:vocabularyTask(sources,now) || null, reading:reading?readingTask(reading,now):null, listening:audio?listeningTask(audio,now):null }
  return Object.fromEntries((['vocabulary','reading','listening'] as const).map(kind=>{
    const resume=[...resumes].sort((a,b)=>b.updatedAt-a.updatedAt).find(r=>r.task.kind===kind) || null
    const finished=kind==='vocabulary' && !resume ? [sources.session,sources.suspendedSession].find(s=>s && s.planMode!=='preview' && !expiredShanbaySession(s,now) && s.bookId===(sources.book?.book_id || sources.activeBookId) && isShanbaySessionComplete(s)) : undefined
    const completed=kind==='vocabulary' && !resume ? plan?.tasks.find(t=>t.kind==='vocabulary' && t.status==='completed') || (finished ? task('vocabulary',`core:${finished.bookId}:session:${finished.id}`,{track:'core',bookId:finished.bookId,sessionId:finished.id,wordIds:finished.wordIds,target:finished.wordIds.length,status:'completed',title:'今日单词学习已完成',detail:'本组单词已全部通关，进度已妥善保存。'},now) : undefined) : undefined
    return [kind,{resume,complete:!!completed,task:resume?.task || completed || plan?.tasks.find(t=>t.kind===kind && t.status!=='completed') || recommendations[kind]}]
  })) as Record<'vocabulary'|'reading'|'listening', {resume:DashboardResume|null;task:DashboardTask|null;complete:boolean}>
}
export function taskEvidence(item: DashboardTask, sources: DashboardSources): { complete: boolean; count: number; at: number; result: string } {
  let count = 0, at = 0, correct = 0, startedAt=item.startedAt
  if (item.kind === 'reading' || item.kind === 'listening') {
    const answers = savedAnswers(sources,item.paperId!,item.kind==='listening'?'listening':item.sectionMode || 'sectionC')
    for (const n of item.questionNumbers || []) { const answer=answers.get(n);if(answer){count++;at=Math.max(at,answer.timestamp);if(answer.is_correct)correct++} }
  } else if (item.kind === 'retest') {
    for (const id of item.wrongIds || []) { const r=sources.retests[id];if(r?.lastRetestAt && r.lastRetestAt >= (item.startedAt || Infinity)){count++;at=Math.max(at,r.lastRetestAt);if(r.lastRetestCorrect)correct++} }
  } else if (item.track === 'notebook') {
    for (const id of item.wordIds || []) { const word=sources.notebook.find(w=>w.word===id);if(word?.last_reviewed_at && word.last_reviewed_at >= (item.startedAt || Infinity)){count++;at=Math.max(at,word.last_reviewed_at)} }
  } else {
    if((item.bookId||SHANBAY_BOOK_ID)!==(sources.book?.book_id||sources.activeBookId||SHANBAY_BOOK_ID))return {count:0,at:0,result:'词书学习进度单独保存。',complete:false}
    const completed = new Set([...(sources.daily?.reviewedIds || []),...(sources.daily?.newLearnedIds || []),...(sources.daily?.extraCompletedIds || []),...[sources.session,sources.suspendedSession].filter(s=>s?.id===item.sessionId).flatMap(s=>s?.completedIds || [])])
    for (const id of item.wordIds || []) { if (completed.has(id)){count++;at=Math.max(at,sources.progress[id]?.lastStudiedAt || 0,...[sources.session,sources.suspendedSession].map(s=>s?.completedAtById?.[id] || 0))} }
    const finished=[sources.session,sources.suspendedSession].find(s=>s?.finishedAt && s.bookId===(item.bookId||SHANBAY_BOOK_ID) && localStudyDate(s.finishedAt)===localStudyDate(item.createdAt) && !!item.wordIds?.length && item.wordIds.every(id=>s.wordIds.includes(id)&&s.completedIds.includes(id)))
    if(!startedAt&&finished)startedAt=Number(finished.id.match(/^shanbay_(\d+)/)?.[1]) || Math.min(...item.wordIds!.map(id=>finished.completedAtById?.[id]||finished.finishedAt!))
  }
  const result=item.kind==='vocabulary' ? `这一组 ${count} 词已完成，进度已保存。` : item.kind==='retest' ? `${count} 题复测完成 · ${correct} 题答对，${count-correct} 题待巩固` : `${count} 题作答已保存 · ${correct} 题答对，按自己的节奏继续。`
  return {count,at,result,complete:!!startedAt && count===item.target && at >= startedAt}
}

export function isTaskExecutable(item: DashboardTask, sources: DashboardSources): boolean {
  if(item.kind==='reading') {
    if(item.sectionMode==='sectionA' || item.sectionMode==='sectionB') {
      const ab=(sections as Record<string,SectionABBundleItem>)[item.paperId || '']
      return !!ab?.[item.sectionMode]
    }
    return readingUnits.some(u=>u.paperId===item.paperId && u.unitIndex===item.unitIndex)
  }
  if(item.kind==='listening')return listeningUnits.some(u=>u.paperId===item.paperId && u.unitIndex===item.unitIndex && u.sectionIndex===item.sectionIndex)
  if(item.kind==='retest')return !!item.wrongIds?.length && item.wrongIds.every(id=>sources.wrongQuestions.some(w=>w.id===id && (!w.reviewed || (sources.retests[id]?.lastRetestAt || 0)>=(item.startedAt || Infinity)) && w.correctOptionId && w.options?.length))
  return !!item.wordIds?.length && (item.track==='notebook'||(item.bookId||SHANBAY_BOOK_ID)===sources.book?.book_id) && item.wordIds.every(id=>item.track==='notebook'?sources.notebook.some(w=>w.word===id):sources.book?.words.some(w=>w.vocabulary_id===id))
}
