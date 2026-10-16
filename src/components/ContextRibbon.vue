<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { usePaperStore } from '../stores/paperStore'

const store = usePaperStore()

const currentQ = computed(() => store.currentQuestion)
const showMoreMenu = ref(false)

function toggleMoreMenu() {
  showMoreMenu.value = !showMoreMenu.value
}

function closeMoreMenu() {
  showMoreMenu.value = false
}

function handleResetSectionA(){closeMoreMenu();if(confirm('确认清空选词填空的作答记录重新开始吗？'))store.resetSectionA()}
function handleResetSectionB(){closeMoreMenu();if(confirm('确认清空长篇阅读的作答记录重新开始吗？'))store.resetSectionB()}
function handleResetCurrent() {
  closeMoreMenu()
  if (confirm('确认清空当前试卷/单元的作答记录吗？')) {
    store.resetCurrentAttempt()
  }
}

function handleSwitchPassage(pIdx: number) {
  store.currentUnitIndex = pIdx
  store.currentQuestionIndex = 0
  const unit = store.currentPaper?.units[pIdx]
  if (unit && unit.questions.length > 0 && unit.questions[0].clue_sentence_ids.length > 0) {
    store.selectedSentenceId = unit.questions[0].clue_sentence_ids[0]
  }
}

// 点击外部自动关闭更多菜单
function onDocClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (!target.closest('.more-menu-wrapper')) {
    closeMoreMenu()
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
})
</script>

<template>
  <div class="context-ribbon">
    <!-- 左侧：题型模式切换 (A / B / C) + C 篇章快捷药丸 -->
    <div class="ribbon-left">
      <div class="section-mode-pills">
        <button
          class="mode-pill"
          :class="{ active: store.readingSectionMode === 'sectionA' }"
          @click="store.setReadingSectionMode('sectionA')"
        >
          选词 (A)
        </button>
        <button
          class="mode-pill"
          :class="{ active: store.readingSectionMode === 'sectionB' }"
          @click="store.setReadingSectionMode('sectionB')"
        >
          长篇 (B)
        </button>
        <button
          class="mode-pill"
          :class="{ active: store.readingSectionMode === 'sectionC' }"
          @click="store.setReadingSectionMode('sectionC')"
        >
          仔细 (C)
        </button>
      </div>

      <!-- Section C 专属篇章快捷切换 (P1 / P2) -->
      <div v-if="store.readingSectionMode === 'sectionC' && store.currentPaper?.units?.length" class="passage-toggle-pills">
        <button
          v-for="(unit, idx) in store.currentPaper.units"
          :key="unit.unit_id"
          class="passage-pill unit-tab-btn"
          :class="{ active: store.currentUnitIndex === idx }"
          @click="handleSwitchPassage(idx)"
        >
          P{{ idx + 1 }}
        </button>
      </div>
    </div>

    <!-- 中间：针对 Section C 的题号快速跳选条 -->
    <div v-if="store.readingSectionMode === 'sectionC'" class="question-jump-pills">
      <button
        v-for="q in store.currentUnit?.questions || []"
        :key="q.question_id"
        class="jump-pill"
        :class="{
          current: currentQ?.question_id === q.question_id,
          answered: !!store.userAnswers[q.question_id],
          correct: store.userAnswers[q.question_id]?.is_correct,
          wrong: store.userAnswers[q.question_id] && !store.userAnswers[q.question_id]?.is_correct
        }"
        @click="store.setCurrentQuestionByNumber(q.number)"
      >
        {{ q.number }}
      </button>
    </div>

    <!-- 中间：针对 Section A/B 显示紧凑进度 -->
    <div v-else class="section-progress-pill">
      <template v-if="store.readingSectionMode === 'sectionA'">
        填空: {{ store.sectionAAnsweredCount }}/10
      </template>
      <template v-else-if="store.readingSectionMode === 'sectionB'">
        匹配: {{ store.sectionBAnsweredCount }}/10
      </template>
    </div>

    <!-- 右侧：高频功能（译文）+ 低频菜单（⋯） -->
    <div class="ribbon-right">
      <!-- 全文译文轻量切换 -->
      <button 
        class="action-pill-btn"
        :class="{ active: store.showTranslation }"
        @click="store.toggleTranslation"
        title="切换全文对照翻译"
      >
        <span class="btn-icon">📖</span>
        <span class="btn-text">{{ store.showTranslation ? '收起译文' : '译文' }}</span>
      </button>

      <!-- 更多操作下拉菜单 -->
      <div class="more-menu-wrapper">
        <button 
          class="more-icon-btn"
          :class="{ active: showMoreMenu }"
          @click.stop="toggleMoreMenu"
          title="更多操作"
        >
          ⋯
        </button>

        <!-- 菜单浮层 -->
        <transition name="fade-fast">
          <div v-if="showMoreMenu" class="more-dropdown-panel" @click.stop>
            <div class="menu-header">更多操作</div>
            <button v-if="store.readingSectionMode==='sectionA' && !store.wrongReview" class="menu-item danger" :disabled="store.sectionAAnsweredCount===0" @click="handleResetSectionA">清空重做本题</button>
            <button v-if="store.readingSectionMode==='sectionB' && !store.wrongReview" class="menu-item danger" :disabled="store.sectionBAnsweredCount===0" @click="handleResetSectionB">清空重做本题</button>
            <button 
              class="menu-item danger"
              :disabled="store.answeredCount === 0 && store.sectionAAnsweredCount === 0 && store.sectionBAnsweredCount === 0"
              @click="handleResetCurrent"
            >
              <span class="menu-icon">🔄</span>
              <span>清空重做本卷</span>
            </button>
          </div>
        </transition>
      </div>
    </div>
  </div>
