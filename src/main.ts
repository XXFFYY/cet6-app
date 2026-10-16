import { createApp, type App as VueApp } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import './style.css'
import App from './App.vue'
import { initializeAuth } from './services/auth'
import { initializeSync } from './services/sync'
import { initTheme } from './services/theme'
import { STORAGE_USER_CHANGING_EVENT, STORAGE_USER_CHANGED_EVENT } from './services/storage'
import { usePaperStore } from './stores/paperStore'

void initTheme()
let app: VueApp | undefined, pinia: Pinia | undefined, booted = false
let activeNav = 'dashboard'
function mount(promptOnStart = false) {
  pinia = createPinia()
  app = createApp(App, { promptOnStart, initialNav: activeNav })
  app.use(pinia)
  app.mount('#app')
}
// A fresh store tree discards every identity's in-memory queues, answers and modal state.
window.addEventListener(STORAGE_USER_CHANGING_EVENT, () => {
  if (!app || !pinia) return
  const paper = usePaperStore(pinia)
  activeNav = paper.activeNav
  app.unmount()
  paper.sessionReady = false
  disposePinia(pinia)
  app = undefined; pinia = undefined
})
window.addEventListener(STORAGE_USER_CHANGED_EVENT, () => { if (booted && !app) mount() })
initializeSync()
void initializeAuth().finally(() => { booted = true; if (!app) mount(true) })
