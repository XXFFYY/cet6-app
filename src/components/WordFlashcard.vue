<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount, onMounted } from 'vue'
import type { StudyActionContext, StudyAccent, StudyAudioVM, ShanbayRating } from '../types/shanbay'
import { RotateCcw } from 'lucide-vue-next'
import StudyProficiency from './StudyProficiency.vue'
import StudyAudioButton from './StudyAudioButton.vue'
const props = defineProps<{ isPreview?:boolean; context: StudyActionContext; phase: 'hidden' | 'revealed'; word: string; ipa: string | null; accent: StudyAccent; frequency: number | null; proficiency:number; hintShown:boolean; hintDisabled:boolean; rating:ShanbayRating|null; undoRating:'good'|'hard'; correctionDisabled:boolean; audio: StudyAudioVM }>()
const emit = defineEmits<{ 'request-word-audio': [context: StudyActionContext, accent: StudyAccent]; 'request-stop-audio': []; 'request-hint': [context: StudyActionContext]; 'request-correct-rating':[context:StudyActionContext,rating:ShanbayRating] }>()
const hero = ref<HTMLElement | null>(null)
function requestHint(){if(props.phase==='hidden' && !props.hintShown && !props.hintDisabled)emit('request-hint',props.context)}
let animation: Animation | undefined, scroller: HTMLElement | null = null
function cancelMotion() { animation?.cancel() }
watch(() => props.phase, async (phase, previous) => {
  if (phase !== 'revealed' || previous !== 'hidden' || !hero.value) return
  const before = hero.value.getBoundingClientRect().top
  await nextTick()
  if (!hero.value || window.matchMedia('(prefers-reduced-motion:reduce)').matches) return
  const offset = before - hero.value.getBoundingClientRect().top
  // FLIP translation keeps the Hero DOM and text sizes intact; CSS easing is the documented spring fallback.
  animation = hero.value.animate([{ transform:`translateY(${offset}px)` }, { transform:'translateY(0)' }], { duration:280, easing:'cubic-bezier(.2,.8,.2,1)' })
})
onMounted(() => { scroller = hero.value?.closest<HTMLElement>('.shanbay-study-scroll') || null; scroller?.addEventListener('scroll', cancelMotion, { passive:true }) })
onBeforeUnmount(() => { cancelMotion(); scroller?.removeEventListener('scroll', cancelMotion) })
</script>
<template>
  <article class="shanbay-word-card" :class="{ 'is-hidden': phase === 'hidden', 'is-revealed':phase==='revealed', 'has-hint': hintShown }" :data-word-id="context.vocabularyId">
    <div ref="hero" class="shanbay-word-hero">
      <div v-if="phase==='revealed' && !isPreview" class="study-word-status" data-testid="study-word-status"><template v-if="rating==='again'"><span class="study-word-revisit-note">稍后会继续学习</span><button class="study-word-undo study-plain" data-testid="study-word-undo" :disabled="correctionDisabled" aria-label="撤销不认识" @click="emit('request-correct-rating',context,undoRating)">撤销</button></template><button v-else class="study-word-mark-again study-plain" data-testid="study-word-mark-again" :disabled="correctionDisabled" aria-label="标记为不认识" @click="emit('request-correct-rating',context,'again')"><RotateCcw :size="16" aria-hidden="true"/><span>不认识</span></button></div>
      <h2 data-testid="study-hero-word" class="shanbay-study-word selectable-text" :class="{'is-again':phase==='revealed' && rating==='again'}" tabindex="-1" lang="en">{{ word }}</h2>
      <div class="study-pronunciation"><p v-if="ipa" class="shanbay-ipa selectable-text" lang="en">/{{ ipa.replace(/^\/+|\/+$/g, '') }}/</p><span class="study-accent">{{ accent === 'us' ? '美音' : '英音' }}</span><div class="shanbay-word-audio"><StudyAudioButton :audio="audio" :audio-key="`word:${context.vocabularyId}`" :label="`播放 ${word} ${accent === 'us' ? '美音' : '英音'}`" word @play="emit('request-word-audio', context, accent)" @stop="emit('request-stop-audio')" /></div></div>
      <p v-if="frequency !== null" class="study-frequency-pill">真题义项考频 {{ frequency }}</p>
      <StudyProficiency v-if="phase==='hidden'" :value="proficiency" />
      <p v-if="phase === 'hidden'" class="shanbay-recall-prompt">先回忆词义，再选择熟悉程度。</p>
    </div>
    <button v-if="phase === 'hidden' && !hintShown" class="study-recall-space" data-testid="study-recall-space" aria-label="查看例句提示" :disabled="hintDisabled" @click="requestHint"><span>轻触空白查看例句</span></button>
    <div v-if="phase === 'hidden' && hintShown" class="study-hint-slot"><slot name="hint" /></div>
    <div v-if="phase === 'revealed'" class="shanbay-reveal"><slot name="breakdown" /></div>
  </article>
