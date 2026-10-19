import { ref, type Ref } from 'vue'

export type ProviderType = 'default' | 'custom' | 'offline'

export interface CustomProviderConfig {
  baseUrl: string // 例如 https://api.deepseek.com/v1
  apiKey: string
  model: string   // 例如 deepseek-chat
}

export interface AIProviderState {
  type: ProviderType
  custom: CustomProviderConfig
}

export const AI_PROVIDER_STORAGE_KEY = 'cet6_ai_provider_config'
export const PROVIDER_TEST_TIMEOUT_MS = 15_000

export function defaultProviderState(): AIProviderState {
  return { type: 'default', custom: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' } }
}

function isProviderType(value: unknown): value is ProviderType {
  return value === 'default' || value === 'custom' || value === 'offline'
}
function text(value: unknown, fallback: string) {
  return typeof value === 'string' ? value.trim() : fallback
}

/** 损坏或缺字段的存储内容回退到默认值，避免设置页或 AI 请求因脏数据崩溃。 */
export function normalizeProviderState(raw: unknown): AIProviderState {
  const fallback = defaultProviderState()
  if (!raw || typeof raw !== 'object') return fallback
  const value = raw as Partial<Record<keyof AIProviderState, unknown>>
  const custom = (value.custom && typeof value.custom === 'object' ? value.custom : {}) as Record<string, unknown>
  return {
    type: isProviderType(value.type) ? value.type : fallback.type,
    custom: {
      baseUrl: text(custom.baseUrl, fallback.custom.baseUrl),
      apiKey: text(custom.apiKey, fallback.custom.apiKey),
      model: text(custom.model, fallback.custom.model)
    }
  }
}

function readStored(): AIProviderState {
  try {
    const stored = localStorage.getItem(AI_PROVIDER_STORAGE_KEY)
    return normalizeProviderState(stored ? JSON.parse(stored) : null)
  } catch { return defaultProviderState() }
}

export const providerState: Ref<AIProviderState> = ref(readStored())

/** 从 localStorage 重新读取配置并刷新响应式状态。 */
export function loadProviderState(): AIProviderState {
  providerState.value = readStored()
  return providerState.value
}

/** 规范化后写入 localStorage 并刷新响应式状态；存储不可用时返回 false（本次会话内仍然生效）。 */
export function saveProviderState(next: AIProviderState): boolean {
  const state = normalizeProviderState(next)
  providerState.value = state
  try { localStorage.setItem(AI_PROVIDER_STORAGE_KEY, JSON.stringify(state)); return true }
  catch { return false }
}

export function getProviderState(): AIProviderState {
  return providerState.value
}

export function customChatEndpoint(config: CustomProviderConfig): string {
  return `${config.baseUrl.trim().replace(/\/+$/, '')}/chat/completions`
}

export function customRequestHeaders(config: CustomProviderConfig): Record<string, string> {
  return { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' }
}

export function validateCustomConfig(config: CustomProviderConfig): string {
  if (!config.baseUrl.trim()) return '请填写 API 端点（Base URL）。'
  if (!/^https?:\/\/[^\s/]+/i.test(config.baseUrl.trim())) return 'API 端点需以 http:// 或 https:// 开头。'
  if (!config.apiKey.trim()) return '请填写 API 密钥。'
  if (!config.model.trim()) return '请填写模型名称。'
  return ''
}

/** 向自定义端点发送极简对话，验证其能否返回 HTTP 200。 */
export async function testProviderConnection(config: CustomProviderConfig = getProviderState().custom): Promise<{ success: boolean; message: string }> {
  const normalized = normalizeProviderState({ type: 'custom', custom: config }).custom
  const invalid = validateCustomConfig(normalized)
  if (invalid) return { success: false, message: invalid }
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), PROVIDER_TEST_TIMEOUT_MS)
  try {
    const response = await fetch(customChatEndpoint(normalized), {
      method: 'POST',
      headers: customRequestHeaders(normalized),
      body: JSON.stringify({ model: normalized.model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 5 }),
      signal: controller.signal
    })
    if (response.status === 200) return { success: true, message: '连接成功，该服务可以正常使用。' }
    if (response.status === 401 || response.status === 403) return { success: false, message: `密钥无效或无权限（HTTP ${response.status}），请检查 API 密钥。` }
    if (response.status === 404) return { success: false, message: '未找到该接口或模型（HTTP 404），请检查端点与模型名称。' }
    if (response.status === 429) return { success: false, message: '请求过于频繁或额度不足（HTTP 429），请稍后再试。' }
    return { success: false, message: `服务返回异常（HTTP ${response.status}），请检查配置。` }
  } catch (error) {
    if (controller.signal.aborted) return { success: false, message: `连接超时（超过 ${PROVIDER_TEST_TIMEOUT_MS / 1000} 秒），请检查网络或端点地址。` }
    const detail = error instanceof Error && error.message ? `（${error.message}）` : ''
    return { success: false, message: `无法连接到该端点${detail}。请检查地址，并确认服务允许浏览器跨域访问。` }
  } finally { clearTimeout(timeoutId) }
}
