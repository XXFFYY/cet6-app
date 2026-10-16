<script lang="ts">
import { reactive } from 'vue'

// 全局模块级持久状态：抽屉组件销毁后数据仍保留在内存中，下次点开同一句直接 0ms 呈现
const globalAiTranslations = reactive<Record<string, string>>({})
const globalTranslatingMap = reactive<Record<string, boolean>>({})
const globalTranslationErrorMap = reactive<Record<string, string>>({})
const globalTranslationSourceMap: Record<string, string> = {}
const globalRequestTextMap: Record<string, string> = {}
const globalRequestVersionMap: Record<string, number> = {}
</script>

<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { sentenceSwipe } from '../services/longPress'
import { translateSingleSentence, getSyncTranslation } from '../services/aiTranslate'
import InteractiveText from './InteractiveText.vue'

const props = defineProps<{
  sentenceId: string | null
  text: string
  translationZh?: string
  fallbackTranslationZh?: string
  badgeText?: string
  canPrev?: boolean
  canNext?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'prev'): void
  (e: 'next'): void
}>()

// 抽屉高度控制：默认 38vh，支持拖拽到 78vh，最小 24vh
const dockHeightVh = ref(38)
const isDragging = ref(false)
let dragCleanup:()=>void=()=>{}
let swipeStart:{x:number;y:number}|null=null
function swipeBegin(event:TouchEvent){
  if(event.touches.length!==1 || (event.target as HTMLElement).closest('button,.selection-handle,.dock-drag-bar')){swipeStart=null;return}
  swipeStart={x:event.touches[0].clientX,y:event.touches[0].clientY}
}
function swipeMove(event:TouchEvent){if(event.touches.length!==1)swipeStart=null}
function swipeEnd(event:TouchEvent){
  const start=swipeStart;swipeStart=null
  if(!start || !event.changedTouches[0])return
  const direction=sentenceSwipe(event.changedTouches[0].clientX-start.x,event.changedTouches[0].clientY-start.y)
  if(direction==='prev'&&props.canPrev)emit('prev')
  if(direction==='next'&&props.canNext)emit('next')
}
onBeforeUnmount(()=>{dragCleanup();swipeStart=null})
let startY = 0
let startHeightVh = 38

function onDragStart(e: MouseEvent | TouchEvent) {
  dragCleanup()
  isDragging.value = true
  startY = 'touches' in e ? e.touches[0].clientY : e.clientY
  startHeightVh = dockHeightVh.value

  const onDragMove = (moveEvt: MouseEvent | TouchEvent) => {
    if (!isDragging.value) return
    const currentY = 'touches' in moveEvt ? moveEvt.touches[0].clientY : moveEvt.clientY
    const deltaY = startY - currentY // 向上拖为正，向下拖为负
    const deltaVh = (deltaY / window.innerHeight) * 100
    const nextVh = Math.min(Math.max(startHeightVh + deltaVh, 24), 78)
    dockHeightVh.value = Math.round(nextVh)
  }

  const onDragEnd = () => {
    isDragging.value = false
    window.removeEventListener('mousemove', onDragMove)
    window.removeEventListener('mouseup', onDragEnd)
    window.removeEventListener('touchmove', onDragMove)
    window.removeEventListener('touchend', onDragEnd)
    window.removeEventListener('touchcancel', onDragEnd)
  }

  dragCleanup=onDragEnd
  window.addEventListener('touchcancel',onDragEnd)
  window.addEventListener('mousemove', onDragMove)
  window.addEventListener('mouseup', onDragEnd)
  window.addEventListener('touchmove', onDragMove, { passive: false })
  window.addEventListener('touchend', onDragEnd)
}

