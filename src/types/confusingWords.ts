export interface ConfusingWordItem {
  word: string
  confusedWith: string
  confusedDefinition?: string
  kind: 'spelling' | 'meaning' | 'usage'
  distinction: string
  commonUsage?: string
}
export interface ConfusingWordResult {
  word: string
  items: ConfusingWordItem[]
  updatedAt: number
}
export interface ConfusingWordVM {
  phase: 'loading' | 'ready' | 'unavailable'
  result: ConfusingWordResult | null
}
