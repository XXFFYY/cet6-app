<script setup lang="ts">
import { ArrowUpRight, Compass } from 'lucide-vue-next'
import type { WrongQuestionItem } from '../../types/paper'
defineProps<{wrong:WrongQuestionItem|null;count:number;busy:boolean}>()
const emit=defineEmits<{practice:[];report:[]}>()
</script>
<template>
  <section class="dashboard-card dashboard-targeted" aria-labelledby="targeted-title"><p class="dashboard-eyebrow"><Compass :size="16" aria-hidden="true"/>{{ wrong?'今日靶向建议':'探索建议' }}</p><h2 id="targeted-title">{{ wrong?`这${wrong.mode==='listening'?'段听力':'篇阅读'}有 ${count} 题值得回看`:'先认识真题的样子' }}</h2><p class="dashboard-muted">{{ wrong?`${wrong.paperTitle}。回到原文找一次线索，再试着作答。`:'还没有学习记录也没关系。从一篇仔细阅读开始，慢慢找到自己的节奏。' }}</p><button class="dashboard-secondary-action" :disabled="busy" @click="emit('practice')">{{ wrong?'回看这道题':'探索一篇阅读' }}<ArrowUpRight :size="16" aria-hidden="true"/></button><button v-if="wrong" class="study-plain dashboard-report-link" @click="emit('report')">查看学习线索与报告 ›</button></section>
</template>
