import type { UserAnswerRecord, WrongQuestionItem, WrongQuestionRetestRecord } from '../types/paper'
import { getWeaknessAnalysisData } from './storage'
import { canonicalPaperId, optionLabel, questionMetadata, wrongQuestionId } from './questionMetadata'

export type AnalysisCategory = 'sectionC' | 'listening' | 'sectionA' | 'sectionB'
export const ANALYSIS_CATEGORIES: AnalysisCategory[] = ['sectionC', 'listening', 'sectionA', 'sectionB']
export const ANALYSIS_LABELS: Record<AnalysisCategory, string> = { sectionC: '仔细阅读 C', listening: '听力', sectionA: '选词填空 A', sectionB: '长篇匹配 B' }
export interface AnalysisAttempt {
  attempt_id: string
  paper_id: string
  start_time: number
  answers: Record<string, UserAnswerRecord>
}
export interface AnalysisRetest extends Partial<WrongQuestionRetestRecord> {
  sourceTimestamp?: number
  sourceSelectedOptionId?: string
}
export interface WeaknessSectionMetrics {
  category: AnalysisCategory
  label: string
  totalAnswered: number
  correctCount: number
  accuracyRate: number
  pendingWrongCount: number
  repeatedWrongCount: number
  level: '暂无样本' | '样本偏少' | '亟需强化' | '稳步提升' | '表现良好'
  latestPaperId?: string
  latestPaperTitle?: string
}
export interface WeaknessAdvice {
  id: string
  title: string
  description: string
  kind: 'practice' | 'batch' | 'vocabulary'
  category?: AnalysisCategory
  paperId?: string
  paperTitle?: string
}
export interface WeaknessAnalysisReport {
  sections: Record<AnalysisCategory, WeaknessSectionMetrics>
  totalAnswered: number
  correctCount: number
  accuracyRate: number
  pendingWrongCount: number
  repeatedWrongCount: number
  primaryWeakness: AnalysisCategory | null
  advantageCategory: AnalysisCategory | null
  isBeginner: boolean
  diagnosisSummary: string
  actionableAdvice: WeaknessAdvice[]
}
export const formatAccuracy = (rate: number) => `${Number(rate.toFixed(1))}%`
const categoryFor = (item: WrongQuestionItem): AnalysisCategory => item.mode === 'listening' ? 'listening' : item.sectionMode || 'sectionC'

