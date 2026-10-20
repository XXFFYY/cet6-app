export type CapabilityId =
  | 'chat'
  | 'chat.stream'
  | 'translate.sentence'
  | 'translate.sentences'
  | 'translate.word'

export type AIErrorCode =
  | 'unavailable'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'timeout'
  | 'invalid_output'
  | 'unauthorized'

export class AIError extends Error {
  readonly code: AIErrorCode
  readonly cause?: unknown

  constructor(code: AIErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message || code)
    this.name = 'AIError'
    this.code = code
    if (options && 'cause' in options) {
      this.cause = options.cause
    }
    Object.setPrototypeOf(this, AIError.prototype)
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatRequest {
  messages: ChatMessage[]
  responseFormat?: 'json_object'
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high'
  maxTokens?: number
  timeoutMs?: number
}

export interface TranslateItem {
  id: string
  text: string
}

export interface CapabilityMap {
  'chat': { input: ChatRequest; output: string }
  'chat.stream': { input: ChatRequest; output: AsyncIterable<string> }
  'translate.sentence': { input: TranslateItem; output: string }
  'translate.sentences': { input: { items: TranslateItem[]; contextHint?: string }; output: Record<string, string> }
  'translate.word': { input: { word: string; context?: string }; output: string }
}

export interface InvokeOptions {
  signal?: AbortSignal
  priority?: 'foreground' | 'background'
}

export interface AIProvider {
  readonly id: string
  readonly model: string | null
  readonly capabilities: ReadonlySet<CapabilityId>
  readonly allowsBackgroundWork: boolean
  invoke<C extends CapabilityId>(
    cap: C,
    input: CapabilityMap[C]['input'],
    opts?: InvokeOptions
  ): Promise<CapabilityMap[C]['output']>
}

export class NullAIProvider implements AIProvider {
  readonly id = 'null'
  readonly model = null
  readonly capabilities: ReadonlySet<CapabilityId> = new Set<CapabilityId>()
  readonly allowsBackgroundWork = false

  async invoke<C extends CapabilityId>(_cap: C, _input: CapabilityMap[C]['input'], _opts?: InvokeOptions): Promise<never> {
    throw new AIError('unavailable', 'Null AI Provider does not support any capabilities')
  }
}

export function providerSupports(provider: AIProvider, cap: CapabilityId): boolean {
  return provider.capabilities.has(cap)
}

export function assertCapability(provider: AIProvider, cap: CapabilityId): void {
  if (!providerSupports(provider, cap)) {
    throw new AIError('unavailable', `Provider ${provider.id} does not support capability: ${cap}`)
  }
}
