<script setup lang="ts">
import { ref } from 'vue'
import type { VocabularyTrack } from '../types/vocabularyHub'

defineProps<{ modelValue: VocabularyTrack; notebookDue: number; coreLearned: number }>()
const emit = defineEmits<{ 'update:modelValue': [track: VocabularyTrack] }>()
const root = ref<HTMLElement | null>(null)

function move(event: KeyboardEvent) {
  const buttons = [...(root.value?.querySelectorAll<HTMLButtonElement>('button') || [])]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
    : event.key === 'ArrowLeft' ? (index - 1 + buttons.length) % buttons.length
      : event.key === 'ArrowRight' ? (index + 1) % buttons.length : -1
  if (next >= 0) { event.preventDefault(); buttons[next]?.focus() }
}
</script>

<template>
  <div ref="root" class="vocabulary-track-switch" data-testid="vocabulary-track-switch" role="tablist" aria-label="词汇学习轨道" @keydown="move">
    <button id="core-tab" role="tab" value="core" aria-label="核心词书" aria-controls="core-panel" :aria-selected="modelValue === 'core'" aria-describedby="core-track-summary" :tabindex="modelValue === 'core' ? 0 : -1" @click="emit('update:modelValue', 'core')">核心词书</button>
    <button id="notebook-tab" role="tab" value="notebook" aria-label="语境生词本" aria-controls="notebook-panel" :aria-selected="modelValue === 'notebook'" aria-describedby="notebook-track-summary" :tabindex="modelValue === 'notebook' ? 0 : -1" @click="emit('update:modelValue', 'notebook')">语境生词本</button>
    <span id="core-track-summary" class="study-sr-only">本机已学 {{ coreLearned }} 词</span>
    <span id="notebook-track-summary" class="study-sr-only">当前到期 {{ notebookDue }} 词</span>
  </div>
</template>

<style scoped>
.vocabulary-track-switch {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  margin: 16px 0 20px;
  border: 1px solid var(--study-border);
  border-radius: 14px;
  background: var(--study-surface-2);
}
.vocabulary-track-switch button {
  position: relative;
  min-height: 50px;
  min-width: 44px;
  padding: 12px 8px;
  border-radius: 10px;
  color: var(--study-secondary-label);
  font-size: .9375rem;
  line-height: 1.333;
  overflow-wrap: anywhere;
  transition: background-color 160ms ease, box-shadow 160ms ease;
}
.vocabulary-track-switch [aria-selected="true"] {
  background: var(--study-card);
  color: var(--study-label);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(28, 25, 23, .06);
}
.vocabulary-track-switch [aria-selected="true"]::after {
  content: '';
  position: absolute;
  bottom: 5px;
  left: calc(50% - 10px);
  width: 20px;
  height: 2px;
  background: var(--study-primary);
  border-radius: 2px;
}
</style>
