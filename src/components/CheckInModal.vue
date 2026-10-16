<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { activateEnteringModal, deactivateLeavingModal } from '../services/modalMotion'
import type { CheckInTriggerSource } from '../services/checkIn'
import { Check } from 'lucide-vue-next'
const props=withDefaults(defineProps<{open?:boolean;source?:CheckInTriggerSource;date:string;words:number;practiceSeconds:number;vocabularySeconds:number;total:number;streak:number;busy:boolean;error:string}>(), {open:true})
const emit=defineEmits<{confirm:[]}>()
const dialog=ref<HTMLDialogElement|null>(null)
let previous:HTMLElement|null=null, timer:ReturnType<typeof setTimeout>|undefined
const cooldown=ref(true)
const duration=(seconds:number)=>`${Math.floor(seconds/60)} 分 ${seconds%60} 秒`
function opened(element: Element) {
  if ((element as HTMLDialogElement).open) return
  previous=document.activeElement as HTMLElement
  ;(element as HTMLDialogElement).showModal()
  cooldown.value=true;clearTimeout(timer);timer=setTimeout(()=>cooldown.value=false,320)
}
function closed(element: Element) {
  ;(element as HTMLDialogElement).close()
  if(previous?.isConnected)previous.focus({preventScroll:true})
}
onBeforeUnmount(()=>{clearTimeout(timer);dialog.value?.close();if(previous?.isConnected)previous.focus({preventScroll:true})})
</script>
<template>
  <Teleport to="body"><Transition name="check-in" appear @enter="opened" @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal" @after-leave="closed"><dialog v-if="open" ref="dialog" class="check-in-dialog study-theme" data-testid="check-in-dialog" :data-trigger-source="source || 'general'" aria-labelledby="check-in-title" @cancel.prevent>
    <div class="check-in-content"><span class="check-in-icon" aria-hidden="true"><Check :size="28"/></span><p class="check-in-date">{{ date }} · 今日已达标</p><h2 id="check-in-title">今日备考打卡</h2><dl class="check-in-summary"><div v-if="source!=='practice'"><dt>今日已背</dt><dd>{{ words }} 词</dd></div><div v-if="source!=='practice'"><dt>背单词累计</dt><dd>{{ duration(vocabularySeconds) }}</dd></div><div v-if="source==='practice'"><dt>阅读 / 听力专注</dt><dd>{{ duration(practiceSeconds) }}</dd></div></dl><p class="check-in-stats">共打卡 {{ total }} 天 · 连续打卡 {{ streak }} 天</p><p v-if="error" class="study-error" role="alert">{{ error }}</p><button class="study-button study-filled check-in-confirm" data-testid="check-in-confirm" :disabled="busy || cooldown" :aria-busy="busy" @click="emit('confirm')">{{ busy?'正在保存':'确认' }}</button></div>
  </dialog></Transition></Teleport>
</template>
<style scoped>
.check-in-dialog{margin:auto;inset:0;border:1px solid var(--study-border);border-radius:24px;padding:0;width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 32px);overflow:auto;background:var(--study-surface);color:var(--study-label);box-shadow:0 24px 72px #0003;}.check-in-dialog::backdrop{background:#141b245c;backdrop-filter:blur(5px);}.check-in-content{position:relative;padding:32px 24px 20px;text-align:center;}.check-in-icon{display:inline-grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--study-surface-2);color:var(--study-primary);}.check-in-date{font-size:13px;color:var(--study-secondary-label);margin:16px 0 8px;}.check-in-content h2{font-size:22px;line-height:1.4;margin:0 0 12px;}.check-in-content>p{line-height:1.6;}.check-in-summary{border:1px solid var(--study-border);background:var(--study-surface-2);border-radius:16px;padding:16px;margin:20px 0;display:grid;gap:12px;}.check-in-summary div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;}.check-in-summary dt{color:var(--study-secondary-label);}.check-in-summary dd{margin:0;font-weight:600;}.check-in-confirm{width:100%;justify-content:center;}.check-in-stats{font-size:14px;color:var(--study-secondary-label);}
.check-in-enter-active,.check-in-leave-active{transition:opacity 200ms ease,transform 200ms cubic-bezier(.32,.72,0,1);will-change:opacity,transform}
.check-in-enter-active::backdrop,.check-in-leave-active::backdrop{transition:opacity 200ms ease}
.check-in-enter-from,.check-in-leave-to{opacity:0;transform:scale(.96) translateY(8px)}
.check-in-enter-from::backdrop,.check-in-leave-to::backdrop{opacity:0}
.check-in-leave-active{pointer-events:none}
@media(prefers-reduced-motion:reduce){.check-in-enter-active,.check-in-leave-active,.check-in-enter-active::backdrop,.check-in-leave-active::backdrop{transition:none;will-change:auto}.check-in-enter-from,.check-in-leave-to{transform:none}}

</style>
