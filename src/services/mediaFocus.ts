/** Application media ownership: a new sound cancels all other participating players. */
const listeners = new Set<(owner: string) => void>()
export function claimMediaFocus(owner: string) { for (const listener of listeners) listener(owner) }
export function onMediaFocus(listener: (owner: string) => void) { listeners.add(listener); return () => listeners.delete(listener) }
