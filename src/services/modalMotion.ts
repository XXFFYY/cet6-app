/** Transition surfaces never delay state updates or keep receiving input on exit. */
export function deactivateLeavingModal(element: Element) {
  const surface = element as HTMLElement
  surface.inert = true
  surface.setAttribute('aria-hidden', 'true')
}

/** A rapid reopen can reuse the element whose leave was cancelled. */
export function activateEnteringModal(element: Element) {
  const surface = element as HTMLElement
  surface.inert = false
  surface.removeAttribute('aria-hidden')
}
