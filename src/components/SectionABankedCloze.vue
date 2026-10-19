<script setup lang="ts">
import { computed, ref, reactive, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { usePaperStore } from '../stores/paperStore'
import { getOrGenerateSectionAAnalysis, type BankedClozeBlankAnalysis } from '../services/aiSectionABAnalysis'
import { translateTextItems, preloadTranslations, getSyncTranslation } from '../services/aiTranslate'
import { splitIntoSentences } from '../services/sentences'
import { getLocalWordMeanings, getWordBankMeanings, wordMeaningKey } from '../services/wordBankTranslations'
import { createLongPress } from '../services/longPress'
import { triggerCustomSelection, customSelectionState, dismissCustomSelection } from '../services/customSelection'
import InteractiveText from './InteractiveText.vue'
import SentenceFocusDock from './SentenceFocusDock.vue'

const store = usePaperStore()

const sectionA = computed(() => store.currentSectionA)
onMounted(async () => {
  await nextTick()
  if (store.selectedBlankId) document.getElementById(`reading-blank-${store.selectedBlankId}`)?.scrollIntoView({ block: 'center' })
})

const showOptionTranslations = ref(false)
const isLoadingOptionTranslations = ref(false)
const optionMeanings = reactive<Record<string, string>>({})
const optionTranslationError = ref('')
let optionTranslationVersion = 0

// 备选词池抽屉折叠与拖拽状态
type BankSheetMode = 'peek' | 'half' | 'full'
const bankSheetMode = ref<BankSheetMode>(store.wrongReview ? 'peek' : 'half')
const customBankHeightVh = ref<number | null>(null)
const isBankDragging = ref(false)
let bankDragCleanup:()=>void=()=>{}
let bankDidDrag=false
let bankDragStartY = 0
let bankDragStartHeightVh = 38

function setBankSheetMode(mode: BankSheetMode) {
  bankSheetMode.value = mode
  customBankHeightVh.value = null
}

function toggleBankSheet() {
  if(bankDidDrag){bankDidDrag=false;return}
  if (bankSheetMode.value === 'peek') {
    setBankSheetMode('half')
  } else if (bankSheetMode.value === 'half') {
    setBankSheetMode('peek')
  } else {
    setBankSheetMode('half')
  }
}

function onBankDragStart(e: MouseEvent | TouchEvent) {
  bankDragCleanup();bankDidDrag=false
  isBankDragging.value = true
  bankDragStartY = 'touches' in e ? e.touches[0].clientY : e.clientY
  const curHeightPx = document.querySelector('.word-bank-card')?.clientHeight || (window.innerHeight * 0.38)
  bankDragStartHeightVh = (curHeightPx / window.innerHeight) * 100

  const onDragMove = (moveEvt: MouseEvent | TouchEvent) => {
    if (!isBankDragging.value) return
    const currentY = 'touches' in moveEvt ? moveEvt.touches[0].clientY : moveEvt.clientY
    if(Math.abs(bankDragStartY-currentY)>8)bankDidDrag=true
    if(moveEvt.cancelable)moveEvt.preventDefault()
    const deltaY = bankDragStartY - currentY // 向上拖为正，向下拖为负
    const deltaVh = (deltaY / window.innerHeight) * 100
    const nextVh = Math.min(Math.max(bankDragStartHeightVh + deltaVh, 8), 75)
    customBankHeightVh.value = Math.round(nextVh)
  }

  const onDragEnd = () => {
    isBankDragging.value = false
    window.removeEventListener('mousemove', onDragMove)
    window.removeEventListener('mouseup', onDragEnd)
    window.removeEventListener('touchmove', onDragMove)
    window.removeEventListener('touchend', onDragEnd)
    window.removeEventListener('touchcancel',onDragEnd)

    if (customBankHeightVh.value !== null) {
      if (customBankHeightVh.value < 16) {
        setBankSheetMode('peek')
      } else if (customBankHeightVh.value > 52) {
        setBankSheetMode('full')
      } else {
        setBankSheetMode('half')
      }
    }
  }

  bankDragCleanup=onDragEnd
  window.addEventListener('touchcancel',onDragEnd)
  window.addEventListener('mousemove', onDragMove)
  window.addEventListener('mouseup', onDragEnd)
  window.addEventListener('touchmove', onDragMove, { passive: false })
  window.addEventListener('touchend', onDragEnd)
}

const analysisExpanded=ref(true)
function toggleAnalysis(){
  if(store.sectionAShowResult)analysisExpanded.value=!analysisExpanded.value
  else {store.sectionAShowResult=true;analysisExpanded.value=true}
  void store.persistSectionAB()
}
const bankSheetStyle = computed(() => {
  if (customBankHeightVh.value !== null) {
    return { height: `${customBankHeightVh.value}vh` }
  }
  if (bankSheetMode.value === 'peek') {
    return { height: '54px' }
  }
  if (bankSheetMode.value === 'full') {
    return { height: '65vh' }
  }
  return { height: '36vh' }
})

watch(sectionA, () => {
  wordPress.cancel();analysisExpanded.value=true
  optionTranslationVersion++
  showOptionTranslations.value = false
  isLoadingOptionTranslations.value = false
  optionTranslationError.value = ''
  Object.keys(optionMeanings).forEach(word => delete optionMeanings[word])
})

function toggleOptionTranslations() {
  showOptionTranslations.value = !showOptionTranslations.value
  if (showOptionTranslations.value) loadOptionTranslations()
}

// 离线注水的 meaning_zh 优先，其次才是本地词典 / 在线查询结果
function wordMeaning(item: { word: string; meaning_zh?: string }): string {
  return item.meaning_zh?.trim() || optionMeanings[wordMeaningKey(item.word)] || ''
}

async function loadOptionTranslations() {
  if (!sectionA.value || isLoadingOptionTranslations.value) return
  if (sectionA.value.word_bank.every(item => item.meaning_zh?.trim())) return
  const words = sectionA.value.word_bank.filter(item => !item.meaning_zh?.trim()).map(item => item.word)
  // Render dictionary hits immediately, before any storage or network await.
  Object.assign(optionMeanings, getLocalWordMeanings(words))
  if (words.every(word => optionMeanings[wordMeaningKey(word)])) return
  const version = optionTranslationVersion
  isLoadingOptionTranslations.value = true
  optionTranslationError.value = ''
  try {
    const result = await getWordBankMeanings(words)
    if (version !== optionTranslationVersion) return
    Object.assign(optionMeanings, result.meanings)
    optionTranslationError.value = result.missing.length ? `${result.missing.length} 个词的释义暂未获取` : ''
  } catch (error) {
    console.error('Word bank translations failed:', error)
    if (version === optionTranslationVersion) optionTranslationError.value = '部分词义暂未获取'
  } finally {
    if (version === optionTranslationVersion) isLoadingOptionTranslations.value = false
  }
}

interface ClozeToken {
  type: 'text' | 'blank'
  value: string
  blankId?: number
}

interface ClozeSentence {
  sentenceId: string
  sentenceIndex: number
  text: string
  tokens: ClozeToken[]
}

interface ClozeParagraph {
  paraIndex: number
  text: string
  sentences: ClozeSentence[]
}

// 辅助函数：解析一段文本中的 [26] 挖空标记
function parseTokensFromText(text: string): ClozeToken[] {
  const parts: ClozeToken[] = []
  const regex = /\[(\d{2})\]/g
  let lastIdx = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push({
        type: 'text',
        value: text.substring(lastIdx, match.index)
      })
    }
    const blankId = parseInt(match[1], 10)
    parts.push({
      type: 'blank',
      value: match[0],
      blankId: blankId
    })
    lastIdx = regex.lastIndex
  }

  if (lastIdx < text.length) {
    parts.push({
      type: 'text',
      value: text.substring(lastIdx)
    })
  }
  return parts
}

