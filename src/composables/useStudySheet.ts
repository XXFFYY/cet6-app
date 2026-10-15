import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/** The teleported sheet is the sole owner of focus and background scroll. */
export function useStudySheet(dialog: Ref<HTMLElement | null>, keyHandler: (event: KeyboardEvent) => void, focusInitial: () => void, stopAudio: () => void) {
  let previousFocus: HTMLElement | null = null, previousInert = false, previousOverflow = ''
  const visibleControls = () => [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]') || [])].filter(el => el.getClientRects().length)
  function key(event: KeyboardEvent) {
    // A native confirmation dialog owns the top layer while this sheet stays mounted.
    if([...document.querySelectorAll('dialog[open]')].some(el=>!dialog.value?.contains(el)))return
    if (event.key === 'Tab') {
      const controls = visibleControls(), first = controls[0], last = controls.at(-1)
      if (!controls.includes(document.activeElement as HTMLElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    } else keyHandler(event)
  }
  function hidden() { if (document.hidden) stopAudio() }
  onMounted(() => {
    previousFocus = document.activeElement as HTMLElement | null
    const app = document.getElementById('app'); if (app) { previousInert = app.inert; app.inert = true }
    previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', key, true); document.addEventListener('visibilitychange', hidden)
    focusInitial()
  })
  onBeforeUnmount(() => {
    stopAudio(); window.removeEventListener('keydown', key, true); document.removeEventListener('visibilitychange', hidden)
    const app = document.getElementById('app'); if (app) app.inert = previousInert
    document.body.style.overflow = previousOverflow
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
  })
}
