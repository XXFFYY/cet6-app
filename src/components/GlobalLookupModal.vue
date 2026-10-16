<script setup lang="ts">
import { activateEnteringModal, deactivateLeavingModal } from '../services/modalMotion'
import { usePaperStore } from '../stores/paperStore'
import { saveWordToNotebook } from '../services/storage'
import DefinitionList from './DefinitionList.vue'
import { Volume2 } from 'lucide-vue-next'
import { isSpeakableText, playWordAudio } from '../services/speech'

const store = usePaperStore()

async function confirmAddWord() {
  if (!store.globalLookupWord || store.globalLookupLoading) return
  const word = store.globalLookupWord
  const context = store.globalLookupContext
  await saveWordToNotebook({
    word: word.toLowerCase(),
    lemma: store.globalLookupLemma,
    sentence_context: store.globalLookupContext,
    contextSource: store.globalLookupContextSource,
    sense_zh: store.globalLookupSense || '划词收藏'
  })
  if (store.globalLookupWord === word && store.globalLookupContext === context) store.closeGlobalLookup()
  alert(`已将 "${word}" 收藏至生词本！`)
}
</script>

<template>
  <Transition name="lookup-modal" @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal">
  <div
    class="global-lookup-mask"
    v-if="store.globalLookupModal"
    @click.self="store.closeGlobalLookup()"
  >
    <div class="global-lookup-card">
      <div class="card-header">
        <div class="header-left">
          <span class="brand-icon">📖</span>
          <h4 class="card-title">划词 / 选词翻译</h4>
        </div>
        <div class="header-right">
          <span v-if="store.globalLookupSource" class="source-tag" :class="{ 'error-tag': store.globalLookupError }">
            {{ store.globalLookupSource }}
          </span>
          <button class="close-x-btn" @click="store.closeGlobalLookup()">×</button>
        </div>
      </div>

      <!-- 单词 / 短语标题 -->
      <div class="word-banner">
        <div class="lookup-word-title"><span class="word-heading selectable-text">{{ store.globalLookupWord }}</span><button v-if="isSpeakableText(store.globalLookupWord)" class="word-audio-button" :aria-label="`播放 ${store.globalLookupWord} 发音`" title="单词发音" @click.stop="playWordAudio(store.globalLookupWord)"><Volume2 :size="18" /></button></div>
        <span v-if="store.globalLookupLoading" class="loading-indicator">查询中...</span>
      </div>

      <!-- 翻译释义栏 -->
      <div class="trans-container">
        <label class="trans-label">中文释义与词性：</label>
        <div v-if="store.globalLookupLoading" class="loading-placeholder">
          正在结合上下文解析词义（本地大纲词库 / Gemini AI）...
        </div>
        <div v-else-if="store.globalLookupError" class="error-box">
          <div class="error-tip-row">
            <span class="error-icon">⚠️</span>
            <span class="error-text">{{ store.globalLookupErrorMessage || '网络请求超时' }}</span>
            <button class="retry-btn" @click="store.retryGlobalLookup()">🔄 重试</button>
          </div>
          <textarea
            v-model="store.globalLookupSense"
            rows="2"
            placeholder="也可在此直接手动输入释义..."
            class="trans-textarea error-fallback-input"
            @keyup.enter.prevent="confirmAddWord"
          ></textarea>
        </div>
        <div v-else>
          <DefinitionList
            v-if="store.globalLookupDefinitions.length"
            :definitions="store.globalLookupDefinitions"
            :selection-source="store.globalLookupSelectionSource"
          />
          <label class="trans-label edit-sense-label" for="lookup-sense-edit">收藏释义（可编辑）：</label>
          <textarea
            id="lookup-sense-edit"
            v-model="store.globalLookupSense"
            rows="2"
            placeholder="可在此编辑释义或添加备考笔记..."
            class="trans-textarea"
            @keyup.enter.prevent="confirmAddWord"
          ></textarea>
        </div>
      </div>

      <!-- 真题原句语境 -->
      <div class="context-container" v-if="store.globalLookupContext">
        <span class="context-tag">真题原句语境：</span>
        <p class="context-text selectable-text">“{{ store.globalLookupContext }}”</p>
      </div>

      <!-- 操作按钮栏 -->
      <div class="card-footer">
        <button class="footer-btn secondary" @click="store.closeGlobalLookup()">关闭</button>
        <button
          class="footer-btn primary"
          :disabled="store.globalLookupLoading"
          @click="confirmAddWord"
        >
          ★ 收藏至生词本
        </button>
      </div>
    </div>
  </div>
  </Transition>
