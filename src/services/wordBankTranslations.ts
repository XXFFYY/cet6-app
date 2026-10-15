import { getLocalWordTranslation } from './dictionary'
import { getBatchTranslationCache, saveBatchTranslationCache } from './storage'
import { requestCPA, type CPARequestOptions } from './cpa'

const memory = new Map<string, string>()
const pendingWords = new Map<string, Promise<string | null>>()
export const wordMeaningKey = (word: string) => word.trim().toLowerCase()
const cacheKey = (word: string) => `word-bank-meaning-v1:${word}`

function validMeaning(value: unknown): value is string {
  return typeof value === 'string' && /[\u3400-\u9fff]/.test(value)
    && /(?:^|\s|\[)(?:n|v|vt|vi|adj|adv|pron|prep|conj|det|num|aux|int|art)\./i.test(value)
}

export function getLocalWordMeanings(words: string[]): Record<string, string> {
  const meanings: Record<string, string> = {}
  for (const raw of words) {
    const word = wordMeaningKey(raw)
    const local = getLocalWordTranslation(word)
    if (local) meanings[word] = local.replace(/\s+/g, ' ').trim()
  }
  return meanings
}

// requestCPA creates the common payload, including the fixed model and disabled thinking.
export function wordBankMeaningRequest(words: string[]): CPARequestOptions {
  return {
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: '你是大学英语六级词汇老师。不得输出思考过程。为备选词池中的每个英文词提供准确的当前词形词性与常用中文释义，列出1至3个简明核心义项，不要例句、英文重复或填空答案。副词标为adv.，不要把其词根形容词的adj.当作该词的词性；保留分词和复数的词形含义。每项释义必须带英文词性缩写，如“vt. 抛弃；放弃”或“n. 缓冲物；v. 缓冲”。只输出JSON，格式为{"meanings":{"英文词":"词性. 中文释义"}}，键必须与所给英文词完全一致，必须覆盖全部所给词。' },
      { role: 'user', content: JSON.stringify(words) }
    ]
  }
}

async function queryMissingWords(words: string[]): Promise<Record<string, string>> {
  const meanings: Record<string, string> = {}
  try {
    const raw = await requestCPA(wordBankMeaningRequest(words))
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
    for (const word of words) {
      const meaning: unknown = parsed?.meanings?.[word]
      if (validMeaning(meaning)) {
        meanings[word] = meaning.replace(/\s+/g, ' ').trim()
        memory.set(word, meanings[word]!)
      }
    }
    if (Object.keys(meanings).length) {
      try {
        await saveBatchTranslationCache(Object.entries(meanings).map(([word, translation]) => ({
          sentence_id: cacheKey(word), text_en: word, translation_zh: translation
        })))
      } catch (error) {
        console.warn('Word bank meaning cache write failed:', error)
      }
    }
  } catch (error) {
    console.error('Word bank meaning query failed:', error)
  }
  return meanings
}

/** Local dictionary → word cache → one batch for remaining words. */
export async function getWordBankMeanings(rawWords: string[]) {
  const words = [...new Set(rawWords.map(wordMeaningKey).filter(Boolean))]
  const meanings = getLocalWordMeanings(words)
  for (const word of words) {
    if (!meanings[word] && memory.has(word)) meanings[word] = memory.get(word)!
  }
  const uncached = words.filter(word => !meanings[word])
  if (uncached.length) {
    try {
      const cached = await getBatchTranslationCache(uncached.map(word => ({ id: cacheKey(word), text: word })))
      for (const word of uncached) {
        const meaning = cached[cacheKey(word)]
        if (validMeaning(meaning)) {
          meanings[word] = meaning
          memory.set(word, meaning)
        }
      }
    } catch (error) {
      console.warn('Word bank meaning cache read failed:', error)
    }
  }
  const missing = words.filter(word => !meanings[word])
  // Concurrent views share requests even when their word banks overlap.
  const fresh = missing.filter(word => !pendingWords.has(word) && !memory.has(word))
  if (fresh.length) {
    const batch = queryMissingWords(fresh)
    for (const word of fresh) {
      const pending = batch.then(result => result[word] || null).finally(() => pendingWords.delete(word))
      pendingWords.set(word, pending)
    }
  }
  await Promise.all(missing.map(async word => {
    const meaning = memory.get(word) || await pendingWords.get(word)
    if (meaning) meanings[word] = meaning
  }))
  return { meanings, missing: words.filter(word => !meanings[word]) }
}
