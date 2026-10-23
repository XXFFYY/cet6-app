import { ref, watch, type ComputedRef } from 'vue'
import type { ListeningQuestion, ListeningTranscriptSentence } from '../types/paper'
import { usePaperStore } from '../stores/paperStore'
import {
  buildStaticTranscriptMap,
  buildStaticQuizMap,
  listMissingTranscriptItems,
  listMissingQuizItems
} from '../services/listeningStaticTranslations'
import {
  getSyncTranslation,
  setMemoryTranslation,
  translateTextItems
} from '../services/aiTranslate'
import { canUseCapability } from '../services/aiRuntime'

interface SentenceTranslationOptions {
  transcript: ComputedRef<ListeningTranscriptSentence[]>
  unitQuestions: ComputedRef<ListeningQuestion[]>
  questionStems: ComputedRef<Map<number, string | null>>
  preserveTranscriptViewport: (change: () => void) => Promise<void>
}

export function useSentenceTranslation(opts: SentenceTranslationOptions) {
const store = usePaperStore()
const { transcript, unitQuestions, questionStems, preserveTranscriptViewport } = opts

const showTranscriptTranslation = ref(false)
const sentenceTranslations = ref<Record<string, string>>({})
const transcriptTranslationPending = ref<Record<string, boolean>>({})
const transcriptTranslationLoads = new Set<string>()

const quizTranslations = ref<Record<string, string>>({})
const quizTranslationPending = ref<Record<string, boolean>>({})
const quizTranslationLoads = new Set<string>()
function quizTranslationKey(number: number, part: string) {
  return `listening:${store.currentListeningPaper?.paper_id}:${store.currentListeningUnit?.unit_id}:q${number}:${part}`
}

function syncStaticQuizTranslations() {
  if (!store.currentListeningUnit) return
  const paperId = store.currentListeningPaper?.paper_id
  const unitId = store.currentListeningUnit?.unit_id
  const staticMap = buildStaticQuizMap(paperId, unitId, unitQuestions.value)
  Object.assign(quizTranslations.value, staticMap)
  const staticZh = new Map<string, string | undefined>(unitQuestions.value.flatMap(q => [
    [quizTranslationKey(q.number, 'stem'), q.stem_zh] as const,
    ...Object.entries(q.options_zh || {}).map(([label, zh]) => [quizTranslationKey(q.number, label), zh] as const)
  ]))
  for (const q of unitQuestions.value) {
    const stemKey = quizTranslationKey(q.number, 'stem')
    const stemText = questionStems.value.get(q.number) || ''
    const stemZh = staticMap[stemKey] || staticZh.get(stemKey) || (stemText ? getSyncTranslation(stemKey, stemText) : null)
    if (stemZh) {
      quizTranslations.value[stemKey] = stemZh
      if (stemText) setMemoryTranslation(stemKey, stemText, stemZh)
    }
    for (const [label, text] of Object.entries(q.options)) {
      if (!text.trim()) continue
      const optKey = quizTranslationKey(q.number, label)
      const optZh = staticMap[optKey] || staticZh.get(optKey) || getSyncTranslation(optKey, text)
      if (optZh) {
        quizTranslations.value[optKey] = optZh
        setMemoryTranslation(optKey, text, optZh)
      }
    }
  }
}

async function loadQuizTranslations() {
  syncStaticQuizTranslations()
  if (!store.showTranslation || !store.currentListeningUnit) return
  const paperId = store.currentListeningPaper?.paper_id
  const unitId = store.currentListeningUnit?.unit_id
  const stemStringMap = new Map<number, string>()
  for (const [num, stem] of questionStems.value.entries()) {
    if (stem) stemStringMap.set(num, stem)
  }
  const items = listMissingQuizItems(paperId, unitId, unitQuestions.value, stemStringMap)
  // Fill memory hits in the same render cycle as the translation toggle.
  const staticZh = new Map<string, string | undefined>(unitQuestions.value.flatMap(q => [
    [quizTranslationKey(q.number, 'stem'), q.stem_zh] as const,
    ...Object.entries(q.options_zh || {}).map(([label, zh]) => [quizTranslationKey(q.number, label), zh] as const)
  ]))
  const missing = items.filter(item => {
    const hit = staticZh.get(item.key) || getSyncTranslation(item.key, item.text) || quizTranslations.value[item.key]
    if (hit) quizTranslations.value[item.key] = hit
    return !quizTranslations.value[item.key]
  })
  const requestKey = JSON.stringify(missing)
  if (!missing.length || quizTranslationLoads.has(requestKey)) return
  if (!canUseCapability('translate.sentences')) return
  quizTranslationLoads.add(requestKey)
  for (const item of missing) quizTranslationPending.value[item.key] = true
  try {
    for (let i = 0; i < missing.length; i += 20) {
      const batch = missing.slice(i, i + 20)
      const result = await translateTextItems(batch, '英语六级听力题干与 A/B/C/D 选项')
      Object.assign(quizTranslations.value, result)
      for (const item of batch) quizTranslationPending.value[item.key] = false
    }
  } finally {
    for (const item of missing) quizTranslationPending.value[item.key] = false
    quizTranslationLoads.delete(requestKey)
  }
}
watch([() => store.showTranslation, unitQuestions, questionStems], () => { void loadQuizTranslations() }, {immediate:true})
watch([unitQuestions, questionStems], () => { syncStaticQuizTranslations() }, { immediate: true })

function getSentenceKey(id: number) {
  return `${store.currentListeningUnit?.unit_id || 'listening'}_s${id}`
}

function syncStaticTranscriptTranslations() {
  const sentences = transcript.value
  const unitId = store.currentListeningUnit?.unit_id
  if (!sentences.length) return
  const staticMap = buildStaticTranscriptMap(unitId, sentences)
  Object.assign(sentenceTranslations.value, staticMap)
  const cachedTranslations: Record<string, string> = {}
  for (const s of sentences) {
    const key = getSentenceKey(s.sentence_id)
    const cached = staticMap[key] || s.translation_zh || getSyncTranslation(key, s.text)
    if (cached) {
      cachedTranslations[key] = cached
      setMemoryTranslation(key, s.text, cached)
    }
  }
  Object.assign(sentenceTranslations.value, cachedTranslations)
}

async function loadTranscriptTranslations() {
  syncStaticTranscriptTranslations()
  const sentences = transcript.value
  const unitId = store.currentListeningUnit?.unit_id
  if (!sentences.length || !unitId || transcriptTranslationLoads.has(unitId)) return

  const items = listMissingTranscriptItems(unitId, sentences)
  const missing: { key: string; text: string }[] = []
  const cachedTranslations: Record<string, string> = {}
  for (const s of sentences) {
    const key = getSentenceKey(s.sentence_id)
    const cached = s.translation_zh || getSyncTranslation(key, s.text)
    if (cached) {
      cachedTranslations[key] = cached
      setMemoryTranslation(key, s.text, cached)
    }
  }
  for (const item of items) {
    const cached = cachedTranslations[item.key] || getSyncTranslation(item.key, item.text)
    if (cached) {
      cachedTranslations[item.key] = cached
      setMemoryTranslation(item.key, item.text, cached)
    } else {
      missing.push(item)
    }
  }

  // Pre-fill synchronous translations right away so there is zero latency
  Object.assign(sentenceTranslations.value, cachedTranslations)

  if (!missing.length) return
  if (!canUseCapability('translate.sentences')) return

  transcriptTranslationLoads.add(unitId)
  for (const item of missing) transcriptTranslationPending.value[item.key] = true
  try {
    const BATCH_SIZE = 15
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      const batch = missing.slice(i, i + BATCH_SIZE)
      const batchResult = await translateTextItems(batch, '英语六级听力原文与录音稿')
      await preserveTranscriptViewport(() => {
        for (const [k, v] of Object.entries(batchResult)) {
          if (v) sentenceTranslations.value[k] = v
        }
      })
      for (const item of batch) transcriptTranslationPending.value[item.key] = false
    }
  } catch (err) {
    console.warn('Transcript batch translation failed:', err)
  } finally {
    for (const item of missing) transcriptTranslationPending.value[item.key] = false
    transcriptTranslationLoads.delete(unitId)
  }
}