async function translateSentence(sId: string, text: string) {
  const sourceText = text.trim()
  if (!sId || !sourceText || (globalTranslatingMap[sId] && globalRequestTextMap[sId] === sourceText)) return

  // 先检查同步内存缓存（0ms 直出，避免触发 loading）
  const syncHit = getSyncTranslation(sId, sourceText) || globalAiTranslations[sId]
  if (syncHit) {
    globalAiTranslations[sId] = syncHit
    globalTranslationSourceMap[sId] = sourceText
    globalTranslationErrorMap[sId] = ''
    globalTranslatingMap[sId] = false
    return
  }

  const version = (globalRequestVersionMap[sId] || 0) + 1
  globalRequestVersionMap[sId] = version
  globalRequestTextMap[sId] = sourceText

  globalTranslatingMap[sId] = true
  globalTranslationErrorMap[sId] = ''

  try {
    const content = await translateSingleSentence(sId, sourceText)
    if (globalRequestVersionMap[sId] !== version) return
    if (content) {
      globalAiTranslations[sId] = content
      globalTranslationSourceMap[sId] = sourceText
      globalTranslationErrorMap[sId] = ''
    } else {
      throw new Error('未返回有效译文')
    }
  } catch (err: any) {
    console.error('Translation failed:', err)
    if (globalRequestVersionMap[sId] === version) {
      globalTranslationErrorMap[sId] = '翻译获取失败'
    }
  } finally {
    if (globalRequestVersionMap[sId] === version) {
      globalTranslatingMap[sId] = false
    }
  }
}

watch(
  () => [props.sentenceId, props.text, props.translationZh] as const,
  ([newId, newText, translation], previous) => {
    if (!newId || !newText.trim()) return
    const trimmed = newText.trim()
    if (!previous) dockHeightVh.value = 38
    if (globalTranslationSourceMap[newId] !== trimmed) {
      delete globalAiTranslations[newId]
    }

    // 1. 父组件已传入译文
    if (translation?.trim()) {
      globalAiTranslations[newId] = translation.trim()
      globalTranslationSourceMap[newId] = trimmed
      globalTranslationErrorMap[newId] = ''
      globalTranslatingMap[newId] = false
      return
    }

    // 2. 检查全局内存是否有同步缓存（0ms 直出）
    const syncHit = getSyncTranslation(newId, trimmed) || globalAiTranslations[newId]
    if (syncHit) {
      globalAiTranslations[newId] = syncHit
      globalTranslationSourceMap[newId] = trimmed
      globalTranslationErrorMap[newId] = ''
      globalTranslatingMap[newId] = false
      return
    }

    // 3. 内存未命中，发起异步获取
    translateSentence(newId, newText)
  },
  { immediate: true }
)
</script>

<template>
  <transition name="slide-up">
    <div
      v-if="sentenceId && text"
      class="sentence-focus-dock"
      :style="{ height: `${dockHeightVh}vh` }"
    >
      <!-- 顶部拖拽把手区 -->
      <div
        class="dock-drag-bar"
        @mousedown.prevent="onDragStart"
        @touchstart.prevent="onDragStart"
      >
        <div class="drag-handle"></div>
      </div>

      <div class="dock-header">
        <span class="dock-badge">{{ badgeText || '🎯 精读句子' }}</span>
        <nav class="dock-sentence-nav" aria-label="切换精读句子"><button :disabled="!canPrev" @click="emit('prev')">‹ 上一句</button><button :disabled="!canNext" @click="emit('next')">下一句 ›</button></nav>
        <button aria-label="关闭精读" class="dock-close-btn" @click="emit('close')">×</button>
      </div>

      <div class="dock-content-scroll" @touchstart.passive="swipeBegin" @touchmove.passive="swipeMove" @touchend="swipeEnd" @touchcancel="swipeStart=null">
        <div class="dock-en">
          <InteractiveText
            :text="text"
            :context-sentence="text"
            :sentence-id="sentenceId"
          />
        </div>
        <div class="dock-zh">
          <template v-if="translationZh">
            <div class="dock-zh-text selectable-text">{{ translationZh }}</div>
          </template>
          <template v-else-if="globalAiTranslations[sentenceId]">
            <div class="dock-zh-badge">✨ 智能译文</div>
            <div class="dock-zh-text selectable-text">{{ globalAiTranslations[sentenceId] }}</div>
          </template>
          <template v-else-if="fallbackTranslationZh?.trim()">
            <div class="dock-zh-badge dock-paragraph-reference">段落参考译文</div>
            <div class="dock-zh-text selectable-text">{{ fallbackTranslationZh }}</div>
          </template>
          <template v-else-if="globalTranslatingMap[sentenceId]">
            <div class="dock-zh-loading">
              <span class="loading-spin">⏳</span>
              <span>正在获取智能译文中...</span>
            </div>
          </template>
          <template v-else-if="globalTranslationErrorMap[sentenceId]">
            <div class="dock-zh-error" @click="translateSentence(sentenceId, text)">
              <span>⚠️ {{ globalTranslationErrorMap[sentenceId] }}</span>
              <span class="retry-action">点击重试</span>
            </div>
          </template>
          <template v-else>
            <div class="dock-zh-placeholder" @click="translateSentence(sentenceId, text)">
              （暂无译文，点击重新翻译）
            </div>
          </template>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.dock-paragraph-reference { opacity: .65; font-size: 11px; }
