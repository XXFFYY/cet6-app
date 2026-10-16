import dictionary from '../assets/cet6_dict_compact.json'
import { parseDictionaryDefinitions } from './definitions'
import { identityStorageKey, getDB, normalizeVocabularyKey } from './storage'
import type { ShanbayBook, ShanbayWord, ShanbayExample } from '../types/shanbay'

export interface BookMeta {
  id: string
  title: string
  description: string
  wordCount: number
  builtin: boolean
  dataFile?: string
}
export interface BookProgress { learned: number; mastered: number }
export const BUILTIN_BOOKS: readonly BookMeta[] = [
  { id: 'dxyqi', title: '六级真题核心词（扇贝精选）', description: '真题高频核心词，含原版例句与发音。', wordCount: 1854, builtin: true, dataFile: '/data/shanbay_cet6_core_1854.json' },
  { id: 'cet6_lianlian', title: '《恋练有词》六级词汇', description: '按原词表顺序编排，配有中文释义和英美发音。', wordCount: 6731, builtin: true, dataFile: '/data/book_cet6_lianlian_6731.json' },
  { id: 'cet6_xdf_luanxu', title: '新东方《六级词汇乱序版》', description: '乱序词汇，配有中文释义和英美发音。', wordCount: 4264, builtin: true, dataFile: '/data/book_cet6_xdf_luanxu_4264.json' },
  { id: 'cet6_shanguo', title: '巨微英语《六级词汇闪过》', description: '六级词汇速记词表，配有中文释义和英美发音。', wordCount: 5422, builtin: true, dataFile: '/data/book_cet6_shanguo_5422.json' }
]
const ACTIVE_KEY = 'cet6-active-book-id', CUSTOM_PREFIX = 'custom-book:', META_PREFIX = 'custom-book-meta:'
const builtinLoads = new Map<string, Promise<ShanbayBook>>()
const knownWords = new Map<string, ShanbayWord>()
const customId = (id: string) => /^custom_[a-zA-Z0-9_-]+$/.test(id)
const validId = (id: string) => BUILTIN_BOOKS.some(book => book.id === id) || customId(id)
export function getActiveBookId(): string {
  try { const id = localStorage.getItem(identityStorageKey(ACTIVE_KEY)); if (id && validId(id)) return id } catch {}
  return 'dxyqi'
}
export function setActiveBookId(id: string) {
  if (!validId(id)) throw new Error('找不到这本词书。')
  localStorage.setItem(identityStorageKey(ACTIVE_KEY), id)
}
export function getBuiltinBookMeta(id: string) { return BUILTIN_BOOKS.find(book => book.id === id) }
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const urls = (value: unknown): string[] => Array.isArray(value) ? value.filter((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)) : []
const voiceUrl = (word: string, type: number) => `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${type}`
const senseFromText = (definition: string): ShanbayWord['senses'] => parseDictionaryDefinitions(definition).map(item => ({ pos: item.pos || '', definition_cn: item.meaning, definition_en: '', ext_example_ids: [] }))

/** Validate the entire book before it can become the active study source. */
export function validateVocabularyBook(value: unknown, id: string, expectedCount?: number): ShanbayBook {
  const book = value as ShanbayBook | null
  if (!book || book.book_id !== id || !text(book.book_name) || !Array.isArray(book.words) || !book.words.length
    || book.total_count !== book.words.length || (expectedCount !== undefined && book.words.length !== expectedCount)
    || new Set(book.words.map(word => word?.vocabulary_id)).size !== book.words.length
    || book.words.some(word => !word || !text(word.word) || !text(word.vocabulary_id) || !['unlearned', 'learning', 'simple'].includes(word.category)
      || typeof word.ipa_us !== 'string' || typeof word.ipa_uk !== 'string' || !Array.isArray(word.senses) || !word.senses.length
      || word.senses.some(sense => !sense || typeof sense.pos !== 'string' || typeof sense.definition_cn !== 'string' || typeof sense.definition_en !== 'string' || !Array.isArray(sense.ext_example_ids))
      || !Array.isArray(word.audio_us_urls) || !Array.isArray(word.audio_uk_urls) || !Array.isArray(word.examples)
      || word.examples.some(example => !example || typeof example.content_en !== 'string' || typeof example.content_cn !== 'string' || !['exam', 'general'].includes(example.type)))
    || !book.examples_stats || !Object.values(book.examples_stats).every(number => Number.isFinite(number) && number >= 0)) throw new Error('词书数据不完整，请重试。')
  return book
}

