<script setup lang="ts">
import { computed, reactive, ref, watch, onMounted, onUnmounted } from 'vue'
import { Volume2 } from 'lucide-vue-next'
import { isSpeakableText, playWordAudio } from '../services/speech'
import {
  customSelectionState,
  dismissCustomSelection,
  saveCurrentSelectionToNotebook,
  openFullLookupModal,
  retryCustomSelection
} from '../services/customSelection'
import DefinitionList from './DefinitionList.vue'
import { useVocabularyNotebookStore } from '../stores/vocabularyNotebookStore'

const notebook = useVocabularyNotebookStore()
const disconnectNotebook = notebook.connect()
watch(() => notebook.hasWord(customSelectionState.text), saved => {
  if (customSelectionState.active) customSelectionState.isSaved = saved
}, { flush: 'sync' })

const popoverEl = ref<HTMLElement | null>(null)
const viewport = reactive({ width: window.innerWidth, height: window.innerHeight })
const popoverHeight = ref(135)
const resizeObserver = new ResizeObserver(entries => {
  if (entries[0]) popoverHeight.value = entries[0].target.getBoundingClientRect().height
})
watch(popoverEl, element => {
  resizeObserver.disconnect()
  if (element) resizeObserver.observe(element)
}, { flush: 'post' })
function updateViewport() {
  viewport.width = window.innerWidth
  viewport.height = window.innerHeight
}