/** Saved answers are observations; retests affect conquest, never historical accuracy. */
export function computeWeaknessAnalysis(attempts: AnalysisAttempt[], wrongQuestions: WrongQuestionItem[], retests: Record<string, AnalysisRetest> = {}): WeaknessAnalysisReport {
  const sections = Object.fromEntries(ANALYSIS_CATEGORIES.map(category => [category, {
    category, label: ANALYSIS_LABELS[category], totalAnswered: 0, correctCount: 0, accuracyRate: 0,
    pendingWrongCount: 0, repeatedWrongCount: 0, level: '暂无样本' as const
  }])) as Record<AnalysisCategory, WeaknessSectionMetrics>
  const observations = new Map<string, { id: string; category: AnalysisCategory; correct: boolean; timestamp: number; paperId?: string; paperTitle?: string }>()
  const latestTimes: Partial<Record<AnalysisCategory, number>> = {}
  for (const [attemptIndex, attempt] of attempts.entries()) {
    for (const answer of Object.values(attempt.answers || {})) {
      if (!answer?.selected_option_id?.trim() || !answer.question_id || typeof answer.is_correct !== 'boolean') continue
      const metadata = questionMetadata(attempt.paper_id, answer.question_id)
      const category: AnalysisCategory | null = metadata
        ? metadata.mode === 'listening' ? 'listening' : metadata.sectionMode || 'sectionC'
        : answer.question_id.startsWith('secA_') ? 'sectionA' : answer.question_id.startsWith('secB_') ? 'sectionB'
          : answer.question_id.startsWith('listen_q_') ? 'listening' : /^q(?:\d+|_.+_\d+)$/.test(answer.question_id) ? 'sectionC' : null
      if (!category) continue
      const id = wrongQuestionId(canonicalPaperId(attempt.paper_id), metadata?.sourceQuestionId || answer.question_id)
      const key = `${attempt.attempt_id || attemptIndex}:${id}`
      const timestamp = Number.isFinite(answer.timestamp) ? answer.timestamp : Number.isFinite(attempt.start_time) ? attempt.start_time : 0
      if ((observations.get(key)?.timestamp ?? -Infinity) > timestamp) continue
      const correct = metadata?.correctOptionId ? optionLabel(answer.selected_option_id) === optionLabel(metadata.correctOptionId) : answer.is_correct
      observations.set(key, { id, category, correct, timestamp, paperId: metadata?.paperId, paperTitle: metadata?.paperTitle })
    }
  }
  const wrongOccurrences = new Map<string, number>()
  for (const observation of observations.values()) {
    const section = sections[observation.category]
    section.totalAnswered++
    if (observation.correct) section.correctCount++
    else wrongOccurrences.set(observation.id, (wrongOccurrences.get(observation.id) || 0) + 1)
    if (observation.paperId && observation.timestamp >= (latestTimes[observation.category] ?? -Infinity)) {
      section.latestPaperId = observation.paperId
      section.latestPaperTitle = observation.paperTitle
      latestTimes[observation.category] = observation.timestamp
    }
  }
  for (const item of new Map(wrongQuestions.map(item => [item.id, item])).values()) {
    if (item.reviewed) continue
    const section = sections[categoryFor(item)]
    section.pendingWrongCount++
    const retest = retests[item.id]
    const matches = retest?.sourceTimestamp === item.timestamp && retest.sourceSelectedOptionId === item.selectedOptionId
    const failedRetest = item.lastRetestCorrect === false || (matches && retest.lastRetestCorrect === false)
    if (failedRetest || (wrongOccurrences.get(item.id) || 0) >= 2) section.repeatedWrongCount++
  }
  const metrics = ANALYSIS_CATEGORIES.map(category => sections[category])
  for (const section of metrics) {
    section.accuracyRate = section.totalAnswered ? section.correctCount / section.totalAnswered * 100 : 0
    section.level = !section.totalAnswered ? '暂无样本' : section.totalAnswered < 3 ? '样本偏少' : section.accuracyRate < 60 ? '亟需强化' : section.accuracyRate < 80 ? '稳步提升' : '表现良好'
  }
  const totalAnswered = metrics.reduce((sum, item) => sum + item.totalAnswered, 0)
  const correctCount = metrics.reduce((sum, item) => sum + item.correctCount, 0)
  const pendingWrongCount = metrics.reduce((sum, item) => sum + item.pendingWrongCount, 0)
  const repeatedWrongCount = metrics.reduce((sum, item) => sum + item.repeatedWrongCount, 0)
  const isBeginner = totalAnswered < 5
  const qualified = metrics.filter(item => item.totalAnswered >= 3)
  const weakest = [...qualified].sort((a, b) => a.accuracyRate - b.accuracyRate || b.pendingWrongCount - a.pendingWrongCount || b.repeatedWrongCount - a.repeatedWrongCount || b.totalAnswered - a.totalAnswered)[0]
  const strongest = [...qualified].sort((a, b) => b.accuracyRate - a.accuracyRate || b.totalAnswered - a.totalAnswered)[0]
  const primaryWeakness = !isBeginner && weakest ? weakest.category : null
  const advantageCategory = !isBeginner && strongest ? strongest.category : null
  const diagnosisSummary = isBeginner ? `当前已有 ${totalAnswered} 条已答记录。先完成一篇阅读或一段听力，逐步积累可供回看的学习线索。`
    : primaryWeakness ? `在达到 3 条作答样本的题型中，${weakest!.label}正确率最低，为 ${formatAccuracy(weakest!.accuracyRate)}（${weakest!.correctCount}/${weakest!.totalAnswered}）；当前有 ${weakest!.pendingWrongCount} 道待攻克错题。`
      : `已保存 ${totalAnswered} 条已答记录，但各题型样本尚未达到 3 条。先集中完成一个题型，再生成主要薄弱项。`
  const actionableAdvice: WeaknessAdvice[] = []
  const addPractice = (section: WeaknessSectionMetrics, title: string, description: string) => actionableAdvice.push({ id: `practice-${section.category}`, title, description, kind: 'practice', category: section.category, paperId: section.latestPaperId, paperTitle: section.latestPaperTitle })
  const tips: Record<AnalysisCategory, string> = {
    sectionC: '先定位原文证据，再逐项排除干扰选项。', listening: '先听题目与音频独立作答，再回到原文核查漏听信息。',
    sectionA: '先判断空缺词性与固定搭配，再核对词汇银行中的语境义。', sectionB: '先抓陈述句关键词，再用段落同义改写核对匹配依据。'
  }
  if (primaryWeakness) addPractice(sections[primaryWeakness], `定向练习${sections[primaryWeakness].label}`, `正确率 ${formatAccuracy(sections[primaryWeakness].accuracyRate)}（${sections[primaryWeakness].correctCount}/${sections[primaryWeakness].totalAnswered}）。${tips[primaryWeakness]}`)
  else addPractice(sections.sectionC, '先积累仔细阅读样本', '完成至少一篇仔细阅读，先作答后核对，逐步补齐本地学习记录。')
  const target = [...metrics].filter(item => item.pendingWrongCount > 0).sort((a, b) => b.repeatedWrongCount - a.repeatedWrongCount || b.pendingWrongCount - a.pendingWrongCount)[0]
  if (target) actionableAdvice.push({ id: `batch-${target.category}`, title: target.repeatedWrongCount ? '优先巩固顽固错题' : '清理待攻克错题', description: `${target.label}有 ${target.pendingWrongCount} 道待攻克错题${target.repeatedWrongCount ? `，其中 ${target.repeatedWrongCount} 道重练未通过或多份答卷重复出错` : ''}。建议从 5 题专项批刷开始，答错后核查原位解析。`, kind: 'batch', category: target.category })
  else if (primaryWeakness === 'sectionA') actionableAdvice.push({ id: 'vocabulary', title: '配合生词本巩固词义', description: '将选词填空中不熟悉的词收录到生词本，结合真题原句复习词性与搭配。', kind: 'vocabulary' })
  else addPractice(sections.listening, '补齐听力训练样本', '选择有音频的试卷，独立作答后逐句核查，保留与阅读互补的练习记录。')
  if (primaryWeakness === 'sectionA' && actionableAdvice.length < 3 && !actionableAdvice.some(item => item.kind === 'vocabulary')) actionableAdvice.push({ id: 'vocabulary', title: '配合生词本巩固词义', description: '回顾已收藏词的词性、语境义与搭配，再回到选词填空验证。', kind: 'vocabulary' })
  return { sections, totalAnswered, correctCount, accuracyRate: totalAnswered ? correctCount / totalAnswered * 100 : 0, pendingWrongCount, repeatedWrongCount, primaryWeakness, advantageCategory, isBeginner, diagnosisSummary, actionableAdvice }
}

export async function getWeaknessAnalysis(): Promise<WeaknessAnalysisReport> {
  const { attempts, wrongQuestions, retests } = await getWeaknessAnalysisData()
  return computeWeaknessAnalysis(attempts, wrongQuestions, retests)
}
