<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { X } from 'lucide-vue-next'
import type { ShanbayWord, StudyAccent } from '../types/shanbay'
import { shanbayExampleParts, plainShanbayExample } from '../services/shanbay'
import { createStudyAudioPlayer, idleStudyAudio } from '../services/shanbayAudio'
import { useStudySheet } from '../composables/useStudySheet'
import StudyAudioButton from './StudyAudioButton.vue'

const props = defineProps<{ word: ShanbayWord }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLElement | null>(null), audio = ref(idleStudyAudio())
const player = createStudyAudioPlayer(value => { audio.value = value })
const pronunciations = computed(() => [
  { accent: 'us' as const, label: '美', ipa: props.word.ipa_us },
  { accent: 'uk' as const, label: '英', ipa: props.word.ipa_uk }
])
function playWord(accent: StudyAccent) {
  const urls = accent === 'us' ? props.word.audio_us_urls : props.word.audio_uk_urls
  player.play(`detail:${accent}`, urls.map(url => ({ url, accent })), accent, props.word.word)
}
function playExample(index: number) {
  const example = props.word.examples[index]
  if (!example) return
  player.play(`detail-example:${index}`, [{ url: example.audio_us, accent: 'us' }, { url: example.audio_uk, accent: 'uk' }], 'us')
}
useStudySheet(dialog, event => {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); emit('close') }
}, () => dialog.value?.querySelector<HTMLElement>('h2')?.focus(), () => player.stop())
onBeforeUnmount(() => player.dispose())
</script>

<template>
  <Teleport to="body">
    <div class="word-detail-overlay study-theme" @click.self="emit('close')">
      <section ref="dialog" class="word-detail-dialog" data-testid="vocabulary-word-detail" role="dialog" aria-modal="true" aria-labelledby="word-detail-title">
        <header><h2 id="word-detail-title" tabindex="-1" lang="en">{{ word.word }}</h2><button type="button" aria-label="关闭单词释义" @click="emit('close')"><X :size="20" aria-hidden="true" /></button></header>
        <div class="word-detail-body">
          <div class="detail-pronunciations"><div v-for="item in pronunciations" :key="item.accent"><span lang="en">{{ item.label }} {{ item.ipa ? `/${item.ipa}/` : '暂无音标' }}</span><StudyAudioButton :audio="audio" :audio-key="`detail:${item.accent}`" :label="`播放 ${word.word} ${item.label}音`" @play="playWord(item.accent)" @stop="player.stop" /></div></div>
          <section class="detail-definitions" aria-label="中文释义"><p v-for="(sense,index) in word.senses" :key="index" class="selectable-text"><span>{{ sense.pos }}</span> {{ sense.definition_cn }}</p><p v-if="!word.senses.length">暂无释义</p></section>
          <article v-for="(example,index) in word.examples" :key="index" class="detail-example"><header><div><h3>{{ example.type==='exam'?'真题例句':'例句' }}</h3><p v-if="example.source_name">{{ example.source_name }}</p></div><StudyAudioButton v-if="example.audio_us||example.audio_uk" :audio="audio" :audio-key="`detail-example:${index}`" label="播放例句原声" @play="playExample(index)" @stop="player.stop" /></header><p class="detail-english selectable-text" lang="en"><template v-for="(part,i) in shanbayExampleParts(example.content_en,word.word)" :key="i"><mark v-if="part.isTarget">{{ part.text }}</mark><span v-else>{{ part.text }}</span></template></p><p class="detail-chinese selectable-text">{{ plainShanbayExample(example.content_cn) }}</p></article>
          <p v-if="!word.examples.length" class="study-notice">暂无例句</p>
          <p v-if="audio.message" class="study-notice" role="status">{{ audio.message }}</p>
        </div>
        <footer><button type="button" class="study-button study-filled" @click="emit('close')"><span class="study-button-visual">返回词表</span></button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.word-detail-overlay{position:fixed;inset:0;z-index:2500;display:grid;place-items:center;padding:20px;background:var(--study-scrim);}
.word-detail-dialog{width:min(600px,100%);max-height:calc(100dvh - 40px);display:flex;flex-direction:column;border-radius:20px;background:var(--study-surface);overflow:hidden;}
.word-detail-dialog>header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;}
.word-detail-dialog h2{font:600 1.75rem/1.3 var(--study-font-serif);overflow-wrap:anywhere;outline:none;}
.word-detail-dialog>header button{display:grid;place-items:center;min-height:44px;min-width:44px;flex-shrink:0;}
.word-detail-body{overflow-y:auto;min-height:0;padding:12px 20px 20px;overscroll-behavior:contain;}
.detail-pronunciations{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:.875rem;color:var(--study-secondary-label);}
.detail-pronunciations>div{display:flex;align-items:center;gap:8px;min-width:0;overflow-wrap:anywhere;}
.detail-definitions{display:grid;gap:12px;margin:20px 0;font-size:1.0625rem;line-height:1.6;overflow-wrap:anywhere;}.detail-definitions span{color:var(--study-secondary-label);font-size:.875rem;}
.detail-example{padding:16px;margin-top:12px;border:1px solid var(--study-border);border-radius:14px;background:var(--study-surface-2);}.detail-example header{display:flex;justify-content:space-between;align-items:center;gap:12px;}.detail-example h3{font-size:.8125rem;}.detail-example header p,.detail-chinese{font-size:.8125rem;line-height:1.6;color:var(--study-secondary-label);}.detail-english{font:1rem/1.7 var(--study-font-serif);margin:12px 0 8px;overflow-wrap:anywhere;}.detail-example mark{background:var(--study-highlight);color:var(--study-label);font-weight:600;}
.word-detail-dialog footer{padding:12px 20px calc(12px + env(safe-area-inset-bottom,0px));}.word-detail-dialog footer button{width:100%;min-height:48px;}
@media(max-width:420px){.word-detail-overlay{padding:12px;}.word-detail-dialog{max-height:calc(100dvh - 24px);}}
</style>