</template>
<style scoped>
.shanbay-word-card { min-width:0; width:100%; }.shanbay-word-card.is-hidden { display:flex; flex-direction:column; min-height:100%; }.shanbay-word-hero { text-align:center; padding:24px 0; }.is-hidden .shanbay-word-hero { padding-top:clamp(32px,10cqh,96px); }
.is-revealed .shanbay-word-hero {padding-top:0;}.study-word-status {display:flex;justify-content:flex-end;align-items:center;gap:8px;min-height:44px;margin-bottom:4px;min-width:0;}.study-word-status .study-plain {display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:44px;min-height:44px;padding:8px;font-size:var(--study-footnote-size);}.study-word-revisit-note {min-width:0;color:var(--study-secondary-label);font-size:var(--study-footnote-size);line-height:1.5;overflow-wrap:anywhere;}.study-word-undo {flex-shrink:0;}
.is-hidden.has-hint .shanbay-word-hero {padding-top:24px;}.study-hint-slot {padding-bottom:24px;}
.shanbay-study-word { font:600 var(--study-hero-size)/var(--study-hero-leading) var(--study-font-serif); overflow-wrap:break-word; margin:0 0 16px; outline:none; }.study-pronunciation { display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:8px; }.shanbay-ipa { color:var(--study-secondary-label); font-size:var(--study-callout-size); line-height:1.3125; overflow-wrap:anywhere; max-width:100%; }.study-accent,.study-frequency-pill { font-size:var(--study-caption-size); line-height:1.333; color:var(--study-secondary-label); }.study-frequency-pill { display:table; margin:28px auto 0; padding:4px 10px; border-radius:12px; background:var(--study-surface-2); }.shanbay-recall-prompt { margin-top:28px; font-size:var(--study-subhead-size); line-height:1.467; color:var(--study-secondary-label); }.study-notice { margin-top:12px; }.shanbay-reveal { animation:study-reveal 140ms ease-out; }
[data-large-text="true"] .study-pronunciation { flex-direction:column; }[data-large-text="true"] .is-hidden .shanbay-word-hero {padding-top:24px;}
@keyframes study-reveal {from{opacity:0;}to{opacity:1;}}
@media(max-height:600px) {.is-hidden .shanbay-word-hero {padding-top:24px;}}
.study-recall-space { display:flex; flex:1; align-items:flex-end; justify-content:center; min-height:144px; width:100%; padding:24px 12px 28px; border:0; border-radius:12px; background:transparent; color:var(--study-tertiary-label); font-size:var(--study-footnote-size); line-height:1.5; -webkit-tap-highlight-color:transparent; }
.study-recall-space>span { transition:opacity 140ms ease; }
.study-recall-space:active:not(:disabled)>span {opacity:.65;}
.study-theme .study-recall-space:disabled {background:transparent;color:var(--study-tertiary-label);}
</style>
