<script setup lang="ts">
import { computed } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { optionLabel } from '../services/questionMetadata'
const store = usePaperStore()
const challenge = computed(() => store.hallWrongChallenge)
</script>

<template>
  <form v-if="challenge" class="hall-retest-form" aria-label="本题盲测重练" @submit.prevent="store.finishHallWrongChallenge()">
    <p class="retest-prompt">{{ challenge.result === null ? '重新选择一个答案，提交后核对。' : '再接再厉！对照标准答案，找出刚才的薄弱点。' }}</p>
    <fieldset class="retest-options" :disabled="store.wrongRetestSaving || challenge.result !== null">
      <legend class="sr-only">重新选择本题答案</legend>
      <label v-for="option in challenge.item.options" :key="option.id" class="retest-option" :class="{ selected: challenge.selectedOptionId === option.id, correct: challenge.result === false && option.label === optionLabel(challenge.item.correctOptionId || ''), wrong: challenge.result === false && challenge.selectedOptionId === option.id && option.label !== optionLabel(challenge.item.correctOptionId || '') }">
        <input v-model="challenge.selectedOptionId" type="radio" :name="`hall-retest-${challenge.item.id}`" :value="option.id" :aria-label="`选项 ${option.label}`" />
        <span class="retest-option-label">{{ option.label }}</span><span class="retest-option-text">{{ option.text }}</span>
      </label>
    </fieldset>
    <p v-if="challenge.result === false" class="retest-feedback failed" role="status">本次未通过 · 标准答案 {{ optionLabel(challenge.item.correctOptionId || '') }} · 仍待攻克</p>
    <p v-if="challenge.error" class="retest-error" role="alert">{{ challenge.error }}</p>
    <div class="retest-form-actions">
      <button v-if="challenge.result === null" type="submit" class="submit-hall-retest" :disabled="!challenge.selectedOptionId || store.wrongRetestSaving">{{ store.wrongRetestSaving ? '保存中…' : '确认重做' }}</button>
      <template v-else><button type="button" class="retry-hall-retest" :disabled="store.wrongRetestSaving" @click="store.beginHallWrongChallenge(store.wrongQuestions.find(item => item.id === challenge!.item.id) || challenge!.item)">再挑战一次</button><button type="button" :disabled="store.wrongRetestSaving" @click="store.reviewWrongQuestion(challenge!.item)">原位复盘查看线索 ›</button></template>
      <button type="button" :disabled="store.wrongRetestSaving" @click="store.hallWrongChallenge = null">{{ challenge.result === null ? '取消重练' : '收起' }}</button>
    </div>
  </form>
</template>

<style scoped>
.hall-retest-form { margin-top: 12px; }
.retest-prompt { font-size: 12px; color: var(--accent-olive); line-height: 1.6; margin-bottom: 10px; }
.retest-options { border: 0; padding: 0; display: grid; gap: 7px; max-height: 40vh; overflow-y: auto; }
.retest-option { display: flex; align-items: flex-start; gap: 8px; padding: 10px; border: 1px solid var(--border-subtle); border-radius: 7px; cursor: pointer; font-size: 13px; line-height: 1.6; }
.retest-option input { flex-shrink: 0; margin-top: 4px; accent-color: var(--accent-olive); }
.retest-option-label { font-weight: 600; }
.retest-option-text { overflow-wrap: anywhere; }
.retest-option.selected { border-color: var(--ink-muted); background: var(--surface-muted); }
.retest-option.correct { border-color: var(--accent-olive); background: var(--accent-olive-bg); }
.retest-option.wrong { border-color: var(--accent-terracotta); background: var(--accent-terracotta-bg); }
.retest-form-actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 12px; }
button { min-height: 38px; padding: 8px 10px; border-radius: 6px; color: var(--accent-olive); font-size: 12px; }
.submit-hall-retest, .retry-hall-retest { color: var(--ink-inverse); background: var(--accent-olive); }
button:disabled { opacity: .5; }
.retest-feedback, .retest-error { font-size: 12px; line-height: 1.7; margin-top: 10px; color: var(--status-danger); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0,0,0,0); }
</style>
