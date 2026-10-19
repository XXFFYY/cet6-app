import { computed, readonly, ref } from 'vue'
import { switchStorageUser } from './storage'
import { validatePasswordStrength } from './passwordStrength'
import { avatarPreset } from './avatars'
export interface AuthUser { id: string; email: string; nickname?: string; avatar?: string; created_at: number }
const user = ref<AuthUser | null>(null)
export const currentUser = readonly(user)
export const isLoggedIn = computed(() => !!user.value)
export const authModalVisible = ref(false)
const TOKEN_KEY = 'cet6_auth_token'
export const PROFILE_CACHE_KEY = 'cet6_auth_user_cache'
const PROFILE_CACHE_TOKEN_KEY = 'cet6_auth_user_cache_token'
export const PENDING_PROFILE_KEY = 'cet6_pending_profile'
export const AUTH_CHANGED_EVENT = 'cet6:auth-changed'
export function getAuthToken() { try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' } }
export const SYNC_SCHEMA_VERSION = 2
export class ApiError extends Error { constructor(message: string, public status: number, public code?: string) { super(message) } }
export async function apiRequest(path: string, payload?: unknown, token = getAuthToken()) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(path, {method: payload === undefined ? 'GET' : 'POST', headers: {'X-Sync-Schema': String(SYNC_SCHEMA_VERSION), ...(payload === undefined ? {} : {'Content-Type':'application/json'}), ...(token ? {Authorization: `Bearer ${token}`} : {})}, ...(payload === undefined ? {} : {body: JSON.stringify(payload)}), signal: controller.signal, cache: 'no-store'})
    const data = await response.json()
    if (!response.ok || !data.ok) {
      if (response.status === 401 && token && token === getAuthToken()) await clearLocalAuth()
      throw new ApiError(data.error || '请求失败，请稍后重试', response.status, data.code)
    }
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new Error(navigator.onLine ? '网络连接失败，请稍后重试' : '当前离线，学习记录已保存在本机')
  } finally { clearTimeout(timer) }
}
async function clearLocalAuth() {
  try { localStorage.removeItem(TOKEN_KEY) } catch {}
  try { localStorage.removeItem(PROFILE_CACHE_KEY); localStorage.removeItem(PROFILE_CACHE_TOKEN_KEY) } catch {}
  writePending(null)
  profileVersion++
  user.value = null
  authModalVisible.value = false
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  await switchStorageUser(null)
}
async function acceptSession(result: any) {
  localStorage.setItem(TOKEN_KEY, result.token)
  const cached = cachedUser(), pending = pendingFor(result.token, result.user.id)
  if (!pending) writePending(null)
  publishUser({ ...result.user, ...(cached?.id === result.user.id && pending ? cached : {}), ...pending?.profile })
  authModalVisible.value = false
  void flushPendingProfile()
  await switchStorageUser(result.user.id)
  if (result.token !== getAuthToken()) return user.value
  // A slow/offline sync must never hold the login form open.
  void import('./sync').then(module => module.syncNow()).catch(() => {})
  return user.value
}
export const sendCode = (email: string) => apiRequest('/api/auth/send-code', {email}, '')
export async function register(email: string, code: string, password: string) { const strength = validatePasswordStrength(password); if (!strength.valid) throw new Error(strength.message); return acceptSession(await apiRequest('/api/auth/register', {email, code, password}, '')) }
export async function login(email: string, password: string, code?: string) { return acceptSession(await apiRequest('/api/auth/login', code === undefined ? {email, password} : {email, code}, '')) }
type ProfileUpdate = { nickname?: string; avatar?: string }
interface PendingProfile { token: string; id: string; profile: ProfileUpdate; timestamp: number; revision: string }
let memoryPending: PendingProfile | null = null
let pendingStorageFailed = false
let profileVersion = 0
let profileUpload: { token: string; promise: Promise<void> } | undefined

function validateProfile(profile: ProfileUpdate): ProfileUpdate {
  const clean: ProfileUpdate = {}
  if (profile.nickname !== undefined) {
    if (typeof profile.nickname !== 'string') throw new Error('请输入 1–20 个字符的昵称')
    const nickname = profile.nickname.trim()
    if (Array.from(nickname).length < 1 || Array.from(nickname).length > 20) throw new Error('请输入 1–20 个字符的昵称')
    clean.nickname = nickname
  }
  if (profile.avatar !== undefined) {
    const avatar = profile.avatar
    let safe = typeof avatar === 'string' && (avatar === '' || !!avatarPreset(avatar))
    if (!safe && typeof avatar === 'string' && avatar.length <= 200_000) {
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(avatar)
      if (match) try {
        const image = atob(match[2]!)
        safe = !/<svg|javascript:/i.test(image) && (match[1] === 'png' ? image.startsWith('\x89PNG\r\n\x1a\n')
          : match[1] === 'jpeg' ? image.startsWith('\xff\xd8\xff') : image.startsWith('RIFF') && image.slice(8, 12) === 'WEBP')
      } catch { /* Malformed base64 is never an avatar. */ }
    }
    if (!safe) throw new Error('请选择有效的 PNG、JPEG 或 WebP 头像')
    clean.avatar = avatar
  }
  return clean
}
function publishUser(value: AuthUser, persist = true) {
  user.value = value
  profileVersion++
  if (persist) try {
    localStorage.setItem(PROFILE_CACHE_TOKEN_KEY, getAuthToken())
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(value))
  } catch {}
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
}
function cachedUser(): AuthUser | null {
  if (!getAuthToken()) return null
  try {
    const cacheToken = localStorage.getItem(PROFILE_CACHE_TOKEN_KEY)
    if (cacheToken && cacheToken !== getAuthToken()) return null
    const value = JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY) || 'null')
    return value && typeof value.id === 'string' && typeof value.email === 'string' && typeof value.created_at === 'number' ? value : null
  } catch { return null }
}
function readPending(): PendingProfile | null {
  if (pendingStorageFailed) return memoryPending
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_PROFILE_KEY) || 'null')
    if (!value || typeof value.token !== 'string' || typeof value.id !== 'string' || typeof value.revision !== 'string' || !value.profile) return null
    return { ...value, profile: validateProfile(value.profile) }
  } catch { return memoryPending }
}
function writePending(value: PendingProfile | null) {
  memoryPending = value
  try {
    if (value) localStorage.setItem(PENDING_PROFILE_KEY, JSON.stringify(value))
    else localStorage.removeItem(PENDING_PROFILE_KEY)
    pendingStorageFailed = false
  } catch { pendingStorageFailed = true }
}
function pendingFor(token: string, id: string) {
  const pending = readPending()
  return pending && pending.token === token && pending.id === id ? pending : null
}

