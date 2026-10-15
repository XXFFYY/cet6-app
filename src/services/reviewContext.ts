export interface ContextPart { text: string; isTarget: boolean }

export function hasReviewContext(context: string, word: string, lemma = word): boolean {
  return !!context.trim() && context.trim().toLowerCase() !== word.trim().toLowerCase()
    && splitReviewContext(context, word, lemma).some(part => part.isTarget)
}

/** Keep the exam sentence intact; never render saved context as HTML. */
export function splitReviewContext(context: string, word: string, lemma = word): ContextPart[] {
  const candidates = [...new Set([word, lemma].map(value => value.trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
  if (!context || !candidates.length) return [{ text: context, isTarget: false }]
  const escaped = candidates.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+').replace(/['’]/g, "['’]"))
  const matcher = new RegExp(`(^|[^\\p{L}\\p{N}_])(${escaped.join('|')})(?=$|[^\\p{L}\\p{N}_])`, 'giu')
  const parts: ContextPart[] = []
  let cursor = 0
  for (const match of context.matchAll(matcher)) {
    const start = match.index! + match[1]!.length
    if (start > cursor) parts.push({ text: context.slice(cursor, start), isTarget: false })
    parts.push({ text: match[2]!, isTarget: true })
    cursor = start + match[2]!.length
  }
  if (cursor < context.length) parts.push({ text: context.slice(cursor), isTarget: false })
  return parts.length ? parts : [{ text: context, isTarget: false }]
}

export function clozeMask(text: string): string {
  // Phrases retain their spaces; cap very long blanks to keep mobile cards legible.
  return text.split(/(\s+)/).map(part => /^\s+$/.test(part) ? part : `${part[0] || ''}${'_'.repeat(Math.min(8, Math.max(3, part.length - 1)))}`).join('')
}
