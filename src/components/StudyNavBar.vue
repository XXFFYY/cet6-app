<script setup lang="ts">
import { computed } from 'vue'
import { X, Ellipsis } from 'lucide-vue-next'
import type { StudyPhase } from '../types/shanbay'
const props=defineProps<{title:string;completed:number;total:number;closePending:boolean;optionsOpen:boolean;phase:StudyPhase;studyStage:'review'|'new';reviewIndex?:number;reviewedCompleted:number;reviewedTotal:number;newCompleted:number;newTotal:number;formattedTime:string}>()
const emit=defineEmits<{'request-close':[];'open-options':[]}>()
const activeCompleted=computed(()=>props.phase==='hidden'?(props.studyStage==='review'?props.reviewedCompleted:props.newCompleted):props.completed)
const activeTotal=computed(()=>props.phase==='hidden'?(props.studyStage==='review'?props.reviewedTotal:props.newTotal):props.total)
const percent=computed(()=>activeTotal.value>0?Math.min(100,Math.max(0,activeCompleted.value/activeTotal.value*100)):0)
</script>
<template>
  <nav class="study-nav" aria-label="词汇学习导航">
    <h1 id="shanbay-study-title" class="study-sr-only">{{ title }}</h1>
    <button class="nav-icon" aria-label="关闭学习，保留已保存进度" :disabled="closePending" @click="emit('request-close')"><X :size="18" aria-hidden="true"/></button>
    <div v-if="phase!=='revealed'" class="study-progress-capsule" data-testid="study-progress-capsule"><div class="study-progress-metrics"><template v-if="phase==='hidden'"><span data-testid="study-stage">{{studyStage==='review'?'复习中':'新词中'}} ({{activeCompleted}}/{{activeTotal}})</span><span v-if="studyStage==='review'&&newTotal">新词待开始 {{newTotal}} 词</span><span v-else-if="reviewedTotal">复习已完成 {{reviewedCompleted}}/{{reviewedTotal}}</span></template><span v-else-if="phase==='review'">第 {{ reviewIndex || 1 }} 组小结</span><span v-else>本组已完成 {{ completed }}/{{ total }}</span><span aria-hidden="true">·</span><time data-testid="study-timer" :aria-label="`今日背单词累计时长 ${formattedTime}`">今日累计 {{ formattedTime }}</time></div><div v-if="activeTotal>0" class="study-progress-track" role="progressbar" :aria-label="phase==='hidden'?(studyStage==='review'?'复习已通过词数':'新词已通过词数'):'本组已完成词数'" aria-valuemin="0" :aria-valuemax="activeTotal" :aria-valuenow="activeCompleted"><i :style="{width:`${percent}%`}"></i></div></div>
    <button class="nav-icon" aria-label="学习选项" :aria-expanded="optionsOpen" @click="emit('open-options')"><Ellipsis :size="20" aria-hidden="true"/></button>
  </nav>
</template>
<style scoped>
.study-nav{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;min-height:44px;padding:0 12px;gap:8px;background:var(--study-material);}
.nav-icon{display:grid;place-items:center;min-width:44px;min-height:44px;border-radius:50%;color:var(--study-label);}
.nav-icon:last-child{grid-column:3;grid-row:1;}
.study-progress-capsule{grid-column:2;min-width:0;max-width:520px;justify-self:center;width:100%;padding:5px 8px;border-radius:16px;background:var(--study-surface-2);}
.study-progress-metrics{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:2px 4px;font-size:calc(var(--study-caption-size) * 11 / 12);line-height:1.4;font-weight:500;font-variant-numeric:tabular-nums;}
.study-progress-metrics>span,.study-progress-metrics>time{white-space:nowrap;}
.study-progress-track{height:3px;background:var(--study-fill);margin-top:4px;border-radius:3px;overflow:hidden;}
.study-progress-track i{display:block;height:100%;background:var(--study-primary);transition:width 180ms ease-out;}
@media(max-width:420px){[data-large-text="true"] .study-progress-capsule{grid-row:2;grid-column:1 / -1;width:100%;}}
@media(prefers-reduced-motion:reduce){.study-progress-track i{transition:none;}}
</style>
