import { reactive } from 'vue'
import { lookupWordOrPhrase, currentDefinitionText, getFastLocalLookup, type DefinitionItem, type MeaningSelectionSource } from './dictionary'
import { saveWordToNotebook } from './storage'
import { usePaperStore } from '../stores/paperStore'
import { useVocabularyNotebookStore } from '../stores/vocabularyNotebookStore'
import type { VocabularySourceContext } from '../types/paper'

export interface PopoverRect {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface CustomSelectionState {
  active: boolean
  text: string
  lemma?: string
  contextSentence: string
  contextSource?: VocabularySourceContext
  rect: PopoverRect | null
  
  // 查询结果状态
  loading: boolean
  translation: string
  definitions: DefinitionItem[]
  selectionSource: MeaningSelectionSource
  source: string
  error: boolean
  errorMessage: string
  isSaved: boolean
  saveToast: string

  // 当前激活的 InteractiveText 实例唯一标识与范围回调
  activeInstanceId: string | null
  canExpandLeft: boolean
  canExpandRight: boolean
  canShrinkLeft: boolean
  canShrinkRight: boolean

  expandLeft?: () => void
  expandRight?: () => void
  shrinkLeft?: () => void
  shrinkRight?: () => void
  clearSelection?: () => void
}

export const customSelectionState = reactive<CustomSelectionState>({
  active: false,
  text: '',
  lemma: undefined,
  contextSentence: '',
  rect: null,

  loading: false,
  translation: '',
  definitions: [],
  selectionSource: 'default',
  source: '',
  error: false,
  errorMessage: '',
  isSaved: false,
  saveToast: '',

  activeInstanceId: null,
  canExpandLeft: false,
  canExpandRight: false,
  canShrinkLeft: false,
  canShrinkRight: false
})

let currentQueryId = 0
let saveToastTimer: ReturnType<typeof setTimeout> | undefined

function showSaveToast(message: string) {
  clearTimeout(saveToastTimer)
  customSelectionState.saveToast = message
  const queryId = currentQueryId
  saveToastTimer = setTimeout(() => {
    if (queryId === currentQueryId) customSelectionState.saveToast = ''
  }, 2000)
}

/**
 * 触发自定义划词查询并定位浮窗
 */
export async function triggerCustomSelection(params: {
  instanceId: string
  text: string
  contextSentence?: string
  contextSource?: VocabularySourceContext
  rect: PopoverRect
  canExpandLeft: boolean
  canExpandRight: boolean
  canShrinkLeft: boolean
  canShrinkRight: boolean
  onExpandLeft: () => void
  onExpandRight: () => void
  onShrinkLeft: () => void
  onShrinkRight: () => void
  onClear: () => void
}) {
  const clean = params.text.trim()
  if (!clean) return

  customSelectionState.active = true
  customSelectionState.activeInstanceId = params.instanceId
  customSelectionState.text = clean
  customSelectionState.contextSentence = params.contextSentence ?? clean
  customSelectionState.contextSource = params.contextSource
  customSelectionState.rect = params.rect
  customSelectionState.canExpandLeft = params.canExpandLeft
  customSelectionState.canExpandRight = params.canExpandRight
  customSelectionState.canShrinkLeft = params.canShrinkLeft
  customSelectionState.canShrinkRight = params.canShrinkRight
  customSelectionState.expandLeft = params.onExpandLeft
  customSelectionState.expandRight = params.onExpandRight
  customSelectionState.shrinkLeft = params.onShrinkLeft
  customSelectionState.shrinkRight = params.onShrinkRight
  customSelectionState.clearSelection = params.onClear

  customSelectionState.isSaved = useVocabularyNotebookStore().hasWord(clean)
  customSelectionState.saveToast = ''
  customSelectionState.error = false
  customSelectionState.errorMessage = ''

  // 若本地词库能立即命中，同步直出首屏释义，完全免除 3-5 秒等待感；后台继续并发 AI 语境匹配进行校准
  const fastLocal = getFastLocalLookup(clean)
  customSelectionState.lemma = fastLocal?.lemma
  if (fastLocal) {
    customSelectionState.loading = false
    customSelectionState.translation = fastLocal.translation
    customSelectionState.definitions = fastLocal.definitions
    customSelectionState.selectionSource = 'default'
    customSelectionState.source = '核心大纲'
  } else {
    customSelectionState.loading = true
    customSelectionState.translation = ''
    customSelectionState.definitions = []
    customSelectionState.selectionSource = 'default'
    customSelectionState.source = ''
  }

  await queryCurrentSelection()
}

async function queryCurrentSelection() {
  const queryId = ++currentQueryId
  const text = customSelectionState.text
  const context = customSelectionState.contextSentence

  try {
    const res = await lookupWordOrPhrase(text, context)
    if (queryId !== currentQueryId) return // 防止异步竞态

    if (res.source === 'error') {
      customSelectionState.error = true
      customSelectionState.errorMessage = res.errorMessage || '查询未响应'
      customSelectionState.source = '查询失败'
      customSelectionState.translation = ''
    } else {
      customSelectionState.error = false
      customSelectionState.translation = res.translation
      customSelectionState.lemma = res.lemma || customSelectionState.lemma
      customSelectionState.definitions = res.definitions
      customSelectionState.selectionSource = res.selectionSource
      customSelectionState.source = res.source === 'local' 
        ? '核心大纲' 
        : res.source === 'ai' 
          ? (res.selectionSource === 'context' ? 'AI 语境' : 'AI 词义')
          : res.source === 'online' 
            ? '云词典' 
            : '词典'
    }
  } catch (err: any) {
    if (queryId !== currentQueryId) return
    customSelectionState.error = true
    customSelectionState.errorMessage = '网络连接异常'
    customSelectionState.source = '异常'
    customSelectionState.translation = ''
  } finally {
    if (queryId === currentQueryId) {
      customSelectionState.loading = false
    }
  }
}

export async function retryCustomSelection() {
  if (!customSelectionState.active || !customSelectionState.text) return
  customSelectionState.loading = true
  customSelectionState.error = false
  customSelectionState.errorMessage = ''
  customSelectionState.definitions = []
  customSelectionState.translation = ''
  await queryCurrentSelection()
}

/**
 * 更新浮窗位置（例如选区扩大或页面微调时）
 */
export function updateCustomSelectionRect(rect: PopoverRect) {
  customSelectionState.rect = rect
}

/**
 * 更新控制按钮可用状态
 */
export function updateCustomSelectionControls(controls: {
  canExpandLeft: boolean
  canExpandRight: boolean
  canShrinkLeft: boolean
  canShrinkRight: boolean
}) {
  customSelectionState.canExpandLeft = controls.canExpandLeft
  customSelectionState.canExpandRight = controls.canExpandRight
  customSelectionState.canShrinkLeft = controls.canShrinkLeft
  customSelectionState.canShrinkRight = controls.canShrinkRight
}

/**
 * 关闭自定义划词浮窗并清除高亮
 */
export function dismissCustomSelection() {
  currentQueryId++
  clearTimeout(saveToastTimer)
  window.getSelection()?.removeAllRanges()
  if (customSelectionState.clearSelection) {
    try {
      customSelectionState.clearSelection()
    } catch (e) {}
  }
  customSelectionState.active = false
  customSelectionState.activeInstanceId = null
  customSelectionState.rect = null
  customSelectionState.text = ''
  customSelectionState.lemma = undefined
  customSelectionState.contextSentence = ''
  customSelectionState.contextSource = undefined
  customSelectionState.definitions = []
  customSelectionState.translation = ''
  customSelectionState.loading = false
  customSelectionState.selectionSource = 'default'
  customSelectionState.source = ''
  customSelectionState.error = false
  customSelectionState.errorMessage = ''
  customSelectionState.isSaved = false
  customSelectionState.saveToast = ''
  customSelectionState.canExpandLeft = false
  customSelectionState.canExpandRight = false
  customSelectionState.canShrinkLeft = false
  customSelectionState.canShrinkRight = false
  customSelectionState.expandLeft = undefined
  customSelectionState.expandRight = undefined
  customSelectionState.shrinkLeft = undefined
  customSelectionState.shrinkRight = undefined
  customSelectionState.clearSelection = undefined
}

/**
 * 一键保存至生词本
 */
export async function saveCurrentSelectionToNotebook() {
  if (!customSelectionState.active) return
  if (customSelectionState.isSaved) {
    showSaveToast('已在生词本中')
    return
  }
  if (!customSelectionState.text || customSelectionState.loading || customSelectionState.error) return
  const queryId = currentQueryId
  try {
    await saveWordToNotebook({
      word: customSelectionState.text.toLowerCase(),
      lemma: customSelectionState.lemma,
      sentence_context: customSelectionState.contextSentence,
      contextSource: customSelectionState.contextSource,
      sense_zh: currentDefinitionText(customSelectionState.definitions, customSelectionState.translation) || '自定义划词收藏'
    })
    if (queryId !== currentQueryId) return
    customSelectionState.isSaved = true
    showSaveToast('已收藏')
  } catch (e) {
    if (queryId !== currentQueryId) return
    showSaveToast('收藏失败')
  }
}

/**
 * 打开全屏深度解析弹窗（GlobalLookupModal）
 */
export function openFullLookupModal() {
  const store = usePaperStore()
  const word = customSelectionState.text
  const context = customSelectionState.contextSentence
  const source = customSelectionState.contextSource
  dismissCustomSelection()
  store.openGlobalLookup(word, context, source)
}
