<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from 'vue'
import { createLongPress } from '../services/longPress'
import { usePaperStore } from '../stores/paperStore'
import {
  customSelectionState,
  triggerCustomSelection,
  updateCustomSelectionRect,
  dismissCustomSelection,
  type PopoverRect
} from '../services/customSelection'

const props = withDefaults(defineProps<{
  text: string
  contextSentence?: string
  sentenceId?: string
  enableWordLookup?: boolean
}>(), {
  enableWordLookup: true
})

const emit = defineEmits<{
  (e: 'sentenceClick', event: MouseEvent): void
}>()
const store = usePaperStore()

// 为每个 InteractiveText 实例分配唯一 ID
const instanceId = 'it_' + Math.random().toString(36).substring(2, 9)

interface Token {
  type: 'word' | 'sep'
  text: string
  wordIdx?: number
}

// 分词处理：英文单词（包含连字符和所有格）作为词元，其余作为分隔符
const tokens = computed<Token[]>(() => {
  if (!props.text) return []
  const pattern = /([a-zA-Z0-9]+(?:['’\-][a-zA-Z0-9]+)*)/g
  const result: Token[] = []
  let lastIdx = 0
  let wordIdx = 0

  let match: RegExpExecArray | null
  while ((match = pattern.exec(props.text)) !== null) {
    const start = match.index
    const end = pattern.lastIndex
    if (start > lastIdx) {
      result.push({ type: 'sep', text: props.text.substring(lastIdx, start) })
    }
    result.push({
      type: 'word',
      text: match[0],
      wordIdx: wordIdx++
    })
    lastIdx = end
  }
  if (lastIdx < props.text.length) {
    result.push({ type: 'sep', text: props.text.substring(lastIdx) })
  }
  return result
})

const totalWords = computed(() => {
  return tokens.value.filter(t => t.type === 'word').length
})

// 选中的词元索引范围 [start, end]（闭区间）
const selectedRange = ref<{ start: number; end: number } | null>(null)
const wrapperEl = ref<HTMLElement | null>(null)
let selectionRevision = 0
let activeHandle: 'left' | 'right' | null = null
let initialRange: { start: number; end: number } | null = null

// Activation writes active before ownership; observe each field without clearing a new selection.
function clearSelectedRange() {
  selectionRevision++
  selectedRange.value = null
  activeHandle = null
  initialRange = null
}
watch(() => customSelectionState.active, active => {
  if (!active) {
    clearSelectedRange()
    if (customSelectionState.activeInstanceId === instanceId) window.getSelection()?.removeAllRanges()
  }
}, { flush: 'sync' })
watch(() => customSelectionState.activeInstanceId, owner => {
  if (owner !== instanceId) clearSelectedRange()
}, { flush: 'sync' })

function isWordSelected(wordIdx: number | undefined): boolean {
  if (wordIdx === undefined || !selectedRange.value) return false
  if (!customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return false
  return wordIdx >= selectedRange.value.start && wordIdx <= selectedRange.value.end
}

function isRangeStart(wordIdx: number | undefined): boolean {
  if (wordIdx === undefined || !selectedRange.value) return false
  if (!customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return false
  return wordIdx === selectedRange.value.start
}

function isRangeEnd(wordIdx: number | undefined): boolean {
  if (wordIdx === undefined || !selectedRange.value) return false
  if (!customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return false
  return wordIdx === selectedRange.value.end
}

// 获取选中词区间的拼接英文文本
function getSelectedText(start: number, end: number): string {
  const words: string[] = []
  for (const t of tokens.value) {
    if (t.type === 'word' && t.wordIdx !== undefined) {
      if (t.wordIdx >= start && t.wordIdx <= end) {
        words.push(t.text)
      }
    }
  }
  return words.join(' ')
}

// 计算选区在视口中的合并包围矩形
function computeCombinedRect(start: number, end: number): PopoverRect | null {
  if (!wrapperEl.value) return null
  const wordEls = wrapperEl.value.querySelectorAll<HTMLElement>('.word-token')
  let minTop = Infinity
  let maxBottom = -Infinity
  let minLeft = Infinity
  let maxRight = -Infinity
  let found = false

  wordEls.forEach(el => {
    const idx = parseInt(el.getAttribute('data-word-idx') || '-1', 10)
    if (idx >= start && idx <= end) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        found = true
        minTop = Math.min(minTop, r.top)
        maxBottom = Math.max(maxBottom, r.bottom)
        minLeft = Math.min(minLeft, r.left)
        maxRight = Math.max(maxRight, r.right)
      }
    }
  })

  if (!found) return null
  return {
    top: minTop,
    bottom: maxBottom,
    left: minLeft,
    right: maxRight,
    width: maxRight - minLeft,
    height: maxBottom - minTop
  }
}

// 执行选区更新并同步至全局 popover
function applySelection(start: number, end: number) {
  const rect = computeCombinedRect(start, end)
  if (!rect || !props.enableWordLookup) return
  selectedRange.value = { start, end }
  const revision = ++selectionRevision
  // Claim ownership synchronously; a queued render must never reopen a dismissed selection.
  const text = getSelectedText(start, end)
  const canExpandLeft = start > 0
  const canExpandRight = end < totalWords.value - 1
  const canShrinkLeft = start < end
  const canShrinkRight = start < end

  triggerCustomSelection({
    instanceId,
    text,
    contextSentence: props.contextSentence || props.text,
    contextSource: store.vocabularySourceContext(props.contextSentence || props.text,
      props.sentenceId || wrapperEl.value?.closest<HTMLElement>('[data-sentence-id]')?.dataset.sentenceId),
    rect,
    canExpandLeft,
    canExpandRight,
    canShrinkLeft,
    canShrinkRight,
    onExpandLeft: () => {
      if (selectedRange.value && selectedRange.value.start > 0) {
        applySelection(selectedRange.value.start - 1, selectedRange.value.end)
      }
    },
    onExpandRight: () => {
      if (selectedRange.value && selectedRange.value.end < totalWords.value - 1) {
        applySelection(selectedRange.value.start, selectedRange.value.end + 1)
      }
    },
    onShrinkLeft: () => {
      if (selectedRange.value && selectedRange.value.start < selectedRange.value.end) {
        applySelection(selectedRange.value.start + 1, selectedRange.value.end)
      }
    },
    onShrinkRight: () => {
      if (selectedRange.value && selectedRange.value.start < selectedRange.value.end) {
        applySelection(selectedRange.value.start, selectedRange.value.end - 1)
      }
    },
    onClear: clearSelectedRange
  })
  void nextTick(() => {
    if (revision !== selectionRevision || !customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return
    // Selected words become bold, so refine geometry after their new layout renders.
    const updated = computeCombinedRect(start, end)
    if (updated) updateCustomSelectionRect(updated)
  })
}

const wordPress=createLongPress((_event,target)=>{
  if(!props.enableWordLookup)return
  const index=Number(target.dataset.wordIdx)
  if(Number.isInteger(index))applySelection(index,index)
})
function handleWordClick(_wordIdx:number,event:MouseEvent){
  if(wordPress.consumeClick())return
  dismissCustomSelection()
  emit('sentenceClick',event)
}
watch(() => [props.text, props.contextSentence, props.sentenceId, props.enableWordLookup], () => {
  wordPress.cancel()
  if (customSelectionState.activeInstanceId === instanceId) dismissCustomSelection()
  clearSelectedRange()
}, { flush: 'sync' })

// 手柄拖拽扩展选区交互
function startHandleDrag(handle: 'left' | 'right', e: TouchEvent) {
  if (!selectedRange.value || !e.touches.length || !customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return
  wordPress.cancel()
  activeHandle = handle
  initialRange = { ...selectedRange.value }
  // 阻止冒泡避免触发父级滚动干扰
  e.stopPropagation()
}

function handleHandleTouchMove(e: TouchEvent) {
  if (!activeHandle || !initialRange || !wrapperEl.value || !customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) return
  const touch = e.touches[0]
  if (!touch) return
  // 查找触摸点当前所指词元
  const el = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null
  if (el) {
    const targetWordEl = el.closest('.word-token') as HTMLElement | null
    if (targetWordEl && wrapperEl.value.contains(targetWordEl)) {
      const idx = parseInt(targetWordEl.getAttribute('data-word-idx') || '-1', 10)
      if (idx >= 0) {
        if (activeHandle === 'left') {
          // 左手柄：不能超过 end
          const newStart = Math.min(idx, initialRange.end)
          selectedRange.value = { start: newStart, end: initialRange.end }
        } else {
          // 右手柄：不能小于 start
          const newEnd = Math.max(idx, initialRange.start)
          selectedRange.value = { start: initialRange.start, end: newEnd }
        }
      }
    }
  }
}

function handleHandleTouchEnd() {
  if (!activeHandle || !selectedRange.value || !customSelectionState.active || customSelectionState.activeInstanceId !== instanceId) {
    activeHandle = null
    initialRange = null
    return
  }
  // 拖动结束，确认生效并同步至全局 popover 进行释义更新
  applySelection(selectedRange.value.start, selectedRange.value.end)
  activeHandle = null
  initialRange = null
}

function cancelHandleDrag() {
  if (customSelectionState.activeInstanceId === instanceId) dismissCustomSelection()
  clearSelectedRange()
}

function handleWrapperClick(e: MouseEvent) {
  // 如果点的是空白或标点，向外抛出句子点击事件
  const target = e.target as HTMLElement
  if (!target.classList.contains('word-token')) {
    wordPress.cancel()
    dismissCustomSelection()
    clearSelectedRange()
    emit('sentenceClick', e)
  }
}

onBeforeUnmount(() => {
  wordPress.cancel()
  if (customSelectionState.activeInstanceId === instanceId) {
    dismissCustomSelection()
  }
  clearSelectedRange()
})
</script>

<template>
  <span
    ref="wrapperEl"
    class="interactive-text-wrapper"
    @click="handleWrapperClick"
  ><template v-for="(token, idx) in tokens" :key="idx"><span
        v-if="token.type === 'word'"
        class="word-token"
        :class="{
          'is-selected': isWordSelected(token.wordIdx),
          'is-start': isRangeStart(token.wordIdx),
          'is-end': isRangeEnd(token.wordIdx),
          'context-target-word': !!store.contextView?.word && (props.contextSentence || props.text) === store.contextView.source.snippet && store.contextView.word.toLowerCase().split(/\s+/).includes(token.text.toLowerCase())
        }"
        :data-word-idx="token.wordIdx"
        @pointerdown="wordPress.begin"
        @contextmenu.prevent
        @click.stop="handleWordClick(token.wordIdx!, $event)"
      ><span
          v-if="isRangeStart(token.wordIdx)"
          class="selection-handle handle-left"
          @pointerdown.stop
          @touchstart.stop="startHandleDrag('left', $event)"
          @touchmove.stop="handleHandleTouchMove($event)"
          @touchend.stop="handleHandleTouchEnd"
          @touchcancel.stop="cancelHandleDrag"
          @click.stop
        ><span class="handle-pin"></span></span>{{ token.text }}<span
          v-if="isRangeEnd(token.wordIdx)"
          class="selection-handle handle-right"
          @pointerdown.stop
          @touchstart.stop="startHandleDrag('right', $event)"
          @touchmove.stop="handleHandleTouchMove($event)"
          @touchend.stop="handleHandleTouchEnd"
          @touchcancel.stop="cancelHandleDrag"
          @click.stop
        ><span class="handle-pin"></span></span></span><span v-else class="sep-token">{{ token.text }}</span></template></span>
</template>

<style scoped>
.interactive-text-wrapper {
  display: inline;
  /* 关键：彻底禁用系统原生文字长按选区与系统弹窗菜单 */
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.word-token {
  -webkit-tap-highlight-color: transparent;
  position: relative;
  display: inline;
  border-radius: 4px;
  padding: 1px 1.5px;
  margin: 0 -0.5px;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

/* 选区水滴/图钉手柄：主流移动端词典规范 */
.selection-handle {
  position: absolute;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  cursor: ew-resize;
  touch-action: none;
}

.handle-left {
  top: -14px;
  left: -11px;
}

.handle-right {
  bottom: -14px;
  right: -11px;
}

.handle-pin {
  width: 10px;
  height: 10px;
  background-color: var(--accent-terracotta, #c25e40);
  border: 2px solid var(--surface-card);
  border-radius: 50%;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
  pointer-events: none;
}

/* 鼠标悬停时的轻度反馈 (桌面端) */
@media (hover: hover) and (pointer: fine) {
  .word-token:hover {
    background-color: rgba(194, 94, 64, 0.08);
    color: var(--accent-terracotta, #c25e40);
  }
}

/* 自定义选词高亮效果：温暖柔和的暖黄麦田高亮 */
.word-token.is-selected {
  background-color: var(--accent-amber-bg) !important;
  color: var(--ink-primary) !important;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(234, 179, 8, 0.25);
}

.word-token.is-start {
  border-top-left-radius: 4px;
  border-bottom-left-radius: 4px;
}

.word-token.is-end {
  border-top-right-radius: 4px;
  border-bottom-right-radius: 4px;
}

.sep-token {
  display: inline;
  white-space: normal;
}
</style>