</template>

<style scoped>
.global-lookup-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  padding: 16px;
  backdrop-filter: blur(2px);
}

.global-lookup-card {
  box-sizing: border-box;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  background: var(--surface-card);
  border-radius: 12px;
  width: 100%;
  max-width: 380px;
  padding: 18px 20px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
  border: 1px solid var(--border-whisper);
}

.lookup-modal-enter-active,.lookup-modal-leave-active {transition:opacity 180ms ease;will-change:opacity;}
.lookup-modal-enter-active .global-lookup-card,.lookup-modal-leave-active .global-lookup-card {transition:transform 180ms cubic-bezier(.32,.72,0,1);will-change:transform;}
.lookup-modal-enter-from,.lookup-modal-leave-to {opacity:0;}
.lookup-modal-enter-from .global-lookup-card,.lookup-modal-leave-to .global-lookup-card {transform:scale(.96) translateY(8px);}
.lookup-modal-leave-active {pointer-events:none;}
@media(prefers-reduced-motion:reduce) {
 .lookup-modal-enter-active,.lookup-modal-leave-active,.lookup-modal-enter-active .global-lookup-card,.lookup-modal-leave-active .global-lookup-card {transition:none;will-change:auto;}
 .lookup-modal-enter-from .global-lookup-card,.lookup-modal-leave-to .global-lookup-card {transform:none;}
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 6px;
}

.brand-icon {
  font-size: 16px;
}

.card-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.source-tag {
  font-size: 11px;
  background: rgba(194, 94, 64, 0.1);
  color: var(--accent-terracotta);
  padding: 2px 7px;
  border-radius: 10px;
  font-weight: 500;
}

.source-tag.error-tag {
  background: rgba(220, 38, 38, 0.1);
  color: var(--status-danger);
}

.close-x-btn {
  background: none;
  border: none;
  font-size: 20px;
  line-height: 1;
  color: var(--ink-muted);
  cursor: pointer;
  padding: 0 4px;
}

.close-x-btn:hover {
  color: var(--ink-primary);
}

.word-banner {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 12px;
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--border-whisper);
}

.lookup-word-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
.word-heading {
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 700;
  color: var(--accent-terracotta);
  word-break: break-word;
}

.loading-indicator {
  font-size: 12px;
  color: var(--ink-muted);
}

.trans-container {
  margin-bottom: 14px;
}

.trans-label {
  display: block;
  font-size: 12px;
  color: var(--ink-muted);
  margin-bottom: 6px;
  font-weight: 500;
}

.edit-sense-label { margin-top: 12px; }

.loading-placeholder {
  padding: 10px 12px;
  font-size: 13px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
}

.error-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.error-tip-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: rgba(194, 94, 64, 0.08);
  border: 1px solid rgba(194, 94, 64, 0.25);
  border-radius: 6px;
  font-size: 12px;
  color: var(--accent-terracotta);
}

.error-icon {
  font-size: 14px;
}

.error-text {
  flex: 1;
  font-weight: 500;
}

.retry-btn {
  background: var(--accent-terracotta);
  color: var(--ink-inverse);
  border: none;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s ease;
  white-space: nowrap;
}

.retry-btn:hover {
  opacity: 0.85;
}

.error-fallback-input {
  border-color: rgba(194, 94, 64, 0.3);
}

.trans-textarea {
  width: 100%;
  padding: 8px 10px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-primary);
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  border-radius: 6px;
  outline: none;
  resize: none;
  font-family: inherit;
  box-sizing: border-box;
}

.trans-textarea:focus {
  border-color: var(--accent-terracotta);
  background: var(--surface-card);
}

.context-container {
  background: var(--surface-subtle);
  padding: 8px 10px;
  border-radius: 6px;
  margin-bottom: 16px;
  border-left: 3px solid var(--accent-terracotta);
}

.context-tag {
  font-size: 11px;
  color: var(--ink-muted);
  display: block;
  font-weight: 500;
}

.context-text {
  font-size: 12px;
  color: var(--ink-secondary);
  font-style: italic;
  margin: 4px 0 0 0;
  line-height: 1.45;
}

.card-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.footer-btn {
  padding: 7px 16px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: none;
  transition: opacity 0.15s ease;
}

.footer-btn.secondary {
  background: var(--surface-muted);
  color: var(--ink-secondary);
}

.footer-btn.primary {
  background: var(--accent-terracotta);
  color: var(--ink-inverse);
}

.footer-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