// 先得到完整句子，再分组为段落；每句内部最后才解析挖空 pill。
const clozeParagraphs = computed<ClozeParagraph[]>(() => {
  if (!sectionA.value?.passage) return []
  const rawPassage = sectionA.value.passage.trim()
  const naturalParagraphs = rawPassage.split(/\n\s*\n/).filter(text => text.trim())
  let groups: string[][]
  if (naturalParagraphs.length > 1) {
    groups = naturalParagraphs.map(splitIntoSentences)
  } else {
    const sentences = splitIntoSentences(rawPassage)
    const targetParaCount = sentences.length <= 4 ? 1 : sentences.length >= 14 ? 4 : 3
    const sentsPerPara = Math.ceil(sentences.length / targetParaCount)
    groups = Array.from({ length: targetParaCount }, (_, index) =>
      sentences.slice(index * sentsPerPara, (index + 1) * sentsPerPara)
    )
  }
  return groups.filter(group => group.length).map((group, paraIndex) => ({
    paraIndex: paraIndex + 1,
    text: group.join(' '),
    sentences: group.map((text, sentenceIndex) => ({
      sentenceId: `secA_${store.currentPaper?.paper_id}_p${paraIndex + 1}_s${sentenceIndex + 1}`,
      sentenceIndex: sentenceIndex + 1,
      text,
      tokens: parseTokensFromText(text)
    }))
  }))
})

// 已被任何空占用的选项字母集合
const usedLetters = computed(() => {
  const map: Record<string, number> = {} // letter -> blankId
  Object.entries(store.sectionAAnswers).forEach(([bId, letter]) => {
    map[letter] = Number(bId)
  })
  return map
})

// 分段中文译文映射 (paraIndex -> trans_zh)
const paragraphTranslations = reactive<Record<number, string>>({})
const isTranslatingParagraphs = ref<boolean>(false)

// 深度解析状态
const analysisMap = reactive<Record<number, BankedClozeBlankAnalysis>>({})
const isLoadingAnalysis = ref<boolean>(false)
const analysisError = ref<string>('')
watch(isLoadingAnalysis, async loading => {
  if (loading || store.wrongReview?.item.sectionMode !== 'sectionA') return
  await nextTick()
  const target = document.getElementById(`analysis-blank-${store.wrongReview?.item.questionNumber}`)
  target?.classList.add('wrong-review-highlight')
  target?.scrollIntoView({ block: 'center', behavior: 'instant' })
})

// 监听试卷变化重置翻译与解析
watch(
  () => store.currentPaper?.paper_id,
  () => {
    Object.keys(paragraphTranslations).forEach(k => delete paragraphTranslations[Number(k)])
    Object.keys(analysisMap).forEach(k => delete analysisMap[Number(k)])
    analysisError.value = ''
    preloadSectionAParagraphs()
    if (store.showTranslation) {
      loadParagraphTranslations()
    }
    if (store.sectionAShowResult) {
      loadAnalysis()
    }
  },
  { immediate: true }
)

