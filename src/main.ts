import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import App from './App.vue'
import { initializeAuth } from './services/auth'
import { initializeSync } from './services/sync'
import { initTheme } from './services/theme'

void initTheme()
const app = createApp(App)
app.use(createPinia())
app.mount('#app')

initializeSync()
initializeAuth()
