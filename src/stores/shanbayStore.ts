import { computed, shallowRef, ref, onScopeDispose, toRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { loadShanbayBook, SHANBAY_BOOK_ID, shanbayStatus, shanbaySessionWordKind, createShanbaySession, resizeShanbaySession, calculateBatchSplit, validShanbayProgress, normalizeShanbayDaily, normalizeShanbayProgress, shanbayDailyPlan, localStudyDate, validStudyRatio, continueShanbayBatch, reviewWeakShanbayWords, expiredShanbaySession, normalizeShanbaySession, isShanbaySessionComplete, type ShanbayStudyRatio } from '../services/shanbay'
import { useVocabularyHubStore } from './vocabularyHubStore'
import { getActiveBookId, setActiveBookId, getBuiltinBookMeta, loadVocabularyBook } from '../services/vocabularyBooks'
import { prepareShanbayAdvance } from '../services/shanbay'
import { preloadStudyWordAudios } from '../services/shanbayAudio'
import { confusingWords } from '../services/confusingWords'
import { normalizeConfusingWord } from '../services/confusingWordsValidation'
import type { ConfusingWordVM } from '../types/confusingWords'
import { registerConfusingDefinitions } from '../services/confusingWordsValidation'
import { getStorageGeneration, getShanbayStudyData, syncShanbayInitialProgress, saveShanbayStudySession, recordShanbayStudyRating, saveShanbayPresentation, StaleStudyAction, commitShanbayAdvance, getShanbayDailyState, saveShanbayHint,finishShanbayStudySession,ensureVocabularyDayTargets } from '../services/storage'
import type { ShanbayBook, ShanbayProgress, ShanbayRating, ShanbayStudySession, StudyActionContext, StudyMutation, StudyResult, ShanbayDailyState, StudyAccent } from '../types/shanbay'

export const useShanbayStore = defineStore('shanbay', () => {
  const hub = useVocabularyHubStore(), studyRatio = toRef(hub, 'studyRatio')
  const activeBookId = ref(getActiveBookId())
  const activeBookMeta = computed(() => getBuiltinBookMeta(activeBookId.value) || { id:activeBookId.value, title:book.value?.book_name || '自定义词书', wordCount:book.value?.words.length || 0, builtin:false })
  const book = shallowRef<ShanbayBook | null>(null)
  const clock = ref(Date.now())
  let dailyReadVersion=0
  const daily = shallowRef<ShanbayDailyState>(normalizeShanbayDaily(null))
  const todayDaily = computed(() => normalizeShanbayDaily(daily.value,clock.value))
  const dailyPlan = computed(() => book.value ? shanbayDailyPlan(book.value,progress.value,todayDaily.value,clock.value) : {dueCount:0,extra:false,reviewRemaining:120,newRemaining:40})
  async function refreshDaily() {
    if(saving.value||loading.value||previewReturnState)return
    if(needsNewDay()){
      const bookId=activeBookId.value
      saving.value=true;mutation.value='closing';error.value=''
      try{
        const result=await readBookState(bookId)
        if(bookId===activeBookId.value){applyBookState(result);showStudy.value=false;resizeNotice.value=''}
      }catch{error.value='跨天归档暂未保存，请重试；已有评分保留。'}
      finally{saving.value=false;mutation.value='idle'}
      return
    }
    clock.value=Date.now()
    const version=++dailyReadVersion,bookId=activeBookId.value
    try { const result=await getShanbayDailyState(bookId);if(version===dailyReadVersion&&bookId===activeBookId.value&&result.date===localStudyDate()){clock.value=Date.now();daily.value=result} } catch { /* Checklist is retried atomically on the next completion. */ }
  }
  const dailyTimer=setInterval(() => {if(needsNewDay())void refreshDaily();else clock.value=Date.now()},30_000)
  const onVisible=()=>{if(!document.hidden)void refreshDaily()}
  document.addEventListener('visibilitychange',onVisible);window.addEventListener('focus',onVisible)
  onScopeDispose(()=>{clearInterval(dailyTimer);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('focus',onVisible)})
  const progress = shallowRef<Record<string, ShanbayProgress>>({})
  const session = shallowRef<ShanbayStudySession | null>(null)
  const suspendedSession = shallowRef<ShanbayStudySession | null>(null)
  // A book preview borrows the study UI without writing either saved queue.
  let previewReturnState:{session:ShanbayStudySession|null;suspended:ShanbayStudySession|null}|null=null
  function needsNewDay(){const now=Date.now();return localStudyDate(clock.value)!==localStudyDate(now)||expiredShanbaySession(session.value,now)||expiredShanbaySession(suspendedSession.value,now)}
  const newDayResult=():StudyResult=>({ok:false,kind:'stale',message:error.value||'已跨入新的一天，请开始今日学习。'})
  const loading = ref(false), saving = ref(false), error = ref(''), showStudy = ref(false)
  const resizeNotice = ref('')
  const mutation = ref<StudyMutation>('idle')
  let controller: AbortController | null = null
  const actionContext = computed<StudyActionContext | null>(() => session.value?.queueIds[0] && !session.value.checkpointReview ? { sessionId: session.value.id, vocabularyId: session.value.queueIds[0], revision: session.value.revision || 0 } : null)
  let loadingPromise: Promise<void> | null = null
  let hydrationVersion = 0
  const wordsById = computed(() => new Map(book.value?.words.map(word => [word.vocabulary_id, word]) || []))
  const preloadAccent=ref<StudyAccent>('us')
  try{if(JSON.parse(localStorage.getItem('cet6-study-presentation')||'{}').accent==='uk')preloadAccent.value='uk'}catch{}
  let preloadController:AbortController|null=null
  const audioWindowIds=computed(()=>{
    if(!book.value)return []
    const current=session.value?.queueIds.length?session.value:createShanbaySession(book.value,progress.value,hub.state.core.batchSize,undefined,todayDaily.value,clock.value,studyRatio.value)
    return current.queueIds.slice(0,30)
  })
  function preloadAudios(accent=preloadAccent.value){
    preloadAccent.value=accent;preloadController?.abort()
    if(typeof AbortController==='undefined')return
    preloadController=new AbortController()
    const words=audioWindowIds.value.map(id=>wordsById.value.get(id)).filter((word):word is NonNullable<typeof word>=>!!word)
    void preloadStudyWordAudios(words,accent,preloadController.signal).catch(()=>{})
  }
  watch(()=>`${book.value?.book_id}:${preloadAccent.value}:${audioWindowIds.value.join(',')}`,()=>preloadAudios(),{flush:'post'})
  onScopeDispose(()=>preloadController?.abort())
  const currentWord = computed(() => session.value?.checkpointReview ? undefined : wordsById.value.get(session.value?.queueIds[0] || ''))
  const confusingAnalysis=shallowRef<ConfusingWordVM>({phase:'unavailable',result:null})
  let confusingVersion=0,confusingEnabled=false,confusingBook='',confusingDate=''
  async function loadCurrentConfusingWord(){
    const version=++confusingVersion,word=currentWord.value?.word
    if(!showStudy.value||!word){confusingAnalysis.value={phase:'unavailable',result:null};return}
    const cached=confusingWords.peek(word)
    confusingAnalysis.value=cached?{phase:'ready',result:cached}:{phase:'loading',result:null}
    try{
      const result=cached || await confusingWords.get(word,true)
      if(version===confusingVersion&&showStudy.value&&normalizeConfusingWord(currentWord.value?.word)===normalizeConfusingWord(word))confusingAnalysis.value={phase:result?'ready':'unavailable',result}
    }catch{if(version===confusingVersion)confusingAnalysis.value={phase:'unavailable',result:null}}
  }
  function precacheConfusingWords(){
    if(!book.value)return
    confusingEnabled=true;confusingBook=book.value.book_id;confusingDate=localStudyDate(clock.value)
    const plan=shanbayDailyPlan(book.value,progress.value,todayDaily.value,clock.value)
    const words=[...(session.value?.wordIds||[]).map(id=>wordsById.value.get(id)?.word||''),...plan.candidates.map(word=>word.word)]
    void confusingWords.preload(words).catch(()=>{})
  }
  watch(()=>`${showStudy.value}:${currentWord.value?.word||''}`,()=>{void loadCurrentConfusingWord()},{flush:'post'})
  watch(()=>showStudy.value&&session.value?`${activeBookId.value}:${session.value.id}`:'',key=>{if(key)precacheConfusingWords()},{flush:'post'})
  const onConfusingOnline=()=>{if(confusingEnabled){confusingWords.retryUnavailable();precacheConfusingWords();void loadCurrentConfusingWord()}}
  window.addEventListener('online',onConfusingOnline)
  onScopeDispose(()=>{confusingVersion++;window.removeEventListener('online',onConfusingOnline)})
  const currentProficiency = computed(() => currentWord.value ? progress.value[currentWord.value.vocabulary_id]?.proficiency || 0 : 0)
  const hasResume = computed(() => !!session.value?.queueIds.length)
  const stats = computed(() => {
    const result = { total: book.value?.words.length || 0, learning: 0, mastered: 0, unlearned: 0, started: 0, percent: 0 }
    for (const word of book.value?.words || []) result[shanbayStatus(word, progress.value)]++
    result.started = result.learning + result.mastered
    result.percent = result.total ? Math.round(result.started / result.total * 100) : 0
    return result
  })

  const onCloudImport = () => { if (!showStudy.value && !saving.value && book.value) void hydrate().catch(() => {}) }
  window.addEventListener('cet6:study-data-imported', onCloudImport)
  onScopeDispose(() => window.removeEventListener('cet6:study-data-imported', onCloudImport))
  onScopeDispose(() => { hydrationVersion++; controller?.abort(); preloadController?.abort() })
  async function readBookState(bookId:string) {
    const generation = getStorageGeneration()
    const assertCurrent = () => { if (generation !== getStorageGeneration()) throw new Error('学习身份已切换') }
    const asset=await loadVocabularyBook(bookId)
    assertCurrent()
    const local=await getShanbayStudyData(bookId,asset)
    assertCurrent()
    if(!local.seeded)local.progress=await syncShanbayInitialProgress(asset)
    const ids=new Set(asset.words.map(word=>word.vocabulary_id))
    const validSession=(saved:ShanbayStudySession|null)=>saved&&saved.bookId===bookId&&Array.isArray(saved.wordIds)&&Array.isArray(saved.queueIds)
      &&Array.isArray(saved.completedIds)&&Array.isArray(saved.repeatedIds)&&saved.wordIds.every(id=>ids.has(id))
      &&saved.queueIds.every(id=>saved.wordIds.includes(id))&&saved.completedIds.every(id=>saved.wordIds.includes(id))?saved:null
    let current=validSession(local.session),suspended=validSession(local.suspendedSession)
    if(!current?.queueIds.length&&suspended){current=suspended;suspended=null;await saveShanbayStudySession(current,null)}
    // Reconcile old borrowed quotas without removing the active card or any graded word.
    const rebalance=(saved:ShanbayStudySession|null)=>{
      if(!saved?.queueIds.length || saved.planMode==='preview' || ![10,15,20,30,40].includes(saved.newWordBase || 0))return saved
      const ratio=validStudyRatio(saved.studyRatio)?saved.studyRatio:'1:3',split=calculateBatchSplit(saved.newWordBase!,ratio)
      const reviews=saved.wordIds.filter(id=>shanbaySessionWordKind(saved,id,local.progress)==='review').length
      if(reviews<=split.review && saved.wordIds.length-reviews<=split.newWords)return saved
      const next=resizeShanbaySession(asset,local.progress,saved,saved.newWordBase!,local.daily,Date.now(),ratio)
      return next.wordIds.length===saved.wordIds.length && next.wordIds.every((id,index)=>id===saved.wordIds[index])?saved:next
    }
    const adjusted=rebalance(current),adjustedSuspended=rebalance(suspended)
    if(current && (adjusted!==current || adjustedSuspended!==suspended)){
      const next=adjusted===current?{...current,revision:(current.revision||0)+1}:adjusted!
      await saveShanbayStudySession(next,adjustedSuspended,{sessionId:current.id,vocabularyId:current.queueIds[0]||'',revision:current.revision||0})
      current=next;suspended=adjustedSuspended
    }
    return {asset,local,current,suspended,ids}
  }
  function applyBookState(result:Awaited<ReturnType<typeof readBookState>>) {
    registerConfusingDefinitions(result.asset.words)
    book.value=result.asset;dailyReadVersion++;clock.value=Date.now();daily.value=normalizeShanbayDaily(result.local.daily,clock.value)
    progress.value=Object.fromEntries(Object.entries(result.local.progress).filter(([id,entry])=>result.ids.has(id)&&validShanbayProgress(id,entry)).map(([id,entry])=>[id,normalizeShanbayProgress(entry)]))
    session.value=result.current;suspendedSession.value=result.suspended
    if(confusingEnabled){
      if(confusingBook!==result.asset.book_id)confusingEnabled=false
      else if(confusingDate!==localStudyDate(clock.value))precacheConfusingWords()
    }
  }
  function hydrate(bookId=activeBookId.value): Promise<void> {
    if(bookId!==activeBookId.value)return switchBook(bookId).then(()=>{})
    if (loadingPromise) return loadingPromise
    const version=++hydrationVersion
    loading.value = true; error.value = ''
    loadingPromise = (async () => {
      try {
        let result:Awaited<ReturnType<typeof readBookState>>
        try{result=await readBookState(bookId)}catch(cause){
          // A deleted custom book is a stale preference, rather than a broken default book.
          if(!getBuiltinBookMeta(bookId)&&cause instanceof Error&&cause.message.startsWith('自定义词书已删除')){
            result=await readBookState(SHANBAY_BOOK_ID)
            if(version===hydrationVersion){setActiveBookId(SHANBAY_BOOK_ID);activeBookId.value=SHANBAY_BOOK_ID}
          }else throw cause
        }
        if(version===hydrationVersion)applyBookState(result)
      } catch (cause) { if(version===hydrationVersion)error.value = cause instanceof Error ? cause.message : '词书读取失败，请重试。' }
      finally { if(version===hydrationVersion){loading.value = false; loadingPromise = null} }
    })()
    return loadingPromise
  }

  async function switchBook(bookId:string):Promise<boolean> {
    if(saving.value||showStudy.value){error.value='请先结束当前学习，再更换词书。';return false}
    if(bookId===activeBookId.value&&book.value?.book_id===bookId&&!loading.value)return true
    const version=++hydrationVersion
    loading.value=true;loadingPromise=null;error.value=''
    try{
      const result=await readBookState(bookId)
      if(version!==hydrationVersion)return false
      // Persist only after a complete load. Failures leave the previous book usable.
      setActiveBookId(bookId);activeBookId.value=bookId;applyBookState(result)
      resizeNotice.value='';showStudy.value=false
      hub.state.core.page=0;hub.state.core.query='';hub.state.core.filter='all';hub.state.core.anchor={offset:0,scrollTop:0}
      return true
    }catch(cause){if(version===hydrationVersion)error.value=cause instanceof Error?cause.message:'更换词书失败，请重试。';return false}
    finally{if(version===hydrationVersion)loading.value=false}
  }

  async function syncFromShanbayBook(): Promise<void> {
    if (saving.value || loading.value || showStudy.value) return
    saving.value = true; error.value = ''
    try {
      const asset = book.value || await loadShanbayBook(activeBookId.value)
      await syncShanbayInitialProgress(asset)
      await hydrate()
    } catch { error.value = '扇贝档案同步失败，请重试；已有学习进度保留。' }
    finally { saving.value = false }
  }

  async function start(count: number, wordId?: string, plannedWordIds?: string[]) {
    if (!book.value || loading.value || saving.value || showStudy.value || (wordId && !wordsById.value.has(wordId))) return
    const previewId=wordId || (session.value?.planMode==='preview' ? session.value.queueIds[0] : undefined)
    if(previewId){
      previewReturnState={session:session.value,suspended:suspendedSession.value}
      error.value='';resizeNotice.value=''
      session.value=createShanbaySession(book.value,progress.value,1,previewId,todayDaily.value,Date.now(),studyRatio.value)
      showStudy.value=true
      return
    }
    saving.value = true; error.value = ''; resizeNotice.value = ''
    try {
      // Reopening observes another tab's committed revision instead of restoring stale memory.
      await hydrate()
      if (error.value) throw new Error(error.value)
      if (!book.value) throw new Error('词书尚未就绪。')
      const todayPlan=shanbayDailyPlan(book.value,progress.value,todayDaily.value,clock.value)
      // Freeze the actual daily pool before opening a study group.
      const pendingGood=[session.value,suspendedSession.value].filter(s=>s?.rating==='good'&&s.planMode==='daily'&&s.queueIds[0]).map(s=>s!.queueIds[0]!)
      await ensureVocabularyDayTargets(book.value.book_id,[...todayPlan.candidates.map(word=>word.vocabulary_id),...todayDaily.value.reviewedIds,...todayDaily.value.newLearnedIds,...pendingGood],clock.value)
      if (plannedWordIds && (!plannedWordIds.length || !plannedWordIds.every(id=>wordsById.value.has(id)))) throw new Error('词组已失效。')
      const plannedSession = plannedWordIds ? [session.value,suspendedSession.value].find(saved=>saved?.queueIds.length && saved.wordIds.length===plannedWordIds.length && plannedWordIds.every(id=>saved.wordIds.includes(id))) : null
      const sameGroup = !!plannedSession
      const next = {...(plannedSession || (!wordId && hasResume.value && !plannedWordIds ? session.value! : createShanbaySession(book.value, progress.value, count, wordId, todayDaily.value, clock.value, studyRatio.value))),lastOpenedAt:clock.value}
      if (plannedWordIds && !sameGroup) {
        next.wordIds=[...plannedWordIds];next.queueIds=[...plannedWordIds]
        next.wordKinds=Object.fromEntries(plannedWordIds.map(id=>[id,progress.value[id]?'review':'new']))
        Object.assign(next,normalizeShanbaySession(next,progress.value))
      }
      const suspended = next.id!==session.value?.id && hasResume.value ? session.value : suspendedSession.value
      await saveShanbayStudySession(next, suspended, session.value ? { sessionId: session.value.id, vocabularyId: session.value.queueIds[0] || '', revision: session.value.revision || 0 } : null)
      suspendedSession.value = suspended
      session.value = next; showStudy.value = true
    } catch { error.value = '学习进度暂时无法保存，请重试。' }
    finally { saving.value = false }
  }

  function valid(context: StudyActionContext) {
    const current = actionContext.value
    return !!current && current.sessionId === context.sessionId && current.vocabularyId === context.vocabularyId && current.revision === context.revision
  }
  function failed(cause: unknown, message: string): StudyResult {
    const kind = cause instanceof StaleStudyAction ? 'stale' : cause instanceof Error && cause.name === 'AbortError' ? 'aborted' : 'storage'
    error.value = kind === 'stale' ? (cause as Error).message : kind === 'aborted' ? '未提交操作已取消，已有进度保留。' : message
    return { ok: false, kind, message: error.value }
  }
  async function resizeSession(count: number, ratio = studyRatio.value): Promise<StudyResult> {
    if(session.value?.planMode==='preview')return {ok:false,kind:'stale',message:'预览不修改学习批次。'}
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if (![10, 15, 20, 30, 40].includes(count) || !validStudyRatio(ratio) || loading.value || saving.value) return { ok: false, kind: 'stale', message: '请等待当前操作保存后再调整新学词数。' }
    if (!session.value?.queueIds.length) { resizeNotice.value = ''; return { ok: true, revision: session.value?.revision || 0 } }
    if (!book.value || !actionContext.value) return { ok: false, kind: 'stale', message: '词书尚未就绪。' }
    const current = session.value, context = { ...actionContext.value }
    saving.value = true; mutation.value = 'resizing'; error.value = ''; resizeNotice.value = ''
    try {
      const local = await getShanbayStudyData(current.bookId)
      if (!local.session || local.session.id !== context.sessionId || local.session.queueIds[0] !== context.vocabularyId || (local.session.revision || 0) !== context.revision) throw new StaleStudyAction()
      clock.value = Date.now()
      const next = resizeShanbaySession(book.value, local.progress, local.session, count, local.daily, clock.value, ratio)
      if (next !== local.session) await saveShanbayStudySession(next, local.suspendedSession, context)
      session.value = next; suspendedSession.value = local.suspendedSession
      dailyReadVersion++; daily.value = local.daily
      const target = calculateBatchSplit(count, ratio).total
      if (next.wordIds.length > target) resizeNotice.value = `已完成、已自评及重测词已保留，本组共 ${next.wordIds.length} 词。`
      else if (next.wordIds.length < target) resizeNotice.value = `可补充词不足，本组共 ${next.wordIds.length} 词。`
      return { ok: true, revision: next.revision || 0 }
    } catch (cause) { return failed(cause, '词数调整未保存，请重试；当前组与学习记录已保留。') }
    finally { saving.value = false; mutation.value = 'idle' }
  }
  async function setStudyRatio(ratio: ShanbayStudyRatio): Promise<StudyResult> {
    if (!validStudyRatio(ratio) || loading.value || saving.value) return { ok: false, kind: 'stale', message: '请等待当前操作保存后再调整比例。' }
    if (session.value?.queueIds.length && session.value.planMode !== 'preview') {
      const result = await resizeSession(session.value.newWordBase || hub.state.core.batchSize, ratio)
      if (!result.ok) return result
    }
    hub.setStudyRatio(ratio)
    return { ok: true, revision: session.value?.revision || 0 }
  }
  async function grade(rating: ShanbayRating, context: StudyActionContext, correcting: boolean): Promise<StudyResult> {
    if(session.value?.planMode==='preview')return {ok:false,kind:'stale',message:'预览无需自评。'}
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if (!valid(context) || saving.value || !session.value || session.value.checkpointReview || session.value.revealed !== correcting) return { ok: false, kind: 'stale', message: '此操作已过期。' }
    saving.value = true; mutation.value = correcting ? 'correcting' : 'rating'; error.value = ''; controller = new AbortController()
    try {
      const result = await recordShanbayStudyRating(session.value, rating, context, correcting, controller.signal)
      progress.value = { ...progress.value, [result.entry.vocabularyId]: result.entry }; session.value = result.session
      return { ok: true, revision: result.session.revision || 0 }
    } catch (cause) { return failed(cause, correcting ? '修正未保存，请重试。' : '自评未保存，请重试。') }
    finally { saving.value = false; mutation.value = 'idle'; controller = null }
  }
  async function rate(rating: ShanbayRating, context = actionContext.value): Promise<StudyResult> {
    return context ? grade(rating, context, false) : { ok: false, kind: 'stale', message: '没有当前单词。' }
  }
  async function correctRating(rating: ShanbayRating, context = actionContext.value): Promise<StudyResult> {
    return context ? grade(rating, context, true) : { ok: false, kind: 'stale', message: '没有当前单词。' }
  }
  async function advance(context = actionContext.value): Promise<StudyResult> {
    if(session.value?.planMode==='preview')return {ok:false,kind:'stale',message:'请返回词书。'}
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if (!context || !valid(context) || !session.value?.revealed || saving.value) return { ok: false, kind: 'stale', message: '此操作已过期。' }
    const previous=session.value,previousDaily=daily.value
    saving.value = true; mutation.value = 'advancing'; error.value = ''; controller = new AbortController()
    const projected=prepareShanbayAdvance(previous,previousDaily)
    dailyReadVersion++;clock.value=Date.now();session.value=projected.session;daily.value=projected.daily
    try {
      // Commit the original revision, not the optimistic next card. Queue and daily totals stay atomic.
      const result=await commitShanbayAdvance(previous,context,controller.signal)
      session.value=result.session;dailyReadVersion++;daily.value=result.daily;clock.value=Date.now()
      return {ok:true,revision:result.session.revision||0}
    } catch (cause) { session.value=previous;dailyReadVersion++;daily.value=previousDaily;return failed(cause, '进度未保存，已返回原词，请重试。') }
    finally { saving.value = false; mutation.value = 'idle'; controller = null }
  }
  async function transitionCheckpoint(project:(previous:ShanbayStudySession)=>ShanbayStudySession,message:string): Promise<StudyResult> {
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if (!session.value?.checkpointReview || saving.value) return { ok: false, kind: 'stale', message: '当前没有待处理的小结。' }
    const previous=session.value,context={sessionId:previous.id,vocabularyId:previous.queueIds[0]||'',revision:previous.revision||0}
    saving.value = true; mutation.value = 'advancing'; error.value = ''
    controller=new AbortController()
    const next=project(previous);session.value=next
    try {
      await saveShanbayStudySession(next, suspendedSession.value,context,controller.signal)
      return { ok: true, revision: next.revision || 0 }
    } catch (cause) { session.value=previous;return failed(cause,message) }
    finally { saving.value = false; mutation.value = 'idle';controller=null }
  }
  function checkpointContinue(): Promise<StudyResult> {
    return transitionCheckpoint(continueShanbayBatch,'小结未保存，已返回本组回顾，请重试。')
  }
  function checkpointReviewWeak(): Promise<StudyResult> {
    return transitionCheckpoint(reviewWeakShanbayWords,'强化安排未保存，已返回本组回顾，请重试。')
  }
  async function showHint(context=actionContext.value):Promise<StudyResult> {
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if(!context||!valid(context)||!session.value||session.value.revealed||saving.value)return {ok:false,kind:'stale',message:'此操作已过期。'}
    if(session.value.hintShown)return {ok:true,revision:context.revision}
    saving.value=true;mutation.value='hinting';error.value=''
    try { const next=await saveShanbayHint(session.value,context);session.value=next;return {ok:true,revision:next.revision||0} }
    catch(cause){return failed(cause,'例句提示未保存，请重试。')}
    finally{saving.value=false;mutation.value='idle'}
  }
  function abortPending() { controller?.abort() }
  async function savePresentation(presentation: NonNullable<ShanbayStudySession['presentation']>) {
    const current = session.value, context = actionContext.value
    if(current?.planMode==='preview')return
    if (!current || !context || saving.value || context.vocabularyId !== presentation.vocabularyId) return
    await saveShanbayPresentation(current.bookId, context, presentation)
    if (valid(context)) session.value = { ...session.value!, presentation }
  }

  async function finishStudy(pendingDuration?:Promise<void>):Promise<StudyResult> {
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    const previous=session.value
    if(saving.value||loading.value||!showStudy.value||!isShanbaySessionComplete(previous)||previous?.planMode==='preview')return {ok:false,kind:'stale',message:'请先完成本组单词。'}
    saving.value=true;mutation.value='closing';error.value='';controller=new AbortController()
    try{
      const next=await finishShanbayStudySession(previous!,{sessionId:previous!.id,vocabularyId:'',revision:previous!.revision||0},controller.signal)
      session.value=next;await pendingDuration
      return {ok:true,revision:next.revision||0}
    }catch(cause){session.value=previous;showStudy.value=true;return failed(cause,'完成状态未能保存，请重试。')}
    finally{saving.value=false;mutation.value='idle';controller=null}
  }
  async function close(): Promise<StudyResult> {
    if(previewReturnState){
      session.value=previewReturnState.session;suspendedSession.value=previewReturnState.suspended
      previewReturnState=null;error.value='';showStudy.value=false
      return {ok:true,revision:session.value?.revision||0}
    }
    if(needsNewDay()){await refreshDaily();return newDayResult()}
    if (saving.value) return { ok: false, kind: 'stale', message: '正在保存。' }
    if (!suspendedSession.value) { error.value = ''; showStudy.value = false; return { ok: true, revision: session.value?.revision || 0 } }
    saving.value = true; mutation.value = 'closing'; error.value = ''
    try {
      await saveShanbayStudySession(suspendedSession.value, null, actionContext.value || (session.value ? {sessionId:session.value.id,vocabularyId:session.value.queueIds[0]||'',revision:session.value.revision||0} : undefined))
      session.value = suspendedSession.value; suspendedSession.value = null; showStudy.value = false
      return { ok: true, revision: session.value.revision || 0 }
    } catch (cause) { return failed(cause, '原批次暂时无法恢复，请重试；已有学习记录会保留。') }
    finally { saving.value = false; mutation.value = 'idle' }
  }
  return { activeBookId,activeBookMeta,switchBook,book, progress, session, suspendedSession, loading, saving, error, showStudy, currentWord, hasResume, stats, hydrate, syncFromShanbayBook, start, resizeSession, resizeNotice, studyRatio, setStudyRatio, rate, correctRating, advance, checkpointContinue, checkpointReviewWeak, continueNextBatch: checkpointContinue, reviewWeakWords: checkpointReviewWeak, finishStudy, close, mutation, actionContext, abortPending, savePresentation, daily, todayDaily, dailyPlan, currentProficiency, showHint, refreshDaily,preloadAudios,confusingAnalysis }
})
