import { authModalVisible } from '../services/auth'
import { computed, ref, watch, nextTick, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { usePaperStore } from './paperStore'
import { useShanbayStore } from './shanbayStore'
import { getStorageGeneration, getDB, getWeaknessAnalysisData, ATTEMPTS_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, STUDY_ACTIVITY_CHANGED_EVENT, getCheckInState, completeDailyCheckIn } from '../services/storage'
import { checkInStats, checkInCanOpen, checkInSource, type CheckInTriggerSource } from '../services/checkIn'
import { localStudyDate, normalizeShanbayDaily, isShanbaySessionComplete } from '../services/shanbay'
import { extractResumeCandidates, healVocabularyPlan, moduleTasks, generateDailyPlan, readingUnits, listeningUnits, savedAnswers, taskEvidence, isTaskExecutable, readingTask } from '../services/dashboardPlanner'
import type { DashboardModule, DashboardCompletion, DashboardDailyPlan, DashboardResume, DashboardSources, DashboardTask, TimeBudget } from '../types/dashboard'
import type { ShanbayProgress } from '../types/shanbay'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const planKey = (date: string) => `dashboard:dailyPlan:${date}`
const validBudget = (value: unknown): value is TimeBudget => ['10min','25min','60min'].includes(String(value))
export const useDashboardStore = defineStore('dashboard', () => {
  const paper = usePaperStore(), core = useShanbayStore()
  const plan = ref<DashboardDailyPlan | null>(null), resume = ref<DashboardResume | null>(null)
  const completions = ref<Record<string, DashboardCompletion>>({}), learningDays = ref<string[]>([])
  const ready = ref(false), busy = ref(false), error = ref(''), notice = ref('')
  const now = ref(Date.now()), hideStreak = ref(false), targetDate = ref('')
  const checkInDates = ref<string[]>([]), practiceSeconds = ref(0), vocabularySeconds = ref(0), studiedWords = ref(0)
  const checkInEligible = ref(false), checkInOpen = ref(false), checkInBusy = ref(false), checkInError = ref('')
  const dismissedCheckInDate = ref(''), vocabularyQualified=ref(false)
  const checkInTriggerSource=ref<CheckInTriggerSource>('general'), checkInReturnHome=ref(false), vocabularyHandoffPending=ref(false)
  const checkInQuiet=computed(()=>((core.showStudy && !checkInOpen.value) || (core.saving && core.mutation==='closing') || vocabularyHandoffPending.value))
  const awaitingVocabularyFinish=computed(()=>isShanbaySessionComplete(core.session)&&!core.session?.finishedAt&&core.session?.planMode!=='preview')
  const attendance = computed(()=>checkInStats(checkInDates.value,now.value))
  const todayCheckedIn = computed(()=>attendance.value.todayCheckedIn)
  const totalCheckInDays = computed(()=>attendance.value.totalCheckInDays)
  const heroSelection = ref<DashboardModule|null>(null)
  const moduleCards = ref<Record<DashboardModule,{task:DashboardTask|null;resume:DashboardResume|null;complete:boolean}>>({vocabulary:{task:null,resume:null,complete:false},reading:{task:null,resume:null,complete:false},listening:{task:null,resume:null,complete:false}})
  const activeModule = computed<DashboardModule>(()=>heroSelection.value || (resume.value?.task.kind as DashboardModule) || (mainTask.value?.kind==='retest'?'reading':mainTask.value?.kind) || 'vocabulary')
  const heroTask = computed(()=>moduleCards.value[activeModule.value].task)
  const heroResume = computed(()=>moduleCards.value[activeModule.value].resume)
  const heroVocabularyComplete = computed(()=>activeModule.value==='vocabulary' && moduleCards.value.vocabulary.complete && !heroResume.value)
  const heroComplete = computed(()=>allComplete.value && !resume.value && !heroSelection.value)
  const budget = computed(() => plan.value?.budget || '10min')
  const completedCount = computed(() => plan.value?.tasks.filter(t=>t.status==='completed').length || 0)
  const allComplete = computed(() => !!plan.value?.tasks.length && completedCount.value===plan.value.tasks.length)
  const mainTask = computed(() => allComplete.value ? null : resume.value?.task || plan.value?.tasks.find(t=>t.status!=='completed') || null)
  const week = computed(() => {
    const monday=new Date(now.value);monday.setHours(12,0,0,0);monday.setDate(monday.getDate()-(monday.getDay()+6)%7)
    return Array.from({length:7},(_,i)=>{const day=new Date(monday);day.setDate(day.getDate()+i);const date=localStudyDate(day.getTime());return {date,label:['一','二','三','四','五','六','日'][i],studied:checkInDates.value.includes(date),today:date===localStudyDate(now.value)}})
  })
  const weekDays = computed(() => week.value.filter(d=>d.studied).length)
  const streak = computed(() => attendance.value.streakDays)
  const suggestedExamDate = computed(() => {
    // An estimated December target, never presented as an official announced exam date.
    let year=new Date(now.value).getFullYear()
    const december=(y:number)=>{const d=new Date(y,11,1,12);d.setDate(1+(6-d.getDay()+7)%7+7);return localStudyDate(d.getTime())}
    if(december(year)<localStudyDate(now.value))year++
    return december(year)
  })
  const examDate = computed(() => targetDate.value || suggestedExamDate.value)
  const countdown = computed(() => {
    const utcDate=(date:string)=>{const [y,m,d]=date.split('-').map(Number);return Date.UTC(y!,m!-1,d!)}
    return Math.max(0,Math.round((utcDate(examDate.value)-utcDate(localStudyDate(now.value)))/86400000))
  })
  let disposed = false
  onScopeDispose(() => { disposed = true })
  let chain: Promise<void> = Promise.resolve()
  let sources: DashboardSources | null = null
  let channel: BroadcastChannel | null = null
  let bookHydrationFinished = !!core.book
  function serial(work:()=>Promise<void>):Promise<void> {
    const next=chain.then(() => { if (!disposed) return work() }).catch(cause=>{error.value=cause instanceof Error ? cause.message : '本机记录暂时无法保存，请重试。'})
    chain=next;return next
  }
  async function reconcile(change?: { budget?: TimeBudget; replace?: boolean; start?: DashboardTask; adopt?: boolean }) {
    if(disposed)return
    now.value=Date.now()
    const generation=getStorageGeneration()
    const analysis=await getWeaknessAnalysisData()
    if(generation!==getStorageGeneration())return
    const db=await getDB(),tx=db.transaction(['settings','attempts','vocabulary'],'readwrite'),settings=tx.objectStore('settings')
    try {
      const date=localStudyDate(now.value),key=planKey(date)
      const [saved, prefs, ledger, days, attempts, notebook, values, keys] = await Promise.all([
        settings.get(key),settings.get('dashboard:preferences'),settings.get('dashboard:completions'),settings.get('dashboard:learningDays'),
        tx.objectStore('attempts').getAll(),tx.objectStore('vocabulary').getAll(),settings.getAll(),settings.getAllKeys()
      ])
      const entries=new Map(keys.map((key,i)=>[key,values[i]]))
      const bookId=core.activeBookId,prefix=`shanbay:${bookId}:progress:`
      const progress=Object.fromEntries(keys.flatMap((key,i)=>key.startsWith(prefix)?[[key.slice(prefix.length),values[i] as ShanbayProgress]]:[]))
      const nextSources:DashboardSources={attempts,notebook,wrongQuestions:analysis.wrongQuestions,retests:entries.get('wrong_question_retests') || {},book:core.book,activeBookId:bookId,progress,
        daily:normalizeShanbayDaily(entries.get(`shanbay:${bookId}:daily`),now.value),notebookResume:entries.get('dashboard:notebook-resume'),session:entries.get(`shanbay:${bookId}:session`),suspendedSession:entries.get(`shanbay:${bookId}:suspended-session`)}
      let current:DashboardDailyPlan=saved?.version===1 && saved.date===date && validBudget(saved.budget) && Array.isArray(saved.tasks) ? saved : generateDailyPlan(validBudget(prefs?.budget)?prefs.budget:'10min',nextSources,0,now.value)
      for(const [storedKey,value] of entries) {
        if(/^dashboard:dailyPlan:\d{4}-\d{2}-\d{2}$/.test(storedKey) && value?.version===1 && Array.isArray(value.tasks) && storedKey!==key) {
          const healed=healVocabularyPlan(value)
          if(JSON.stringify(healed)!==JSON.stringify(value))await settings.put(healed,storedKey)
        }
      }
      current=healVocabularyPlan(current,nextSources,now.value)
      const readings=Object.values(paper.readingTaskAnchors);if(paper.readingTaskAnchor)readings.push(paper.readingTaskAnchor)
      const audios=Object.values(paper.listeningTaskAnchors);if(paper.listeningTaskAnchor)audios.push(paper.listeningTaskAnchor)
      const resumeCandidates=extractResumeCandidates(nextSources,readings,audios,now.value,!bookHydrationFinished)
      const activeResume=resumeCandidates[0] || null
      if(!saved && activeResume) {
        const item={...activeResume.task,startedAt:Math.min(now.value,activeResume.updatedAt)}
        const matching=current.tasks.findIndex(t=>t.kind===item.kind)
        current.tasks[matching<0?0:matching]=item
      }
      const nextLedger:Record<string,DashboardCompletion>=ledger || {}
      const nextDays=new Set<string>(Array.isArray(days)?days:[])
      for(const item of current.tasks) {
        const evidence=item.status==='completed' ? {complete:true,at:item.completedAt || current.createdAt,result:item.result || '进度已保存。'} : taskEvidence(item,nextSources)
        if(evidence.complete){
          item.status='completed';item.completedAt=evidence.at;item.result=evidence.result
          const id=`${item.id}:v${item.completionRuleVersion}`
          nextLedger[id] ||= {id,sourceKey:item.sourceKey,date:localStudyDate(evidence.at),completedAt:evidence.at,result:evidence.result}
          nextDays.add(localStudyDate(evidence.at))
        }
      }
      current=healVocabularyPlan(current,nextSources,now.value)
      // Retain executable snapshots; replace an unavailable source with a deterministic real unit.
      for(let i=0;i<current.tasks.length;i++) {
        const item=current.tasks[i]!
        // A saved word task is not unavailable merely because its asset is still downloading.
        if(item.kind==='vocabulary' && item.track==='core' && !core.book && !bookHydrationFinished)continue
        if(item.status==='completed' || isTaskExecutable(item,nextSources))continue
        const alternatives=generateDailyPlan(current.budget,nextSources,current.revision,now.value).tasks
        const alternate=alternatives.find(t=>!current.tasks.some(p=>p.sourceKey===t.sourceKey))
          || readingUnits.map(u=>readingTask(u,now.value)).find(t=>!current.tasks.some(p=>p.sourceKey===t.sourceKey))
        if(alternate)current.tasks[i]=alternate
        else current.tasks.splice(i--,1)
      }
      // Rebuild historical learning days only from complete saved units or finished recall/retest results.
      for(const unit of [...readingUnits.map(u=>({...u,mode:'sectionC' as const})),...listeningUnits.map(u=>({...u,mode:'listening' as const}))]) {
        const answers=savedAnswers(nextSources,unit.paperId,unit.mode),records=unit.numbers.map(n=>answers.get(n))
        if(records.length && records.every(Boolean)){const at=Math.max(...records.map(r=>r!.timestamp));if(at<=now.value)nextDays.add(localStudyDate(at))}
      }
      for(const r of Object.values(nextSources.retests))if(r.lastRetestAt && r.lastRetestAt<=now.value)nextDays.add(localStudyDate(r.lastRetestAt))
      for(const word of notebook)if(word.last_reviewed_at && word.last_reviewed_at<=now.value)nextDays.add(localStudyDate(word.last_reviewed_at))
      if(nextSources.daily && [...nextSources.daily.reviewedIds,...nextSources.daily.newLearnedIds,...nextSources.daily.extraCompletedIds].length)nextDays.add(date)
      for(const session of [nextSources.session,nextSources.suspendedSession])for(const at of Object.values(session?.completedAtById || {}))if(at<=now.value)nextDays.add(localStudyDate(at))
      if(change?.budget || change?.replace) {
        const replacement=generateDailyPlan(change.budget || current.budget,nextSources,current.revision+1,now.value)
        const protectedTasks=current.tasks.filter(t=>t.status!=='pending')
        const candidates=replacement.tasks.filter(t=>!protectedTasks.some(p=>p.sourceKey===t.sourceKey || (p.kind==='vocabulary' && t.kind==='vocabulary')))
        if(change.replace && !change.budget){
          const previous=current.tasks.find(t=>t.status==='pending')
          const alternate=generateDailyPlan(current.budget,nextSources,current.revision+2,now.value).tasks
          const choice=[...candidates,...alternate].find(t=>!current.tasks.some(p=>p.sourceKey===t.sourceKey))
          replacement.tasks=previous && choice ? current.tasks.map(t=>t===previous?choice:t) : current.tasks
          notice.value=choice?'已换一个可执行的小任务；学习进度仍然保留。':'当前安排已经很合适，已保留你的学习进度。'
        } else {
          replacement.tasks=[...protectedTasks,...candidates].slice(0,Math.max(protectedTasks.length,replacement.tasks.length))
          notice.value=protectedTasks.length?'已调整安排，开始过和完成的任务继续保留。':'已按你的时间重新安排今日任务。'
        }
        await settings.put(current,`${key}:revision:${current.revision}`)
        current={...replacement,createdAt:current.createdAt}
      }
      if(change?.start){
        let item=current.tasks.find(t=>t.sourceKey===change.start!.sourceKey || (t.kind==='vocabulary' && change.start!.kind==='vocabulary'))
        if(!item && change.adopt && !current.tasks.every(t=>t.status==='completed')) {
          const index=current.tasks.findIndex(t=>t.status==='pending')
          if(index>=0){item=clone(change.start);current.tasks[index]=item}
          else if(current.tasks.length<3){item=clone(change.start);current.tasks.push(item)}
        }
        if(item && item.status!=='completed'){if(item.kind==='vocabulary'){const id=item.id,createdAt=item.createdAt;Object.assign(item,clone(change.start),{id,createdAt})}item.startedAt ||= now.value;item.status='in-progress';if(change.start.sessionId)item.sessionId=change.start.sessionId}
      }
      current=healVocabularyPlan(current,nextSources,now.value)
      current.updatedAt=now.value
      await settings.put(current,key)
      await settings.put({...prefs,budget:current.budget},'dashboard:preferences')
      await settings.put(nextLedger,'dashboard:completions')
      await settings.put([...nextDays].sort(),'dashboard:learningDays')
      await tx.done
      sources=nextSources;plan.value=current;completions.value=nextLedger;learningDays.value=[...nextDays];hideStreak.value=!!prefs?.hideStreak;targetDate.value=prefs?.targetDate || ''
      resume.value=activeResume
      moduleCards.value=moduleTasks(nextSources,resumeCandidates,current,now.value)
      await refreshCheckIn()
      error.value='';ready.value=true
    } catch(cause){try{tx.abort()}catch{}await tx.done.catch(()=>{});throw cause}
  }
  let checkInVersion=0
  async function refreshCheckIn() {
    const version=++checkInVersion
    try {
      const state=await getCheckInState()
      if(version!==checkInVersion)return
      if(state.date!==localStudyDate()){await refreshCheckIn();return}
      now.value=Date.now(); checkInDates.value=checkInStats(state.dates,now.value).dates;practiceSeconds.value=state.practiceSeconds;vocabularySeconds.value=state.vocabularySeconds;studiedWords.value=state.words
      checkInEligible.value=state.eligible;vocabularyQualified.value=state.vocabularyQualified
      const source=checkInSource(state.vocabularyQualified,state.practiceSeconds,paper.activeNav)
      if(!authModalVisible.value && checkInCanOpen(state.eligible,todayCheckedIn.value,core.showStudy,core.saving&&core.mutation==='closing',vocabularyHandoffPending.value,paper.isWorkspaceActive) && dismissedCheckInDate.value!==state.date && !document.hidden && !(source==='vocab'&&awaitingVocabularyFinish.value) && !checkInOpen.value){checkInTriggerSource.value=source;checkInReturnHome.value=false;checkInOpen.value=true;void completeOnOpen()}
      if(!state.eligible || checkInQuiet.value && !checkInOpen.value)checkInOpen.value=false
    } catch { checkInError.value='本机打卡记录暂时无法读取，请稍后重试。' }
  }
  function requestCheckIn(source?:CheckInTriggerSource,returnHome=false){
    const handoff=source==='vocab' && vocabularyHandoffPending.value
    if(authModalVisible.value || !checkInCanOpen(checkInEligible.value,todayCheckedIn.value,handoff?false:core.showStudy,core.saving&&core.mutation==='closing',false,paper.isWorkspaceActive))return
    checkInTriggerSource.value=source || checkInSource(vocabularyQualified.value,practiceSeconds.value,paper.activeNav);checkInReturnHome.value=returnHome;checkInError.value='';checkInOpen.value=true
    void completeOnOpen()
  }
  async function completeOnOpen(){
    try {
      await completeDailyCheckIn()
      const state=await getCheckInState()
      checkInDates.value=checkInStats(state.dates,Date.now()).dates
      checkInEligible.value=state.eligible
      now.value=Date.now()
    } catch(cause) { checkInError.value=cause instanceof Error?cause.message:'打卡保存失败，请重试。' }
  }
  function goHome(){paper.dashboardScrollTop=0;paper.switchTab('dashboard')}
  function closeCheckIn(){const home=checkInReturnHome.value;checkInOpen.value=false;checkInReturnHome.value=false;if(home){core.showStudy=false;goHome()}}
  function dismissCheckIn(){if(checkInBusy.value)return;dismissedCheckInDate.value=localStudyDate();closeCheckIn()}
  async function confirmCheckIn(){
    if(checkInBusy.value)return
    checkInBusy.value=true;checkInError.value=''
    try {await completeDailyCheckIn();await refreshCheckIn();closeCheckIn();channel?.postMessage('checked-in')}
    catch(cause){checkInError.value=cause instanceof Error?cause.message:'打卡保存失败，请重试。'}
    finally{checkInBusy.value=false}
  }
  function beginVocabularyFinish(){if(vocabularyHandoffPending.value||!core.showStudy||!isShanbaySessionComplete(core.session))return false;vocabularyHandoffPending.value=true;checkInOpen.value=false;return true}
  async function endVocabularyFinish(success:boolean){
    if(!success){vocabularyHandoffPending.value=false;return}
    await nextTick();await refreshCheckIn()
    requestCheckIn('vocab',true)
    vocabularyHandoffPending.value=false
  }
  async function initialize(){
    if(!paper.sessionReady)return
    await serial(()=>reconcile())
    void core.hydrate().then(()=>{
      bookHydrationFinished=true
      if(paper.sessionReady)void serial(()=>reconcile())
    })
  }
  function refresh(){return serial(()=>reconcile())}
  async function setBudget(value:TimeBudget){if(busy.value || !validBudget(value) || value===budget.value)return;busy.value=true;await serial(()=>reconcile({budget:value}));channel?.postMessage('plan-updated');busy.value=false}
  async function replaceTask(){if(busy.value || allComplete.value)return;busy.value=true;await serial(()=>reconcile({replace:true}));channel?.postMessage('plan-updated');busy.value=false}
  async function launch(item:DashboardTask, useResume=false){
    if(busy.value || !paper.sessionReady || (item.status==='completed' && !(useResume && (item.kind==='reading' || item.kind==='listening'))))return
    busy.value=true;error.value=''
    try {
      if(item.kind==='vocabulary' && item.track==='core' && !core.book)await core.hydrate()
      await refresh();if(!sources || error.value)throw new Error('学习记录暂时无法读取，请重试。')
      if(!isTaskExecutable(item,sources))throw new Error('这个任务暂时不可用，请重新选择一个任务。')
      const candidate = (item.kind==='reading' || item.kind==='listening' || item.status==='in-progress') ? extractResumeCandidates(sources,
        Object.values(paper.readingTaskAnchors).filter(a=>a.paperId===item.paperId && a.sectionMode===item.sectionMode && a.unitIndex===item.unitIndex),
        Object.values(paper.listeningTaskAnchors).filter(a=>a.paperId===item.paperId && a.sectionIndex===item.sectionIndex && a.unitIndex===item.unitIndex)).find(r=>r.task.sourceKey===item.sourceKey) : null
      const moduleResume=item.kind==='retest'?null:moduleCards.value[item.kind].resume
      const selected=useResume && moduleResume?.task.sourceKey===item.sourceKey ? moduleResume : candidate || null
      const planned=plan.value?.tasks.find(t=>t.sourceKey===item.sourceKey)
      if(planned?.status==='completed' && !((item.kind==='reading' || item.kind==='listening') && useResume))return
      const start={...item,startedAt:planned?.startedAt || Date.now()}
      await serial(()=>reconcile({start,adopt:useResume}));if(error.value)return
      if(item.kind==='reading'){
        if(selected?.readingAnchor){paper.readingTaskAnchor=selected.readingAnchor;await paper.startReading(selected.readingAnchor.sectionMode,true,item.paperId)}
        else await paper.startReading(item.sectionMode || 'sectionC',false,item.paperId,item.unitIndex)
      } else if(item.kind==='listening') {
        if(selected?.listeningAnchor){paper.listeningTaskAnchor=selected.listeningAnchor;paper.listeningTaskAnchors[item.paperId!]=selected.listeningAnchor}
        await paper.startListening(!!selected,item.sectionIndex,item.unitIndex,item.paperId)
      } else if(item.kind==='vocabulary') {
        if(selected?.task.track==='notebook' && sources.notebookResume && sources.notebookResume.sessionId===selected.task.sessionId)paper.reviewResumeState={...clone(sources.notebookResume),modalOpen:true}
        paper.openVocabulary({track:item.track || 'core',action:item.track==='notebook'?'start-review':'start-study',count:item.target,wordIds:item.wordIds})
      } else {
        await paper.loadWrongQuestions()
        const queue=paper.wrongQuestions.filter(w=>item.wrongIds?.includes(w.id) && !w.reviewed)
        if(!queue.length)throw new Error('这些错题已经复测过了，换个任务继续探索吧。')
        if(!paper.openBatchRetest('all',queue.length))throw new Error('请先结束当前练习，再启动错题复测。')
        paper.batchRetestQueue=clone(queue)
      }
    }catch(cause){error.value=cause instanceof Error?cause.message:'启动失败，请重试。'}finally{busy.value=false}
  }
  async function learnAnotherVocabulary(){
    if(busy.value || !paper.sessionReady)return
    busy.value=true;error.value=''
    try {
      if(!core.book)await core.hydrate()
      await refresh()
      if(error.value || !core.book)throw new Error(error.value || '词书暂时无法读取，请重试。')
      paper.openVocabulary({track:'core',action:'start-study',count:core.session?.newWordBase || 20})
    }catch(cause){error.value=cause instanceof Error?cause.message:'启动失败，请重试。'}finally{busy.value=false}
  }
  async function preferences(update:{hideStreak?:boolean;targetDate?:string}){
    await serial(async()=>{const db=await getDB(),tx=db.transaction('settings','readwrite'),saved=await tx.store.get('dashboard:preferences') || {};await tx.store.put({...saved,...update},'dashboard:preferences');await tx.done;await reconcile();channel?.postMessage('preferences-updated')})
  }
  async function setTargetDate(value:string){
    const date=new Date(`${value}T12:00:00`)
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || localStudyDate(date.getTime())!==value || value<localStudyDate())throw new Error('请选择今天或之后的目标日期。')
    await preferences({targetDate:value})
  }
  function connect(){
    const update=()=>{if(paper.sessionReady && ready.value)void refresh()}
    const activity=()=>{void refreshCheckIn()}
    const visible=()=>{if(!document.hidden){update();activity()}}
    const stopReady=watch(()=>paper.sessionReady,value=>{if(value)void initialize()},{immediate:true})
    const stopSession=watch(()=>[core.session,core.daily,paper.activeNav,core.showStudy],update)
    let wasWorkspaceActive=paper.isWorkspaceActive
    const stopWorkspace=watch(()=>paper.isWorkspaceActive,active=>{if(wasWorkspaceActive&&!active){void refreshCheckIn().then(()=>{if(!checkInOpen.value)requestCheckIn()})}wasWorkspaceActive=active})
    const stopQuiet=watch(checkInQuiet,quiet=>{if(quiet)checkInOpen.value=false})
    const stopAuth=watch(authModalVisible,visible=>{if(visible)checkInOpen.value=false;else void refreshCheckIn()})
    const timer=setInterval(()=>{if(plan.value?.date!==localStudyDate()){update();activity()}now.value=Date.now()},30_000)
    channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('cet6-dashboard'):null
    if(channel)channel.onmessage=()=>{update();activity()}
    const changed=()=>{update();channel?.postMessage('results-saved')}
    window.addEventListener(STUDY_ACTIVITY_CHANGED_EVENT,activity);window.addEventListener(ATTEMPTS_CHANGED_EVENT,changed);window.addEventListener(VOCABULARY_CHANGED_EVENT,changed);window.addEventListener('focus',update);document.addEventListener('visibilitychange',visible)
    return ()=>{stopReady();stopSession();stopWorkspace();stopQuiet();stopAuth();clearInterval(timer);channel?.close();window.removeEventListener(STUDY_ACTIVITY_CHANGED_EVENT,activity);window.removeEventListener(ATTEMPTS_CHANGED_EVENT,changed);window.removeEventListener(VOCABULARY_CHANGED_EVENT,changed);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',visible)}
  }
  return {checkInTriggerSource,checkInReturnHome,vocabularyHandoffPending,beginVocabularyFinish,endVocabularyFinish,checkInDates,practiceSeconds,vocabularySeconds,studiedWords,checkInEligible,checkInOpen,checkInBusy,checkInError,todayCheckedIn,totalCheckInDays,refreshCheckIn,requestCheckIn,dismissCheckIn,confirmCheckIn,heroSelection,activeModule,heroTask,heroResume,heroComplete,heroVocabularyComplete,learnAnotherVocabulary,moduleCards,plan,resume,ready,busy,error,notice,budget,mainTask,completedCount,allComplete,week,weekDays,streak,hideStreak,targetDate,examDate,countdown,learningDays,completions,initialize,refresh,setBudget,replaceTask,launch,setTargetDate,toggleStreak:()=>preferences({hideStreak:!hideStreak.value}),connect}
})