// 离线注水的 sentences_zh[段落][句子] 与 clozeParagraphs 按索引 1:1 对齐；句数不符视为未注水
function staticSentenceZh(paraIndex: number, sentenceIndex: number): string {
  return sectionA.value?.sentences_zh?.[paraIndex - 1]?.[sentenceIndex - 1]?.trim() || ''
}

function staticParagraphZh(para: ClozeParagraph): string {
  const zh = sectionA.value?.sentences_zh?.[para.paraIndex - 1]
  if (!Array.isArray(zh) || zh.length !== para.sentences.length || !zh.every(t => t?.trim())) return ''
  return zh.map(t => t.trim()).join('')
}

function preloadSectionAParagraphs() {
  if (clozeParagraphs.value.length === 0) return
  const items = clozeParagraphs.value.filter(p => !staticParagraphZh(p)).map(p => ({
    id: `secA_para_${store.currentPaper?.paper_id}_${p.paraIndex}`,
    text: p.text
  }))
  if (items.length === 0) {
    syncPopulateSectionATranslations()
    return
  }
  preloadTranslations(items).then(() => {
    syncPopulateSectionATranslations()
  })
}

function syncPopulateSectionATranslations(): boolean {
  if (clozeParagraphs.value.length === 0) return false
  let allFound = true
  for (const p of clozeParagraphs.value) {
    const k = `secA_para_${store.currentPaper?.paper_id}_${p.paraIndex}`
    const hit = staticParagraphZh(p) || getSyncTranslation(k, p.text)
    if (hit) {
      paragraphTranslations[p.paraIndex] = hit
    } else {
      allFound = false
    }
  }
  return allFound
}

// 监听全文译文开关
watch(
  () => store.showTranslation,
  (show) => {
    if (show && Object.keys(paragraphTranslations).length === 0) {
      loadParagraphTranslations()
    }
  }
)

// 监听答案核对状态，核对时自动拉取解析
watch(
  () => store.sectionAShowResult,
  (show) => {
    if (show && Object.keys(analysisMap).length === 0) {
      loadAnalysis()
    }
  }, { immediate: !!store.wrongReview }
)

async function loadParagraphTranslations() {
  if (clozeParagraphs.value.length === 0 || isTranslatingParagraphs.value) return
  // 先尝试同步填充（如果已在内存中，0ms 直出，完全不进 loading）
  const allHit = syncPopulateSectionATranslations()
  if (allHit) return

  isTranslatingParagraphs.value = true
  try {
    const items = clozeParagraphs.value.map(p => ({
      key: `secA_para_${store.currentPaper?.paper_id}_${p.paraIndex}`,
      text: p.text
    }))
    const res = await translateTextItems(
      items,
      `大学英语六级选词填空段落（试卷：${store.currentPaper?.meta?.title || ''}）`
    )
    for (const p of clozeParagraphs.value) {
      const k = `secA_para_${store.currentPaper?.paper_id}_${p.paraIndex}`
      if (res[k]) {
        paragraphTranslations[p.paraIndex] = res[k]
      }
    }
  } catch (err) {
    console.error('Failed to translate Section A paragraphs:', err)
  } finally {
    isTranslatingParagraphs.value = false
  }
}

function staticAnalysisMap(): Record<number, BankedClozeBlankAnalysis> | null {
  if (!sectionA.value || !sectionA.value.blanks.every(b => b.analysis?.explanation?.trim() && b.analysis.grammar_role?.trim())) return null
  const result: Record<number, BankedClozeBlankAnalysis> = {}
  for (const b of sectionA.value.blanks) {
    result[b.id] = {
      blank_id: b.id,
      correct_letter: b.answer,
      correct_word: b.correct_word,
      word_pos: b.analysis!.word_pos || '',
      grammar_clue: b.analysis!.grammar_role,
      context_logic: b.analysis!.explanation
    }
  }
  return result
}

async function loadAnalysis() {
  if (!sectionA.value || isLoadingAnalysis.value) return
  const offline = staticAnalysisMap()
  if (offline) {
    Object.assign(analysisMap, offline)
    analysisError.value = ''
    return
  }
  isLoadingAnalysis.value = true
  analysisError.value = ''
  try {
    const res = await getOrGenerateSectionAAnalysis({
      paperId: store.currentPaper?.paper_id || 'unknown',
      passageText: sectionA.value.passage,
      blanks: sectionA.value.blanks,
      wordBank: sectionA.value.word_bank
    })
    Object.assign(analysisMap, res)
  } catch (err: any) {
    analysisError.value = err?.message || '解析生成失败，点击重试'
  } finally {
    isLoadingAnalysis.value = false
  }
}

function getBlankWord(blankId: number): string {
  const letter = store.sectionAAnswers[blankId]
  if (!letter || !sectionA.value) return ''
  const item = sectionA.value.word_bank.find(w => w.letter === letter)
  return item ? `${letter}. ${item.word}` : letter
}

function isBlankCorrect(blankId: number): boolean {
  if (!sectionA.value) return false
  const blank = sectionA.value.blanks.find(b => b.id === blankId)
  return blank ? store.sectionAAnswers[blankId] === blank.answer : false
}

function getBlankCorrectAnswer(blankId: number): string {
  if (!sectionA.value) return ''
  const blank = sectionA.value.blanks.find(b => b.id === blankId)
  return blank ? blank.answer : ''
}

function getBlankCorrectWord(blankId: number): string {
  if (!sectionA.value) return ''
  const blank = sectionA.value.blanks.find(b => b.id === blankId)
  if (!blank) return ''
  if (blank.correct_word) return blank.correct_word
  const item = sectionA.value.word_bank.find(w => w.letter === blank.answer)
  return item ? item.word : ''
}

