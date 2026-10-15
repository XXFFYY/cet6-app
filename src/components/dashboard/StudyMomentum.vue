<script setup lang="ts">
defineProps<{todayCheckedIn:boolean;eligible:boolean;totalCheckInDays:number;loading?:boolean;completed:number;total:number;week:{date:string;label:string|undefined;studied:boolean;today:boolean}[];weekDays:number;streak:number;hidden:boolean}>()
const emit=defineEmits<{toggle:[];checkIn:[]}>()
</script>
<template>
  <section class="dashboard-card dashboard-momentum" aria-labelledby="momentum-title">
    <div class="dashboard-section-heading"><h2 id="momentum-title">你的备考节奏</h2></div>
    <div class="dashboard-week-label"><p>本周已打卡 <span v-if="loading" class="study-skeleton momentum-days-skeleton" aria-hidden="true"></span><strong v-else>{{ weekDays }} 天</strong></p><span>周一至周日</span></div>
    <ol class="dashboard-week"><li v-for="day in week" :key="day.date" :aria-label="`${day.date}${day.studied?' 已打卡':' 尚未打卡'}`" :aria-current="day.today?'date':undefined"><span>{{ day.label }}</span><span class="dashboard-day-dot" :class="{'is-studied':day.studied,'is-today':day.today}">{{ day.studied?'✓':'' }}</span></li></ol>
    <button v-if="eligible && !todayCheckedIn" class="study-button study-filled momentum-check-in" data-testid="momentum-check-in" @click="emit('checkIn')">今日已达标 · 立即打卡</button>
    <p class="momentum-total">共打卡 {{ totalCheckInDays }} 天</p>
    <div class="dashboard-streak"><span>{{ hidden?'按自己的节奏，积累每一天':`连续打卡 ${streak} 天` }}</span><button class="study-plain" :disabled="loading" :aria-label="hidden?'显示连续打卡天数':'隐藏连续打卡天数'" @click="emit('toggle')">{{ hidden?'显示':'隐藏' }}</button></div>
  </section>
</template>

<style scoped>
.momentum-check-in{width:100%;margin-top:16px;justify-content:center;}.momentum-total{margin:18px 0 8px;color:var(--study-secondary-label);}.momentum-count-skeleton{width:50px;height:28px;margin-bottom:6px;}.momentum-days-skeleton{display:inline-block;width:38px;height:16px;vertical-align:middle;}
</style>
