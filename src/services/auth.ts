import { computed, readonly, ref } from 'vue'
import { switchStorageUser } from './storage'
import { validatePasswordStrength } from './passwordStrength'
export interface AuthUser { id: string; email: string; nickname?: string; avatar?: string; created_at: number }
const user = ref<AuthUser | null>(null)
export const currentUser = readonly(user)
export const isLoggedIn = computed(() => !!user.value)
export const authModalVisible = ref(false)
const TOKEN_KEY = 'cet6_auth_token'
export const AUTH_CHANGED_EVENT = 'cet6:auth-changed'
export function getAuthToken() { try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' } }
export class ApiError extends Error { constructor(message: string, public status: number) { super(message) } }
export async function apiRequest(path: string, payload?: unknown, token = getAuthToken()) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(path, {method: payload === undefined ? 'GET' : 'POST', headers: {...(payload === undefined ? {} : {'Content-Type':'application/json'}), ...(token ? {Authorization: `Bearer ${token}`} : {})}, ...(payload === undefined ? {} : {body: JSON.stringify(payload)}), signal: controller.signal, cache: 'no-store'})
    const data = await response.json()
    if (!response.ok || !data.ok) {
      if (response.status === 401 && token && token === getAuthToken()) await clearLocalAuth()
      throw new ApiError(data.error || '请求失败，请稍后重试', response.status)
    }
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new Error(navigator.onLine ? '网络连接失败，请稍后重试' : '当前离线，学习记录已保存在本机')
  } finally { clearTimeout(timer) }
}
async function clearLocalAuth() {
  try { localStorage.removeItem(TOKEN_KEY) } catch {}
  user.value = null
  authModalVisible.value = false
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  await switchStorageUser(null)
}
async function acceptSession(result: any) {
  localStorage.setItem(TOKEN_KEY, result.token)
  user.value = result.user
  authModalVisible.value = false
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  await switchStorageUser(result.user.id)
  if (result.token !== getAuthToken()) return user.value
  // A slow/offline sync must never hold the login form open.
  void import('./sync').then(module => module.syncNow()).catch(() => {})
  return result.user as AuthUser
}
export const sendCode = (email: string) => apiRequest('/api/auth/send-code', {email}, '')
export async function register(email: string, code: string, password: string) { const strength = validatePasswordStrength(password); if (!strength.valid) throw new Error(strength.message); return acceptSession(await apiRequest('/api/auth/register', {email, code, password}, '')) }
export async function login(email: string, password: string, code?: string) { return acceptSession(await apiRequest('/api/auth/login', code === undefined ? {email, password} : {email, code}, '')) }
export async function updateProfile(profile: { nickname?: string; avatar?: string }) {
  const token = getAuthToken(), id = user.value?.id
  const result = await apiRequest('/api/auth/profile', profile)
  if (token !== getAuthToken() || !id || id !== user.value?.id) throw new Error('登录状态已变更，请重新打开编辑')
  user.value = result.user
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  return result.user as AuthUser
}
export async function logout() {
  const token = getAuthToken()
  await clearLocalAuth()
  if (token) await apiRequest('/api/auth/logout', {}, token).catch(() => {})
}
export async function fetchMe() {
  const token = getAuthToken()
  if (!token) { await switchStorageUser(null); return null }
  const result = await apiRequest('/api/auth/me', undefined, token)
  if (token !== getAuthToken()) return null
  user.value = result.user
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  await switchStorageUser(result.user.id)
  if (token !== getAuthToken()) return null
  void import('./sync').then(module => module.syncNow()).catch(() => {})
  return result.user as AuthUser
}
let initialization: Promise<unknown> | undefined
export function initializeAuth() {
  if (initialization) return initialization
  initialization = fetchMe().catch(() => null)
  window.addEventListener('storage', event => {
    if (event.key === TOKEN_KEY || event.key === null) {
      user.value = null
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
      void switchStorageUser(null).then(() => fetchMe()).catch(() => {})
    }
  })
  window.addEventListener('online', () => { if (!user.value) void fetchMe().catch(() => {}) })
  return initialization
}