function completeContextSentence(sentence: string): string {
  return sentence.replace(/\[(\d{2})\]/g, (placeholder, id: string) => getBlankCorrectWord(Number(id)) || placeholder)
}

const highlightedBlank=ref<number|null>(null)
let highlightTimer:ReturnType<typeof setTimeout>|undefined
async function locateBlank(blankId:number,analysis:boolean){
  store.selectBlank(blankId)
  if(analysis)analysisExpanded.value=true
  await nextTick()
  highlightedBlank.value=blankId;clearTimeout(highlightTimer)
  highlightTimer=setTimeout(()=>highlightedBlank.value=null,1400)
  document.getElementById(`${analysis?'analysis':'reading'}-blank-${blankId}`)?.scrollIntoView({behavior:'smooth',block:'nearest'})
}
function onWordClick(letter:string){
  if(wordPress.consumeClick() || store.sectionAShowResult)return
  if(store.selectedBlankId!==null){store.fillBlank(store.selectedBlankId,letter);if(bankSheetMode.value==='peek')setBankSheetMode('half')}
}
const bankLookupId='word-bank-'+Math.random().toString(36).slice(2)
function wordBankContext(item: { letter: string; word: string }) {
  const correctBlank = sectionA.value?.blanks.find(blank => blank.answer === item.letter || blank.correct_word === item.word)
  const sentence = correctBlank ? clozeParagraphs.value.flatMap(p => p.sentences)
    .find(s => s.tokens.some(t => t.blankId === correctBlank.id)) : undefined
  const contextSentence = sentence ? completeContextSentence(sentence.text) : ''
  return {
    contextSentence,
    contextSource: contextSentence ? store.vocabularySourceContext(contextSentence, sentence?.sentenceId) : undefined
  }
}
const wordPress=createLongPress((_event,target)=>{
  const item=sectionA.value?.word_bank.find(w=>w.letter===target.dataset.letter)
  if(!item)return
  const r=target.getBoundingClientRect()
  triggerCustomSelection({instanceId:bankLookupId,text:item.word,...wordBankContext(item),rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height},canExpandLeft:false,canExpandRight:false,canShrinkLeft:false,canShrinkRight:false,onExpandLeft:()=>{},onExpandRight:()=>{},onShrinkLeft:()=>{},onShrinkRight:()=>{},onClear:()=>{}})
})
onBeforeUnmount(()=>{wordPress.cancel();bankDragCleanup();clearTimeout(highlightTimer);if(customSelectionState.activeInstanceId===bankLookupId)dismissCustomSelection()})

// 抽屉只接收完整句子，标识在当前试卷、段落与句序内稳定。
interface SectionASentenceFocus {
  sentenceId: string
  sentenceIndex: number
  text: string
  paraIndex: number
}
const selectedSentenceFocus = ref<SectionASentenceFocus | null>(null)
watch(() => store.isWrongChallengeAnswering, answering => {
  if (answering) { selectedSentenceFocus.value = null; setBankSheetMode('half') }
})

watch(clozeParagraphs, () => { selectedSentenceFocus.value = null })
const focusSentences=computed(()=>clozeParagraphs.value.flatMap(p=>p.sentences.map(sentence=>({...sentence,paraIndex:p.paraIndex}))))
const focusIndex=computed(()=>focusSentences.value.findIndex(s=>s.sentenceId===selectedSentenceFocus.value?.sentenceId))
async function stepSentence(delta:number){
  const next=focusSentences.value[focusIndex.value+delta]
  if(focusIndex.value<0 || !next)return
  handleSentenceClick(next,next.paraIndex)
  await nextTick();document.querySelector<HTMLElement>(`[data-sentence-id="${next.sentenceId}"]`)?.scrollIntoView({behavior:'smooth',block:'nearest'})
}

function handleSentenceClick(sentence: ClozeSentence, paraIndex: number) {
  store.selectedSentenceId = sentence.sentenceId
  const selection = window.getSelection()?.toString().trim()
  if (selection && selection.length > 1) return
  selectedSentenceFocus.value = {
    sentenceId: sentence.sentenceId,
    sentenceIndex: sentence.sentenceIndex,
    text: sentence.text,
    paraIndex
  }
}
function hasTextSelection(){return !!window.getSelection()?.toString()}

function handleBlankClick(blankId: number) {
  if(store.sectionAShowResult){void locateBlank(blankId,true);return}
  store.selectBlank(blankId)
  if (bankSheetMode.value === 'peek') {
    setBankSheetMode('half')
  }
}
</script>