// 计算浮窗在视口中的绝对定位
const popoverStyle = computed(() => {
  const rect = customSelectionState.rect
  if (!rect) {
    return { display: 'none' }
  }

  const viewportWidth = viewport.width
  const popoverWidth = Math.min(360, viewportWidth - 24)
  
  // 水平居中对齐目标元素，并限制在屏幕内
  let left = rect.left + rect.width / 2 - popoverWidth / 2
  left = Math.max(12, Math.min(left, viewportWidth - popoverWidth - 12))

  // 默认在选中文字上方，如果上方空间不足（< 150px）则放到下方
  const height = Math.min(popoverHeight.value, viewport.height - 24)
  const candidate = rect.top >= height + 22 ? rect.top - height - 10 : rect.bottom + 10
  const top = Math.max(12, Math.min(candidate, viewport.height - height - 12))

  return {
    position: 'fixed' as const,
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${popoverWidth}px`,
    maxHeight: `${viewport.height - 24}px`,
    zIndex: 1200
  }
})

// 点击外部区域自动收起浮窗
function handleDocumentClick(e: PointerEvent) {
  if (!customSelectionState.active) return
  if (popoverEl.value && !popoverEl.value.contains(e.target as Node)) {
    // 检查是否点击的是词元元素（如果是点击其他单词，由 InteractiveText 自己接管）
    const target = e.target as HTMLElement
    if (!target.closest('.word-token, .selection-handle, .word-pill-btn')) {
      dismissCustomSelection()
    }
  }
}

// 页面发生滚动时，收起浮窗
function handleScroll(event: Event) {
  if (event.target instanceof Node && popoverEl.value?.contains(event.target)) return
  // Transcript follow/seek may scroll programmatically after a word was selected.
  // Its wheel, touch, keyboard and scrollbar gestures dismiss via the workspace.
  if (event.target instanceof HTMLElement && event.target.classList.contains('transcript-list')) return
  if (customSelectionState.active) {
    dismissCustomSelection()
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentClick)
  window.addEventListener('scroll', handleScroll, { capture: true, passive: true })
  window.addEventListener('resize', updateViewport)
})

onUnmounted(() => {
  disconnectNotebook()
  document.removeEventListener('pointerdown', handleDocumentClick)
  window.removeEventListener('scroll', handleScroll, { capture: true })
  window.removeEventListener('resize', updateViewport)
  resizeObserver.disconnect()
})
</script>

<template>
  <Teleport to="body">
  <transition name="popover-pop">
    <div
      v-if="customSelectionState.active && customSelectionState.rect"
      ref="popoverEl"
      class="custom-selection-popover"
      :style="popoverStyle"
      @click.stop
    >
      <!-- 头部：选中的文本与来源标识 -->
      <div class="popover-header">
        <div class="header-text-group">
          <span class="selection-text selectable-text">{{ customSelectionState.text }}</span>
          <button v-if="isSpeakableText(customSelectionState.text)" class="word-audio-button" :aria-label="`播放 ${customSelectionState.text} 发音`" title="单词发音" @click.stop="playWordAudio(customSelectionState.text)"><Volume2 :size="16" /></button>
          <span v-if="customSelectionState.source" class="source-badge">
            {{ customSelectionState.source }}
          </span>
        </div>
        <button class="popover-close-btn" @click="dismissCustomSelection" title="关闭">×</button>
      </div>

      <!-- 中间：释义与加载态 -->
      <div class="popover-body">
        <div v-if="customSelectionState.loading" class="body-loading">
          <span class="spin-icon">⏳</span>
          <span class="loading-label">正在匹配词义与语境...</span>
        </div>
        <div v-else-if="customSelectionState.error" class="body-error">
          <span class="error-icon">⚠️</span>
          <span class="error-label">{{ customSelectionState.errorMessage || '暂无释义' }}</span>
          <button class="retry-inline-btn" @click.stop="retryCustomSelection">重试</button>
        </div>
        <DefinitionList
          v-else-if="customSelectionState.definitions.length"
          :definitions="customSelectionState.definitions"
          :selection-source="customSelectionState.selectionSource"
        />
        <div v-else class="body-translation">
          <span class="trans-content">{{ customSelectionState.translation || '（暂无预置释义，可点详情查看）' }}</span>
        </div>
      </div>

      <!-- 底部控制条：扩选/缩选手柄与操作 -->
      <div class="popover-footer">
        <div class="range-controls">
          <button
            class="range-btn"
            :disabled="!customSelectionState.canExpandLeft"
            @click="customSelectionState.expandLeft?.()"
            title="向左扩大选词"
          >
            ◀ 扩
          </button>
          <button
            v-if="customSelectionState.canShrinkLeft"
            class="range-btn shrink-btn"
            @click="customSelectionState.shrinkLeft?.()"
            title="向左收缩"
          >
            缩 ▶
          </button>
          <button
            v-if="customSelectionState.canShrinkRight"
            class="range-btn shrink-btn"
            @click="customSelectionState.shrinkRight?.()"
            title="向右收缩"
          >
            ◀ 缩
          </button>
          <button
            class="range-btn"
            :disabled="!customSelectionState.canExpandRight"
            @click="customSelectionState.expandRight?.()"
            title="向右扩大选词"
          >
            扩 ▶
          </button>
        </div>

        <div class="action-buttons">
          <button
            class="action-btn save-btn"
            :class="{ 'is-saved': customSelectionState.isSaved }"
            :aria-pressed="customSelectionState.isSaved"
            :disabled="!customSelectionState.isSaved && (customSelectionState.loading || customSelectionState.error || !customSelectionState.translation)"
            @click="saveCurrentSelectionToNotebook"
          >
            {{ customSelectionState.isSaved ? '✓ 已收藏' : '★ 收藏' }}
          </button>
          <button class="action-btn detail-btn" @click="openFullLookupModal">
            🔍 详情
          </button>
        </div>
      </div>
      <p v-if="customSelectionState.saveToast" class="save-status" role="status">{{ customSelectionState.saveToast }}</p>
    </div>
  </transition>
  </Teleport>
</template>

<style scoped>
.custom-selection-popover {
  background: var(--surface-material);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid var(--border-whisper);
  border-radius: 12px;
  box-shadow: 
    0 10px 25px -5px rgba(0, 0, 0, 0.15),
    0 4px 10px -2px rgba(0, 0, 0, 0.06);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  user-select: none;
  -webkit-user-select: none;
  box-sizing: border-box;
}

/* 头部样式 */
.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--border-whisper);
  padding-bottom: 6px;
}

.header-text-group {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
}

.selection-text {
  font-family: var(--font-serif, "Charter", "Source Serif", serif);
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--ink-primary, #1c1917);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 210px;
}

.source-badge {
  font-size: 0.68rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(194, 94, 64, 0.1);
  color: var(--accent-terracotta);
  font-weight: 600;
  flex-shrink: 0;
}

.popover-close-btn {
  background: transparent;
  border: none;
  font-size: 1.15rem;
  line-height: 1;
  color: var(--ink-muted, #78716c);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
}

.popover-close-btn:hover {
  background: rgba(0, 0, 0, 0.06);
  color: var(--ink-primary);
}

/* 译文内容 */
.popover-body {
  min-height: 0;
  max-height: min(45vh, 320px);
  overflow-y: auto;
  display: block;
}

.body-loading, .body-error {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  color: var(--ink-muted, #78716c);
}

.body-error {
  color: var(--status-danger);
  display: flex;
  align-items: center;
  gap: 6px;
}

.retry-inline-btn {
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
  border: none;
  border-radius: 4px;
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
  margin-left: 6px;
  white-space: nowrap;
}

.retry-inline-btn:hover {
  opacity: 0.9;
}

.body-translation {
  font-size: 0.88rem;
  line-height: 1.45;
  color: var(--ink-primary);
  font-weight: 500;
}

/* 底部操作区 */
.popover-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--border-whisper);
}

.range-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.range-btn {
  background: var(--surface-muted, #f4f3ee);
  border: 1px solid var(--border-whisper);
  border-radius: 6px;
  padding: 3px 6px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--ink-primary, #2e2b27);
  cursor: pointer;
  touch-action: manipulation;
}

.range-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.range-btn.shrink-btn {
  background: rgba(220, 38, 38, 0.06);
  color: var(--status-danger);
}

.action-buttons {
  display: flex;
  align-items: center;
  gap: 6px;
}

.action-btn {
  border: none;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition: all 0.15s ease;
}

.action-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.save-btn {
  background: var(--accent-amber-bg);
  color: var(--accent-amber);
}

.save-btn.is-saved {
  background: var(--accent-olive-bg);
  color: var(--accent-olive);
}

.detail-btn {
  background: var(--surface-muted, #f4f3ee);
  color: var(--ink-primary, #2e2b27);
  border: 1px solid var(--border-whisper);
}

.detail-btn:hover {
  background: var(--surface-muted);
}

/* 动画效果 */
.popover-pop-enter-active,
.popover-pop-leave-active {
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.popover-pop-enter-from,
.popover-pop-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}
</style>
