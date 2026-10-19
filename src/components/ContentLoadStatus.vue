<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { usePaperStore } from '../stores/paperStore'

// 内容包分块命中内存/本地缓存时几乎瞬时返回：只有超过阈值仍未就绪才显示脉冲，避免一闪而过的闪烁。
const SHOW_AFTER_MS = 160
const ERROR_VISIBLE_MS = 5000
const store = usePaperStore()
const pulse = ref(false)
const notice = ref('')
let showTimer: ReturnType<typeof setTimeout> | undefined
let errorTimer: ReturnType<typeof setTimeout> | undefined

watch(() => store.contentLoading, loading => {
  clearTimeout(showTimer)
  if (loading) showTimer = setTimeout(() => { pulse.value = true }, SHOW_AFTER_MS)
  else pulse.value = false
}, { immediate: true })
watch(() => store.contentError, message => {
  clearTimeout(errorTimer)
  notice.value = message
  if (message) errorTimer = setTimeout(() => { notice.value = ''; store.contentError = '' }, ERROR_VISIBLE_MS)
})
onBeforeUnmount(() => { clearTimeout(showTimer); clearTimeout(errorTimer) })
</script>

<template>
  <div v-if="pulse" class="content-load-pulse" role="progressbar" aria-label="正在载入试卷内容" aria-busy="true"></div>
  <p v-if="notice" class="content-load-notice" role="status">{{ notice }}</p>
</template>

<style scoped>
.content-load-pulse {
  position: fixed; inset: 0 0 auto 0; height: 2px; z-index: 2000; pointer-events: none;
  background: linear-gradient(90deg, transparent, var(--accent-terracotta, #c25e40), transparent);
  background-size: 40% 100%; background-repeat: no-repeat;
  animation: content-load-sweep 1.1s ease-in-out infinite;
}
.content-load-notice {
  position: fixed; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 84px); transform: translateX(-50%);
  z-index: 2000; margin: 0; padding: 8px 14px; max-width: min(88vw, 420px); border-radius: 999px;
  font-size: 13px; line-height: 1.4; text-align: center; pointer-events: none;
  color: var(--accent-strong, #b55235); background: var(--accent-terracotta-bg, rgba(194, 94, 64, 0.10));
  border: 1px solid var(--accent-terracotta-border, rgba(194, 94, 64, 0.25)); backdrop-filter: blur(8px);
}
@keyframes content-load-sweep { from { background-position: -40% 0 } to { background-position: 140% 0 } }
@media (prefers-reduced-motion: reduce) {
  .content-load-pulse { animation: none; background-size: 100% 100%; opacity: .6 }
}
</style>