<template>
  <div class="banked-cloze-workspace" :style="{'--bank-height':bankSheetStyle.height}">
    <div v-if="!sectionA" class="empty-state">
      <div class="empty-icon">📝</div>
      <div class="empty-text">当前试卷暂无选词填空 (Section A) 数据</div>
    </div>

    <div v-else class="cloze-content" :class="{'is-dragging':isBankDragging}" :style="{paddingBottom:`calc(${bankSheetStyle.height} + 20px)`}">
      <!-- 正文短文（分段卡片列表 + 划词点词支持 + 段落下方即时附带译文） -->
      <div class="paragraphs-list">
        <div 
          v-for="para in clozeParagraphs" 
          :key="para.paraIndex"
          class="paragraph-block cloze-para-card"
        >
          <div class="para-tag-row">
            <span class="para-num-badge">Para {{ para.paraIndex }}</span>
          </div>

          <p class="paragraph-text">
            <span
              v-for="sentence in para.sentences"
              :key="sentence.sentenceId"
              :data-sentence-id="sentence.sentenceId"
              class="sentence-span"
              :class="{ 'is-selected': selectedSentenceFocus?.sentenceId === sentence.sentenceId }"
              @click.self="handleSentenceClick(sentence, para.paraIndex)"
            >
              <template v-for="(token, idx) in sentence.tokens" :key="idx">
                <!-- 句内文本片段的点句事件始终选择外层完整句子 -->
                <span v-if="token.type === 'text'" class="text-interactive-span">
                  <InteractiveText
                    :text="token.value"
                    :context-sentence="completeContextSentence(sentence.text)"
                    @sentence-click="handleSentenceClick(sentence, para.paraIndex)"
                  />
                </span>
  
                <!-- 挖空药丸按钮 -->
                <span 
                  v-else-if="token.type === 'blank' && token.blankId"
                  class="blank-pill"
                  role="button" tabindex="0" :aria-label="`第 ${token.blankId} 空${store.sectionAShowResult?'，查看解析':'，选择答案'}`"
                  @keydown.enter.prevent="handleBlankClick(token.blankId)" @keydown.space.prevent="handleBlankClick(token.blankId)"
                  :id="`reading-blank-${token.blankId}`"
                  :class="{
                    locked:store.sectionAShowResult,
                    'blank-linked-highlight':highlightedBlank===token.blankId,
                    selected: store.selectedBlankId === token.blankId,
                    filled: !!store.sectionAAnswers[token.blankId],
                    correct: store.sectionAShowResult && isBlankCorrect(token.blankId),
                    wrong: store.sectionAShowResult && !!store.sectionAAnswers[token.blankId] && !isBlankCorrect(token.blankId),
                    answered: !!store.sectionAAnswers[token.blankId]
                  }"
                  @click.stop="handleBlankClick(token.blankId)"
                >
                  <span class="blank-num">[{{ token.blankId }}]</span>
                  <span class="blank-val">
                    {{ getBlankWord(token.blankId) || '____' }}
                  </span>
                  <span 
                    v-if="store.sectionAShowResult && !isBlankCorrect(token.blankId)"
                    class="correct-tag"
                  >
                    {{ getBlankCorrectAnswer(token.blankId) }}. {{ getBlankCorrectWord(token.blankId) }}
                  </span>
                </span>
              </template>
              {{ ' ' }}
            </span>
          </p>

          <!-- 全文译文开启后，直接在当前段落正文下方附上该段翻译（与仔细阅读一致） -->
          <div v-if="store.showTranslation" class="paragraph-translation">
            <template v-if="paragraphTranslations[para.paraIndex]">
              <div class="para-trans-text selectable-text">{{ paragraphTranslations[para.paraIndex] }}</div>
            </template>
            <template v-else-if="isTranslatingParagraphs">
              <div class="para-trans-loading">
                <span class="loading-spin">⏳</span>
                <span>段落译文生成中...</span>
              </div>
            </template>
            <template v-else>
              <div class="para-trans-empty" @click="loadParagraphTranslations">
                点击获取该段译文
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- 2. 深度答案解析区 (Section A 逐空考点与逻辑辨析) -->
      <transition v-if="!store.isWrongChallengeAnswering" name="slide-up">
        <div v-if="store.sectionAShowResult && analysisExpanded" class="analysis-container-card">
          <div class="analysis-main-header">
            <div class="header-left">
              <span class="badge-exp">💡 深度解析与考点精析</span>
              <span class="analysis-tip">共 10 空详解 · 句法考点与语境辨析</span>
            </div>
            <button v-if="analysisError" class="retry-btn" @click="loadAnalysis">
              重新生成解析
            </button>
          </div>

          <div v-if="isLoadingAnalysis" class="analysis-loading-state">
            <span class="loading-spin">⏳</span>
            <span class="loading-text">名师 AI 正在逐空生成语法考点、词性剖析与语境逻辑...</span>
          </div>

          <div v-else-if="analysisError" class="analysis-error-state" @click="loadAnalysis">
            <span>⚠️ {{ analysisError }}</span>
          </div>

          <div class="blanks-analysis-list">
            <div 
              v-for="b in sectionA.blanks" 
              :id="`analysis-blank-${b.id}`"
              :key="b.id"
              class="blank-analysis-card" role="button" tabindex="0" :aria-label="`第 ${b.id} 空解析，返回正文`" @keydown.enter.prevent="locateBlank(b.id,false)" @keydown.space.prevent="locateBlank(b.id,false)"
              :class="{
                'blank-linked-highlight':highlightedBlank===b.id,
                correct: isBlankCorrect(b.id),
                wrong: !isBlankCorrect(b.id) && !!store.sectionAAnswers[b.id],
                selected: store.selectedBlankId === b.id
              }"
              @click="!hasTextSelection() && locateBlank(b.id,false)"
            >
              <div class="blank-item-header">
                <div class="item-id-pill">
                  <span class="num">[{{ b.id }}]</span>
                  <span class="correct-val">标准答案: <strong>{{ b.answer }}</strong> {{ getBlankCorrectWord(b.id) }}</span>
                  <span v-if="analysisMap[b.id]?.word_pos" class="pos-badge">
                    {{ analysisMap[b.id].word_pos }}
                  </span>
                </div>
                <div class="user-status-tag">
                  <span v-if="isBlankCorrect(b.id)" class="tag-ok">✓ 作答正确</span>
                  <span v-else-if="store.sectionAAnswers[b.id]" class="tag-err">
                    ✕ 你的选择: {{ getBlankWord(b.id) }}
                  </span>
                  <span v-else class="tag-missing">未作答</span>
                </div>
              </div>

              <!-- 考点与语法结构分析 -->
              <div class="analysis-body">
                <div class="clue-row">
                  <span class="clue-label">【句法考点】</span>
                  <p class="clue-content selectable-text">
                    {{ analysisMap[b.id]?.grammar_clue || '分析该空所在句法结构与所需词性成分。' }}
                  </p>
                </div>
                <div class="clue-row">
                  <span class="clue-label">【语境辨析】</span>
                  <p class="clue-content selectable-text">
                    {{ analysisMap[b.id]?.context_logic || '根据上下文语义线索与固定搭配锁定答案。' }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </transition>
    </div>

    <!-- 3. 底部 15 词备选词池 (Word Bank) - 固定贴合底部 Dock，支持手势拖拽与折叠 -->
    <div 
      v-if="sectionA"
      class="word-bank-card"
      :class="[`mode-${bankSheetMode}`, { 'is-dragging': isBankDragging }]"
      :style="bankSheetStyle"
    >
      <!-- 拖拽手柄条 -->
      <div 
        class="bank-drag-bar"
        @mousedown="onBankDragStart"
        @touchstart="onBankDragStart"
        @click="toggleBankSheet"
      >
        <div class="drag-handle-pill"></div>
      </div>

      <div class="bank-header">
        <div class="bank-title" @click="toggleBankSheet">
          <span class="bank-title-text">备选词池 (Word Bank)</span>
          <span class="bank-tip">
            {{ store.sectionAShowResult ? '已核对 · 长按单词查词' : store.selectedBlankId ? `正在为 [${store.selectedBlankId}] 选词` : '点击上方挖空后再点选词汇' }}
          </span>
        </div>
        <div class="bank-header-actions" @click.stop>
          <button 
            v-if="store.sectionAAnsweredCount > 0 && !store.isWrongChallengeAnswering"
            class="check-btn"
            :class="{ active: store.sectionAShowResult }"
            @click="toggleAnalysis"
          >
            {{ store.sectionAShowResult ? (analysisExpanded?'收起解析':'展开解析') : '核对与解析' }}
          </button>
          <button 
            v-if="!store.sectionAShowResult && store.sectionAAnsweredCount > 0"
            class="reset-btn"
            @click="store.resetSectionA"
          >
            清空
          </button>
          <button
            type="button"
            class="action-pill-btn option-translation-btn"
            :class="{ active: showOptionTranslations }"
            :aria-pressed="showOptionTranslations"
            :aria-busy="showOptionTranslations && isLoadingOptionTranslations"
            aria-controls="section-a-word-bank"
            @click="toggleOptionTranslations"
          >
            {{ showOptionTranslations ? (isLoadingOptionTranslations ? '词义加载中…' : '收起词义') : '中/英 词义' }}
          </button>
          <button
            type="button"
            class="bank-toggle-btn"
            :title="bankSheetMode === 'peek' ? '展开词池' : '收起词池'"
            @click="toggleBankSheet"
          >
            {{ bankSheetMode === 'peek' ? '▲ 展开' : (bankSheetMode === 'half' ? '▼ 收起' : '▼ 半屏') }}
          </button>
        </div>
      </div>

      <div v-show="bankSheetMode !== 'peek'" class="bank-scroll-body">
        <div v-if="showOptionTranslations && optionTranslationError" class="bank-translation-status" role="status">
          <span>{{ optionTranslationError }}</span>
          <button type="button" class="retry-btn" :disabled="isLoadingOptionTranslations" @click="loadOptionTranslations">重试词义</button>
        </div>

        <div id="section-a-word-bank" class="word-grid" :class="{ 'with-meanings': showOptionTranslations }">
          <button
            v-for="item in sectionA.word_bank"
            :key="item.letter"
            class="word-pill-btn"
            type="button"
            :data-letter="item.letter" :aria-disabled="store.sectionAShowResult"
            @pointerdown="wordPress.begin" @contextmenu.prevent
            :class="{
              locked:store.sectionAShowResult,
              used: !!usedLetters[item.letter] && usedLetters[item.letter] !== store.selectedBlankId,
              selected: store.selectedBlankId !== null && store.sectionAAnswers[store.selectedBlankId] === item.letter
            }"
            @click="onWordClick(item.letter)"
          >
            <span class="word-letter">{{ item.letter }}</span>
            <span class="word-details">
              <span class="word-text">{{ item.word }}</span>
              <span
                v-if="showOptionTranslations"
                class="word-meaning"
                :class="{ 'is-pending': !wordMeaning(item) }"
              >
                {{ wordMeaning(item) || (isLoadingOptionTranslations ? '正在查询词义…' : '暂未获取词义') }}
              </span>
            </span>
            <span 
              v-if="usedLetters[item.letter]" 
              class="used-tag"
            >
              [{{ usedLetters[item.letter] }}]
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- 点句精读抽屉 -->
    <SentenceFocusDock
      v-if="selectedSentenceFocus"
      :sentence-id="selectedSentenceFocus.sentenceId"
      :text="selectedSentenceFocus.text"
      :translation-zh="staticSentenceZh(selectedSentenceFocus.paraIndex, selectedSentenceFocus.sentenceIndex) || getSyncTranslation(selectedSentenceFocus.sentenceId, selectedSentenceFocus.text) || undefined"
      :fallback-translation-zh="paragraphTranslations[selectedSentenceFocus.paraIndex]"
      :badge-text="'🎯 精读句子 (Para ' + selectedSentenceFocus.paraIndex + '_s' + selectedSentenceFocus.sentenceIndex + ')'"
      :can-prev="focusIndex>0" :can-next="focusIndex>=0 && focusIndex<focusSentences.length-1"
      @prev="stepSentence(-1)" @next="stepSentence(1)"
      @close="selectedSentenceFocus = null;store.selectedSentenceId=null"
    />
  </div>
