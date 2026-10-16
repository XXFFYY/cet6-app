<script setup lang="ts">
import { ref, computed, reactive, watch } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { translateSingleSentence, translateTextItems, preloadTranslations, getSyncTranslation } from '../services/aiTranslate'
import type { Sentence } from '../types/paper'
import InteractiveText from './InteractiveText.vue'
import SentenceFocusDock from './SentenceFocusDock.vue'

const store = usePaperStore()

const currentUnit = computed(() => store.currentUnit)
const currentQ = computed(() => store.currentQuestion)

// AI 翻译状态与缓存
const aiTranslations = reactive<Record<string, string>>({})
const translatingMap = reactive<Record<string, boolean>>({})
const translationErrorMap = reactive<Record<string, string>>({})

// 单元/文章后台静默全篇翻译状态
const translatingUnitMap = reactive<Record<string, boolean>>({})

// 获取所有句子列表
function getAllSentencesInUnit(unit: any): Sentence[] {
  if (!unit || !unit.paragraphs) return []
  return unit.paragraphs.flatMap((p: any) => p.sentences || [])
}

// 后台全文翻译也使用统一服务，避免遗留的独立模型与鉴权配置。
async function silentTranslateUnit(unit: any) {
  if (!unit?.unit_id || translatingUnitMap[unit.unit_id]) return
  const missing = getAllSentencesInUnit(unit).filter(s => !s.translation_zh && !aiTranslations[s.sentence_id])
  if (!missing.length) return
  translatingUnitMap[unit.unit_id] = true
  try {
    const translations = await translateTextItems(
      missing.map(s => ({ key: s.sentence_id, text: s.text })),
      `英语六级阅读理解全文（篇章：${unit.title || '阅读理解'}）`
    )
    Object.assign(aiTranslations, translations)
  } catch (error) {
    console.error('Silent unit translation failed:', error)
  } finally {
    translatingUnitMap[unit.unit_id] = false
  }
}

// 单句兜底翻译（统一调用 translateSingleSentence）
async function translateSentence(sentenceId: string, text: string) {
  if (translatingMap[sentenceId]) return

  translatingMap[sentenceId] = true
  translationErrorMap[sentenceId] = ''
  try {
    const content = await translateSingleSentence(sentenceId, text)
    if (content) {
      aiTranslations[sentenceId] = content
      translationErrorMap[sentenceId] = ''
    } else {
      throw new Error('未返回有效译文')
    }
  } catch (err: any) {
    console.error('Translation failed:', err)
    translationErrorMap[sentenceId] = '翻译获取失败'
  } finally {
    translatingMap[sentenceId] = false
  }
}

// 抽屉高度控制：默认 38vh，支持拖拽到 75vh，最小 25vh
const dockHeightVh = ref(38)
const isDragging = ref(false)
let startY = 0
let startHeightVh = 38

function onDragStart(e: MouseEvent | TouchEvent) {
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
  }

  window.addEventListener('mousemove', onDragMove)
  window.addEventListener('mouseup', onDragEnd)
  window.addEventListener('touchmove', onDragMove, { passive: false })
  window.addEventListener('touchend', onDragEnd)
}

// 当前点选的句子对象
const selectedSentence = computed(() => {
  if (!store.selectedSentenceId || !currentUnit.value) return null
  for (const p of currentUnit.value.paragraphs) {
    for (const s of p.sentences) {
      if (s.sentence_id === store.selectedSentenceId) {
        return s
      }
    }
  }
  return null
})

const focusSentences=computed(()=>getAllSentencesInUnit(currentUnit.value))
const selectedParagraph = computed(() => currentUnit.value?.paragraphs.find(p => p.sentences.some(s => s.sentence_id === store.selectedSentenceId)))
const focusIndex=computed(()=>focusSentences.value.findIndex(s=>s.sentence_id===store.selectedSentenceId))
async function stepSentence(delta:number){const next=focusSentences.value[focusIndex.value+delta];if(focusIndex.value<0 || !next)return;handleSentenceClick(next);document.getElementById(`sent-${next.sentence_id}`)?.scrollIntoView({behavior:'smooth',block:'nearest'})}
// 判断某句是否为当前选中题目的题眼句
function isClueSentence(sentenceId: string) {
  if (!store.highlightClueSentences || !currentQ.value) return false
  return currentQ.value.clue_sentence_ids.includes(sentenceId)
}

