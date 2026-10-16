<script setup lang="ts">
import { computed } from 'vue'
import ShanbayBatchSelectPopover from './ShanbayBatchSelectPopover.vue'
import { ArrowRight, ArrowUpRight, BarChart3, BookOpen, CalendarDays, CheckCircle2, ChevronDown, Clock3, Download, FileJson, FileText, FilterX, NotebookPen, Quote, RotateCcw, Settings2, SlidersHorizontal, Trash2, Volume2 } from 'lucide-vue-next'
import { isSpeakableText, playWordAudio } from '../services/speech'
import { hasReviewContext } from '../services/reviewContext'
import { formatReviewTime, isWordDue, stageLabel, type StageStats } from '../services/ebbinghaus'
import { vocabularyContextLabel, vocabularyContexts } from '../services/vocabularyContext'
import type { WordEntry } from '../services/storage'
import type { VocabularyHubState } from '../types/vocabularyHub'
import type { VocabularySourceContext } from '../types/paper'
const props=defineProps<{ browsing?:boolean; state:VocabularyHubState['notebook']; words:WordEntry[]; stats:StageStats; loading:boolean; error:string; mutating:boolean; now:number; coreLearned:number; coreTotal:number; contextLoading:boolean }>()
const emit=defineEmits<{ query:[value:string]; filter:[value:VocabularyHubState['notebook']['filter']]; stage:[value:number|null]; batch:[value:number]; review:[early:boolean]; retry:[]; core:[]; reading:[]; context:[source:VocabularySourceContext,word:string]; 'book-context':[entry:WordEntry]; delete:[word:string]; clear:[]; anki:[]; backup:[]; browse:[] }>()
const filters=computed(()=>[{key:'all' as const,label:'全部',count:props.stats.total},{key:'due' as const,label:'待复习',count:props.stats.due},{key:'learning' as const,label:'学习中',count:props.stats.learning},{key:'mastered' as const,label:'已掌握',count:props.stats.mastered}])
const filtered=computed(()=>props.words.filter(item=>(props.state.filter!=='due'||isWordDue(item,props.now))&&(props.state.filter!=='learning'||(item.stage!>0&&item.stage!<6))&&(props.state.filter!=='mastered'||item.stage===6)&&(props.state.stage===null||item.stage===props.state.stage)&&(!props.state.query.trim()||`${item.word} ${item.sense_zh}`.toLowerCase().includes(props.state.query.trim().toLowerCase()))).sort((a,b)=>b.added_at-a.added_at))
const stages=['新词','1 天','2 天','4 天','7 天','15 天','已掌握']
const contextCount = computed(() => props.words.reduce((total, item) => {
  const unique = new Set(vocabularyContexts(item).filter(source => source.paperId && source.snippet).map(source =>
    JSON.stringify([source.paperId, source.mode, source.readingSectionMode, source.passageIndex, source.questionId, source.sentenceId, source.timestamp, source.snippet])))
  return total + unique.size
}, 0))
const stageSegments = computed(() => [
  { key: 'mastered', label: '已掌握', count: props.stats.mastered },
  { key: 'learning', label: '学习中', count: props.stats.learning },
  { key: 'new', label: '新词', count: props.stats.stageDistribution[0] || 0 }
].map(segment => ({ ...segment, percent: props.stats.total ? segment.count / props.stats.total * 100 : 0 })))
const stageDescription = computed(() => stageSegments.value.map(segment => `${segment.label} ${segment.count} 词`).join('，'))
</script>
<template>
  <section id="notebook-panel" role="tabpanel" :aria-labelledby="browsing?'vocabulary-list-title':'notebook-tab'" data-testid="notebook-panel">
    <section v-if="!browsing" class="review-overview" data-testid="notebook-action-card" aria-label="生词复习总览">
      <header class="notebook-heading">
        <span class="notebook-cover" data-testid="notebook-cover" aria-hidden="true"><NotebookPen :size="26" /><small>NOTES</small></span>
        <div><div class="vocabulary-title-row"><h2>语境生词手札</h2><button type="button" class="vocabulary-browse-button" data-testid="view-notebook-words" @click="emit('browse')">查看生词<ArrowRight :size="16" aria-hidden="true" /></button></div><p class="notebook-subtitle">{{ stats.total }} 个生词 · {{ contextCount }} 条可回源真题语境</p></div>
      </header>
      <div class="overview-main"><div class="due-count"><strong>{{ loading ? '—' : stats.due }}</strong><span>当前待复习</span></div><span class="mastery-note">已掌握 {{ stats.total ? Math.round(stats.mastered / stats.total * 100) : 0 }}%</span></div>
      <div class="notebook-progress-track" data-testid="notebook-stage-track" role="img" :aria-label="`阶段分布：${stageDescription}`"><span v-for="segment in stageSegments" :key="segment.key" :class="segment.key" :data-stage="segment.key" :style="{ width: `${segment.percent}%` }"></span></div>
      <div class="overview-stats"><span v-for="segment in stageSegments" :key="segment.key"><i :class="segment.key" aria-hidden="true"></i>{{ segment.label }} <b>{{ segment.count }}</b></span></div>
      <div class="review-start-row">
        <button v-if="stats.due" class="start-review-button study-button study-filled" :disabled="loading || !!error || mutating" @click="emit('review', false)"><span class="study-button-visual"><BookOpen :size="18" aria-hidden="true" /><span class="action-label">开始复习 {{ Math.min(stats.due, state.batchSize) }} 词</span><ArrowRight :size="18" aria-hidden="true" /></span></button>
        <button v-else-if="words.length" class="start-review-button review-early-button study-button study-filled" aria-label="提前复习" :disabled="loading || !!error || mutating" @click="emit('review', true)"><span class="study-button-visual"><RotateCcw :size="18" aria-hidden="true" /><span class="action-label">提前复习</span><ArrowRight :size="18" aria-hidden="true" /></span></button>
        <button v-else class="start-review-button study-button study-filled" aria-label="从真题收藏" :disabled="loading || !!error" @click="emit('reading')"><span class="study-button-visual"><BookOpen :size="18" aria-hidden="true" /><span class="action-label">从真题收藏</span><ArrowRight :size="18" aria-hidden="true" /></span></button>
        <ShanbayBatchSelectPopover mode="notebook" :batch-size="state.batchSize" :disabled="loading || mutating" @batch="emit('batch',$event)" />
      </div>
      <p class="notebook-action-note"><Clock3 v-if="stats.due" :size="14" aria-hidden="true" /><CheckCircle2 v-else-if="words.length" :size="14" aria-hidden="true" /><NotebookPen v-else :size="14" aria-hidden="true" /><span>{{ stats.due ? '先回忆真题词义，再安排下一次复习。' : words.length ? '当前到期任务已清零 · 可随时开启提前巩固' : '从真题收藏，开启语境复习。' }}</span></p>
      <p v-if="error" class="study-error" role="alert">{{ error }}<button type="button" class="vocabulary-pill-action" @click="emit('retry')">重试</button></p>
      <details class="stage-summary">
        <summary class="vocabulary-tool-trigger"><span class="tool-mark"><BarChart3 :size="18" aria-hidden="true" /></span><span class="action-label">生词记忆进度</span><ChevronDown class="tool-chevron" :size="18" aria-hidden="true" /></summary>
        <div class="vocabulary-detail-body"><div class="stage-distribution" aria-label="各复习阶段词数"><span v-for="(count,index) in stats.stageDistribution" :key="index"><span>{{ stages[index] }}</span><b>{{ count }}</b></span></div></div>
      </details>
    </section>
    <button v-if="!browsing" class="cross-track-link" :aria-label="`核心词书 · 已学 ${coreLearned}/${coreTotal} →`" @click="emit('core')"><span class="banner-main"><span class="tool-mark"><BookOpen :size="18" aria-hidden="true" /></span><span class="action-label">核心词书</span></span><span class="banner-tail"><span class="banner-badge">已学 {{ coreLearned }}/{{ coreTotal }}</span><ArrowRight :size="18" aria-hidden="true" /></span></button>
    <template v-if="browsing">
    <div class="search-bar vocabulary-search"><label class="study-sr-only" for="vocabulary-search">搜索生词或中文释义</label><input id="vocabulary-search" data-testid="vocabulary-search" :value="state.query" type="search" class="search-input" placeholder="搜索生词或中文释义" @input="emit('query',($event.target as HTMLInputElement).value)" /></div>
    <div class="word-filters" aria-label="筛选生词"><button v-for="filter in filters" :key="filter.key" :aria-pressed="state.filter===filter.key" @click="emit('filter',filter.key)">{{ filter.label }} <span>{{ filter.count }}</span></button></div>
    <details class="stage-filter">
      <summary class="vocabulary-tool-trigger"><span class="tool-mark"><SlidersHorizontal :size="18" aria-hidden="true" /></span><span class="action-label">按阶段筛选</span><ChevronDown class="tool-chevron" :size="18" aria-hidden="true" /></summary>
      <div class="vocabulary-detail-body"><label class="stage-select-control"><span>阶段</span><select :value="state.stage===null?'all':state.stage" aria-label="生词复习阶段" @change="emit('stage',($event.target as HTMLSelectElement).value==='all'?null:Number(($event.target as HTMLSelectElement).value))"><option value="all">全部阶段</option><option v-for="(label,index) in stages" :key="index" :value="index">{{ label }}</option></select></label></div>
    </details>
    <p class="list-result-note">全生词本阶段统计 · 匹配 {{ filtered.length }} 词</p>
    <div v-if="error" class="load-error study-error" role="alert">{{ error }}<button class="vocabulary-pill-action" @click="emit('retry')"><RotateCcw :size="16" aria-hidden="true" /><span>重试</span></button></div>
    <div class="word-list" data-testid="vocabulary-list">
      <p v-if="loading" class="loading-message study-notice" role="status">正在读取本地词本…</p>
      <template v-else>
        <article v-for="item in filtered" :key="item.word" class="word-card" :data-word-id="item.word" tabindex="-1">
          <div class="card-head"><div class="word-title"><h3 class="word-text selectable-text" lang="en">{{ item.word }}</h3><button v-if="isSpeakableText(item.word)" class="word-audio-button" :aria-label="`播放 ${item.word} 发音`" @click="playWordAudio(item.word)"><Volume2 :size="18" aria-hidden="true" /></button></div><span class="stage-badge">{{ stageLabel(item.stage) }}</span></div>
          <p class="word-sense selectable-text">{{ item.sense_zh||'暂无释义' }}</p>
          <div v-if="hasReviewContext(item.sentence_context, item.word, item.lemma)" class="word-context"><span class="context-caption"><Quote :size="14" aria-hidden="true" />收藏原句</span><p class="context-text selectable-text" lang="en">{{ item.sentence_context }}</p></div>
          <div v-if="vocabularyContexts(item).length" class="source-tags">
            <button class="source-context-tag" :aria-label="`🏷️ ${vocabularyContextLabel(vocabularyContexts(item)[0]!)}`" :disabled="contextLoading" @click="emit('context',vocabularyContexts(item)[0]!,item.word)"><span class="tool-mark"><FileText :size="18" aria-hidden="true" /></span><span class="action-label">{{ vocabularyContextLabel(vocabularyContexts(item)[0]!) }}</span><ArrowUpRight :size="18" aria-hidden="true" /></button>
            <details v-if="vocabularyContexts(item).length>1" class="other-contexts"><summary class="vocabulary-tool-trigger"><span class="tool-mark"><FileText :size="16" aria-hidden="true" /></span><span class="action-label">其他语境（{{ vocabularyContexts(item).length-1 }}）</span><ChevronDown class="tool-chevron" :size="16" aria-hidden="true" /></summary><div class="vocabulary-detail-body"><button v-for="(source,index) in vocabularyContexts(item).slice(1)" :key="index" class="source-context-tag" :aria-label="`🏷️ ${vocabularyContextLabel(source)}`" :disabled="contextLoading" @click="emit('context',source,item.word)"><span class="tool-mark"><FileText :size="18" aria-hidden="true" /></span><span class="action-label">{{ vocabularyContextLabel(source) }}</span><ArrowUpRight :size="18" aria-hidden="true" /></button></div></details>
          </div>
          <p v-else class="legacy-context-note">暂无原文定位</p>
          <button v-if="item.bookContext" class="book-context-link vocabulary-pill-action" @click="emit('book-context',item)"><span class="tool-mark"><BookOpen :size="18" aria-hidden="true" /></span><span class="action-label">查看词书例句 · {{ item.bookContext.sourceName }}</span><ArrowRight :size="18" aria-hidden="true" /></button>
          <div class="word-footer"><div class="word-metadata"><span class="metadata-badge"><RotateCcw :size="13" aria-hidden="true" />复习 {{ item.review_count }} 次</span><span class="metadata-badge"><CalendarDays :size="13" aria-hidden="true" />{{ new Date(item.added_at).toLocaleDateString('zh-CN') }} 收藏</span><span class="metadata-badge" :class="{ 'is-due': item.stage!==6 && isWordDue(item,now), 'is-mastered':item.stage===6 }"><CheckCircle2 v-if="item.stage===6" :size="13" aria-hidden="true" /><Clock3 v-else :size="13" aria-hidden="true" />{{ item.stage===6?'已掌握':isWordDue(item,now)?'待复习':`下次 ${formatReviewTime(item.next_review_at!)}` }}</span></div><button class="del-btn" :disabled="mutating" :aria-label="`删除 ${item.word}`" @click="emit('delete',item.word)"><Trash2 :size="16" aria-hidden="true" /></button></div>
        </article>
        <div v-if="!filtered.length&&!error" class="empty-state"><BookOpen :size="30" aria-hidden="true" /><h2>{{ words.length?'没有符合条件的单词':'从真题收藏第一个词' }}</h2><p>{{ words.length?'换个关键词，或查看全部收藏。':'在做题时点击单词即可加入生词本。' }}</p><button v-if="words.length" class="vocabulary-pill-action" @click="emit('query','');emit('filter','all');emit('stage',null)"><FilterX :size="18" aria-hidden="true" /><span class="action-label">清除检索条件</span></button><template v-else><button class="study-button study-filled" @click="emit('reading')"><span class="study-button-visual"><BookOpen :size="18" aria-hidden="true" /><span class="action-label">从真题收藏</span><ArrowRight :size="18" aria-hidden="true" /></span></button><button class="vocabulary-pill-action" aria-label="学习核心词书 →" @click="emit('core')"><BookOpen :size="18" aria-hidden="true" /><span class="action-label">学习核心词书 →</span></button></template></div>
      </template>
    </div>
    <details class="notebook-management"><summary class="vocabulary-tool-trigger"><span class="tool-mark"><Settings2 :size="18" aria-hidden="true" /></span><span class="action-label">管理生词本</span><ChevronDown class="tool-chevron" :size="18" aria-hidden="true" /></summary><div class="vocabulary-detail-body"><div class="export-actions"><button class="vocabulary-pill-action" :disabled="!words.length||loading" @click="emit('anki')"><Download :size="16" aria-hidden="true" /><span class="action-label">导出 Anki</span></button><button class="vocabulary-pill-action" :disabled="!words.length||loading" @click="emit('backup')"><FileJson :size="16" aria-hidden="true" /><span class="action-label">备份 JSON</span></button><button class="vocabulary-pill-action clear-notebook-action" :disabled="!words.length||mutating" @click="emit('clear')"><Trash2 :size="16" aria-hidden="true" /><span class="action-label">清空个人生词</span></button></div><p class="study-notice">仅管理个人生词与复习记录，核心词书学习进度独立保留。</p></div></details>
    </template>
  </section>
