// 句界只由句末标点决定；[26] 等挖空标记始终留在原句内。
const nonTerminalAbbreviations = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt',
  'vs', 'fig', 'figs', 'vol', 'pp', 'approx', 'dept',
  'gen', 'gov', 'sen', 'rep', 'lt', 'col', 'capt', 'cf',
  'e.g', 'i.e'
])
// 既可能是缩写、也可能落在句末：后面接小写才视为句中缩写（et al. found / Inc. announced）。
const softAbbreviations = new Set(['etc', 'al', 'inc', 'ltd', 'co', 'corp'])
const sentenceStarters = /^(?:I|He|She|It|We|You|They|The|A|An|This|That|These|Those|But|However|Then|Next|Meanwhile)\b/

function isAbbreviation(textBeforePeriod: string, following: string): boolean {
  const token = textBeforePeriod.match(/([A-Za-z]+(?:\.[A-Za-z]+)*)$/)?.[1]
  if (!token) return false
  if (nonTerminalAbbreviations.has(token.toLowerCase())) return true
  // No. 5 是编号；The answer is no. 是句末
  if (/^nos?$/i.test(token)) return /^\d/.test(following)
  // 姓名首字母（J. Smith）、缩写（U.S. government）和时间避免误切。
  if (/^[A-Z]$/.test(token) && token !== 'I') {
    return /^[A-Z]\./.test(following) || !sentenceStarters.test(following)
  }
  if (/^(?:[A-Z]\.)+[A-Z]$/.test(token) || /^(?:a|p)\.m$/i.test(token)) {
    return !sentenceStarters.test(following)
  }
  if (softAbbreviations.has(token.toLowerCase())) return /^[a-z]/.test(following)
  return false
}

/** 按英语句末标点分句，保留标点、闭引号、挖空与未填内容。 */
export function splitIntoSentences(text: string): string[] {
  const source = text.replace(/\s+/g, ' ').trim()
  if (!source) return []
  const sentences: string[] = []
  // 消费整个标点组和闭引号，避免把引号留给下一句。
  const endings = /[.!?]+["'”’\)\]\}]*/g
  let start = 0
  let match: RegExpExecArray | null

  while ((match = endings.exec(source)) !== null) {
    const end = endings.lastIndex
    if (end < source.length && source[end] !== ' ') continue
    const following = source.slice(end).trimStart()
    if (following) {
      if (match[0] === '.' && isAbbreviation(source.slice(0, match.index), following)) continue
      if (match[0].startsWith('...') && /^[a-z]/.test(following)) continue
      // "Why?" she asked. 中引语后的小写叙述属于同一个完整句。
      if (/["'”’]/.test(match[0]) && /^[a-z]/.test(following)) continue
    }
    const sentence = source.slice(start, end).trim()
    if (sentence) sentences.push(sentence)
    start = end
  }
  const tail = source.slice(start).trim()
  if (tail) sentences.push(tail)
  return sentences
}
