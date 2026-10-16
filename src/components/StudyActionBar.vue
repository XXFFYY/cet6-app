<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { LoaderCircle, ArrowRight } from 'lucide-vue-next'
import type { StudyPhase, StudyActionContext, StudyMutation, ShanbayRating } from '../types/shanbay'
const props=defineProps<{ isPreview?:boolean; phase: StudyPhase; context: StudyActionContext | null; mutation: StudyMutation; pendingRating: ShanbayRating | null; error: string | null; isFinalCandidate: boolean; locked: boolean; hintShown:boolean }>()
const emit = defineEmits<{ 'request-rate': [context: StudyActionContext, rating: ShanbayRating]; 'request-advance': [context: StudyActionContext]; 'request-finish': [] }>()
const isSubmitting=ref(false),busy=computed(()=>props.locked||props.mutation!=='idle'||isSubmitting.value)
function submit(rating?:ShanbayRating){
  if(busy.value)return
  isSubmitting.value=true
  if(props.isPreview)emit('request-finish')
  else if(rating&&props.context)emit('request-rate',props.context,rating)
  else if(props.phase==='revealed'&&props.context)emit('request-advance',props.context)
  else emit('request-finish')
  void nextTick(()=>{if(!props.locked&&props.mutation==='idle')isSubmitting.value=false})
}
watch([()=>props.locked,()=>props.mutation],([locked,mutation])=>{if(!locked&&mutation==='idle')isSubmitting.value=false})
watch([()=>props.phase,()=>props.context?.sessionId,()=>props.context?.vocabularyId,()=>props.context?.revision],()=>{isSubmitting.value=false})
</script>
<template>
  <footer class="shanbay-study-footer study-actions" :aria-busy="mutation !== 'idle'||isSubmitting">
    <p v-if="error" class="study-error" role="alert">{{ error }}</p>
    <button v-if="isPreview" data-testid="study-primary-action" class="shanbay-next-button study-button study-filled study-preview-return" :disabled="busy" @click="submit()"><span class="study-button-visual">返回词书</span></button>
    <div v-else-if="phase === 'hidden' && context" class="shanbay-rating-buttons" :class="{'is-hint':hintShown}" role="group" aria-label="评估熟悉程度">
      <button class="study-button again" :disabled="busy" aria-label="不认识" aria-keyshortcuts="1" @click="submit('again')"><span class="study-button-visual"><LoaderCircle v-if="mutation==='rating'&&pendingRating==='again'" :size="16" aria-hidden="true" />{{ mutation==='rating'&&pendingRating==='again'?'正在保存':'不认识' }}</span></button>
      <button class="study-button" :class="hintShown?'hard':'good'" :disabled="busy" :aria-label="hintShown?'想起来了':'认识'" aria-keyshortcuts="2" @click="submit('good')"><span class="study-button-visual"><LoaderCircle v-if="mutation==='rating'&&pendingRating==='good'" :size="16" aria-hidden="true" />{{ mutation==='rating'&&pendingRating==='good'?'正在保存':hintShown?'想起来了':'认识' }}</span></button>
    </div>
    <button v-else-if="phase === 'revealed' && context" data-testid="study-primary-action" class="shanbay-next-button study-button study-filled" :disabled="busy" @click="submit()"><span class="study-button-visual">{{ mutation === 'advancing' ? '正在保存' : isFinalCandidate ? '完成本组' : '下一个单词' }}<ArrowRight :size="18" aria-hidden="true" /></span></button>
    <button v-else data-testid="study-primary-action" class="shanbay-next-button study-button study-filled" :disabled="busy" @click="submit()"><span class="study-button-visual">返回词书</span></button>
  </footer>
</template>
<style scoped>
.study-actions { padding:12px max(20px,env(safe-area-inset-right,0px)) calc(12px + var(--study-safe-bottom,0px)) max(20px,env(safe-area-inset-left,0px)); background:var(--study-surface); box-shadow:inset 0 1px 0 var(--study-separator); text-align:center; }
.shanbay-rating-buttons { display:grid; grid-template-columns:repeat(2,minmax(0,160px)); justify-content:center; gap:clamp(16px,4vw,24px); max-width:344px; width:100%; margin:0 auto; }
.shanbay-rating-buttons .study-button { min-height:56px; padding:12px 16px; font-size:max(1.125rem,var(--study-callout-size,1.125rem)); }
.shanbay-rating-buttons .study-button-visual { gap:10px; }
.good { background:var(--study-good-fill); color:var(--study-good); }
.hard { background:var(--study-hard-fill); color:var(--study-hard-ink); }
.again { background:var(--study-again-fill); color:var(--study-again-ink); }
.shanbay-next-button { display:block; width:min(100%,160px); margin:0 auto; }
.shanbay-next-button.study-preview-return { width:100%; }
.study-error { margin:0 auto 12px; max-width:680px; text-align:left; }
.study-actions button:disabled{pointer-events:none;}
</style>