</template>
<style scoped>
.review-overview { background:var(--study-card);border:1px solid var(--study-border);border-radius:20px;padding:24px; }
.notebook-heading { display:flex;align-items:center;gap:16px; }
.notebook-heading>div { min-width:0;flex:1; }
.notebook-cover { width:48px;height:64px;flex-shrink:0;display:grid;place-content:center;gap:8px;justify-items:center;border:1px solid var(--study-border);border-left:4px solid var(--study-brand);border-radius:4px 10px 10px 4px;background:var(--study-surface-2);color:var(--study-link); }
.notebook-cover small { font-size:.75rem;line-height:1; }
.notebook-heading h2 { font-size:1.0625rem;line-height:1.3;font-weight:600; }
.notebook-subtitle { margin-top:6px;font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label); }
.overview-main { display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;margin-top:24px; }
.due-count { display:flex;flex-wrap:wrap;align-items:baseline;gap:10px; }
.due-count strong { font:600 1.75rem/1.214 var(--study-font-serif);font-variant-numeric:tabular-nums;color:var(--study-label); }
.due-count>span,.mastery-note,.overview-stats,.review-clear-note { font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label); }
.notebook-progress-track { display:flex;height:6px;margin:12px 0;border-radius:6px;background:var(--study-fill);overflow:hidden; }
.notebook-progress-track>span { height:100%; }
.mastered { background:var(--study-good); }.learning { background:var(--study-brand); }.new { background:var(--study-surface-3); }
.overview-stats { display:flex;flex-wrap:wrap;gap:8px 16px; }
.overview-stats>span { display:inline-flex;align-items:center;gap:6px; }
.overview-stats i { width:6px;height:6px;flex-shrink:0;border-radius:50%; }
.overview-stats b { font-weight:600;color:var(--study-label); }
.review-start-row { display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:24px; }
.review-start-row .start-review-button {flex:1 1 140px;min-width:0;min-height:50px;}
.notebook-action-note {display:flex;align-items:flex-start;gap:6px;margin-top:12px;font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label);}.notebook-action-note svg {flex-shrink:0;margin-top:3px;}

