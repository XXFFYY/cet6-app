<script setup lang="ts">
import { ensureVocabularyDayTargets } from '../services/storage'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { useShanbayStore } from '../stores/shanbayStore'
import { useVocabularyHubStore } from '../stores/vocabularyHubStore'
import { useVocabularyNotebookStore } from '../stores/vocabularyNotebookStore'
import { clearAllVocabulary, removeWordFromNotebook, type WordEntry } from '../services/storage'
import { isWordDue } from '../services/ebbinghaus'
import type { VocabularySourceContext } from '../types/paper'
import type { VocabularyTrack } from '../types/vocabularyHub'
import type { ShanbayWord } from '../types/shanbay'
import { ArrowLeft } from 'lucide-vue-next'
import VocabularyTrackSwitch from './VocabularyTrackSwitch.vue'
import VocabularyNotebookPane from './VocabularyNotebookPane.vue'
import CoreVocabularyPane from './CoreVocabularyPane.vue'
import VocabularyTaskHost from './VocabularyTaskHost.vue'
import '../styles/study.css'

const store=usePaperStore(),core=useShanbayStore(),hub=useVocabularyHubStore(),notebook=useVocabularyNotebookStore()
const returning=store.vocabularyReturnState, resumeState=ref(store.reviewResumeState), intent=store.vocabularyEntryIntent
if(returning?.hub)hub.restore(returning.hub)
else if(returning){const legacy=hub.snapshot();legacy.activeTrack='notebook';legacy.notebook={...legacy.notebook,query:returning.searchQuery,filter:returning.selectedTag,batchSize:returning.batchSize,anchor:{offset:0,scrollTop:returning.scrollTop}};hub.restore(legacy)}
else if(intent)hub.state.activeTrack=intent.track
else hub.state.activeTrack='core'
if(resumeState.value?.modalOpen)hub.state.activeTrack='notebook'
const viewReady=ref(false)
const listOpen=ref(!!returning?.listOpen || !!returning?.triggerId || !!intent?.focusWordId)
const overviewScrollTop=ref(0)
let previewWordId:string|undefined
const container=ref<HTMLElement|null>(null),mutating=ref(false),actionError=ref(''),preview=ref<WordEntry|null>(null)
const reviewWords=ref<WordEntry[]|null>(resumeState.value?.modalOpen?resumeState.value.queue:null),isEarlyReview=ref(resumeState.value?.isEarly||false)
const taskOpen=computed(()=>!!reviewWords.value||core.showStudy||!!preview.value||store.contextJumpLoading)
let disconnect: (()=>void)|undefined,scrollTimer:ReturnType<typeof setTimeout>|undefined,disposed=false,restoring=false,restoreVersion=0
let pendingRestore:{track:VocabularyTrack;focusWord?:string;preservePosition:boolean}|undefined
function captureAnchor(){
  if(!listOpen.value)return
  const list=container.value;if(!list||restoring)return
  if(list.scrollTop===0){hub.state[hub.state.activeTrack].anchor={offset:0,scrollTop:0};return}
  const bounds=list.getBoundingClientRect(),word=[...list.querySelectorAll<HTMLElement>('[data-testid="vocabulary-list"] [data-word-id]')].find(el=>el.getBoundingClientRect().bottom>bounds.top&&el.getBoundingClientRect().top<bounds.bottom)
  hub.state[hub.state.activeTrack].anchor={id:word?.dataset.wordId,offset:word?word.getBoundingClientRect().top-bounds.top:0,scrollTop:list.scrollTop}
}
async function restoreAnchor(focusWord?:string,preservePosition=false){
  const track=hub.state.activeTrack,version=++restoreVersion
  pendingRestore=undefined;restoring=true
  // Browsing a new overview must not replay a previous visit's list position.
  if(!focusWord&&!preservePosition){hub.state[track].anchor={offset:0,scrollTop:0};if(container.value)container.value.scrollTop=0}
  await nextTick();if(disposed||version!==restoreVersion||track!==hub.state.activeTrack)return
  if((focusWord||preservePosition)&&((track==='notebook'&&notebook.loading)||(track==='core'&&!core.book))){pendingRestore={track,focusWord,preservePosition};restoring=false;return}
  const list=container.value,anchor=hub.state[track].anchor
  if(list){const id=focusWord||(preservePosition&&anchor.scrollTop>0?anchor.id:undefined),row=id?[...list.querySelectorAll<HTMLElement>('[data-word-id]')].find(el=>el.dataset.wordId===id):undefined
    if(row)list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top-(preservePosition&&id===anchor.id?anchor.offset:20)
    else if(preservePosition)list.scrollTop=anchor.scrollTop
    else {list.scrollTop=0;hub.state[track].anchor={offset:0,scrollTop:0}}
    if(focusWord)row?.focus({preventScroll:true})
  }
  await nextTick();if(version===restoreVersion)restoring=false
}
function restorePendingAnchor(){const pending=pendingRestore;if(pending?.track===hub.state.activeTrack)void restoreAnchor(pending.focusWord,pending.preservePosition)}
function cancelRestore(){restoreVersion++;pendingRestore=undefined;restoring=false}
function scroll(){clearTimeout(scrollTimer);scrollTimer=setTimeout(captureAnchor,100)}
async function switchTrack(track:VocabularyTrack){if(taskOpen.value||track===hub.state.activeTrack)return;clearTimeout(scrollTimer);cancelRestore();captureAnchor();listOpen.value=false;overviewScrollTop.value=0;hub.state.activeTrack=track;actionError.value='';if(track==='core'&&!core.book&&!core.loading)void core.hydrate();await nextTick();if(container.value)container.value.scrollTop=0}
async function openList(){
  if(taskOpen.value)return
  overviewScrollTop.value=container.value?.scrollTop||0
  listOpen.value=true
  await restoreAnchor(undefined,true)
  container.value?.querySelector<HTMLElement>('#vocabulary-list-title')?.focus({preventScroll:true})
}
async function closeList(){
  if(taskOpen.value)return
  clearTimeout(scrollTimer);cancelRestore();captureAnchor();listOpen.value=false
  await nextTick()
  if(container.value)container.value.scrollTop=overviewScrollTop.value
  container.value?.querySelector<HTMLElement>(`[data-testid="view-${hub.state.activeTrack==='core'?'core':'notebook'}-words"]`)?.focus({preventScroll:true})
}
async function openWordPreview(word:ShanbayWord){
  if(taskOpen.value)return
  clearTimeout(scrollTimer);captureAnchor();previewWordId=word.vocabulary_id
  await core.start(1,word.vocabulary_id)
  if(!core.showStudy)previewWordId=undefined
}
function query(track:VocabularyTrack,value:string){hub.state[track].query=value;if(track==='core')hub.state.core.page=0;hub.state[track].anchor={offset:0,scrollTop:0};void nextTick(()=>{if(container.value)container.value.scrollTop=0})}
async function filter(track:VocabularyTrack,value:string){
  const scrollTop=container.value?.scrollTop||0
  if(track==='notebook')hub.state.notebook.filter=value as typeof hub.state.notebook.filter
  else{hub.state.core.filter=value as typeof hub.state.core.filter;hub.state.core.page=0}
  await nextTick()
  if(container.value)container.value.scrollTop=scrollTop
  captureAnchor()
}
async function stage(value:number|null){const top=container.value?.scrollTop||0;hub.state.notebook.stage=value;await nextTick();if(container.value)container.value.scrollTop=top;captureAnchor()}
function page(value:number){hub.state.core.page=value;hub.state.core.anchor={offset:0,scrollTop:0};void restoreAnchor()}
function rememberVocabularyView(word?:string){captureAnchor();store.vocabularyReturnState={listOpen:listOpen.value,searchQuery:hub.state.notebook.query,selectedTag:hub.state.notebook.filter,batchSize:hub.state.notebook.batchSize,scrollTop:container.value?.scrollTop||0,hub:hub.snapshot(),triggerId:word}}
async function viewContext(source:VocabularySourceContext,word:string){if(store.contextJumpLoading)return;rememberVocabularyView(word);if(!await store.jumpToContextSource(source,word)){actionError.value=store.contextLocationError;store.vocabularyReturnState=null}}
async function startReview(early=false){
  if(taskOpen.value||notebook.loading||notebook.error||mutating.value)return
  notebook.now=Date.now();const source=early?[...notebook.words].sort((a,b)=>Number(a.stage===6)-Number(b.stage===6)||(a.last_reviewed_at||0)-(b.last_reviewed_at||0)||a.added_at-b.added_at):notebook.words.filter(word=>isWordDue(word,notebook.now)).sort((a,b)=>(a.next_review_at||0)-(b.next_review_at||0)||a.added_at-b.added_at)
  if(!source.length)return
  try{await ensureVocabularyDayTargets('notebook',early?[]:source.map(w=>w.word))}catch{actionError.value='今日计划暂时无法保存，请重试。';return}
  if(disposed||taskOpen.value)return
  captureAnchor();resumeState.value=null;isEarlyReview.value=early;reviewWords.value=(intent?.wordIds && intent.action==='start-review' ? source.filter(word=>intent.wordIds!.includes(word.word)) : source).slice(0,hub.state.notebook.batchSize)
}
function closeReview(){reviewWords.value=null;resumeState.value=null;store.reviewResumeState=null;void notebook.refresh()}
async function startStudy(wordId?:string){if(taskOpen.value)return;captureAnchor();await core.start(hub.state.core.batchSize,wordId)}
async function resizeStudyBatch(size:number){
  const previous=hub.state.core.batchSize
  hub.state.core.batchSize=size
  const result=await core.resizeSession(size)
  if(!result.ok)hub.state.core.batchSize=previous
}
async function handleDelete(word:string){if(mutating.value)return;mutating.value=true;try{await removeWordFromNotebook(word);await notebook.refresh()}catch{actionError.value='删除失败，请重试。'}finally{mutating.value=false}}
async function clear(){if(!notebook.words.length||mutating.value||!confirm(`确定清空 ${notebook.words.length} 个个人生词及复习记录？核心词书学习进度会保留。此操作无法撤销。`))return;mutating.value=true;try{await clearAllVocabulary();await notebook.refresh()}catch{actionError.value='清空失败，请重试。'}finally{mutating.value=false}}
function download(content:string,type:string,filename:string){const url=URL.createObjectURL(new Blob([content],{type}));const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();URL.revokeObjectURL(url)}
function exportJSON(){if(notebook.words.length)download(JSON.stringify(notebook.words,null,2),'application/json',`CET6_Vocabulary_Backup_${new Date().toISOString().slice(0,10)}.json`)}
function exportAnki(){const escape=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/[\t\r\n]+/g,' ');if(notebook.words.length)download(notebook.words.map(item=>`${escape(item.word)}\t${escape(item.sense_zh)}<br><br><i>例句语境：</i>${escape(item.sentence_context)}\tCET6_Master`).join('\n'),'text/tab-separated-values;charset=utf-8',`CET6_Vocabulary_${new Date().toISOString().slice(0,10)}.tsv`)}
watch(()=>!!reviewWords.value||core.showStudy||!!preview.value,async(open,old)=>{
  if(!old||open||!listOpen.value)return
  await restoreAnchor(undefined,true)
  if(previewWordId){
    container.value?.querySelector<HTMLElement>(`[data-word-id="${CSS.escape(previewWordId)}"]`)?.focus({preventScroll:true})
    previewWordId=undefined
  }
  if(document.activeElement===document.body)container.value?.querySelector<HTMLElement>('[data-testid="vocabulary-search"]')?.focus({preventScroll:true})
})
watch(()=>core.loading,loading=>{if(!loading)restorePendingAnchor()})
watch(()=>notebook.loading,loading=>{if(!loading)restorePendingAnchor()})
onMounted(async()=>{
  store.reviewResumeState=null;store.vocabularyReturnState=null;store.vocabularyEntryIntent=null
  disconnect=notebook.connect()
  void core.hydrate().then(async()=>{
    // Older releases saved a next-group preference. Apply it to the resumed main group once.
    if(disposed||returning||resumeState.value?.modalOpen||intent||hub.state.activeTrack!=='core'||!core.session?.queueIds.length||core.session.planMode==='preview'||(core.session.newWordBase===hub.state.core.batchSize&&core.session.batchSemantics==='new-base-v1'&&core.session.studyRatio===core.studyRatio))return
    await core.resizeSession(hub.state.core.batchSize)
    if(!disposed&&!listOpen.value)await restoreAnchor()
  })
  await notebook.refresh();if(disposed)return;await restoreAnchor(returning?.triggerId,!!returning?.triggerId||!!resumeState.value?.modalOpen);viewReady.value=true
  if(returning?.triggerId)container.value?.querySelector<HTMLElement>('[data-word-id='+CSS.escape(returning.triggerId)+']')?.focus({preventScroll:true})
  if(returning||resumeState.value?.modalOpen||!intent)return
  if(intent.action==='start-review'){if(intent.count)hub.state.notebook.batchSize=intent.count;startReview()}
  else if(intent.action==='start-study'){await core.hydrate();if(!disposed)await core.start(intent.count || 10,undefined,intent.wordIds)}
  else if(intent.action==='resume-study'){await core.hydrate();if(!disposed)await startStudy()}
  else if(intent.focusWordId)await restoreAnchor(intent.focusWordId)
})
onBeforeUnmount(()=>{captureAnchor();disposed=true;clearTimeout(scrollTimer);disconnect?.()})
</script>
<template>
  <div ref="container" class="vocab-container study-theme" data-testid="vocabulary-scroller" @scroll.passive="scroll">
    <div class="vocab-content vocabulary-hub" data-testid="vocabulary-hub" :data-track="hub.state.activeTrack" :data-ready="viewReady" :data-page="listOpen?'list':'overview'" :aria-busy="!viewReady"><header v-if="!listOpen" class="vocab-header"><h1>词汇中心</h1><p>在真题中巩固词义，也按计划学习核心词。</p></header>
      <header v-if="listOpen" class="vocabulary-browse-header"><button type="button" class="vocabulary-browse-back" @click="closeList"><ArrowLeft :size="18" aria-hidden="true" />返回词汇主页</button><h1 id="vocabulary-list-title" tabindex="-1">{{ hub.state.activeTrack==='core' ? (core.book?.book_name||'核心词书') : '我的生词' }}</h1></header>
      <VocabularyTrackSwitch v-if="!listOpen" :model-value="hub.state.activeTrack" :notebook-due="notebook.stats.due" :core-learned="core.stats.started" @update:model-value="switchTrack" />
      <VocabularyNotebookPane v-if="hub.state.activeTrack==='notebook'" :browsing="listOpen" @browse="openList" :state="hub.state.notebook" :words="notebook.words" :stats="notebook.stats" :loading="notebook.loading" :error="notebook.error||actionError" :mutating="mutating" :now="notebook.now" :core-learned="core.stats.started" :core-total="core.book?.words.length||core.activeBookMeta.wordCount" :context-loading="store.contextJumpLoading" @query="query('notebook',$event)" @filter="filter('notebook',$event)" @stage="stage" @batch="hub.state.notebook.batchSize=$event" @review="startReview" @retry="notebook.refresh" @core="switchTrack('core')" @reading="store.pushNav('reading')" @context="viewContext" @book-context="captureAnchor();preview=$event" @delete="handleDelete" @clear="clear" @anki="exportAnki" @backup="exportJSON" />
      <CoreVocabularyPane v-else :browsing="listOpen" @browse="openList" @preview="openWordPreview" :state="hub.state.core" :study-ratio="core.studyRatio" :book="core.book" :progress="core.progress" :stats="core.stats" :loading="core.loading" :saving="core.saving" :error="core.error" :resize-notice="core.resizeNotice" :session="core.session" :daily="core.todayDaily" :daily-due="core.dailyPlan.dueCount" :extra="core.dailyPlan.extra" :due-count="notebook.stats.due" :membership="word=>notebook.membership(word,core.activeBookId)" @book-changed="restoreAnchor()" @query="query('core',$event)" @filter="filter('core',$event)" @page="page" @batch="resizeStudyBatch" @ratio="core.setStudyRatio" @study="startStudy" @retry="core.hydrate" @notebook="switchTrack('notebook')" />
    </div>
  </div>
  <VocabularyTaskHost :review-words="reviewWords" :early="isEarlyReview" :resume="resumeState" :core-open="core.showStudy" :preview="preview" @close-review="closeReview" @reviewed="notebook.apply" @context="rememberVocabularyView" @notebook="notebook.refresh" @close-preview="preview=null" />
</template>
<style scoped>
.vocab-container{flex:1;min-height:0;overflow-y:auto;overflow-anchor:none;padding:24px 20px 32px;background:var(--study-canvas);color:var(--study-label);}.vocab-content{max-width:600px;min-height:100%;margin:0 auto;background:var(--study-canvas);color:var(--study-label);}.vocab-header h1{font:600 1.75rem/1.214 var(--study-font-serif);}.vocab-header p{font-size:.9375rem;line-height:1.467;color:var(--study-secondary-label);margin-top:8px;}
.vocabulary-browse-header{position:sticky;top:0;z-index:2;margin-bottom:20px;padding-bottom:8px;background:var(--study-canvas);}.vocabulary-browse-back{display:inline-flex;align-items:center;gap:8px;min-height:44px;color:var(--study-link);font-size:.875rem;}.vocabulary-browse-header h1{margin-top:12px;font:600 1.5rem/1.3 var(--study-font-serif);outline:none;overflow-wrap:anywhere;}
@media(max-width:350px){.vocab-container{padding-inline:16px;}}
</style>
