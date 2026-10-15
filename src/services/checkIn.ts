import { localStudyDate } from './shanbay'
export type StudyDurationKind='vocabulary'|'practice'
export const PRACTICE_CHECK_IN_SECONDS=1200
export const studyDurationKey=(kind:StudyDurationKind,date:string)=>kind==='vocabulary'?`shanbay:daily-duration:${date}`:`study-duration:practice:${date}`
export const vocabularyQualificationKey=(date:string)=>`dashboard:vocabulary-qualified:${date}`
export function validStudyDate(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
  const date=new Date(`${value}T12:00:00`)
  return Number.isFinite(date.getTime())&&localStudyDate(date.getTime())===value
}
export function checkedInDates(value:unknown):string[]{return Array.isArray(value)?[...new Set(value.filter(validStudyDate))].sort():[]}
export function checkInStats(value:unknown,now=Date.now()){
  const today=localStudyDate(now),dates=checkedInDates(value).filter(date=>date<=today),day=new Date(now)
  day.setHours(12,0,0,0)
  if(!dates.includes(today))day.setDate(day.getDate()-1)
  let streakDays=0
  while(dates.includes(localStudyDate(day.getTime()))){streakDays++;day.setDate(day.getDate()-1)}
  return {dates,todayCheckedIn:dates.includes(today),totalCheckInDays:dates.length,streakDays}
}
export function eligibleForCheckIn(vocabularyQualified:boolean,practiceSeconds:number){return vocabularyQualified||practiceSeconds>=PRACTICE_CHECK_IN_SECONDS}
export function safeStudySeconds(value:unknown){return typeof value==='number'&&Number.isFinite(value)?Math.min(86400,Math.max(0,Math.floor(value))):0}

export type CheckInTriggerSource='vocab'|'practice'|'general'
export function checkInCanOpen(eligible:boolean,checkedIn:boolean,studyOpen:boolean,finishing:boolean,handoff:boolean,workspaceActive=false):boolean {
  return eligible && !checkedIn && !studyOpen && !finishing && !handoff && !workspaceActive
}
export function checkInSource(vocabularyQualified:boolean,practiceSeconds:number,activeNav:string):CheckInTriggerSource {
  if(['reading','listening'].includes(activeNav)&&practiceSeconds>=PRACTICE_CHECK_IN_SECONDS)return 'practice'
  if(vocabularyQualified)return 'vocab'
  return practiceSeconds>=PRACTICE_CHECK_IN_SECONDS?'practice':'general'
}