</template>

<style scoped>
.banked-cloze-workspace {
  position: relative;
  height: 100%;
  overflow: hidden;
  background-color: var(--canvas-bg);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

.cloze-content {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 8px 12px 64px 12px;
  transition:padding-bottom .22s cubic-bezier(0.16,1,0.3,1);
  box-sizing: border-box;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80px 20px;
  text-align: center;
}

.empty-icon {
  font-size: 40px;
  margin-bottom: 12px;
}

.empty-text {
  font-size: 14px;
  color: var(--ink-muted);
}

.section-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.banner-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.banner-title .badge {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--accent-terracotta, #c25e40);
  color: var(--ink-inverse);
}

.banner-title h3 {
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
}

.banner-stats {
  display: flex;
  align-items: center;
  gap: 6px;
}

.stat-pill {
  font-size: 11px;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  padding: 3px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
}

.action-pill-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.action-pill-btn.active {
  background: var(--surface-muted);
  color: var(--ink-primary);
  border-color: var(--ink-primary);
}

.check-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
  transition: all 0.15s ease;
}

.check-btn.active {
  background: var(--surface-card);
  color: var(--accent-terracotta, #c25e40);
  border-color: var(--accent-terracotta, #c25e40);
}

.reset-btn {
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
}

.reset-btn:hover {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

/* 分段短文卡片列表 */
.paragraphs-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 16px;
}

.cloze-para-card {
  background: var(--surface-card);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 14px 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
  transition: all 0.2s ease;
}

.para-tag-row {
  display: flex;
  align-items: center;
  margin-bottom: 6px;
}

.para-num-badge {
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-muted);
  background: var(--surface-subtle);
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-whisper);
}

