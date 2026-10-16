<script setup lang="ts">
import { usePaperStore } from '../stores/paperStore'

const store = usePaperStore()

function switchUnit(idx: number) {
  store.currentUnitIndex = idx
  store.currentQuestionIndex = 0
  const unit = store.currentPaper?.units[idx]
  if (unit && unit.questions.length > 0 && unit.questions[0].clue_sentence_ids.length > 0) {
    store.selectedSentenceId = unit.questions[0].clue_sentence_ids[0]
  }
}
</script>

<template>
  <div class="action-dock">
    <div class="dock-units">
      <button 
        v-for="(unit, idx) in store.currentPaper?.units" 
        :key="unit.unit_id"
        class="unit-tab-btn"
        :class="{ active: store.currentUnitIndex === idx }"
        @click="switchUnit(idx)"
      >
        {{ idx === 0 ? 'Passage 1 (46-50)' : 'Passage 2 (51-55)' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.action-dock {
  height: calc(48px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-sizing: border-box;
  background-color: var(--surface-card);
  border-top: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: center;
  padding-left: 12px;
  padding-right: 12px;
  user-select: none;
  flex-shrink: 0;
}

.dock-units {
  display: flex;
  width: 100%;
  gap: 8px;
}

.unit-tab-btn {
  flex: 1;
  text-align: center;
  font-size: 13px;
  font-weight: 500;
  padding: 8px 10px;
  border-radius: 6px;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  cursor: pointer;
  transition: all 0.15s ease;
}

.unit-tab-btn.active {
  background: var(--ink-primary);
  color: var(--ink-inverse);
  border-color: var(--ink-primary);
  font-weight: 600;
}
</style>