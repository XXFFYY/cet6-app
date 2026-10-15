import type { ListeningQuestion, ListeningTranscriptSentence } from '../types/paper'

/** Prefer the curated stem; otherwise read the numbered question from the recording script. */
export function resolveListeningQuestionStem(
  question: Pick<ListeningQuestion, 'number' | 'audio_stem'>,
  transcript: readonly Pick<ListeningTranscriptSentence, 'text'>[]
): string | null {
  if (question.audio_stem?.trim()) return question.audio_stem.trim()
  const text = transcript.map(sentence => sentence.text).join('\n')
  const markers = [...text.matchAll(/\bQuestion\s+(\d+)\b\s*[.:：．、)）-]?\s*/gi)]
  const index = markers.findIndex(marker => Number(marker[1]) === question.number)
  if (index < 0) return null
  const marker = markers[index]!
  const body = text.slice(marker.index! + marker[0].length, markers[index + 1]?.index)
  // Some transcripts repeat an inline question as a separate sentence immediately after it.
  const lines = [...new Set(body.split('\n').map(line => line.trim()).filter(Boolean))]
  return lines.join(' ').trim() || null
}