.dock-sentence-nav{display:flex;gap:4px;margin-left:auto}.dock-sentence-nav button{min-height:44px;padding:4px 6px;border:0;background:transparent;color:var(--accent-terracotta);font:inherit;font-size:12px;white-space:nowrap}.dock-sentence-nav button:disabled{opacity:.35;cursor:default}.dock-close-btn{min-width:44px;min-height:44px}.dock-badge{max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 点句聚焦底部抽屉 */
.sentence-focus-dock {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  max-width: 600px;
  margin: 0 auto;
  background: var(--surface-card);
  border-radius: 18px 18px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.16);
  z-index: 999;
  display: flex;
  flex-direction: column;
  padding: 0 16px 14px 16px;
  box-sizing: border-box;
  animation: slideUp 0.22s ease-out;
  touch-action: pan-y;
}

.dock-drag-bar {
  width: 100%;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;
}

.dock-drag-bar:active {
  cursor: grabbing;
}

.drag-handle {
  width: 44px;
  height: 5px;
  background: var(--control-track);
  border-radius: 3px;
  transition: background 0.15s ease;
}

.dock-drag-bar:hover .drag-handle {
  background: var(--ink-muted);
}

.dock-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  flex-shrink: 0;
}

.dock-badge {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-blue);
  background: var(--accent-blue-bg);
  padding: 2px 8px;
  border-radius: 6px;
}

.dock-close-btn {
  border: none;
  background: none;
  font-size: 20px;
  color: var(--ink-muted);
  cursor: pointer;
  padding: 0 4px;
  line-height: 1;
}

.dock-content-scroll {
  flex: 1;
  overflow-y: auto;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 6px;
}

.dock-en {
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-primary);
  font-family: Georgia, serif;
}

.dock-zh {
  border-top: 1px dashed var(--surface-muted);
  padding-top: 8px;
}

.dock-zh-text {
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  padding: 10px 12px;
  border-radius: 8px;
  border-left: 3px solid var(--accent-blue);
}

.dock-zh-badge {
  display: inline-block;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-blue);
  background: var(--accent-blue-bg);
  padding: 2px 6px;
  border-radius: 4px;
  margin-bottom: 6px;
}

.dock-zh-loading {
  font-size: 13px;
  color: var(--ink-muted);
  padding: 10px 12px;
  background: var(--surface-subtle);
  border-radius: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.loading-spin {
  display: inline-block;
  animation: spin 1s infinite linear;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.dock-zh-error {
  font-size: 13px;
  color: var(--status-danger);
  padding: 10px 12px;
  background: var(--status-danger-bg);
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.retry-action {
  font-size: 11px;
  color: var(--accent-blue);
  text-decoration: underline;
}

.dock-zh-placeholder {
  font-size: 13px;
  color: var(--ink-muted);
  padding: 10px 12px;
  background: var(--surface-subtle);
  border-radius: 8px;
  cursor: pointer;
  text-align: center;
}

@keyframes slideUp {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}
</style>
