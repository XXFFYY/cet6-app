import {
  getTranslationCache,
  saveTranslationCache,
  getBatchTranslationCache,
  saveBatchTranslationCache
} from './storage'
import { getAIProvider } from './aiRuntime'
import { providerSupports, type AIProvider } from '../ai-contract'
import { singleSentenceRequest } from './cpaProvider'

export { singleSentenceRequest } from './cpaProvider'

export interface TranslationItem {
  key: string
  text: string
  staticZh?: string
}

export interface TranslationCacheDeps {
  get(id: string, text?: string): Promise<string | null>
  getBatch(items: { id: string; text?: string }[]): Promise<Record<string, string>>
  save(id: string, text: string, zh: string): Promise<void>
  saveBatch(items: { sentence_id: string; text_en: string; translation_zh: string }[]): Promise<void>
}

export interface TranslationServiceDeps {
  cache: TranslationCacheDeps
  getProvider: () => AIProvider
}

export interface TranslationService {
  getSyncTranslation(id: string, text?: string): string | null
  setMemoryTranslation(id: string, text: string, translation: string): void
  preloadTranslations(items: { id: string; text?: string }[]): Promise<void>
  translateSingleSentence(sentenceId: string, text: string, options?: { staticZh?: string }): Promise<string>
  translateTextItems(items: TranslationItem[], contextHint?: string): Promise<Record<string, string>>
}

