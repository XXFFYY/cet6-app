import { ref, watch } from 'vue'
import type { StudyAccent } from '../types/shanbay'
export const studyTextSizes = ['L', 'xxxL', 'AX1', 'AX3', 'AX5'] as const
export function useStudyPresentation() {
  const accent = ref<StudyAccent>('us'), textSize = ref<typeof studyTextSizes[number]>('L'), optionsOpen = ref(false)
  try {
    const saved = JSON.parse(localStorage.getItem('cet6-study-presentation') || '{}')
    if (['us','uk'].includes(saved.accent)) accent.value = saved.accent
    if (studyTextSizes.includes(saved.textSize)) textSize.value = saved.textSize
  } catch { /* Optional preferences never block learning. */ }
  watch([accent, textSize], () => { try { localStorage.setItem('cet6-study-presentation', JSON.stringify({ accent: accent.value, textSize: textSize.value })) } catch {} })
  return { accent, textSize, optionsOpen }
}