/** Persist first; uploads never hold a caller or an editor open. */
export function updateProfile(profile: ProfileUpdate): AuthUser {
  const clean = validateProfile(profile), token = getAuthToken(), current = user.value
  if (!token || !current) throw new Error('登录状态已变更，请重新打开编辑')
  const pending = pendingFor(token, current.id)
  writePending({ token, id: current.id, profile: { ...pending?.profile, ...clean }, timestamp: Date.now(), revision: `${Date.now()}-${Math.random()}` })
  const updated = { ...current, ...clean }
  publishUser(updated)
  void flushPendingProfile()
  return updated
}

export function flushPendingProfile(): Promise<void> {
  const token = getAuthToken()
  if (profileUpload?.token === token) return profileUpload.promise
  if (!token || !user.value || !pendingFor(token, user.value.id)) return Promise.resolve()
  // Defer even starting fetch until the synchronous save/close has finished.
  const promise = Promise.resolve().then(async () => {
    while (token === getAuthToken() && user.value) {
      const pending = pendingFor(token, user.value.id)
      if (!pending) return
      try {
        const result = await apiRequest('/api/auth/profile', pending.profile, token)
        if (token !== getAuthToken() || user.value?.id !== pending.id) return
        const latest = pendingFor(token, pending.id)
        if (latest?.revision !== pending.revision) continue
        if (result.user?.id !== pending.id) return
        // Publish before clearing so other tabs can read the final cached profile.
        publishUser(result.user)
        writePending(null)
      } catch {
        const latest = pendingFor(token, pending.id)
        if (token === getAuthToken() && latest && latest.revision !== pending.revision) continue
        return // Keep the durable queue for online/fetchMe retry.
      }
    }
  }).finally(() => { if (profileUpload?.promise === promise) profileUpload = undefined })
  profileUpload = { token, promise }
  return promise
}
export async function logout() {
  const token = getAuthToken()
  await clearLocalAuth()
  if (token) await apiRequest('/api/auth/logout', {}, token).catch(() => {})
}
export async function fetchMe() {
  const token = getAuthToken()
  if (!token) { await switchStorageUser(null); return null }
  const version = profileVersion
  void flushPendingProfile()
  const result = await apiRequest('/api/auth/me', undefined, token)
  if (token !== getAuthToken()) return null
  const pending = pendingFor(token, result.user.id)
  const current = user.value
  const newer = version !== profileVersion && current && current.id === result.user.id ? { nickname: current.nickname, avatar: current.avatar } : {}
  publishUser({ ...result.user, ...newer, ...pending?.profile })
  void flushPendingProfile()
  await switchStorageUser(result.user.id)
  if (token !== getAuthToken()) return null
  void import('./sync').then(module => module.syncNow()).catch(() => {})
  return user.value
}
let initialization: Promise<unknown> | undefined
export function initializeAuth() {
  if (initialization) return initialization
  const cached = cachedUser()
  if (cached) {
    const pending = pendingFor(getAuthToken(), cached.id)
    publishUser({ ...cached, ...pending?.profile })
    initialization = switchStorageUser(cached.id).then(() => { void fetchMe().catch(() => {}) })
  } else initialization = fetchMe().catch(() => null)
  window.addEventListener('storage', event => {
    if (event.key === TOKEN_KEY || event.key === null) {
      memoryPending = null
      pendingStorageFailed = false
      profileVersion++
      user.value = cachedUser()
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
      void switchStorageUser(user.value?.id || null).then(() => fetchMe()).catch(() => {})
    } else if (event.key === PROFILE_CACHE_KEY) {
      const cached = cachedUser()
      if (cached && cached.id === user.value?.id) publishUser({ ...cached, ...pendingFor(getAuthToken(), cached.id)?.profile }, false)
    } else if (event.key === PENDING_PROFILE_KEY) {
      void flushPendingProfile()
    }
  })
  window.addEventListener('online', () => {
    void flushPendingProfile()
    if (!user.value) void fetchMe().catch(() => {})
  })
  return initialization
}
