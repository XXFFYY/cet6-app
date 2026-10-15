import type { ListeningTranscriptSentence } from '../types/paper'

export type LoopMode = 'none' | 'unit' | 'sentence'
export interface ListeningLoopRange { start_ms: number; end_ms: number }

export function validListeningLoopRange(range: ListeningLoopRange | null | undefined): range is ListeningLoopRange {
  return !!range && Number.isFinite(range.start_ms) && Number.isFinite(range.end_ms)
    && range.start_ms >= 0 && range.end_ms > range.start_ms
}

export function nextListeningLoopMode(mode: LoopMode): LoopMode {
  return mode === 'none' ? 'unit' : mode === 'unit' ? 'sentence' : 'none'
}

/** Resolve on explicit selection/seek, then pin the result until the next user action. */
export function findListeningLoopSentence(sentences: ListeningTranscriptSentence[], currentMs: number, preferredId?: number | null) {
  const valid = sentences.filter(validListeningLoopRange)
  return valid.find(sentence => sentence.sentence_id === preferredId)
    ?? valid.find(sentence => currentMs >= sentence.start_ms && currentMs < sentence.end_ms)
    ?? valid.find(sentence => sentence.start_ms > currentMs)
    ?? valid.at(-1)
    ?? null
}

export function listeningLoopRestartMs(mode: LoopMode, range: ListeningLoopRange | null | undefined, currentMs: number, playing: boolean): number | null {
  return mode !== 'none' && playing && validListeningLoopRange(range) && Number.isFinite(currentMs) && currentMs >= range.end_ms
    ? range.start_ms : null
}
