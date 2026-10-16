import { localStudyDate, shanbayFrequency } from './shanbay'
import type { ShanbayWord, ShanbayStudySession, ShanbayDailyState, ShanbayProgress, WordBreakdownVM, StudyExampleVM } from '../types/shanbay'

export function estimateBookCompletion(unlearnedWords: number, dailyNewWords: number, now = Date.now()) {
  if (!Number.isFinite(unlearnedWords) || unlearnedWords <= 0) return { days: 0, dateLabel: '', label: '已学完' }
  if (!Number.isInteger(dailyNewWords) || dailyNewWords <= 0) throw new RangeError('每日新学词数必须是正整数')
  const days = Math.ceil(unlearnedWords / dailyNewWords)
  const today = new Date(now)
  // Add local calendar days, rather than 24-hour intervals that drift across DST.
  const target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  const month = target.getMonth() + 1, day = target.getDate()
  const dateLabel = target.getFullYear() === today.getFullYear() ? `${month}月${day}日` : `${target.getFullYear()}/${month}/${day}`
  return { days, dateLabel, label: `约 ${days} 天 (${dateLabel})` }
}

export function studySenses(word: ShanbayWord): WordBreakdownVM['senses'] {
  const hasExamFrequency=(shanbayFrequency(word) || 0)>0
  return word.senses.map(sense=>({pos:sense.pos.trim(),definition:sense.definition_cn,examFrequency:sense.ext_example_ids.length,isExamFrequent:hasExamFrequency ? sense.ext_example_ids.length>0 : Boolean(sense.is_key_sense)}))
}
export function groupStudySenses(senses: WordBreakdownVM['senses']) {
  const groups=new Map<string,{pos:string;senses:WordBreakdownVM['senses'][number][]}>()
  for(const sense of senses){const key=sense.pos.trim().toLowerCase();let group=groups.get(key);if(!group){group={pos:sense.pos.trim(),senses:[]};groups.set(key,group)}group.senses.push(sense)}
  return [...groups.values()]
}
export function studySessionProgress(session:ShanbayStudySession|null,daily:ShanbayDailyState,progress:Record<string,ShanbayProgress>,now=Date.now()) {
  const result={reviewedCompleted:0,reviewedTotal:0,newCompleted:0,newTotal:0}
  if(!session)return result
  const today=localStudyDate(now),completed=new Set(session.completedIds)
  const dailyIds=new Set(daily.date===today?[...daily.reviewedIds,...daily.newLearnedIds,...daily.extraCompletedIds]:[])
  for(const id of session.wordIds){
    const at=session.completedAtById?.[id]
    const completedToday=completed.has(id) && (at?localStudyDate(at)===today:dailyIds.has(id))
    // A resumed group includes only today's completions and unfinished words in today's target.
    if(completed.has(id) && !completedToday)continue
    const first=session.firstRounds?.[id]
    const kind=session.wordKinds?.[id] || (first ? first.baseline===null?'new':'review' : progress[id]?'review':'new')
    if(kind==='review'){result.reviewedTotal++;if(completedToday)result.reviewedCompleted++}
    else{result.newTotal++;if(completedToday)result.newCompleted++}
  }
  return result
}
export function formatStudyTime(seconds:number) {
  const elapsed=Number.isFinite(seconds)?Math.max(0,Math.floor(seconds)):0
  return `${String(Math.floor(elapsed/60)).padStart(2,'0')}:${String(elapsed%60).padStart(2,'0')}`
}

export function orderedStudyExamples(word:ShanbayWord) {
  return word.examples.map((example,index)=>({id:`example:${word.vocabulary_id}:${index}`,example}))
    .sort((a,b)=>Number(a.example.type==='exam')-Number(b.example.type==='exam') || (b.example.sense_frequency || 0)-(a.example.sense_frequency || 0) || (b.example.year || 0)-(a.example.year || 0))
}
export function defaultStudyExamples(examples:ReadonlyArray<StudyExampleVM>):ReadonlyArray<StudyExampleVM> {
  const general=examples.find(example=>example.kind==='general'),exam=examples.find(example=>example.kind==='exam')
  return general && exam ? [general,exam] : examples.slice(0,2)
}
export function firstAudibleStudyExample(examples:ReturnType<typeof orderedStudyExamples>) {
  return examples.find(({example})=>!!(example.audio_us || example.audio_uk))
}
export function nonAgainRatingForUndo(session:ShanbayStudySession|null):'good'|'hard' {
  return session?.previousNonAgainRating || (session?.ratingEvent?.originalRating==='hard'?'hard':'good')
}
