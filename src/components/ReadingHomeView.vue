<script setup lang="ts">
import { computed } from 'vue'
import { usePaperStore, type ReadingSectionMode } from '../stores/paperStore'
import manifest from '../assets/library_manifest.json'
import '../styles/taskHome.css'

const store = usePaperStore()
const sections: { mode: ReadingSectionMode; name: string; description: string; scope: string }[] = [
  { mode: 'sectionA', name: '选词填空 A', description: '辨词性、读语境，练习词汇搭配。', scope: '10 题 · 每题 3.55 分 · 占总分 5%' },
  { mode: 'sectionB', name: '长篇匹配 B', description: '抓住关键词，快速定位对应段落。', scope: '10 题 · 每题 7.1 分 · 占总分 10%' },
  { mode: 'sectionC', name: '仔细阅读 C', description: '理解主旨与细节，识别同义替换。', scope: '2 篇 10 题 · 每题 14.2 分 · 占总分 20%' }
]
const anchor = computed(() => store.readingTaskAnchor)
const taskName = computed(() => sections.find(s => s.mode === anchor.value?.sectionMode)?.name || '仔细阅读 C')
const taskPaper = computed(() => manifest.find(p => p.paper_id === anchor.value?.paperId)?.title || store.currentPaper?.meta.title)
const location = computed(() => anchor.value ? `${anchor.value.sectionMode === 'sectionC' ? `Passage ${anchor.value.unitIndex + 1} · ` : ''}第 ${anchor.value.questionNumber || (anchor.value.sectionMode === 'sectionA' ? 26 : anchor.value.sectionMode === 'sectionB' ? 36 : 46)} 题` : '选择下方题型，开始本次训练')

function browseReadingPapers() {
  store.pushNav('library', { library: { searchQuery: '', selectedYear: 'all', audioOnly: false, scrollTop: 0, targetMode: 'reading', isScoped: true } })
}
</script>

<template>
  <main class="task-home reading-home" aria-label="阅读专区大厅">
    <div class="task-home-heading"><span class="task-eyebrow">READING · 阅读专区</span><h2>今天练哪种阅读？</h2></div>
    <button class="task-paper-picker" :disabled="!store.sessionReady" @click="browseReadingPapers">
      <span><small>当前选定真题</small><strong>{{ store.currentPaper?.meta.title || '正在加载真题…' }}</strong></span><span>换卷 ›</span>
    </button>
    <section class="task-resume-card" aria-label="继续阅读">
      <span class="task-eyebrow">{{ anchor ? '继续阅读' : '阅读任务 · 尚未开始' }}</span>
      <h3>{{ anchor ? taskName : '开始一组阅读训练' }}</h3>
      <p>{{ taskPaper }}</p><p class="task-location">{{ location }}</p>
      <template v-if="anchor">
        <p>已答 {{ anchor.answered }}/{{ anchor.total }} 题 · {{ anchor.answered ? `已答题正确率 ${Math.round(anchor.correct / anchor.answered * 100)}%（${anchor.correct}/${anchor.answered}）` : '尚无作答，正确率 —' }}</p>
        <progress :value="anchor.answered" :max="anchor.total || 10" aria-label="阅读作答进度" />
      </template>
      <button class="task-primary" :disabled="!store.sessionReady" @click="store.startReading('sectionC', !!anchor)">{{ anchor ? '继续练习' : '开始练习' }} <span aria-hidden="true">→</span></button>
    </section>
    <h3 class="task-section-title">三大题型专项突破</h3>
    <section v-for="section in sections" :key="section.mode" class="task-training-card" :data-section="section.mode">
      <div><span class="task-eyebrow">Section {{ section.mode.slice(-1) }}</span><h3>{{ section.name }}</h3><p>{{ section.description }}</p><p class="task-scope">{{ section.scope }}</p></div>
      <button class="task-secondary" :disabled="!store.sessionReady" :aria-label="`${section.name}开始训练`" @click="store.startReading(section.mode)">开始训练 ›</button>
    </section>
    <button class="task-library-link" @click="browseReadingPapers">去题库浏览全部 {{ store.totalPapersCount }} 套真题 ›</button>
  </main>
</template>
