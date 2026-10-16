<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, NotebookPen } from 'lucide-vue-next'
import ShanbayBookCard from './ShanbayBookCard.vue'
import BookSelectorModal from './BookSelectorModal.vue'
import { useShanbayStore } from '../stores/shanbayStore'
import { deleteCustomBook } from '../services/vocabularyBooks'
import { shanbayStatus, shanbaySessionWordKind, createShanbaySession, expiredShanbaySession } from '../services/shanbay'
import type { ShanbayBook, ShanbayProgress, ShanbayWord, ShanbayStudySession, ShanbayDailyState, ShanbayStudyRatio } from '../types/shanbay'
import type { VocabularyHubState } from '../types/vocabularyHub'
const props=defineProps<{ browsing?:boolean; state:VocabularyHubState['core']; studyRatio:ShanbayStudyRatio; book:ShanbayBook|null; progress:Record<string,ShanbayProgress>; stats:{total:number;started:number;learning:number;mastered:number;unlearned:number}; loading:boolean; saving:boolean; error:string; resizeNotice:string; session:ShanbayStudySession|null; daily:ShanbayDailyState; dailyDue:number; extra:boolean; dueCount:number; membership:(word:ShanbayWord)=>{saved:boolean} }>()
const emit=defineEmits<{ query:[value:string]; filter:[value:VocabularyHubState['core']['filter']]; page:[value:number]; batch:[value:number]; study:[wordId?:string]; retry:[]; notebook:[]; 'book-changed':[]; ratio:[ratio:ShanbayStudyRatio]; browse:[]; preview:[word:ShanbayWord] }>()
const resume=computed(()=>{const session=props.session;if(!session?.queueIds.length)return null;const review=session.wordIds.filter(id=>shanbaySessionWordKind(session,id,props.progress)==='review').length;return {completed:session.completedIds.length,total:session.wordIds.length,review,newWords:session.wordIds.length-review}})
const plannedCounts=computed(()=>{
  if(!props.book)return {review:0,newWords:props.state.batchSize}
  const session=props.session?.queueIds.length && !expiredShanbaySession(props.session) && props.session.bookId===props.book.book_id && props.session.planMode!=='preview' ? props.session : createShanbaySession(props.book,props.progress,props.state.batchSize,undefined,props.daily,Date.now(),props.studyRatio)
  const review=session.wordIds.filter(id=>shanbaySessionWordKind(session,id,props.progress)==='review').length
  return {review,newWords:session.wordIds.length-review}
})
const core=useShanbayStore(),selectorOpen=ref(false),selectorBusy=ref(false),selecting=ref(''),selector=ref<InstanceType<typeof BookSelectorModal>|null>(null)
async function selectBook(id:string){
  if(selectorBusy.value)return
  selectorBusy.value=true;selecting.value=id
  try{if(await core.switchBook(id)){selectorOpen.value=false;emit('book-changed')}}
  finally{selectorBusy.value=false;selecting.value=''}
}
async function removeBook(id:string){
  if(selectorBusy.value)return
  selectorBusy.value=true;core.error=''
  try{
    if(core.activeBookId===id){if(!await core.switchBook('dxyqi'))return;emit('book-changed')}
    await deleteCustomBook(id);await selector.value?.refresh()
  }catch(error){core.error=error instanceof Error?error.message:'删除失败，请重试。'}
  finally{selectorBusy.value=false}
}
const labels={unlearned:'未学',learning:'在学',mastered:'已掌握'}
const results=computed(()=>{const query=props.state.query.trim().toLowerCase();return props.book?.words.filter(word=>(props.state.filter==='all'||shanbayStatus(word,props.progress)===props.state.filter)&&(!query||word.word.toLowerCase().includes(query)||word.senses.some(s=>s.definition_cn.includes(query))))||[]})
const pageCount=computed(()=>Math.max(1,Math.ceil(results.value.length/30)))
const pageWords=computed(()=>results.value.slice(props.state.page*30,(props.state.page+1)*30))
const filters=computed(()=>[{key:'all' as const,label:'全部',count:props.stats.total||core.activeBookMeta.wordCount},{key:'unlearned' as const,label:'未学',count:props.stats.unlearned},{key:'learning' as const,label:'在学',count:props.stats.learning},{key:'mastered' as const,label:'已掌握',count:props.stats.mastered}])
watch(pageCount,count=>{if(props.state.page>=count)emit('page',count-1)},{immediate:true})
</script>
<template>
  <section id="core-panel" role="tabpanel" :aria-labelledby="browsing?'vocabulary-list-title':'core-tab'" data-testid="core-panel">
    <ShanbayBookCard v-if="!browsing" :book-title="book?.book_name||core.activeBookMeta.title" :daily="daily" :daily-due="dailyDue" :planned-review="plannedCounts.review" :planned-new="plannedCounts.newWords" :extra="extra" :total="book?.words.length||core.activeBookMeta.wordCount" :ready="!!book&&!loading&&!saving" :learned="stats.started" :learning="stats.learning" :mastered="stats.mastered" :unlearned="book ? stats.unlearned : core.activeBookMeta.wordCount" :example-count="book?.examples_stats.total_exam_examples??0" :batch-size="state.batchSize" :study-ratio="studyRatio" :loading="loading" :saving="saving" :error="error" :resize-notice="resizeNotice" :resume="resume" @browse="emit('browse')" @switch-book="selectorOpen=true" @update:batch-size="emit('batch',$event)" @start="emit('study')" @retry="emit('retry')" @ratio="emit('ratio',$event)" />
    <button v-if="!browsing" class="cross-track-link" :aria-label="`生词本 · 当前待复习 ${dueCount} 词 →`" @click="emit('notebook')"><span class="banner-main"><span class="tool-mark"><NotebookPen :size="18" aria-hidden="true" /></span><span class="action-label">生词本</span></span><span class="banner-tail"><span class="banner-badge">当前待复习 {{ dueCount }} 词</span><ArrowRight :size="18" aria-hidden="true" /></span></button>
    <template v-if="browsing">
    <div class="vocabulary-search"><label class="study-sr-only" for="core-vocabulary-search">搜索核心词或中文释义</label><input id="core-vocabulary-search" data-testid="vocabulary-search" :value="state.query" type="search" placeholder="搜索核心词或中文释义" @input="emit('query',($event.target as HTMLInputElement).value)" /></div>
    <div class="word-filters" aria-label="筛选核心词书"><button v-for="filter in filters" :key="filter.key" :aria-pressed="state.filter===filter.key" @click="emit('filter',filter.key)">{{ filter.label }} <span>{{ filter.count }}</span></button></div>
    <p class="list-result-note">全词书状态 · 匹配 {{ results.length.toLocaleString() }} 词</p>
    <div class="book-word-list" data-testid="vocabulary-list"><p v-if="loading && !book" class="study-notice" role="status">正在读取核心词书…</p><p v-else-if="!results.length && !error" class="list-empty">没有匹配的核心词，换个关键词或筛选条件试试。</p><button v-for="word in pageWords" :key="word.vocabulary_id" :data-word-id="word.vocabulary_id" :data-membership="membership(word).saved?'saved':'unsaved'" :aria-label="`查看 ${word.word} 释义`" @click="emit('preview',word)"><div><strong lang="en">{{ word.word }}</strong><p v-if="word.ipa_us||word.ipa_uk" class="core-ipa" lang="en">/{{ word.ipa_us||word.ipa_uk }}/</p><p class="core-meaning">{{ word.senses[0]?.pos }} {{ word.senses[0]?.definition_cn||'暂无释义' }}</p><p v-if="membership(word).saved" class="core-membership">已在生词本</p></div><span class="core-status">{{ labels[shanbayStatus(word,progress)] }}</span></button></div>
    <nav v-if="results.length>30" class="word-pagination" aria-label="词书分页"><button :disabled="state.page===0" @click="emit('page',state.page-1)">上一页</button><span>{{ state.page+1 }} / {{ pageCount }}</span><button :disabled="state.page+1>=pageCount" @click="emit('page',state.page+1)">下一页</button></nav>
    </template>
  </section>
  <BookSelectorModal v-if="selectorOpen" ref="selector" :active-id="core.activeBookId" :active-learned="stats.started" :active-mastered="stats.mastered" :busy="selectorBusy||loading" :selecting="selecting" :error="error" @close="selectorOpen=false" @select-book="selectBook" @delete-book="removeBook" />
</template>
<style scoped>
.book-word-list{display:grid;gap:12px;}.book-word-list button{text-align:left;display:flex;justify-content:space-between;gap:12px;min-height:56px;padding:16px;border:1px solid var(--study-border);border-radius:14px;background:var(--study-card);color:var(--study-label);}.book-word-list button>div{min-width:0;}.book-word-list strong{font:600 1.25rem/1.4 var(--study-font-serif);overflow-wrap:anywhere;}.core-ipa,.core-meaning,.core-membership,.core-status{font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label);}.core-ipa,.core-meaning{margin-top:6px;}.core-membership{color:var(--study-good);margin-top:8px;}.core-status{flex-shrink:0;}.word-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;color:var(--study-secondary-label);font-size:.8125rem;}.word-pagination button{min-height:44px;min-width:44px;padding:8px 12px;}
</style>
