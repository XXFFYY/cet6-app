export interface DefinitionItem {
  pos?: string
  meaning: string
  isCurrent?: boolean
}

export type MeaningSelectionSource = 'context' | 'default'

export function definitionText(item: DefinitionItem): string {
  return [item.pos, item.meaning].filter(Boolean).join(' ')
}

export function currentDefinitionText(definitions: DefinitionItem[], fallback = ''): string {
  const item = definitions.find(item => item.isCurrent) || definitions[0]
  return item ? definitionText(item) : fallback
}

/** Semicolons separate senses; POS markers start a group and carry to its senses. */
export function parseDictionaryDefinitions(text: string): DefinitionItem[] {
  const markers = [...text.matchAll(/\b(?:adj|adv|pron|prep|conj|interj|aux|num|det|art|int|vt|vi|n|v)\./gi)]
  const definitions: DefinitionItem[] = []
  const add = (value: string, pos?: string) => {
    for (const part of value.split(/[;；]/)) {
      const meaning = part.replace(/\[[^\]\u3400-\u9fff]+\]/g, '').replace(/^[\s,，\[\]]+|[\s,，\[\]]+$/g, '').replace(/\s+/g, ' ').trim()
      if (meaning) definitions.push({ ...(pos ? { pos } : {}), meaning })
    }
  }
  if (!markers.length) add(text)
  else {
    add(text.slice(0, markers[0]!.index))
    markers.forEach((marker, index) => add(
      text.slice(marker.index! + marker[0].length, markers[index + 1]?.index ?? text.length),
      marker[0].toLowerCase()
    ))
  }
  return definitions
}

export interface GroupedDefinitionSense {
  meaning: string
  isCurrent?: boolean
}

export interface GroupedDefinitionItem {
  pos?: string
  senses: GroupedDefinitionSense[]
  hasCurrent: boolean
}

export function groupDefinitionsByPos(definitions: DefinitionItem[]): GroupedDefinitionItem[] {
  const groups: GroupedDefinitionItem[] = []
  const groupMap = new Map<string, GroupedDefinitionItem>()

  for (const item of definitions) {
    const key = (item.pos || '').trim().toLowerCase()
    let group = groupMap.get(key)
    if (!group) {
      group = {
        pos: item.pos ? item.pos.trim() : undefined,
        senses: [],
        hasCurrent: false
      }
      groupMap.set(key, group)
      groups.push(group)
    }

    const senseExisting = group.senses.find(s => s.meaning.toLowerCase().replace(/[\s,，;；。]/g, '') === item.meaning.toLowerCase().replace(/[\s,，;；。]/g, ''))
    if (!senseExisting) {
      group.senses.push({
        meaning: item.meaning,
        isCurrent: !!item.isCurrent
      })
    } else if (item.isCurrent) {
      senseExisting.isCurrent = true
    }

    if (item.isCurrent) {
      group.hasCurrent = true
    }
  }

  return groups
}

function definitionKey(item: DefinitionItem): string {
  return `${item.pos || ''}:${item.meaning}`.toLowerCase().replace(/[\s,，;；。]/g, '')
}

/** Keep the AI-selected sense and every local sense, without exact duplicates. */
export function mergeDefinitions(primary: DefinitionItem[], local: DefinitionItem[]): DefinitionItem[] {
  const result: DefinitionItem[] = []
  for (const item of [...primary, ...local.map(item => ({ ...item, isCurrent: false }))]) {
    const existing = result.find(value => definitionKey(value) === definitionKey(item))
    if (!existing) result.push({ ...item })
    else if (item.isCurrent) existing.isCurrent = true
  }
  return result
}

export function parseAIDefinitions(raw: string, hasContext: boolean) {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const parsed = JSON.parse(clean)
  if (!Array.isArray(parsed?.definitions)) throw new Error('AI 未返回义项列表')
  const definitions: DefinitionItem[] = []
  let currentIndex = -1
  const requested = Number.isInteger(parsed.currentIndex) ? parsed.currentIndex : parsed.current_index
  const requestedValue = Number.isInteger(requested) ? parsed.definitions[requested] : undefined
  const validRequested = requestedValue && typeof requestedValue.meaning === 'string' && /[\u3400-\u9fff]/.test(requestedValue.meaning)
  parsed.definitions.forEach((item: unknown, index: number) => {
    if (!item || typeof item !== 'object') return
    const value = item as Record<string, unknown>
    if (typeof value.meaning !== 'string' || !value.meaning.trim() || !/[\u3400-\u9fff]/.test(value.meaning)) return
    const meaning = value.meaning.replace(/\s+/g, ' ').trim()
    const pos = typeof value.pos === 'string' ? value.pos.trim() : undefined
    if (currentIndex < 0 && (validRequested ? index === requested : value.isCurrent === true)) currentIndex = definitions.length
    definitions.push({ ...(pos ? { pos } : {}), meaning })
  })
  if (!definitions.length) throw new Error('AI 未返回有效中文义项')
  const selectionSource: MeaningSelectionSource = hasContext && currentIndex >= 0 ? 'context' : 'default'
  if (currentIndex < 0) currentIndex = 0
  const lemma = typeof parsed.lemma === 'string' && /^[a-z]+(?:[ '-][a-z]+)*$/i.test(parsed.lemma.trim())
    ? parsed.lemma.trim().toLowerCase() : undefined
  return { definitions: definitions.map((item, index) => ({ ...item, isCurrent: index === currentIndex })), currentIndex, selectionSource, ...(lemma ? { lemma } : {}) }
}
