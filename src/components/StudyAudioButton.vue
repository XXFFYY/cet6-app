<script setup lang="ts">
import { computed } from 'vue'
import { Volume2 } from 'lucide-vue-next'
import type { StudyAudioVM } from '../types/shanbay'
const props = withDefaults(defineProps<{ audio: StudyAudioVM; audioKey: string; label: string; word?: boolean; available?: boolean }>(), { available:true })
const emit = defineEmits<{ play: []; stop: [] }>()
const selected = computed(() => props.audio.key === props.audioKey)
const active = computed(() => selected.value && ['loading', 'playing'].includes(props.audio.phase))
const description = computed(() => active.value ? `${props.audio.phase==='loading'?'正在加载':'正在播放'}，点击从头重新播放` : selected.value && props.audio.phase==='error' ? '音频暂不可用，点击重试' : undefined)
</script>
<template>
  <div class="study-audio-control">
    <button v-if="available !== false" class="study-audio-button" :class="{ 'is-playing': selected && audio.phase === 'playing', 'is-loading': selected && audio.phase === 'loading' }" :aria-label="label" :aria-description="description" :title="active?'从头重新播放':label" :aria-pressed="selected && audio.phase === 'playing'" @click.stop="emit('play')"><span class="study-button-visual"><Volume2 :size="20" aria-hidden="true" /><i v-if="selected && audio.phase === 'playing'" class="study-audio-wave" aria-hidden="true"></i></span></button>
    <span v-else class="study-notice">暂无原声</span>
  </div>
</template>
<style scoped>
.study-audio-control { flex-shrink:0; }.study-audio-button { min-width:44px; min-height:44px; padding:4px; display:grid; place-items:center; border-radius:50%; color:var(--study-label); }.study-button-visual { width:36px; height:36px; border-radius:50%; background:var(--study-surface-2); position:relative; }.study-audio-wave { position:absolute; inset:-2px; border:2px solid var(--study-link); border-radius:50%; animation:study-wave 900ms ease-in-out infinite; }
@keyframes study-wave {0%{opacity:.6;transform:scale(.94);}100%{opacity:0;transform:scale(1.22);}}
@media(prefers-reduced-motion:reduce){.study-audio-wave{animation:none;opacity:.65;transform:none;}}
</style>
