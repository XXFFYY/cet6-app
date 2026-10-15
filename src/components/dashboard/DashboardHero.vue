<script setup lang="ts">
import { ArrowRight, BookOpen, Check, Headphones, LoaderCircle, Sprout } from 'lucide-vue-next'
import type { DashboardTask, DashboardResume, DashboardModule } from '../../types/dashboard'
defineProps<{activeModule:DashboardModule;task:DashboardTask|null;resume:DashboardResume|null;complete:boolean;vocabularyComplete?:boolean;ready:boolean;busy:boolean;total:number}>()
const emit=defineEmits<{start:[];again:[];resources:[];select:[module:DashboardModule]}>()
function tabKey(event:KeyboardEvent){if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;const tabs=['vocabulary','reading','listening'] as const;const index=tabs.indexOf((event.currentTarget as HTMLElement).dataset.module as DashboardModule);const next=event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowRight'?1:2))%3;event.preventDefault();emit('select',tabs[next]!);(event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLButtonElement>(`[data-module="${tabs[next]}"]`)?.focus()}
const button=(task:DashboardTask)=>task.kind==='reading'?'开始这篇阅读':task.kind==='listening'?'开始这段听力':task.kind==='retest'?'复测这组错题':'开始这组词'
</script>
<template>
  <section class="dashboard-card dashboard-hero" :class="{'dashboard-done':ready && (complete || vocabularyComplete)}" :aria-labelledby="ready?'dashboard-hero-title':undefined" :aria-label="!ready?'今日学习计划加载中':undefined" :aria-busy="!ready" :data-state="ready?'ready':'loading'" data-testid="dashboard-hero">
    <Transition name="dashboard-ready">
    <div v-if="!ready" key="loading" class="dashboard-hero-body" data-testid="dashboard-hero-skeleton" aria-hidden="true">
      <div class="hero-module-tabs" aria-hidden="true"><span v-for="i in 3" :key="i" class="study-skeleton hero-tab-skeleton"></span></div>
      <div class="dashboard-hero-heading"><span class="study-skeleton hero-eyebrow-skeleton"></span><span class="study-skeleton hero-icon-skeleton"></span></div>
      <div class="hero-title-slot"><span class="study-skeleton hero-title-skeleton"></span></div>
      <div class="dashboard-hero-copy hero-copy-skeleton"><span class="study-skeleton"></span><span class="study-skeleton"></span></div>
      <div class="dashboard-hero-meta hero-meta-skeleton"><span class="study-skeleton"></span></div>
      <div class="dashboard-hero-actions"><span class="study-skeleton hero-primary-skeleton"></span></div>
    </div>
    <div v-else key="ready" class="dashboard-hero-body">
    <div class="hero-module-tabs" role="tablist" aria-label="上次练习模块"><button v-for="tab in ([{id:'vocabulary',label:'单词'},{id:'reading',label:'阅读'},{id:'listening',label:'听力'}] as const)" :key="tab.id" :id="`dashboard-tab-${tab.id}`" :data-module="tab.id" :tabindex="activeModule===tab.id?0:-1" role="tab" @keydown="tabKey" :aria-selected="activeModule===tab.id" :aria-controls="`dashboard-module-${tab.id}`" :disabled="busy" @click="emit('select',tab.id)">{{ tab.label }}</button></div>
    <div :id="`dashboard-module-${activeModule}`" role="tabpanel" :aria-labelledby="`dashboard-tab-${activeModule}`" :aria-label="activeModule==='vocabulary'?'单词':activeModule==='reading'?'阅读':'听力'">
    <div class="dashboard-hero-heading"><p class="dashboard-eyebrow">{{ vocabularyComplete?'今日词汇已过关':complete?'今日计划已完成':resume?.task.status==='completed'?'上次已完成':resume?'接上你的进度':'为你安排的第一步' }}</p><span class="dashboard-hero-icon" aria-hidden="true"><Check v-if="complete || vocabularyComplete" :size="24"/><Headphones v-else-if="task?.kind==='listening'" :size="24"/><BookOpen v-else-if="task?.kind==='reading'" :size="24"/><Sprout v-else :size="24"/></span></div>
    <template v-if="vocabularyComplete"><h2 id="dashboard-hero-title" class="hero-title-slot">今日单词学习已完成</h2><p class="dashboard-hero-copy">本组单词已全部学完。</p><div class="dashboard-hero-actions"><button class="study-button study-filled" data-testid="dashboard-primary-action" :disabled="busy" :aria-busy="busy" @click="emit('again')"><span class="study-button-visual">{{ busy?'正在打开':'再学一组词' }}<ArrowRight :size="18" aria-hidden="true"/></span></button><button class="study-plain" :disabled="busy" @click="emit('select','reading')">去阅读 ›</button><button class="study-plain" :disabled="busy" @click="emit('select','listening')">去听力 ›</button></div></template>
    <template v-else-if="complete"><h2 id="dashboard-hero-title" class="hero-title-slot">今日计划已完成</h2><p class="dashboard-hero-copy">今日规划任务均已完成，保持良好备考状态。</p><button class="study-plain" @click="emit('resources')">还有余力？自由探索 ›</button></template>
    <template v-else><h2 id="dashboard-hero-title" class="hero-title-slot">{{ task?.title || '先探索一篇真题' }}</h2><p class="dashboard-hero-copy">{{ task?.detail || '从真题专区选一篇，按自己的节奏开始。' }}</p><p class="dashboard-hero-meta">{{ resume?resume.summary:task?`约 ${task.minutes} 分钟 · 随时可练`:'' }}</p><div class="dashboard-hero-actions"><button class="study-button study-filled" data-testid="dashboard-primary-action" :class="{'is-opening':busy}" :aria-busy="busy" :disabled="busy || !task" @click="emit('start')"><span class="study-button-visual">{{ busy?'正在打开':resume?resume.button:task?button(task):'开始练习' }}<LoaderCircle v-if="busy" class="dashboard-opening-spinner" :size="18" aria-hidden="true"/><ArrowRight v-else :size="18" aria-hidden="true"/></span></button></div></template>
    </div>
    </div>
    </Transition>
  </section>
</template>
<style scoped>
.hero-tab-skeleton{flex:1;height:44px;border-radius:9px;}.hero-module-tabs{display:flex;gap:6px;margin-bottom:18px;padding:4px;background:var(--study-surface-2);border-radius:12px;}.hero-module-tabs button{flex:1;min-height:44px;border:0;border-radius:9px;background:transparent;color:var(--study-secondary-label);font:inherit;}.hero-module-tabs button[aria-selected="true"]{background:var(--study-surface);color:var(--study-label);font-weight:600;box-shadow:0 1px 4px #0001;}.dashboard-hero{min-height:286px;}.hero-title-slot{min-height:41px;margin:0 0 12px;}.hero-title-slot:not(h2){display:flex;align-items:center;}.dashboard-hero-copy{min-height:54px;}.dashboard-hero-meta{min-height:22px;}.dashboard-hero-actions{min-height:52px;}
.hero-eyebrow-skeleton{width:132px;height:12px;}.hero-icon-skeleton{width:44px;height:44px;border-radius:14px;}.hero-title-skeleton{width:55%;height:28px;}.hero-copy-skeleton{display:grid;align-content:start;gap:10px;}.hero-copy-skeleton .study-skeleton{height:16px;border-radius:6px;width:80%;}.hero-copy-skeleton .study-skeleton:last-child{width:45%;}.hero-meta-skeleton{display:flex;align-items:center;}.hero-meta-skeleton .study-skeleton{width:35%;height:12px;}.hero-primary-skeleton{width:140px;height:48px;border-radius:14px;}
.dashboard-ready-enter-active{transition:opacity 200ms ease;}.dashboard-ready-enter-from{opacity:0;}.dashboard-ready-enter-to{opacity:1;}
@media(max-width:767px){.hero-title-slot{min-height:36.5px;}.dashboard-hero-copy{min-height:50.4px;}}
@media(prefers-reduced-motion:reduce){.dashboard-ready-enter-active{transition:none;}}
</style>