function handleSentenceClick(sentence: Sentence) {
  const selection = window.getSelection()?.toString().trim()
  if (selection && selection.length > 1) {
    return
  }
  const hit = sentence.translation_zh || getSyncTranslation(sentence.sentence_id, sentence.text)
  if (hit) {
    aiTranslations[sentence.sentence_id] = hit
  }
  store.selectedSentenceId = sentence.sentence_id
  dockHeightVh.value = 38 // 每次选新句子重置为调高后的初始高度 38vh
}

function handleTextSelection(sentenceText: string) {
  setTimeout(() => {
    const selection = window.getSelection()?.toString().trim()
    if (selection && selection.length > 1 && /^[a-zA-Z\s\-']+$/.test(selection)) {
      store.openGlobalLookup(selection, sentenceText)
    }
  }, 100)
}

// 监听文章/Unit 切换：打开文章时在后台静默整篇翻译并持久化缓存（全篇语境）
watch(currentUnit, (newUnit) => {
  if (newUnit) {
    const sentences = getAllSentencesInUnit(newUnit)
    // 1. 同步加载已有的内存缓存
    for (const s of sentences) {
      const hit = s.translation_zh || getSyncTranslation(s.sentence_id, s.text)
      if (hit) {
        aiTranslations[s.sentence_id] = hit
      }
    }
    // 2. 批量从 IndexedDB 异步预读所有句子至内存
    const sItems = sentences.map(s => ({ id: s.sentence_id, text: s.text }))
    preloadTranslations(sItems).then(() => {
      for (const s of sentences) {
        const hit = s.translation_zh || getSyncTranslation(s.sentence_id, s.text)
        if (hit) {
          aiTranslations[s.sentence_id] = hit
        }
      }
    })
    silentTranslateUnit(newUnit)
  }
}, { immediate: true })

// 监听句子切换：若后台尚未翻译完或单句缺失，按需快速兜底
watch(selectedSentence, (s) => {
  if (!s) return
  const syncHit = s.translation_zh || getSyncTranslation(s.sentence_id, s.text)
  if (syncHit) {
    aiTranslations[s.sentence_id] = syncHit
    return
  }
  if (!aiTranslations[s.sentence_id]) {
    translateSentence(s.sentence_id, s.text)
  }
}, { immediate: true })
</script>

<template>
  <div class="reading-pane">
    <div class="passage-container" v-if="currentUnit">
      <h2 class="passage-title">{{ currentUnit.title }}</h2>

      <div class="paragraphs-list">
        <div 
          v-for="para in currentUnit.paragraphs" 
          :key="para.paragraph_id"
          class="paragraph-block"
          :data-paragraph-id="para.paragraph_id"
        >
          <p class="paragraph-text">
            <span 
              v-for="s in para.sentences" 
              :key="s.sentence_id"
              :id="'sent-' + s.sentence_id"
              :data-sentence-id="s.sentence_id"
              class="sentence-span"
              :class="{
                'is-clue': isClueSentence(s.sentence_id),
                'is-selected': store.selectedSentenceId === s.sentence_id
              }"
              @click="handleSentenceClick(s)"
            >
              <InteractiveText
                :text="s.text"
                :context-sentence="s.text"
                @sentence-click="handleSentenceClick(s)"
              />
              {{ ' ' }}
            </span>
          </p>

          <div v-if="store.showTranslation" class="paragraph-translation selectable-text">
            <template v-if="para.translation_zh">
              {{ para.translation_zh }}
            </template>
            <template v-else>
              <div class="para-sentences-translation">
                <span 
                  v-for="s in para.sentences" 
                  :key="s.sentence_id"
                  class="para-sent-trans-item"
                >
                  {{ s.translation_zh || aiTranslations[s.sentence_id] || getSyncTranslation(s.sentence_id, s.text) || '' }}
                </span>
                <span v-if="!para.sentences.some(s => s.translation_zh || aiTranslations[s.sentence_id] || getSyncTranslation(s.sentence_id, s.text))" class="trans-pending-hint">
                  （译文生成中...）
                </span>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- 点句精读与译文聚焦浮条 -->
    <SentenceFocusDock
      v-if="selectedSentence"
      :sentence-id="selectedSentence.sentence_id"
      :text="selectedSentence.text"
      :translation-zh="selectedSentence.translation_zh || aiTranslations[selectedSentence.sentence_id] || getSyncTranslation(selectedSentence.sentence_id, selectedSentence.text) || undefined"
      :fallback-translation-zh="selectedParagraph?.translation_zh || undefined"
      :badge-text="'🎯 精读句子 (' + selectedSentence.sentence_id.split('_').slice(-2).join('_') + ')'"
      :can-prev="focusIndex>0" :can-next="focusIndex>=0 && focusIndex<focusSentences.length-1"
      @prev="stepSentence(-1)" @next="stepSentence(1)"
      @close="store.selectedSentenceId = null"
    />
  </div>