.paragraph-text {
  font-family: var(--font-serif);
  font-size: 15px;
  line-height: 1.85;
  color: var(--ink-primary);
  margin: 0;
  word-break: normal;
  overflow-wrap: break-word;
}

.sentence-span {
  display: inline;
  border-radius: 3px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.sentence-span.is-selected {
  background-color: rgba(194, 94, 64, 0.12);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

.text-interactive-span {
  display: inline;
}

.blank-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  margin: 0 3px;
  border-radius: 4px;
  background: var(--surface-subtle);
  border: 1px dashed var(--border-subtle);
  cursor: pointer;
  transition: all 0.15s ease;
  vertical-align: middle;
  font-family: var(--font-sans);
  font-size: 13px;
}

.blank-pill:hover {
  border-color: var(--accent-terracotta, #c25e40);
  background: rgba(194, 94, 64, 0.05);
}

.blank-pill.selected {
  border-color: var(--accent-terracotta, #c25e40);
  border-style: solid;
  background: rgba(194, 94, 64, 0.12);
  box-shadow: 0 0 0 2px rgba(194, 94, 64, 0.2);
}

.blank-pill.filled {
  background: var(--surface-muted);
  border-style: solid;
  border-color: var(--border-subtle);
  color: var(--ink-primary);
  font-weight: 600;
}

.blank-pill.correct {
  background: rgba(90, 115, 89, 0.15);
  border-color: var(--accent-olive);
  border-style: solid;
  color: var(--accent-olive);
}

.blank-pill.wrong {
  background: rgba(194, 94, 64, 0.15);
  border-color: var(--accent-terracotta, #c25e40);
  border-style: solid;
  color: var(--accent-terracotta, #c25e40);
}

.blank-num {
  font-size: 11px;
  font-weight: 700;
  opacity: 0.75;
}

.blank-val {
  font-weight: 600;
}

.correct-tag {
  font-size: 11px;
  font-weight: 700;
  background: var(--accent-olive);
  color: var(--ink-inverse);
  padding: 0 4px;
  border-radius: 3px;
  margin-left: 3px;
}

/* 分段参考译文（完全对齐仔细阅读规范） */
.paragraph-translation {
  font-size: 14px;
  line-height: 1.65;
  color: var(--ink-muted);
  background-color: var(--surface-subtle);
  padding: 10px 12px;
  border-radius: 6px;
  border-left: 3px solid var(--border-whisper);
  margin-top: 10px;
}

.para-trans-text {
  color: var(--ink-secondary);
}

.para-trans-loading {
  font-size: 12px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

.para-trans-empty {
  font-size: 12px;
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
  text-decoration: underline;
}

/* 备选词池：吸底常驻浮动抽屉，支持手势拖拽与折叠 */
.word-bank-card {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 35;
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  border-bottom: none;
  border-radius: 16px 16px 0 0;
  padding: 0 12px 10px 12px;
  margin: 0;
  box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.1);
  display: flex;
  flex-direction: column;
  transition: height 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  box-sizing: border-box;
}

.word-bank-card.is-dragging {
  transition: none !important;
}

/* 顶部拖拽手柄 */
.bank-drag-bar {
  padding: 8px 0 4px 0;
  display: flex;
  justify-content: center;
  align-items: center;
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;
}

.bank-drag-bar:active {
  cursor: grabbing;
}

.drag-handle-pill {
  width: 38px;
  height: 4px;
  background-color: var(--control-track);
  border-radius: 2px;
}

.bank-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.bank-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-primary);
  flex-wrap: wrap;
  flex: 1;
  cursor: pointer;
}

.bank-title-text {
  font-family: var(--font-serif);
  font-size: 14px;
}

.bank-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bank-toggle-btn {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  color: var(--ink-muted);
  cursor: pointer;
  transition: all 0.15s ease;
}

.bank-toggle-btn:hover {
  background: var(--surface-muted);
  color: var(--ink-primary);
}

.bank-scroll-body {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding-right: 2px;
  padding-bottom: 6px;
}

.option-translation-btn {
  flex-shrink: 0;
  min-height: 28px;
}

.bank-translation-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--accent-terracotta, #c25e40);
}

.bank-tip {
  font-size: 11px;
  font-weight: 400;
  color: var(--ink-muted);
}

.word-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 8px;
}

.word-pill-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-subtle);
  color: var(--ink-primary);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s ease;
  text-align: left;
}