export async function loadVocabularyBook(bookId: string): Promise<ShanbayBook> {
  const meta = getBuiltinBookMeta(bookId)
  if (meta) {
    let pending = builtinLoads.get(bookId)
    if (!pending) {
      pending = (async () => {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30_000)
        try {
          const response = await fetch(meta.dataFile!, { signal: controller.signal, cache: 'no-cache' })
          if (!response.ok) throw new Error('词书暂时无法读取，请重试。')
          const book = validateVocabularyBook(await response.json(), bookId, meta.wordCount)
          for (const word of book.words) if (!knownWords.has(normalizeVocabularyKey(word.word))) knownWords.set(normalizeVocabularyKey(word.word), word)
          return book
        } catch (error) {
          if (controller.signal.aborted) throw new Error('词书加载超时，请重试。已有学习进度会保留。')
          if (error instanceof Error && error.message.startsWith('词书')) throw error
          throw new Error('词书暂时无法读取，请重试。已有学习进度会保留。')
        } finally { clearTimeout(timer) }
      })().catch(error => { builtinLoads.delete(bookId); throw error })
      builtinLoads.set(bookId, pending)
    }
    return pending
  }
  if (!customId(bookId)) throw new Error('找不到这本词书。')
  const book = await (await getDB()).get('settings', CUSTOM_PREFIX + bookId)
  if (!book) throw new Error('自定义词书已删除，请选择其他词书。')
  return validateVocabularyBook(book, bookId)
}

