import dictData from '../assets/cet6_dict_compact.json'

const dictionary = dictData as Record<string, string>

// Common forms whose base words may be absent from the compact CET-6 dictionary.
const commonLemmas: Record<string, string> = {
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  has: 'have', had: 'have', does: 'do', did: 'do', done: 'do',
  went: 'go', gone: 'go', ran: 'run', running: 'run',
  stopped: 'stop', stopping: 'stop', studied: 'study', studies: 'study', studying: 'study',
  lying: 'lie', dying: 'die', tying: 'tie', hoping: 'hope', hoped: 'hope'
}

export function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '')
}

/** Only dictionary-confirmed stems or explicit common forms are accepted. */
export function findLocalWord(text: string): { lemma: string; translation: string } | null {
  const clean = normalizeWord(text)
  if (dictionary[clean]) return { lemma: clean, translation: dictionary[clean] }
  const variants: string[] = []
  if (commonLemmas[clean]) variants.push(commonLemmas[clean])
  if (clean.endsWith('ies') || clean.endsWith('ied')) variants.push(clean.slice(0, -3) + 'y')
  if (clean.endsWith('es')) variants.push(clean.slice(0, -2))
  if (clean.endsWith('s') && !clean.endsWith('ss')) variants.push(clean.slice(0, -1))
  for (const suffix of ['ing', 'ed']) {
    if (!clean.endsWith(suffix)) continue
    const stem = clean.slice(0, -suffix.length)
    variants.push(stem)
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) variants.push(stem.slice(0, -1))
    variants.push(stem + 'e')
    if (suffix === 'ing' && stem.endsWith('y')) variants.push(stem.slice(0, -1) + 'ie')
  }
  for (const lemma of variants) {
    if (dictionary[lemma]) return { lemma, translation: dictionary[lemma] }
  }
  return null
}

export function resolveWordLemma(text: string): string {
  const clean = normalizeWord(text)
  return findLocalWord(clean)?.lemma || commonLemmas[clean] || clean
}
