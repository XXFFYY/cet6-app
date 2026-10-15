interface QuestionSwipeOptions {
  disabled: () => boolean
  context: () => string
  next: () => void
  previous: () => void
}

// Keep native vertical scrolling and text selection; claim only a short, clear horizontal swipe.
export function useQuestionSwipe(options: QuestionSwipeOptions) {
  let gesture: { id: number; x: number; y: number; startedAt: number; context: string } | null = null
  let suppressClickUntil = 0
  const hasSelection = () => !!window.getSelection()?.toString().trim()
  const cancel = () => { gesture = null }

  function excludedTarget(event: TouchEvent): boolean {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="slider"], .selection-handle, [data-no-question-swipe]')) return true
    // Nested horizontal scrollers own their gestures (for example, an option carousel).
    for (let el = target; el && el !== event.currentTarget; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowX
      if (/auto|scroll/.test(overflow) && el.scrollWidth > el.clientWidth) return true
    }
    return false
  }

  function start(event: TouchEvent) {
    cancel()
    // A fresh tap is intentional; suppress only the compatibility click from the completed swipe.
    suppressClickUntil = 0
    if (event.touches.length !== 1 || options.disabled() || hasSelection() || excludedTarget(event)) return
    const touch = event.touches[0]
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, startedAt: performance.now(), context: options.context() }
  }

  function move(event: TouchEvent) {
    if (!gesture) return
    if (event.touches.length !== 1 || options.disabled() || hasSelection()) return cancel()
    const touch = Array.from(event.touches).find(t => t.identifier === gesture!.id)
    if (!touch) return cancel()
    const dx = touch.clientX - gesture.x, dy = touch.clientY - gesture.y
    if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return cancel()
    if (Math.abs(dx) >= 45 && Math.abs(dx) > 1.3 * Math.abs(dy) && event.cancelable) event.preventDefault()
  }

  function end(event: TouchEvent) {
    const completed = gesture
    cancel()
    if (!completed || event.touches.length || options.disabled() || hasSelection() || completed.context !== options.context()) return
    const touch = Array.from(event.changedTouches).find(t => t.identifier === completed.id)
    if (!touch) return
    const dx = touch.clientX - completed.x, dy = touch.clientY - completed.y
    if (performance.now() - completed.startedAt > 600 || Math.abs(dx) < 45 || Math.abs(dx) <= 1.3 * Math.abs(dy)) return
    // A swipe over an option/word must never also select that option or open its dictionary.
    const now = performance.now()
    suppressClickUntil = now + 400
    if (event.cancelable) event.preventDefault()
    if (dx < 0) options.next()
    else options.previous()
  }

  function captureClick(event: MouseEvent) {
    if (event.detail > 0 && performance.now() < suppressClickUntil) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return { start, move, end, cancel, captureClick }
}
