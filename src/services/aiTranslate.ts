import { getTranslationCache, saveTranslationCache, getBatchTranslationCache, saveBatchTranslationCache } from './storage'
import { requestCPA, type CPARequestOptions } from './cpa'

// 全局内存同步缓存：保证已查过/翻译过的句子 0ms 纯同步瞬间响应，避免频繁异步查库造成闪烁与等待
const memoryTranslationCache = new Map<string, string>()
const memorySourceMap = new Map<string, string>()

// 抽屉与阅读页可能同时请求同一句，按 ID 与原文共用进行中的请求。
const pendingSentences = new Map<string, Promise<string>>()

export function singleSentenceRequest(text: string): CPARequestOptions {
  return {
    messages: [
      {
        role: 'system',
        content: '你是一位精通大学英语六级(CET-6)的翻译专家。不得输出思考过程或思考标签。请将用户给出的英文单句翻译成准确、自然、通顺的中文。只输出翻译后的中文句子，严禁输出任何发音、拼音、解释或多余符号。'
      },
      { role: 'user', content: text.trim() }
    ]
  }
}

/** 同步从内存中获取译文（0ms，无需 await） */
export function getSyncTranslation(id: string, text?: string): string | null {
  if (!id) return null
  const cached = memoryTranslationCache.get(id)
  if (!cached) return null
  if (text?.trim()) {
    const src = memorySourceMap.get(id)
    if (src && src.trim() !== text.trim()) return null
  }
  return cached
}

/** 写入内存缓存 */
export function setMemoryTranslation(id: string, text: string, translation: string) {
  if (!id || !translation?.trim()) return
  memoryTranslationCache.set(id, translation.trim())
  if (text?.trim()) {
    memorySourceMap.set(id, text.trim())
  }
}

/** 后台静默预热：将一组 ID 的 IndexedDB 缓存批量预读至内存 */
export async function preloadTranslations(items: { id: string; text?: string }[]): Promise<void> {
  if (!items?.length) return
  const missingInMem = items.filter(item => !getSyncTranslation(item.id, item.text))
  if (!missingInMem.length) return

  try {
    const dbHits = await getBatchTranslationCache(missingInMem)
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

/** 翻译单句英文，缓存与进行中的请求均校验原文。优先内存同步命中，次查 IndexedDB，最后走 AI。 */
export function translateSingleSentence(sentenceId: string, text: string): Promise<string> {
  if (!sentenceId || !text?.trim()) return Promise.resolve('')
  const sourceText = text.trim()

  // 1. 同步内存直出（0ms）
  const syncHit = getSyncTranslation(sentenceId, sourceText)
  if (syncHit) return Promise.resolve(syncHit)

  const requestKey = JSON.stringify([sentenceId, sourceText])
  const pending = pendingSentences.get(requestKey)
  if (pending) return pending

  const request = (async () => {
    try {
      const cached = await getTranslationCache(sentenceId, sourceText)
      if (cached?.trim()) {
        const hit = cached.trim()
        setMemoryTranslation(sentenceId, sourceText, hit)
        return hit
      }
    } catch (error) {
      console.warn('getTranslationCache failed:', error)
    }

    const content = await requestCPA(singleSentenceRequest(sourceText))
    if (content?.trim()) {
      setMemoryTranslation(sentenceId, sourceText, content.trim())
    }
    saveTranslationCache(sentenceId, sourceText, content).catch(error => {
      console.warn('Save translation to IndexedDB failed:', error)
    })
    return content
  })().finally(() => pendingSentences.delete(requestKey))

  pendingSentences.set(requestKey, request)
  return request
}

/** 翻译一组英文字符串（带上下文），返回 key -> translation_zh。 */
export async function translateTextItems(
  items: { key: string; text: string }[],
  contextHint: string = '英语六级阅读与试题'
): Promise<Record<string, string>> {
  if (!items?.length) return {}
  const result: Record<string, string> = {}

  // 1. 优先从内存同步检索
  const needStorage: { key: string; text: string }[] = []
  for (const item of items) {
    const memHit = getSyncTranslation(item.key, item.text)
    if (memHit) {
      result[item.key] = memHit
    } else {
      needStorage.push(item)
    }
  }

  // 2. 内存未命中的查 IndexedDB 存储并补入内存
  if (needStorage.length > 0) {
    try {
      const dbHits = await getBatchTranslationCache(needStorage.map(item => ({ id: item.key, text: item.text })))
      for (const [k, v] of Object.entries(dbHits)) {
        if (v?.trim()) {
          result[k] = v.trim()
          const item = needStorage.find(i => i.key === k)
          setMemoryTranslation(k, item?.text || '', v.trim())
        }
      }
    } catch (error) {
      console.warn('Failed to load batch translations from storage:', error)
    }
  }

  const missing = items.filter(item => !result[item.key] && item.text?.trim())
  if (!missing.length) return result

  try {
    const content = await requestCPA({
      messages: [
        {
          role: 'system',
          content: `你是一位精通大学英语六级(CET-6)试题与阅读的专业翻译专家。不得输出思考过程或思考标签。直接输出最终译文结果。\n当前翻译内容所属场景：${contextHint}。\n用户会提供一组需要翻译的英文句子、题干或选项，每条前带有编号标签如 [ITEM_1]、[ITEM_2]...\n请在试题与语境下，准确、通顺、自然地将其翻译成中文。\n\n【输出格式要求】：\n严格按行输出，每行格式为：\n[ITEM_序号] 对应的中文译文\n\n注意：\n1. 保持一一对应，严禁合并或遗漏。\n2. 严禁输出任何发音、拼音、语法分析、多余的开场白或解释。只输出对应编号与译文。`
        },
        { role: 'user', content: missing.map((item, index) => `[ITEM_${index + 1}] ${item.text}`).join('\n') }
      ]
    })

    const toSave: { sentence_id: string; text_en: string; translation_zh: string }[] = []
    for (const line of content.split('\n')) {
      const match = line.trim().match(/^\[ITEM_(\d+)\]\s*(.+)$/)
      if (!match) continue
      const item = missing[Number(match[1]) - 1]
      const translation = match[2].trim()
      if (item && translation) {
        result[item.key] = translation
        setMemoryTranslation(item.key, item.text, translation)
        toSave.push({ sentence_id: item.key, text_en: item.text, translation_zh: translation })
      }
    }
    if (toSave.length) {
      saveBatchTranslationCache(toSave).catch(error => {
        console.warn('Failed to save translations batch to storage:', error)
      })
    }
    const untranslated = missing.filter(item => !result[item.key])
    if (untranslated.length) {
      console.warn('[CPA] 批量翻译缺少条目', untranslated.map(item => item.key))
    }
  } catch (error) {
    console.error('translateTextItems failed:', error)
  }
  return result
}
