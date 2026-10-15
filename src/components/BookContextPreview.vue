<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { X } from 'lucide-vue-next'
import type { VocabularyBookContext } from '../types/shanbay'
import { shanbayExampleParts } from '../services/shanbay'
import { createStudyAudioPlayer, idleStudyAudio } from '../services/shanbayAudio'
import { useStudySheet } from '../composables/useStudySheet'
import StudyAudioButton from './StudyAudioButton.vue'
const props=defineProps<{ word:string; context:VocabularyBookContext }>()
const emit=defineEmits<{close:[]}>(),dialog=ref<HTMLElement|null>(null),audio=ref(idleStudyAudio())
const player=createStudyAudioPlayer(value=>{audio.value=value})
const parts=computed(()=>shanbayExampleParts(props.context.snippet,props.word))
useStudySheet(dialog,event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();emit('close')}},()=>dialog.value?.querySelector<HTMLElement>('h2')?.focus(),()=>player.stop())
onBeforeUnmount(()=>player.dispose())
</script>
<template>
  <Teleport to="body"><div class="book-preview-overlay study-theme"><section ref="dialog" class="book-preview" role="dialog" aria-modal="true" aria-labelledby="book-preview-title"><header><h2 id="book-preview-title" tabindex="-1">词书例句 · {{ word }}</h2><button aria-label="关闭词书例句" @click="emit('close')"><X :size="20" aria-hidden="true" /></button></header><div class="book-preview-scroll"><p class="study-notice">{{ context.bookTitle }} · {{ context.sourceName }}</p><p class="book-preview-english selectable-text" lang="en"><template v-for="(part,index) in parts" :key="index"><mark v-if="part.isTarget">{{ part.text }}</mark><span v-else>{{ part.text }}</span></template></p><p class="book-preview-chinese selectable-text">{{ context.translation }}</p><StudyAudioButton v-if="context.audioUrl" :audio="audio" audio-key="preview" label="播放词书例句原声" @play="player.play('preview',[{url:context.audioUrl!,accent:'us'}],'us')" @stop="player.stop" /><p v-if="audio.message" class="study-notice">{{ audio.message }}</p><p class="study-notice">仅查看已保存的词书语境，暂无真题库原文定位。</p></div><footer><button class="study-button study-filled" @click="emit('close')"><span class="study-button-visual">返回生词本</span></button></footer></section></div></Teleport>
</template>
<style scoped>
.book-preview-overlay{position:fixed;inset:0;z-index:2500;display:grid;place-items:center;padding:20px;background:var(--study-scrim);}.book-preview{width:min(560px,100%);max-height:calc(100dvh - 40px);display:flex;flex-direction:column;background:var(--study-surface);border-radius:24px;overflow:hidden;}.book-preview header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;}.book-preview h2{font:600 1.25rem/1.4 var(--study-font-serif);outline:none;overflow-wrap:anywhere;}.book-preview header button{min-width:44px;min-height:44px;display:grid;place-items:center;flex-shrink:0;}.book-preview-scroll{overflow-y:auto;min-height:0;padding:20px;}.book-preview-english{font:1.0625rem/1.72 var(--study-font-serif);margin:20px 0 12px;overflow-wrap:anywhere;}.book-preview mark{color:var(--study-label);background:var(--study-highlight);font-weight:600;}.book-preview-chinese{font-size:1rem;line-height:1.5625;color:var(--study-secondary-label);}.study-notice{margin-top:12px;}.book-preview footer{padding:12px 20px calc(12px + env(safe-area-inset-bottom,0px));}.book-preview footer button{width:100%;}
</style>
