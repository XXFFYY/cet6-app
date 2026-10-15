<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import manifest from '../assets/library_manifest.json'
import '../styles/taskHome.css'

const store = usePaperStore()
const loading = ref(true)
onMounted(async () => {
  try { await store.ensureListeningPaper() } finally { loading.value = false }
})
const anchor = computed(() => store.listeningTaskAnchor)
const taskPaper = computed(() => manifest.find(p => p.paper_id === anchor.value?.paperId)?.title || store.currentListeningPaper?.meta.title)
const taskUnit = computed(() => {
  if (!anchor.value) return '选择一个单元，从官方原声开始'
  const paper = store.currentListeningPaper
  if (paper?.paper_id === anchor.value.paperId) {
    const section = paper.sections[anchor.value.sectionIndex]
    return `${section?.title || ''} · ${section?.units[anchor.value.unitIndex]?.title || ''}`
  }
  return `Section ${String.fromCharCode(65 + anchor.value.sectionIndex)} · 单元 ${anchor.value.unitIndex + 1}`
})
function timeLabel(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
}
function browseAudio() {
  store.pushNav('library', { library: { searchQuery: '', selectedYear: 'all', audioOnly: true, scrollTop: 0, targetMode: 'listening', isScoped: true } })
}
</script>

<template>
  <main class="task-home listening-home" aria-label="听力专区大厅">
    <div class="task-home-heading"><span class="task-eyebrow">LISTENING · 听力专区</span><h2>今天听什么？</h2><p>官方原声听力（{{ store.audioPapersCount }}套可选）</p></div>
    <button class="task-paper-picker" :disabled="loading" @click="browseAudio">
      <span><small>当前听力试卷</small><strong>{{ store.currentListeningPaper?.meta.title || '正在加载听力真题…' }}</strong></span><span>换卷 ›</span>
    </button>
    <section class="task-resume-card" aria-label="继续精听">
      <span class="task-eyebrow">{{ anchor ? '继续精听' : '听力任务 · 尚未开始' }}</span>
      <h3>{{ anchor ? '回到上次听到的位置' : '开始磨耳朵' }}</h3><p>{{ taskPaper }}</p><p class="task-location">{{ taskUnit }}</p>
      <p v-if="anchor">上次播放 {{ timeLabel(anchor.timeMs) }}<template v-if="anchor.sentenceId !== null"> · 句子 {{ anchor.sentenceId }}</template> · 恢复后保持暂停</p>
      <button class="task-primary" :disabled="loading || !store.sessionReady" @click="store.startListening(!!anchor)">{{ anchor ? '继续精听 / 磨耳朵' : '开始精听 / 磨耳朵' }} <span aria-hidden="true">→</span></button>
    </section>
    <h3 class="task-section-title">按单元训练</h3>
    <section v-for="(section, sIdx) in store.currentListeningPaper?.sections || []" :key="section.section_id" class="task-training-card listening-section">
      <h3>{{ section.title }}</h3>
      <button v-for="(unit, uIdx) in section.units" :key="unit.unit_id" class="task-unit-button" :disabled="!store.sessionReady" @click="store.startListening(false, sIdx, uIdx)">
        <span><strong>{{ unit.title }}</strong><small>{{ unit.questions.length }} 题 · {{ timeLabel(unit.audio_start_ms || 0) }} 开始</small></span><span aria-hidden="true">›</span>
      </button>
    </section>
    <button class="task-library-link" @click="browseAudio">去题库筛选 {{ store.audioPapersCount }} 套含音频真题 ›</button>
  </main>
</template>