</template>

<style scoped>
.reading-pane {
  height: 100%;
  overflow-y: auto;
  padding: 16px 14px max(calc(50vh + 30px), var(--clue-scroll-tail, 0px)) 14px;
  background-color: var(--canvas-bg);
  -webkit-overflow-scrolling: touch;
}

.passage-container {
  width: 100%;
  margin: 0 auto;
}

.passage-title {
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 600;
  color: var(--ink-primary);
  margin-bottom: 20px;
  line-height: 1.35;
}

.paragraphs-list {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.paragraph-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.paragraph-text {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 17px;
  line-height: 1.72;
  color: var(--ink-primary);
  text-align: left;
  word-break: normal;
  overflow-wrap: break-word;
}

.sentence-span {
  display: inline;
  transition: all 0.2s ease;
  padding: 1px 2px;
  border-radius: 3px;
  cursor: pointer;
}

.sentence-span:active {
  background-color: rgba(0, 117, 222, 0.12);
}

.sentence-span.is-clue {
  background-color: rgba(194, 94, 64, 0.15);
  border-bottom: 2px solid var(--accent-terracotta);
}

.sentence-span.is-selected {
  background-color: rgba(0, 117, 222, 0.16);
  border-bottom: 2px solid var(--accent-blue);
}

.paragraph-translation {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
  background-color: var(--surface-subtle);
  padding: 10px 12px;
  border-radius: 6px;
  border-left: 3px solid var(--border-whisper);
}

.para-sentences-translation {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.para-sent-trans-item {
  display: block;
}

.trans-pending-hint {
  font-size: 12px;
  color: var(--ink-secondary);
  font-style: italic;
}

/* 点句聚焦底部抽屉 */
.sentence-focus-dock {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  max-width: 600px;
  margin: 0 auto;
  background: var(--surface-card);
  border-top: 1px solid var(--border-whisper);
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.12);
  z-index: 100;
  border-top-left-radius: 14px;
  border-top-right-radius: 14px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

/* 顶部拖动条区域 */
.dock-drag-bar {
  width: 100%;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;
}

.drag-handle {
  width: 38px;
  height: 4px;
  background-color: var(--control-track);
  border-radius: 2px;
  transition: background-color 0.15s ease;
}

.dock-drag-bar:active .drag-handle {
  background-color: var(--ink-muted);
}

.dock-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 16px 8px 16px;
  flex-shrink: 0;
}

.dock-badge {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-blue);
  background: var(--accent-blue-bg);
  padding: 2px 8px;
  border-radius: 4px;
}

.dock-close-btn {
  background: none;
  border: none;
  font-size: 20px;
  line-height: 1;
  color: var(--ink-muted);
  cursor: pointer;
  padding: 0 4px;
}

/* 内部内容滚动区域 */
.dock-content-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 4px 16px calc(16px + env(safe-area-inset-bottom, 0px)) 16px;
  -webkit-overflow-scrolling: touch;
}

.dock-en {
  font-family: var(--font-serif);
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-primary);
  margin-bottom: 6px;
}

.dock-zh {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  padding: 8px 12px;
  border-radius: 6px;
  border-left: 3px solid var(--accent-blue);
  margin-top: 4px;
}

.dock-zh-badge {
  display: inline-block;
  font-size: 10px;
  font-weight: 700;
  color: var(--accent-blue);
  background: var(--accent-blue-bg);
  padding: 1px 6px;
  border-radius: 4px;
  margin-bottom: 4px;
}

.dock-zh-text {
  color: var(--ink-secondary);
}

.dock-zh-loading {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-muted);
  font-size: 13px;
}

.loading-spin {
  display: inline-block;
  animation: pulse 1s infinite alternate;
}

@keyframes pulse {
  from { opacity: 0.4; }
  to { opacity: 1; }
}

.dock-zh-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--status-danger);
  font-size: 13px;
  cursor: pointer;
}

.retry-action {
  text-decoration: underline;
  font-weight: 600;
}

.dock-zh-placeholder {
  color: var(--ink-muted);
  font-size: 13px;
  cursor: pointer;
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: transform 0.25s ease, opacity 0.25s ease;
}

.slide-up-enter-from,
.slide-up-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