.stage-select-control {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;min-width:0;font-size:.8125rem;color:var(--study-secondary-label);}.stage-filter select {min-width:0;max-width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--study-control-border);border-radius:12px;background:var(--study-card);color:var(--study-label);font:inherit;}
.stage-summary { margin-top:12px; }
.stage-filter {margin-top:12px;}
.stage-distribution {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,100px),1fr));gap:8px;}.stage-distribution>span {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border:1px solid var(--study-border);border-radius:10px;background:var(--study-card);color:var(--study-secondary-label);font-size:.8125rem;line-height:1.5;}.stage-distribution b {font:600 1.125rem/1.2 var(--study-font-serif);color:var(--study-label);}
.word-list { display:grid;gap:16px; }
.word-card { padding:20px;background:var(--study-card);border:1px solid var(--study-border);border-radius:16px;box-shadow:0 1px 3px rgba(28,25,23,.025); }
.card-head { display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px; }
.word-title { display:flex;align-items:center;gap:10px;min-width:0; }
.word-text { font:600 1.375rem/1.273 var(--study-font-serif);overflow-wrap:anywhere; }
.word-audio-button,.del-btn { min-width:44px;min-height:44px;display:grid;place-items:center;color:var(--study-secondary-label);border-radius:50%;flex-shrink:0; }
.word-audio-button { background:var(--study-surface-2); }
.stage-badge,.word-footer,.legacy-context-note { font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label); }
.stage-badge { padding:4px 8px;border:1px solid var(--study-border);border-radius:8px;background:var(--study-surface); }
.word-sense { font-size:1.0625rem;line-height:1.53;margin-top:14px; }
.word-context { margin:16px 0;padding:12px 14px;border-left:2px solid var(--study-brand);border-radius:0 10px 10px 0;background:var(--study-surface); }
.context-caption { display:flex;align-items:center;gap:6px;font-size:.75rem;line-height:1.333;color:var(--study-muted-readable);margin-bottom:8px; }
.context-caption svg { color:var(--study-link); }
.context-text { font:1.0625rem/1.72 var(--study-font-serif);color:var(--study-secondary-label);overflow-wrap:anywhere; }
.source-context-tag,.word-card .book-context-link {display:grid;grid-template-columns:32px minmax(0,1fr) 18px;align-items:center;gap:10px;width:100%;min-height:44px;padding:10px 14px;border:1px solid var(--study-border);border-radius:12px;background:var(--study-surface-2);color:var(--study-link);font-size:.8125rem;line-height:1.5;text-align:left;margin-top:10px;transition:background-color 160ms ease,box-shadow 160ms ease;}.source-context-tag svg,.book-context-link>svg {flex-shrink:0;}.other-contexts {margin-top:10px;}.other-contexts .vocabulary-detail-body {padding:10px;}.other-contexts .source-context-tag:first-child {margin-top:0;}
.word-footer { display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:16px;padding-top:12px;border-top:1px solid var(--study-border); }
.word-footer {flex-wrap:nowrap;align-items:flex-start;}.word-metadata {display:flex;flex:1;min-width:0;flex-wrap:wrap;gap:6px;}.metadata-badge {display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:5px 8px;border:1px solid var(--study-border);border-radius:8px;background:var(--study-surface);font-size:.75rem;line-height:1.5;overflow-wrap:anywhere;}.metadata-badge svg {flex-shrink:0;}.metadata-badge.is-due {color:var(--study-link);background:var(--study-again-fill);}.metadata-badge.is-mastered {color:var(--study-good);background:var(--study-good-fill);}.word-footer .del-btn {margin-left:auto;border:1px solid var(--study-border);background:var(--study-surface-2);box-shadow:0 1px 2px rgba(28,25,23,.035);}.source-context-tag:active:not(:disabled),.word-card .book-context-link:active {background:var(--study-surface-3);}.word-card:focus-visible {outline:2px solid var(--study-focus);outline-offset:3px;}
@media(hover:hover) { .word-audio-button:hover {background:var(--study-surface-3);}.del-btn:hover {background:var(--study-again-fill);color:var(--study-link);} }
.empty-state { text-align:center;padding:28px 12px;display:grid;justify-items:center;gap:16px; }
.empty-state h2 { font:600 1.25rem/1.4 var(--study-font-serif); }
.empty-state p { font-size:.9375rem;color:var(--study-secondary-label); }
.notebook-management { margin-top:24px; }
.export-actions {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:10px;margin-bottom:12px;}.export-actions button {justify-content:flex-start;min-width:0;background:var(--study-card);box-shadow:0 1px 3px rgba(28,25,23,.04);}.export-actions .clear-notebook-action {color:var(--study-link);background:var(--study-again-fill);}
@media(max-width:420px) { .review-overview {padding:20px;}.notebook-heading {gap:12px;}.word-card {padding:16px;} }
</style>
