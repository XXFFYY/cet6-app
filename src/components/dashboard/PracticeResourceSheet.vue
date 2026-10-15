<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { X, BookOpen, Headphones, Library, ArrowUpRight } from 'lucide-vue-next'
import manifest from '../../assets/library_manifest.json'
import { listeningUnits } from '../../services/dashboardPlanner'
const props=defineProps<{open:boolean}>()
const emit=defineEmits<{close:[];reading:[mode:'sectionA'|'sectionB'|'sectionC'];listening:[sectionIndex:number];library:[];vocabulary:[track:'core'|'notebook']}>()
const dialog=ref<HTMLDialogElement|null>(null)
const listeningSections=[...new Set(listeningUnits.map(unit=>unit.sectionIndex))].sort()
const listeningLabels=['长对话 A','听力篇章 B','讲座与讲话 C']
const years=manifest.map(p=>Number(p.exam_session.slice(0,4)))
let trigger:HTMLElement|null=null
watch(()=>props.open,async(open)=>{await nextTick();if(open){trigger=document.activeElement as HTMLElement;dialog.value?.showModal()}else if(dialog.value?.open){dialog.value.close();trigger?.focus({preventScroll:true})}})
function close(){emit('close')}
</script>
<template>
  <Teleport to="body"><dialog ref="dialog" class="study-theme dashboard-resource-sheet" aria-labelledby="dashboard-resource-title" @cancel.prevent="close" @click="($event.target===dialog)&&close()"><div class="dashboard-sheet-header"><div><p class="dashboard-eyebrow">按自己的兴趣，多探索一点</p><h2 id="dashboard-resource-title" tabindex="-1">更多练习</h2></div><button class="dashboard-icon-button" aria-label="关闭更多练习" autofocus @click="close"><X :size="22"/></button></div><div class="dashboard-sheet-content"><section><h3>历年真题与分项训练</h3><button class="dashboard-resource-entry" @click="emit('library')"><Library :size="24"/><span><strong>{{ Math.min(...years) }}–{{ Math.max(...years) }} 历年资源</strong><small>{{ manifest.length }} 份试卷条目 · 按年份与考期挑选</small></span><ArrowUpRight :size="18"/></button></section><section><h3>阅读专项</h3><button v-for="mode in (['sectionA','sectionB','sectionC'] as const)" :key="mode" class="dashboard-resource-entry" @click="emit('reading',mode)"><BookOpen :size="22"/><span><strong>{{ mode==='sectionA'?'选词填空 A':mode==='sectionB'?'长篇匹配 B':'仔细阅读 C' }}</strong><small>{{ mode==='sectionC'?'完整篇章 · 真题语境与答案定位':'按题型进入分项练习' }}</small></span><ArrowUpRight :size="18"/></button></section><section v-if="listeningUnits.length"><h3>听力专项</h3><button v-for="sectionIndex in listeningSections" :key="sectionIndex" class="dashboard-resource-entry" @click="emit('listening',sectionIndex)"><Headphones :size="22"/><span><strong>{{ listeningLabels[sectionIndex] || `听力专项 ${sectionIndex+1}` }}</strong><small>可用音频 · 按单元作答与复听</small></span><ArrowUpRight :size="18"/></button></section><section><h3>词汇练习</h3><button class="dashboard-resource-entry" @click="emit('vocabulary','core')"><BookOpen :size="22"/><span><strong>核心词书</strong><small>高频词与主动回忆</small></span><ArrowUpRight :size="18"/></button><button class="dashboard-resource-entry" @click="emit('vocabulary','notebook')"><BookOpen :size="22"/><span><strong>语境生词本</strong><small>收藏的真题词汇与到期复习</small></span><ArrowUpRight :size="18"/></button></section></div></dialog></Teleport>
</template>