export function createTranslationService(deps: TranslationServiceDeps): TranslationService {
  const memoryTranslationCache = new Map<string, string>()
  const memorySourceMap = new Map<string, string>()
  const pendingSentences = new Map<string, Promise<string>>()

  function getSyncTranslation(id: string, text?: string): string | null {
    if (!id) return null
    const cached = memoryTranslationCache.get(id)
    if (!cached) return null
    if (text?.trim()) {
      const src = memorySourceMap.get(id)
      if (src && src.trim() !== text.trim()) return null
    }
    return cached
  }

  function setMemoryTranslation(id: string, text: string, translation: string): void {
    if (!id || !translation?.trim()) return
    memoryTranslationCache.set(id, translation.trim())
    if (text?.trim()) {
      memorySourceMap.set(id, text.trim())
    }
  }

  async function preloadTranslations(items: { id: string; text?: string }[]): Promise<void> {
    if (!items?.length) return
    const missingInMem = items.filter(item => !getSyncTranslation(item.id, item.text))
    if (!missingInMem.length) return

    try {
      const dbHits = await deps.cache.getBatch(missingInMem)
      for (const [k, v] of Object.entries(dbHits)) {
        if (v?.trim()) {
          const item = items.find(i => i.id === k)
          setMemoryTranslation(k, item?.text || '', v.trim())
        }
      }
    } catch (err) {
      console.warn('preloadTranslations failed:', err)
    }
  }

  function translateSingleSentence(
    sentenceId: string,
    text: string,
    options?: { staticZh?: string }
  ): Promise<string> {
    if (!sentenceId || !text?.trim()) return Promise.resolve('')

    const sourceText = text.trim()

    // 1. 静态预置译文命中截断（不读内存/IDB、不调 Provider、不写缓存）
    if (options?.staticZh?.trim()) {
      return Promise.resolve(options.staticZh.trim())
    }

    // 2a. 内存同步直出
    const syncHit = getSyncTranslation(sentenceId, sourceText)
    if (syncHit) return Promise.resolve(syncHit)

    // 2b. 进行中请求去重（同 ID 与原文共享）
    const requestKey = JSON.stringify([sentenceId, sourceText])
    const pending = pendingSentences.get(requestKey)
    if (pending) return pending

    const request = (async () => {
      // 2c. IDB 缓存查询
      try {
        const cached = await deps.cache.get(sentenceId, sourceText)
        if (cached?.trim()) {
          const hit = cached.trim()
          setMemoryTranslation(sentenceId, sourceText, hit)
          return hit
        }
      } catch (error) {
        console.warn('getTranslationCache failed:', error)
      }

      // 3. Provider 调用
      const provider = deps.getProvider()
      if (!providerSupports(provider, 'translate.sentence')) {
        return ''
      }

      const content = await provider.invoke('translate.sentence', {
        id: sentenceId,
        text: sourceText
      })

      const trimmedContent = content ? content.trim() : ''
      if (!trimmedContent) {
        return ''
      }

      setMemoryTranslation(sentenceId, sourceText, trimmedContent)
      try {
        const p = deps.cache.save(sentenceId, sourceText, trimmedContent)
        if (p && typeof p.catch === 'function') {
          p.catch(error => {
            console.warn('Save translation to storage failed:', error)
          })
        }
      } catch (error) {
        console.warn('Save translation to storage failed:', error)
      }

      return trimmedContent
    })().finally(() => {
      pendingSentences.delete(requestKey)
    })

    pendingSentences.set(requestKey, request)
    return request
  }

  async function translateTextItems(
    items: TranslationItem[],
    contextHint: string = '英语六级阅读与试题'
  ): Promise<Record<string, string>> {
    if (!items?.length) return {}
    const result: Record<string, string> = {}

    // 1. 静态预置译文
    for (const item of items) {
      if (item.staticZh?.trim()) {
        result[item.key] = item.staticZh.trim()
      }
    }

    // 2a. 内存同步检索
    for (const item of items) {
      if (result[item.key]) continue
      const memHit = getSyncTranslation(item.key, item.text)
      if (memHit) {
        result[item.key] = memHit
      }
    }

    // 排除已命中以及原文为空白串的条目
    const needStorage = items.filter(item => !result[item.key] && item.text?.trim())

    // 2b. IDB 批量查询
    if (needStorage.length > 0) {
      try {
        const dbHits = await deps.cache.getBatch(
          needStorage.map(item => ({ id: item.key, text: item.text }))
        )
        for (const [k, v] of Object.entries(dbHits)) {
          if (v?.trim()) {
            const hit = v.trim()
            result[k] = hit
            const item = needStorage.find(i => i.key === k)
            setMemoryTranslation(k, item?.text || '', hit)
          }
        }
      } catch (error) {
        console.warn('Failed to load batch translations from storage:', error)
      }
    }

    // 3. Provider 补充真正缺失项
    const missing = needStorage.filter(item => !result[item.key])
    if (!missing.length) return result

    const provider = deps.getProvider()
    if (!providerSupports(provider, 'translate.sentences')) {
      return result
    }

    try {
      const translations = await provider.invoke('translate.sentences', {
        items: missing.map(item => ({ id: item.key, text: item.text })),
        contextHint
      })

      const toSave: { sentence_id: string; text_en: string; translation_zh: string }[] = []
      if (translations) {
        for (const item of missing) {
          const trans = translations[item.key]
          if (trans?.trim()) {
            const trimmed = trans.trim()
            result[item.key] = trimmed
            setMemoryTranslation(item.key, item.text, trimmed)
            toSave.push({
              sentence_id: item.key,
              text_en: item.text,
              translation_zh: trimmed
            })
          }
        }
      }

      if (toSave.length > 0) {
        try {
          const p = deps.cache.saveBatch(toSave)
          if (p && typeof p.catch === 'function') {
            p.catch(error => {
              console.warn('Failed to save translations batch to storage:', error)
            })
          }
        } catch (error) {
          console.warn('Failed to save translations batch to storage:', error)
        }
      }
    } catch (error) {
      console.error('translateTextItems failed:', error)
    }

    return result
  }

  return {
    getSyncTranslation,
    setMemoryTranslation,
    preloadTranslations,
    translateSingleSentence,
    translateTextItems
  }
}

const defaultService = createTranslationService({
  cache: {
    get: getTranslationCache,
    getBatch: getBatchTranslationCache,
    save: saveTranslationCache,
    saveBatch: saveBatchTranslationCache
  },
  getProvider: getAIProvider
})

export const {
  getSyncTranslation,
  setMemoryTranslation,
  preloadTranslations,
  translateSingleSentence,
  translateTextItems
} = defaultService
