import { customChatEndpoint, customRequestHeaders, getProviderState, type AIProviderState } from './aiProvider'

// 内置服务固定使用同一个上游模型，端点故障时也不切换模型；自定义 Provider 使用用户填写的模型。
export const CPA_MODEL = 'gemini-3.8-flash-high'
// 默认留空：由服务端 8080 反代在缺少 Authorization 时静默注入本地凭证（BYOK 时可填入自有 Key）。
export const CPA_API_KEY = ''
export const CPA_TIMEOUT_MS = 25_000
export const CPA_HEADERS: Record<string, string> = {
  ...(CPA_API_KEY ? { Authorization: `Bearer ${CPA_API_KEY}` } : {}),
  'Content-Type': 'application/json'
}

export interface CPARequestOptions {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  response_format?: { type: 'json_object' }
  reasoning_effort?: 'none' | 'low' | 'medium' | 'high'
  max_tokens?: number
  timeoutMs?: number
  silent?: boolean
}

const DEFAULT_ENDPOINT = '/api/cpa/v1/chat/completions'

/** 自定义 Provider 使用通用 OpenAI payload：不携带 Gemini 专有的 thinking / reasoning_effort 字段。 */
export function createCPAPayload(options: CPARequestOptions, provider: AIProviderState = getProviderState()) {
  if (provider.type === 'custom') return createOpenAIPayload(options, provider.custom.model)
  const effort = options.reasoning_effort ?? 'none'
  const payload: Record<string, unknown> = {
    model: CPA_MODEL,
    reasoning_effort: effort,
    messages: options.messages,
    ...(options.response_format ? { response_format: options.response_format } : {})
  }
  if (effort === 'none') {
    payload.thinking = { type: 'disabled' }
    payload.thinking_budget = 0
  }
  if (typeof options.max_tokens === 'number' && Number.isFinite(options.max_tokens) && options.max_tokens > 0) {
    payload.max_tokens = options.max_tokens
  }
  return payload
}

function createOpenAIPayload(options: CPARequestOptions, model: string) {
  const payload: Record<string, unknown> = {
    model,
    messages: options.messages,
    ...(options.response_format ? { response_format: options.response_format } : {})
  }
  if (typeof options.max_tokens === 'number' && Number.isFinite(options.max_tokens) && options.max_tokens > 0) {
    payload.max_tokens = options.max_tokens
  }
  return payload
}

export class CPARequestError extends Error {
  constructor(message: string, public readonly isTimeout: boolean) {
    super(message)
    this.name = 'CPARequestError'
  }
}

export async function requestCPA(options: CPARequestOptions): Promise<string> {
  const provider = getProviderState()
  if (provider.type === 'offline') {
    throw new CPARequestError('当前已开启纯离线模式，未发送网络请求。可前往“我的 - AI 设置”切换。', false)
  }
  const custom = provider.type === 'custom'
  const endpoints = [custom ? customChatEndpoint(provider.custom) : DEFAULT_ENDPOINT]
  const headers = custom ? customRequestHeaders(provider.custom) : CPA_HEADERS
  const model = custom ? provider.custom.model : CPA_MODEL
  const body = JSON.stringify(createCPAPayload(options, provider))
  const timeoutMs = options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs : CPA_TIMEOUT_MS
  const errors: string[] = []
  let isTimeout = false

  for (const endpoint of endpoints) {
    // 每个端点独立计时，避免复用已取消的信号。
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal
      })
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 1000)
        throw new Error(`HTTP ${response.status} ${response.statusText}: ${detail}`)
      }
      const data = await response.json()
      const rawContent = data.choices?.[0]?.message?.content
      if (typeof rawContent !== 'string' || !rawContent.trim()) {
        throw new Error(`未返回有效 AI 内容: ${JSON.stringify(data).slice(0, 1000)}`)
      }
      return rawContent.trim()
    } catch (error) {
      const timedOut = controller.signal.aborted
      isTimeout ||= timedOut
      const detail = timedOut
        ? `请求超过 ${timeoutMs / 1000} 秒`
        : error instanceof Error ? error.message : String(error)
      errors.push(`${endpoint}: ${detail}`)
      if(!options.silent)console.error('[CPA] 请求失败', { endpoint, model, detail })
    } finally {
      // JSON 读取也属于请求，成功、失败与超时都必须清理定时器。
      clearTimeout(timeoutId)
    }
  }

  throw new CPARequestError(errors.join('\n'), isTimeout)
}
