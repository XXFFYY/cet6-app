<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronDown, CircleCheck, CircleAlert, LoaderCircle } from 'lucide-vue-next'
import type { ShanbayWord, StudyAudioVM } from '../types/shanbay'
import { groupStudySenses, studySenses } from '../services/shanbayStudyPresentation'
import { shanbayExampleParts } from '../services/shanbay'
import StudyAudioButton from './StudyAudioButton.vue'

const props = defineProps<{
  isFinal?:boolean
  finishLabel?:string
  batchIndex: number
  batchIds: string[]
  words: ShanbayWord[]
  completedIds: string[]
  audio: StudyAudioVM
  locked?: boolean
  error?: string
}>()
const emit = defineEmits<{ play: [word: ShanbayWord]; continue: []; finish: [] }>()
const expandedId = ref<string | null>(null)
const isSubmitting=ref(false),busy=computed(()=>!!props.locked||isSubmitting.value)
function submit(){
  if(busy.value)return
  isSubmitting.value=true
  if(props.isFinal)emit('finish');else emit('continue')
  // A rejected action leaves this component mounted and available for retry.
  void nextTick(()=>{if(!props.locked)isSubmitting.value=false})
}
watch(()=>props.locked,(value,old)=>{if(old&&!value)isSubmitting.value=false})
const weakIds = computed(() => props.batchIds.filter(id => !props.completedIds.includes(id)))
const masteredCount = computed(() => Math.max(0, props.batchIds.length - weakIds.value.length))
const rows = computed(() => props.batchIds.map(id => props.words.find(word => word.vocabulary_id === id)).filter((word): word is ShanbayWord => !!word))
function onToggle(event: Event, word: ShanbayWord) {
  if ((event.target as HTMLDetailsElement).open) {
    expandedId.value = word.vocabulary_id
    emit('play', word)
  } else if (expandedId.value === word.vocabulary_id) {
    expandedId.value = null
  }
}
function onKey(event: KeyboardEvent) {
  if ((event.key === 'Enter' || event.code === 'Space') && !event.repeat && !busy.value && !(event.target as HTMLElement)?.closest('button,summary')) {
    event.preventDefault(); event.stopPropagation(); submit()
  }
}
async function focusMain() { await nextTick(); document.querySelector<HTMLElement>('.shanbay-batch-review-main')?.focus({ preventScroll: true }) }
defineExpose({ focusMain })
</script>

<template>
  <section class="shanbay-batch-review" tabindex="-1" aria-labelledby="batch-review-title" @keydown="onKey">
    <div class="batch-review-scroll">
    <header class="batch-review-header">
      <p class="batch-review-eyebrow">阶段回顾</p>
      <h2 id="batch-review-title" tabindex="-1">第 {{ batchIndex }} 组小结 · {{ batchIds.length }} 词已学</h2>
      <p class="batch-review-summary"><span class="batch-review-good"><CircleCheck :size="16" aria-hidden="true" />{{ masteredCount }} 词认识</span><span v-if="weakIds.length" class="batch-review-weak"><CircleAlert :size="16" aria-hidden="true" />{{ weakIds.length }} 词待巩固</span></p>
      <p v-if="weakIds.length" class="batch-review-interleaved" role="status">已将 {{ weakIds.length }} 个待巩固单词排入后续复习</p>
    </header>
    <div class="batch-review-list" aria-label="本组单词">
      <details v-for="word in rows" :key="word.vocabulary_id" class="batch-review-row" :open="expandedId === word.vocabulary_id" @toggle="onToggle($event, word)">
        <summary><span class="batch-review-status" :class="{ 'is-weak': weakIds.includes(word.vocabulary_id) }" aria-hidden="true"></span><span class="batch-review-word"><strong>{{ word.word }}</strong><span>{{ word.ipa_us || word.ipa_uk || '暂无音标' }} · {{ word.senses[0]?.pos || '词汇' }}</span></span><span class="batch-review-tag" :class="{ 'is-weak': weakIds.includes(word.vocabulary_id) }">{{ weakIds.includes(word.vocabulary_id) ? '待巩固' : '已掌握' }}</span><StudyAudioButton :audio="audio" :audio-key="`checkpoint-word:${word.vocabulary_id}`" :label="`播放 ${word.word} 原声`" @play="emit('play', word)" /><ChevronDown class="batch-review-chevron" :size="18" aria-hidden="true" /></summary>
        <div class="batch-review-detail">
          <p v-for="group in groupStudySenses(studySenses(word))" :key="group.pos" class="batch-review-meaning selectable-text">
            <span class="sense-pos">{{ group.pos ? `[${group.pos}]` : '' }}</span>
            <span class="sense-group"><template v-for="(sense, index) in group.senses" :key="index"><span v-if="index">；</span><span class="sense-definition" :class="{ 'is-exam-frequent': sense.isExamFrequent }" :aria-label="sense.isExamFrequent ? `${sense.definition}，真题常考词义` : undefined">{{ sense.definition }}</span></template></span>
          </p>
          <div v-if="word.examples[0]" class="batch-review-example selectable-text">
            <p lang="en"><template v-for="(part, index) in shanbayExampleParts(word.examples[0].content_en, word.word)" :key="index"><mark v-if="part.isTarget" class="shanbay-target-word">{{ part.text }}</mark><span v-else>{{ part.text }}</span></template></p>
            <p v-if="word.examples[0].content_cn" class="batch-review-translation" lang="zh-CN">{{ word.examples[0].content_cn }}</p>
          </div>
        </div>
      </details>
    </div>
    </div>
    <footer class="batch-review-actions" :aria-busy="busy"><p v-if="error" class="study-error" role="alert">{{error}}</p><button class="study-button study-filled shanbay-batch-review-main" type="button" :disabled="busy" @click="submit()"><span class="study-button-visual"><LoaderCircle v-if="isSubmitting" :size="16" aria-hidden="true" />{{isSubmitting?(isFinal?'正在完成…':'正在进入…'):isFinal?(finishLabel || '完成今日单词学习'):'进入下一组'}}</span></button></footer>
  </section>
</template>
<style scoped>
.batch-review-actions button:disabled{pointer-events:none;}
.batch-review-actions[aria-busy="true"] .study-button{opacity:.65;}
.batch-review-interleaved{margin:12px 0 0;color:var(--study-secondary-label);font-size:var(--study-caption-size);line-height:1.5;}
</style>