/** RFC-style CSV/TSV records, including quoted commas, newlines and doubled quotes. */
function delimitedRows(content: string, delimiter: string): string[][] {
  const rows: string[][] = [], row: string[] = []
  let field = '', quoted = false, closed = false
  const cell = () => { row.push(field.trim()); field = ''; closed = false }
  const record = () => { cell(); if (row.some(value => value)) rows.push([...row]); row.length = 0 }
  for (let index = 0; index < content.length; index++) {
    const char = content[index]!
    if (quoted) {
      if (char === '"' && content[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') { quoted = false; closed = true }
      else field += char
    } else if (char === delimiter) cell()
    else if (char === '\n' || char === '\r') { record(); if (char === '\r' && content[index + 1] === '\n') index++ }
    else if (char === '"' && !field.trim() && !closed) { quoted = true; field = '' }
    else if (closed && char.trim()) throw new Error('CSV 引号后的内容无效，请检查分隔符。')
    else field += char
  }
  if (quoted) throw new Error('CSV 引号没有闭合，请检查文件。')
  if (field || row.length) record()
  return rows
}

function inputRows(content: string): Record<string, unknown>[] {
  if (/^[\[{]/.test(content)) {
    let parsed: unknown
    try { parsed = JSON.parse(content) } catch { throw new Error('JSON 格式有误，请检查括号和引号。') }
    const values = Array.isArray(parsed) ? parsed : (parsed as { words?: unknown } | null)?.words
    if (!Array.isArray(values)) throw new Error('JSON 应为词条数组，或包含 words 数组的词书。')
    return values.map(item => typeof item === 'string' ? { word: item } : item as Record<string, unknown>)
  }
  const first = content.split(/\r?\n/).find(line => line.trim() && !line.trim().startsWith('#')) || ''
  if (first.includes('\t') || first.includes(',')) {
    const delimiter = first.includes('\t') ? '\t' : ','
    const rows = delimitedRows(content, delimiter).filter(row => !row[0]?.startsWith('#'))
    const headers = rows[0]?.map(value => value.toLowerCase()) || []
    const hasHeader = ['word', '单词', 'vocabulary'].includes(headers[0] || '')
    if (hasHeader) rows.shift()
    return rows.map(row => {
      if (!hasHeader) return { word: row[0], definition_cn: row.slice(1).join(delimiter) }
      const entry: Record<string, unknown> = Object.fromEntries(headers.map((header, index) => [header, row[index] || '']))
      return { ...entry, word: entry.word || entry['单词'] || entry.vocabulary,
        definition_cn: entry.definition_cn || entry.definition || entry.meaning || entry.translation || entry['释义'] || entry['中文释义'] }
    })
  }
  return content.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => {
    const split = /^(\S+)\s+(.+)$/.exec(line)
    return split ? { word: split[1], definition_cn: split[2] } : { word: line }
  })
}

export function parseCustomBookInput(name: string, content: string): ShanbayBook {
  const title = name.trim(), clean = content.replace(/^\uFEFF/, '').trim()
  if (!title || title.length > 100) throw new Error('请输入 1–100 字的词书名称。')
  if (!clean) throw new Error('请上传文件或粘贴词汇内容。')
  if (content.length > 5_000_000) throw new Error('词书内容请控制在 5 MB 以内。')
  const rows = inputRows(clean)
  if (!rows.length || rows.length > 20_000) throw new Error('每本自定义词书支持 1–20,000 个词条。')
  const unique = new Map<string, ShanbayWord>()
  rows.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error(`第 ${index + 1} 条词汇格式有误。`)
    const word = text(entry.word).replace(/\s+/g, ' ')
    if (!/^[a-zA-Z][a-zA-Z0-9'’.-]*(?: [a-zA-Z][a-zA-Z0-9'’.-]*)*$/.test(word) || word.length > 150) throw new Error(`第 ${index + 1} 条不是有效英文单词或短语。`)
    const key = normalizeVocabularyKey(word), known = knownWords.get(key)
    let senses: ShanbayWord['senses'] = []
    if (Array.isArray(entry.senses)) senses = entry.senses.map(sense => ({ pos: text(sense?.pos), definition_cn: text(sense?.definition_cn), definition_en: text(sense?.definition_en), ext_example_ids: [] })).filter(sense => sense.definition_cn || sense.definition_en)
    if (!senses.length) senses = senseFromText(text(entry.definition_cn || entry.meaning || entry.definition || entry.translation))
    if (entry.pos && senses.length === 1 && !senses[0]!.pos) senses[0]!.pos = text(entry.pos)
    if (!senses.length) senses = known?.senses.map(sense => ({ ...sense, ext_example_ids: [] })) || senseFromText((dictionary as Record<string, string>)[key] || '')
    if (!senses.length) senses = [{ pos: '', definition_cn: '暂无释义，可补充后重新导入', definition_en: '', ext_example_ids: [] }]
    const examples: ShanbayExample[] = Array.isArray(entry.examples) ? entry.examples.filter(example => example && text(example.content_en)).map(example => ({
      type: example.type === 'exam' ? 'exam' : 'general', content_en: text(example.content_en), content_cn: text(example.content_cn), source_name: text(example.source_name) || title,
      year: Number.isFinite(example.year) ? example.year : null, sense_frequency: Number.isFinite(example.sense_frequency) ? example.sense_frequency : null,
      audio_us: urls([example.audio_us])[0] || '', audio_uk: urls([example.audio_uk])[0] || ''
    })) : []
    const duplicate = unique.get(key)
    if (duplicate) {
      for (const sense of senses) if (!duplicate.senses.some(existing => existing.pos === sense.pos && existing.definition_cn === sense.definition_cn && existing.definition_en === sense.definition_en)) duplicate.senses.push(sense)
      return
    }
    unique.set(key, { word, vocabulary_id: `word_${String(unique.size + 1).padStart(5, '0')}`, category: 'unlearned', category_label: '未学',
      ipa_us: text(entry.ipa_us || entry.phonetic) || known?.ipa_us || '', ipa_uk: text(entry.ipa_uk || entry.phonetic) || known?.ipa_uk || '',
      audio_us_urls: urls(entry.audio_us_urls).length ? urls(entry.audio_us_urls) : [voiceUrl(word, 2)],
      audio_uk_urls: urls(entry.audio_uk_urls).length ? urls(entry.audio_uk_urls) : [voiceUrl(word, 1)], senses, examples })
  })
  const words = [...unique.values()], examples = words.flatMap(word => word.examples)
  const token = globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`
  return { book_id: `custom_${token}`, book_name: title, description: '我的自定义词汇，学习进度单独保存。', total_count: words.length, words,
    examples_stats: { total_exam_examples: examples.filter(example => example.type === 'exam').length, total_examples_with_audio: examples.filter(example => example.audio_us || example.audio_uk).length, words_with_examples: words.filter(word => word.examples.length).length } }
}

export async function saveCustomBook(book: ShanbayBook): Promise<BookMeta> {
  if (!customId(book.book_id)) throw new Error('自定义词书 ID 无效。')
  validateVocabularyBook(book, book.book_id)
  const meta: BookMeta = { id: book.book_id, title: book.book_name, description: book.description, wordCount: book.words.length, builtin: false }
  const db = await getDB(), tx = db.transaction('settings', 'readwrite')
  try {
    if (await tx.store.get(CUSTOM_PREFIX + book.book_id)) throw new Error('词书已存在，请使用新的名称导入。')
    await tx.store.put(structuredClone(book), CUSTOM_PREFIX + book.book_id)
    await tx.store.put(meta, META_PREFIX + book.book_id)
    await tx.done
    return meta
  } catch (error) { try { tx.abort() } catch {} await tx.done.catch(() => {}); throw error }
}
export async function importCustomBook(name: string, content: string) { return saveCustomBook(parseCustomBookInput(name, content)) }
export async function listCustomBooks(): Promise<BookMeta[]> {
  return (await getDB()).getAll('settings', IDBKeyRange.bound(META_PREFIX, META_PREFIX + '\uffff'))
}
export async function listVocabularyBooks(): Promise<BookMeta[]> { return [...BUILTIN_BOOKS, ...await listCustomBooks()] }
export async function deleteCustomBook(bookId: string) {
  if (!customId(bookId)) throw new Error('内置词书不能删除。')
  if (getActiveBookId() === bookId) throw new Error('请先更换词书，再删除当前词书。')
  const db = await getDB(), tx = db.transaction('settings', 'readwrite'), prefix = `shanbay:${bookId}:`
  try {
    const keys = await tx.store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))
    for (const key of keys) await tx.store.delete(key)
    await tx.store.delete(CUSTOM_PREFIX + bookId); await tx.store.delete(META_PREFIX + bookId)
    await tx.done
  } catch (error) { try { tx.abort() } catch {} await tx.done.catch(() => {}); throw error }
}
/** A read-only summary: opening the selector must not seed progress in other books. */
export async function getVocabularyBookProgress(books: readonly BookMeta[]): Promise<Record<string, BookProgress>> {
  const db = await getDB(), tx = db.transaction('settings', 'readonly')
  const pairs = await Promise.all(books.map(async book => {
    const prefix = `shanbay:${book.id}:progress:`
    const entries = await tx.store.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))
    const valid = entries.filter(entry => entry && typeof entry.vocabularyId === 'string' && entry.reviewCount > 0 && Number.isFinite(entry.lastStudiedAt) && Number.isFinite(entry.nextReviewAt) && ['learning', 'mastered'].includes(entry.status))
    return [book.id, { learned: valid.length, mastered: valid.filter(entry => entry.status === 'mastered' && entry.proficiency >= 4 && (entry.relearningStep === undefined || entry.relearningStep >= 5)).length }] as const
  }))
  await tx.done
  return Object.fromEntries(pairs)
}
