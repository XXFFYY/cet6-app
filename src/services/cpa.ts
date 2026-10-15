// 所有 AI 功能固定使用同一个上游模型，端点故障时也不切换模型。
export const CPA_MODEL = 'gemini-3.8-flash-high'
export const CPA_API_KEY = '<REDACTED>'
export const CPA_TIMEOUT_MS = 25_000
export const CPA_HEADERS = {
  Authorization: `Bearer ${CPA_API_KEY}`,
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

export function createCPAPayload(options: CPARequestOptions) {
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

export class CPARequestError extends Error {
  constructor(message: string, public readonly isTimeout: boolean) {
    super(message)
    this.name = 'CPARequestError'
  }
}

export async function requestCPA(options: CPARequestOptions): Promise<string> {
  const host = typeof window !== 'undefined' ? (window.location.hostname || '82.157.95.75') : '82.157.95.75'
  const endpoints = [
    '/api/cpa/v1/chat/completions',
    `http://${host}:8317/v1/chat/completions`
  ]
  const body = JSON.stringify(createCPAPayload(options))
  const timeoutMs = options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs : CPA_TIMEOUT_MS
  const errors: string[] = []
  let isTimeout = false

  for (const endpoint of endpoints) {
    // 每个端点独立计时，超时后的直连后备请求不能复用已取消的信号。
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: CPA_HEADERS,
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
      if(!options.silent)console.error('[CPA] 请求失败', { endpoint, model: CPA_MODEL, detail })
    } finally {
      // JSON 读取也属于请求，成功、失败与超时都必须清理定时器。
      clearTimeout(timeoutId)
    }
  }

  throw new CPARequestError(errors.join('\n'), isTimeout)
}
