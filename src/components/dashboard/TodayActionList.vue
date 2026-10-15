<script setup lang="ts">
import { Check, Circle, Play } from 'lucide-vue-next'
import type { DashboardTask } from '../../types/dashboard'
defineProps<{tasks:DashboardTask[];busy:boolean;completed:number;loading:boolean}>()
const emit=defineEmits<{start:[task:DashboardTask]}>()
</script>
<template>
  <section class="dashboard-card dashboard-actions" :aria-busy="loading" aria-labelledby="today-actions-title"><div class="dashboard-section-heading"><h2 id="today-actions-title">今天的行动流</h2><span v-if="loading" class="study-skeleton action-count-skeleton" aria-hidden="true"></span><span v-else>{{ completed }}/{{ tasks.length }} 项</span></div><p class="dashboard-muted dashboard-list-intro">完成后自动记录；中途离开，也能接着学。</p>
    <ol class="dashboard-task-list" data-testid="dashboard-action-list">
      <template v-if="loading"><li v-for="index in 2" :key="`skeleton-${index}`" class="dashboard-task-row dashboard-task-skeleton" aria-hidden="true"><span class="study-skeleton action-icon-skeleton"></span><div class="dashboard-task-copy action-copy-skeleton"><span class="study-skeleton"></span><span class="study-skeleton"></span></div><span class="study-skeleton action-button-skeleton"></span></li></template>
      <template v-else><li v-for="task in tasks" :key="task.id" :data-task-kind="task.kind" :data-status="task.status" class="dashboard-task-row"><span class="dashboard-task-status" :class="task.status" aria-hidden="true"><Check v-if="task.status==='completed'" :size="18"/><Play v-else-if="task.status==='in-progress'" :size="15"/><Circle v-else :size="18"/></span><div class="dashboard-task-copy"><h3>{{ task.title }}</h3><p>{{ task.status==='completed'?task.result:`约 ${task.minutes} 分钟 · ${task.status==='in-progress'?'进行中':'待开始'}` }}</p></div><span v-if="task.status==='completed'" class="dashboard-task-finished">已完成</span><button v-else class="dashboard-task-start" :disabled="busy" :aria-label="`${task.status==='in-progress'?'继续':'开始'}${task.title}`" @click="emit('start',task)">{{ task.status==='in-progress'?'继续':'开始' }}<span aria-hidden="true"> ›</span></button></li></template>
    </ol>
  </section>
</template>
<style scoped>
.action-count-skeleton{width:38px;height:16px;border-radius:999px;}.dashboard-task-skeleton{min-height:78px;}.action-icon-skeleton{width:24px;height:24px;border-radius:50%;flex-shrink:0;}.action-copy-skeleton{display:grid;gap:8px;}.action-copy-skeleton .study-skeleton{width:70%;height:14px;}.action-copy-skeleton .study-skeleton:last-child{width:42%;height:12px;}.action-button-skeleton{width:64px;height:36px;border-radius:12px;flex-shrink:0;}
</style>
