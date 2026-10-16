import { ref, type Ref } from 'vue'
import { getDB } from './storage'

export type ThemePreference = 'system' | 'light' | 'dark'
export type EffectiveTheme = 'light' | 'dark'
export const THEME_STORAGE_KEY = 'cet6_theme_preference'
export const THEME_SETTING_KEY = 'app:theme-preference'

export const currentPreference: Ref<ThemePreference> = ref('system')
export const effectiveTheme: Ref<EffectiveTheme> = ref('light')
let media: MediaQueryList | undefined
let initialization: Promise<void> | undefined
let revision = 0
let writes = Promise.resolve()

function isPreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}
function readLocalPreference(): ThemePreference | undefined {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isPreference(value) ? value : undefined
  } catch { return undefined }
}
function applyPreference(preference: ThemePreference) {
  currentPreference.value = preference
  effectiveTheme.value = preference === 'dark' || (preference === 'system' && media?.matches) ? 'dark' : 'light'
  const root = document.documentElement
  root.setAttribute('data-theme', effectiveTheme.value)
  root.style.colorScheme = effectiveTheme.value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', effectiveTheme.value === 'dark' ? '#181715' : '#f5f4ed')
}
function mirrorLocal(preference: ThemePreference) {
  try { window.localStorage.setItem(THEME_STORAGE_KEY, preference) } catch { /* IndexedDB remains available as a fallback. */ }
}
function persist(preference: ThemePreference): Promise<void> {
  mirrorLocal(preference)
  // Serialize rapid selections. The final click must also be the final durable write.
  writes = writes.then(async () => {
    await (await getDB(false)).put('settings', preference, THEME_SETTING_KEY)
  }).catch(() => { /* The applied theme and localStorage survive unavailable IndexedDB. */ })
  return writes
}
async function restoreDatabasePreference() {
  const version = revision
  try {
    await writes
    const preference = await (await getDB(false)).get('settings', THEME_SETTING_KEY)
    if (version !== revision || !isPreference(preference)) return
    revision++
    applyPreference(preference)
    mirrorLocal(preference)
  } catch { /* Storage failures must never prevent mounting the app. */ }
}

/** Apply synchronously before mounting; restore IndexedDB only when no valid fast cache exists. */
export function initTheme(): Promise<void> {
  if (initialization) return initialization
  media = window.matchMedia?.('(prefers-color-scheme: dark)')
  const preference = readLocalPreference()
  applyPreference(preference ?? currentPreference.value)
  media?.addEventListener('change', () => {
    if (currentPreference.value === 'system') applyPreference('system')
  })
  window.addEventListener('storage', event => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
    void setThemePreference(readLocalPreference() ?? 'system')
  })
  window.addEventListener('cet6:theme-setting-changed', () => { void restoreDatabasePreference() })
  window.addEventListener('focus', () => { void restoreDatabasePreference() })
  initialization = preference ? persist(preference) : restoreDatabasePreference()
  return initialization
}

export function setThemePreference(preference: ThemePreference): Promise<void> {
  if (!isPreference(preference)) return Promise.resolve()
  void initTheme()
  revision++
  applyPreference(preference)
  return persist(preference)
}
export function getThemePreference(): ThemePreference {
  return currentPreference.value
}