</template>

<style scoped>
.context-ribbon {
  height: 42px;
  background-color: var(--canvas-bg);
  border-bottom: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  user-select: none;
  flex-shrink: 0;
  gap: 8px;
}

.ribbon-left {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.section-mode-pills {
  display: flex;
  align-items: center;
  gap: 2px;
  background: var(--surface-muted);
  padding: 2px;
  border-radius: 6px;
}

.mode-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 6px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.mode-pill.active {
  background: var(--surface-card);
  color: var(--ink-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.passage-toggle-pills {
  display: flex;
  align-items: center;
  gap: 2px;
  background: rgba(194, 94, 64, 0.08);
  padding: 2px;
  border-radius: 6px;
}

.passage-pill {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 6px;
  border: none;
  background: transparent;
  color: var(--accent-terracotta);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.passage-pill.active {
  background: var(--accent-terracotta);
  color: var(--ink-inverse);
}

.question-jump-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}
.question-jump-pills::-webkit-scrollbar {
  display: none;
}

.jump-pill {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  border-radius: 5px;
  background-color: var(--surface-subtle);
  color: var(--ink-secondary);
  border: 1px solid var(--border-whisper);
  cursor: pointer;
  padding: 0;
  transition: all 0.15s ease;
}

.jump-pill.current {
  background-color: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
}

.jump-pill.correct {
  background-color: var(--accent-olive);
  color: var(--ink-inverse);
  border-color: var(--accent-olive);
}

.jump-pill.wrong {
  background-color: var(--accent-terracotta);
  color: var(--ink-inverse);
  border-color: var(--accent-terracotta);
}

.section-progress-pill {
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  padding: 3px 8px;
  border-radius: 6px;
}

.ribbon-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.action-pill-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 6px;
  background-color: var(--surface-subtle);
  color: var(--ink-secondary);
  border: 1px solid var(--border-whisper);
  cursor: pointer;
  transition: all 0.15s ease;
}

.action-pill-btn:hover {
  background-color: var(--surface-muted);
}

.action-pill-btn.active {
  background-color: var(--accent-olive-bg);
  color: var(--status-success);
  border-color: var(--accent-olive-border);
}

.btn-icon {
  font-size: 11px;
}

.more-menu-wrapper {
  position: relative;
}

.more-icon-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: bold;
  border-radius: 6px;
  background: transparent;
  border: 1px solid transparent;
  color: var(--ink-muted);
  cursor: pointer;
  transition: all 0.15s ease;
}

.more-icon-btn:hover,
.more-icon-btn.active {
  background: var(--surface-subtle);
  color: var(--ink-primary);
  border-color: var(--border-whisper);
}

.more-dropdown-panel {
  position: absolute;
  top: 34px;
  right: 0;
  background: var(--surface-card);
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  border: 1px solid var(--border-whisper);
  padding: 6px;
  min-width: 130px;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.menu-header {
  font-size: 10px;
  font-weight: 700;
  color: var(--ink-muted);
  padding: 4px 8px 2px 8px;
  text-transform: uppercase;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  font-size: 11.5px;
  font-weight: 500;
  border: none;
  background: transparent;
  border-radius: 4px;
  color: var(--ink-primary);
  cursor: pointer;
  text-align: left;
  transition: background 0.12s ease;
}

.menu-item:hover:not(:disabled) {
  background: var(--surface-subtle);
}

.menu-item.danger {
  color: var(--accent-terracotta);
}

.menu-item.danger:hover:not(:disabled) {
  background: var(--status-danger-bg);
}

.menu-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.fade-fast-enter-active,
.fade-fast-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.fade-fast-enter-from,
.fade-fast-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
