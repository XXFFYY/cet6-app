<script setup lang="ts">
import { usePaperStore } from '../stores/paperStore'

const store = usePaperStore()

function switchNav(nav: 'dashboard' | 'reading' | 'listening' | 'library' | 'vocabulary') {
  store.activeNav = nav
  if (nav === 'listening' && !store.currentListeningPaper) {
    store.loadListeningPaperById('cet6_2023-12_01')
  }
}
</script>

<template>
  <nav class="bottom-tab-bar" aria-label="底部主导航">
    <button
      class="tab-item"
      :class="{ active: store.activeNav === 'dashboard' }"
      @click="switchNav('dashboard')"
    >
      <span class="tab-icon">🏠</span>
      <span class="tab-label">首页</span>
    </button>

    <button
      class="tab-item"
      :class="{ active: store.activeNav === 'reading' }"
      @click="switchNav('reading')"
    >
      <span class="tab-icon">📖</span>
      <span class="tab-label">精读</span>
    </button>

    <button
      class="tab-item"
      :class="{ active: store.activeNav === 'listening' }"
      @click="switchNav('listening')"
    >
      <span class="tab-icon">🎧</span>
      <span class="tab-label">听力</span>
    </button>

    <button
      class="tab-item"
      :class="{ active: store.activeNav === 'library' }"
      @click="switchNav('library')"
    >
      <span class="tab-icon">📚</span>
      <span class="tab-label">真题</span>
    </button>

    <button
      class="tab-item"
      :class="{ active: store.activeNav === 'vocabulary' }"
      @click="switchNav('vocabulary')"
    >
      <span class="tab-icon">📝</span>
      <span class="tab-label">生词</span>
    </button>
  </nav>
</template>

<style scoped>
.bottom-tab-bar {
  display: flex;
  align-items: center;
  justify-content: space-around;
  height: calc(71px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background-color: var(--surface-card);
  border-top: 1px solid var(--border-whisper);
  box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.03);
  user-select: none;
  flex-shrink: 0;
  z-index: 40;
}

.tab-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 100%;
  padding: 4px 0;
  background: transparent;
  border: none;
  color: var(--ink-muted);
  cursor: pointer;
  transition: all 0.15s ease;
}

.tab-icon {
  font-size: 17px;
  line-height: 1;
  transition: transform 0.15s ease;
}

.tab-label {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.2px;
  line-height: 1.1;
}

.tab-item:active .tab-icon {
  transform: scale(0.9);
}

.tab-item.active {
  color: var(--accent-terracotta);
}

.tab-item.active .tab-label {
  font-weight: 700;
}

.tab-item.active .tab-icon {
  transform: scale(1.08);
}
</style>