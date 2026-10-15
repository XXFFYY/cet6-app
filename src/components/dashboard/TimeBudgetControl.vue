<script setup lang="ts">
defineProps<{countdown:number;examDate:string;customDate:boolean;disabled?:boolean}>()
const emit=defineEmits<{setExam:[]}>()
const hour=new Date().getHours(),greeting=hour<12?'早上好':hour<18?'下午好':'晚上好'
</script>
<template>
  <header class="dashboard-welcome">
    <div><p class="dashboard-eyebrow">{{ greeting }}，按自己的节奏来</p><h1>今日备考</h1><p class="dashboard-muted">按计划专注，稳步推进。</p></div>
    <button class="dashboard-exam" @click="emit('setExam')" :aria-label="`设置目标考期，当前${examDate}`"><span>{{ customDate?'距目标日期':'距预计12月目标' }}</span><strong>{{ countdown===0?'今天':`${countdown} 天` }}</strong><span class="dashboard-exam-date">{{ examDate }} · 设置 ›</span></button>
  </header>
</template>