async function toggleTranscriptTranslation() {
  syncStaticTranscriptTranslations()
  await preserveTranscriptViewport(() => { showTranscriptTranslation.value = !showTranscriptTranslation.value })
  if (showTranscriptTranslation.value) {
    void loadTranscriptTranslations()
  }
}

watch(transcript, () => {
  syncStaticTranscriptTranslations()
  if (showTranscriptTranslation.value) {
    void loadTranscriptTranslations()
  }
}, { immediate: true })

watch(() => store.currentListeningUnit?.unit_id, () => {
  syncStaticQuizTranslations()
  syncStaticTranscriptTranslations()
  if (store.showTranslation) {
    void loadQuizTranslations()
  }
  if (showTranscriptTranslation.value) {
    void loadTranscriptTranslations()
  }
})

function handleListeningTextSelection(sentenceText?: string) {
  setTimeout(() => {
    const selection = window.getSelection()?.toString().trim()
    if (selection && selection.length > 1 && /^[a-zA-Z\s\-']+$/.test(selection)) {
      store.openGlobalLookup(selection, sentenceText || selection)
    }
  }, 100)
}

return {
  showTranscriptTranslation, sentenceTranslations, transcriptTranslationPending, quizTranslations, quizTranslationPending,
  quizTranslationKey, getSentenceKey, toggleTranscriptTranslation, handleListeningTextSelection
}
}
