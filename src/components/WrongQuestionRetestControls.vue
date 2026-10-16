<script setup lang="ts">
import { usePaperStore } from '../stores/paperStore'
import { optionLabel } from '../services/questionMetadata'
const store = usePaperStore()
</script>

<template>
  <section v-if="store.workspaceWrongChallenge" class="workspace-retest-controls" aria-label="本题重练提交">
    <div class="retest-control-message">
      <p v-if="store.isWrongChallengeAnswering">{{ store.workspaceWrongChallenge.selectedOptionId ? `本次选择 ${optionLabel(store.workspaceWrongChallenge.selectedOptionId)} · 请确认` : '请选择答案，再确认重做。' }}</p>
      <p v-else class="workspace-retest-feedback" :class="{ passed: store.workspaceWrongChallenge.result }" role="status">{{ store.workspaceWrongChallenge.result ? '攻克成功！已移出待攻克。' : `本次未通过 · 标准答案 ${optionLabel(store.workspaceWrongChallenge.item.correctOptionId || '')} · 仍待攻克` }}</p>
      <p v-if="store.workspaceWrongChallenge.error" role="alert" class="retest-error">{{ store.workspaceWrongChallenge.error }}</p>
    </div>
    <button v-if="store.isWrongChallengeAnswering" class="submit-workspace-retest" :disabled="!store.workspaceWrongChallenge.selectedOptionId || store.wrongRetestSaving" @click="store.finishWorkspaceWrongChallenge()">{{ store.wrongRetestSaving ? '保存中…' : '确认重做' }}</button>
    <button v-else :disabled="store.wrongRetestSaving" @click="store.beginWorkspaceWrongChallenge()">再挑战一次</button>
    <button :disabled="store.wrongRetestSaving" @click="store.cancelWorkspaceWrongChallenge()">{{ store.isWrongChallengeAnswering ? '取消重练' : '返回复盘' }}</button>
  </section>
</template>

<style scoped>
.workspace-retest-controls { flex-shrink: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 7px; padding: 8px 12px; background: var(--surface-subtle); border-bottom: 1px solid var(--border-subtle); }
.retest-control-message { flex: 1; min-width: 130px; font-size: 11px; line-height: 1.5; color: var(--ink-muted); }
button { min-height: 36px; padding: 8px; border-radius: 6px; font-size: 11px; color: var(--accent-olive); }
.submit-workspace-retest { color: var(--ink-inverse); background: var(--accent-olive); }
button:disabled { opacity: .5; }
.workspace-retest-feedback, .retest-error { color: var(--status-danger); }
.workspace-retest-feedback.passed { color: var(--accent-olive); animation: conquered .5s ease-out; }
@keyframes conquered { from { opacity: .5; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) { .workspace-retest-feedback.passed { animation: none; } }
</style>