.word-pill-btn:hover {
  background: var(--surface-card);
  border-color: var(--accent-terracotta, #c25e40);
}

.word-pill-btn.selected {
  border-color: var(--accent-terracotta, #c25e40);
  background: rgba(194, 94, 64, 0.1);
  color: var(--accent-terracotta, #c25e40);
  font-weight: 700;
}

.word-pill-btn.used {
  opacity: 0.45;
  background: var(--surface-subtle);
  border-color: transparent;
}

.word-letter {
  font-weight: 700;
  color: var(--accent-terracotta, #c25e40);
  font-size: 12px;
}

.word-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.word-details {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.with-meanings .word-pill-btn {
  align-items: flex-start;
  padding-top: 9px;
  padding-bottom: 9px;
}

.with-meanings .word-text {
  white-space: normal;
  overflow-wrap: anywhere;
}

.word-meaning {
  display: block;
  font-size: 11px;
  line-height: 1.55;
  font-weight: 400;
  color: var(--ink-secondary);
  white-space: normal;
  overflow-wrap: anywhere;
}

.word-meaning.is-pending {
  color: var(--ink-muted);
}

.used-tag {
  font-size: 10px;
  color: var(--ink-muted);
}

.cloze-content.is-dragging{transition:none}.blank-pill,.blank-analysis-card,.sentence-span{scroll-margin-bottom:calc(var(--bank-height) + 20px);scroll-margin-top:20px}.word-pill-btn.locked{cursor:default}.word-pill-btn.locked:hover{background:var(--surface-subtle);border-color:var(--border-whisper)}.blank-pill.wrong .blank-val{text-decoration:line-through;opacity:.5}.blank-pill.locked{background:var(--surface-subtle);color:var(--ink-primary)}.blank-pill .correct-tag{color:var(--accent-terracotta, #c25e40);background:transparent;font-weight:700}.blank-linked-highlight{animation:blankLinkedPulse .7s ease-in-out 2}.blank-analysis-card{cursor:pointer}.check-btn:not(.active){background:var(--accent-terracotta, #c25e40);color: var(--ink-inverse);font-weight:700;box-shadow:0 3px 8px var(--accent-terracotta-border);border-color:var(--accent-terracotta, #c25e40)}@keyframes blankLinkedPulse{50%{box-shadow:0 0 0 4px var(--accent-terracotta-border);background:var(--accent-terracotta-bg)}}@media(prefers-reduced-motion:reduce){.cloze-content,.word-bank-card{transition:none!important}.blank-linked-highlight{animation:none;outline:2px solid var(--accent-terracotta, #c25e40)}}
/* 深度解析区域 */
.analysis-container-card {
  background: var(--surface-card);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 16px;
  margin-top: 14px;
}

.analysis-main-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-whisper);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.badge-exp {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-primary);
}

.analysis-tip {
  font-size: 11px;
  color: var(--ink-muted);
}

.retry-btn {
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
}

.analysis-loading-state,
.analysis-error-state {
  padding: 24px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.analysis-error-state {
  color: var(--accent-terracotta, #c25e40);
  cursor: pointer;
}

.blanks-analysis-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.blank-analysis-card {
  padding: 12px 14px;
  border-radius: 6px;
  border: 1px solid var(--border-whisper);
  background: var(--surface-subtle);
  transition: all 0.15s ease;
}

.blank-analysis-card.selected {
  border-color: var(--accent-terracotta, #c25e40);
  background: var(--surface-card);
}

.blank-item-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.item-id-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.item-id-pill .num {
  font-weight: 700;
  color: var(--ink-primary);
}

.item-id-pill .correct-val {
  color: var(--accent-olive);
}

.pos-badge {
  font-size: 10px;
  font-weight: 600;
  background: rgba(0, 0, 0, 0.06);
  padding: 1px 4px;
  border-radius: 3px;
  color: var(--ink-secondary);
}

.user-status-tag {
  font-size: 11px;
}

.tag-ok {
  color: var(--accent-olive);
  font-weight: 600;
}

.tag-err {
  color: var(--accent-terracotta, #c25e40);
  font-weight: 600;
}

.tag-missing {
  color: var(--ink-muted);
}

.analysis-body {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--ink-secondary);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.clue-row {
  display: flex;
  gap: 4px;
}

.clue-label {
  font-weight: 700;
  color: var(--ink-primary);
  flex-shrink: 0;
}

.clue-content {
  margin: 0;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
