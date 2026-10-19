/** Finger jitter during a tap on a phone is routinely 10px+; only larger travel counts as a drag. */
export const TRANSCRIPT_TAP_SLOP_PX = 16
/** The list actually moving is the unambiguous sign of a scroll gesture. */
export const TRANSCRIPT_SCROLL_SLOP_PX = 4

export interface TranscriptTouchPoint { x: number; y: number; scrollTop: number }

/** A touch is a scroll gesture only when it travelled past the tap slop or really scrolled the list. */
export function isTranscriptScrollGesture(start: TranscriptTouchPoint, x: number, y: number, scrollTop: number): boolean {
  return Math.hypot(x - start.x, y - start.y) > TRANSCRIPT_TAP_SLOP_PX
    || Math.abs(scrollTop - start.scrollTop) > TRANSCRIPT_SCROLL_SLOP_PX
}
