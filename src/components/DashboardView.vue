<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowUpRight, Library } from 'lucide-vue-next'
import { usePaperStore } from '../stores/paperStore'
import { useDashboardStore } from '../stores/dashboardStore'
import { readingUnits, listeningUnits, readingTask } from '../services/dashboardPlanner'
import { localStudyDate } from '../services/shanbay'
import TimeBudgetControl from './dashboard/TimeBudgetControl.vue'
import DashboardHero from './dashboard/DashboardHero.vue'
import StudyMomentum from './dashboard/StudyMomentum.vue'
import TargetedPracticeCard from './dashboard/TargetedPracticeCard.vue'
import PracticeResourceSheet from './dashboard/PracticeResourceSheet.vue'
import '../styles/study.css'
const paper=usePaperStore(),dashboard=useDashboardStore()
const scroller=ref<HTMLElement|null>(null),resources=ref(false),dateDialog=ref<HTMLDialogElement|null>(null)
const chosenDate=ref(''),dateError=ref(''),dateTrigger=ref<HTMLElement|null>(null)
const recentWrong=computed(()=>paper.wrongQuestions.find(w=>!w.reviewed && w.options?.length && w.correctOptionId) || null)
const wrongCount=computed(()=>paper.wrongQuestions.filter(w=>!w.reviewed && w.paperId===recentWrong.value?.paperId && w.unitIndex===recentWrong.value?.unitIndex && w.mode===recentWrong.value?.mode && w.sectionMode===recentWrong.value?.sectionMode).length)
function primary(){if(dashboard.heroTask)void dashboard.launch(dashboard.heroTask,!!dashboard.heroResume)}
async function targeted(){if(recentWrong.value)await paper.reviewWrongQuestion(recentWrong.value);else if(readingUnits[0])await dashboard.launch(readingTask(readingUnits[0],Date.now()))}
function openExam(){dateTrigger.value=document.activeElement as HTMLElement;chosenDate.value=dashboard.examDate;dateError.value='';dateDialog.value?.showModal()}
function closeExam(){dateDialog.value?.close();dateTrigger.value?.focus({preventScroll:true})}
async function saveExam(){try{await dashboard.setTargetDate(chosenDate.value);if(dashboard.error){dateError.value=dashboard.error;return}closeExam()}catch(cause){dateError.value=cause instanceof Error?cause.message:'日期保存失败，请重试。'}}
function resource(action:()=>void){resources.value=false;void nextTick(action)}
onMounted(async()=>{dashboard.heroSelection=null;void paper.loadWrongQuestions();if(dashboard.ready)await dashboard.refresh();await nextTick();if(scroller.value)scroller.value.scrollTop=paper.dashboardScrollTop})
onBeforeUnmount(()=>{if(dateDialog.value?.open)dateDialog.value.close()})
</script>
<template>
  <main ref="scroller" class="dashboard-view dashboard-v2 study-theme" data-testid="dashboard-v2" :aria-busy="!dashboard.ready" @scroll.passive="paper.dashboardScrollTop=scroller?.scrollTop || 0"><div class="dashboard-content">
    <TimeBudgetControl :countdown="dashboard.countdown" :exam-date="dashboard.examDate" :custom-date="!!dashboard.targetDate" :disabled="!dashboard.ready || dashboard.busy" @set-exam="openExam"/>
    <p v-if="dashboard.error" class="dashboard-error" role="alert">{{ dashboard.error }}<button class="study-plain" @click="dashboard.initialize">重试</button></p>
    <p class="dashboard-live study-sr-only" role="status" aria-live="polite">{{ !dashboard.ready?'正在载入今日安排。':dashboard.notice + (dashboard.allComplete?'今日计划已完成。':`今日已完成 ${dashboard.completedCount} 项。`) }}</p>
    <div class="dashboard-columns"><div class="dashboard-main-column"><DashboardHero :active-module="dashboard.activeModule" :task="dashboard.heroTask" :resume="dashboard.heroResume" :complete="dashboard.heroComplete" :vocabulary-complete="dashboard.heroVocabularyComplete" @again="dashboard.learnAnotherVocabulary" @select="dashboard.heroSelection=$event" :ready="dashboard.ready" :busy="dashboard.busy" :total="dashboard.plan?.tasks.length || 0" @start="primary" @resources="resources=true"/></div><aside class="dashboard-side-column"><StudyMomentum :today-checked-in="dashboard.todayCheckedIn" :eligible="dashboard.checkInEligible" :total-check-in-days="dashboard.totalCheckInDays" @check-in="dashboard.requestCheckIn" :loading="!dashboard.ready" :completed="dashboard.completedCount" :total="dashboard.plan?.tasks.length || 0" :week="dashboard.week" :week-days="dashboard.weekDays" :streak="dashboard.streak" :hidden="dashboard.hideStreak" @toggle="dashboard.toggleStreak"/><TargetedPracticeCard :wrong="recentWrong" :count="wrongCount" :busy="dashboard.busy || !dashboard.ready" @practice="targeted" @report="paper.showWeaknessAnalysisModal=true"/></aside></div>
    <button class="dashboard-more" @click="resources=true"><span class="dashboard-more-main"><Library :size="20" aria-hidden="true"/><span>更多练习 · 历年真题与专项</span></span><ArrowUpRight :size="19" aria-hidden="true"/></button>
  </div></main>
  <PracticeResourceSheet :open="resources" @close="resources=false" @reading="mode=>resource(()=>{void paper.startReading(mode)})" @listening="section=>resource(()=>{const unit=listeningUnits.find(u=>u.sectionIndex===section);if(unit)void paper.startListening(false,unit.sectionIndex,unit.unitIndex,unit.paperId)})" @library="resource(()=>paper.pushNav('library'))" @vocabulary="track=>resource(()=>paper.openVocabulary({track,action:'browse'}))"/>
  <Teleport to="body"><dialog ref="dateDialog" class="study-theme dashboard-date-dialog" aria-labelledby="dashboard-date-title" @cancel.prevent="closeExam"><form @submit.prevent="saveExam"><h2 id="dashboard-date-title">给自己一个目标日期</h2><p class="dashboard-muted">默认目标按12月第二个周六估算，请按你的实际考期调整。</p><label for="dashboard-date">目标日期</label><input id="dashboard-date" v-model="chosenDate" type="date" :min="localStudyDate()" required/><p v-if="dateError" role="alert" class="study-error">{{ dateError }}</p><div class="dashboard-date-actions"><button type="button" class="dashboard-secondary-action" @click="closeExam">取消</button><button type="submit" class="study-button study-filled">保存目标</button></div></form></dialog></Teleport>
</template>
