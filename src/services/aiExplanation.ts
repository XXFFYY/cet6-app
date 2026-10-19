/**
 * CET-6 题目题眼定位、深度逻辑解析与多轮追问 AI 服务
 */

import { requestCPA, type CPARequestOptions } from './cpa'

export interface AIQuestionExplanation {
  clue_sentence: string
  clue_sentence_zh: string
  clue_paragraph: number
  clue_sentence_id?: string
  why_correct: string
  why_wrong: Record<string, string>
}

export interface AIListeningExplanation {
  clue_sentence: string
  clue_sentence_zh: string
  clue_sentence_id?: number
  why_correct: string
  why_wrong: Record<string, string>
}

export interface ListeningExplanationParams {
  paperId: string
  questionNumber: number
  audioStem: string
  options: { label: string; text: string }[]
  correctLabel: string
  transcript: { sentence_id: number; start_ms: number; end_ms: number; text: string }[]
}

const pendingListeningExplanations = new Map<string, Promise<AIListeningExplanation>>()
const normalizeEvidence = (text: string) => text.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()

function validateListeningExplanation(value: unknown, params: ListeningExplanationParams): AIListeningExplanation | null {
  if (!value || typeof value !== 'object') return null
  const parsed = value as Record<string, unknown>
  const required = ['clue_sentence', 'clue_sentence_zh', 'why_correct'] as const
  if (required.some(key => typeof parsed[key] !== 'string' || !(parsed[key] as string).trim())) return null
  if (!parsed.why_wrong || typeof parsed.why_wrong !== 'object' || Array.isArray(parsed.why_wrong)) return null
  const wrong = parsed.why_wrong as Record<string, unknown>
  const distractors = params.options.filter(o => o.label !== params.correctLabel)
  if (distractors.some(o => typeof wrong[o.label] !== 'string' || !(wrong[o.label] as string).trim())) return null
  // Match the actual evidence text rather than trusting a model-supplied numeric ID.
  const evidence = normalizeEvidence(parsed.clue_sentence as string)
  const matches = params.transcript.filter(s => normalizeEvidence(s.text) === evidence)
  const sentence = matches.find(s => s.sentence_id === parsed.clue_sentence_id) || matches[0]
  if (!sentence) return null
  return {
    clue_sentence: sentence.text,
    clue_sentence_zh: (parsed.clue_sentence_zh as string).trim(),
    clue_sentence_id: sentence.sentence_id,
    why_correct: (parsed.why_correct as string).trim(),
    why_wrong: Object.fromEntries(distractors.map(o => [o.label, (wrong[o.label] as string).trim()]))
  }
}

/** Offline-injected explanations are used as-is when they still match the transcript and options. */
export function staticListeningExplanation(value: unknown, params: ListeningExplanationParams): AIListeningExplanation | null {
  return validateListeningExplanation(value, params)
}

/** Valid localStorage hits return synchronously; cache misses share an asynchronous CPA request. */
export function getOrGenerateListeningExplanation(params: ListeningExplanationParams): AIListeningExplanation | Promise<AIListeningExplanation> {
  const cacheKey = `cet6_ai_listening_exp_${params.paperId}_${params.questionNumber}`
  const sourceFingerprint = JSON.stringify(params)
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null')
    if (!cached?.sourceFingerprint || cached.sourceFingerprint === sourceFingerprint) {
      const hit = validateListeningExplanation(cached, params)
      if (hit) return hit
    }
  } catch { /* Invalid or unavailable storage must not block generation. */ }

  const requestKey = JSON.stringify([cacheKey, sourceFingerprint])
  const pending = pendingListeningExplanations.get(requestKey)
  if (pending) return pending
  if (!params.transcript.length) return Promise.reject(new Error('本单元暂无听力原文，暂时无法定位题眼。'))
  if (!params.options.some(o => o.label === params.correctLabel)) return Promise.reject(new Error('本题缺少有效的官方答案。'))

  const prompt = `请根据以下 CET-6 听力材料、录音提问及官方答案，定位最直接的证据句并分析解题逻辑。
【试卷与题号】：${params.paperId} / Question ${params.questionNumber}
【录音提问】：${params.audioStem.trim() || '无录音提问文本：按选项与官方答案进行选项推断，不要编造题干。'}
【选项】：
${params.options.map(o => `${o.label}. ${o.text}`).join('\n')}
【官方标准答案】：${params.correctLabel}
【本单元完整听力原文（sentence_id 与起止时间均为真实数据）】：
${JSON.stringify(params.transcript)}
请从材料中选出最直接支持官方答案的一整句原文，逐字摘录，不要改写或拼接；匹配其真实 sentence_id。指出正确选项的同义替换、转述或逻辑对应。为其他每个选项给出具体错因，并结合原文说明，不能只写笼统结论。
只输出严格合法的 JSON：
{
  "clue_sentence": "逐字摘录的一整句英文证据",
  "clue_sentence_zh": "该句准确中文翻译",
  "clue_sentence_id": 0,
  "why_correct": "正确项依据、具体同义替换与逻辑对应",
  "why_wrong": {
    ${params.options.filter(o => o.label !== params.correctLabel).map(o => `"${o.label}": "具体错因（无中生有、偷换时间地点、原文相反等）与原文对照"`).join(',\n    ')}
  }
}
不要输出 Markdown、思考过程或多余文字。`
  const request = (async () => {
    const raw = await requestCPA({
      messages: [
        {role:'system',content:'你是一位大学英语六级听力教研专家。基于给定原文和官方答案解释证据，不编造证据。只输出严格合法的 JSON。'},
        {role:'user',content:prompt}
      ],
      response_format: {type:'json_object'},
      reasoning_effort: 'none'
    })
    let value: unknown
    try { value = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()) }
    catch { throw new Error('解析格式不完整，请重试。') }
    const explanation = validateListeningExplanation(value, params)
    if (!explanation) throw new Error('解析缺少完整依据或题眼句未匹配原文，请重试。')
    try { localStorage.setItem(cacheKey, JSON.stringify({...explanation, sourceFingerprint})) }
    catch { /* A full or disabled localStorage still permits the current explanation. */ }
    return explanation
  })().finally(() => pendingListeningExplanations.delete(requestKey))
  pendingListeningExplanations.set(requestKey, request)
  return request
}

export interface QAHistoryItem {
  role: 'user' | 'assistant'
  content: string
  timestamp?: number
}

/**
 * 获取题目的深度逻辑解析（含题眼句定位、正确选项分析、干扰项辨析）
 */
export async function getOrGenerateExplanation(params: {
  questionId: string
  questionNumber: number
  stem: string
  options: { label: string; text: string }[]
  correctLabel: string
  passageText: string
  sentences?: { sentence_id: string; text: string }[]
}): Promise<AIQuestionExplanation> {
  const cacheKey = `cet6_ai_exp_${params.questionId}`
  
  // 1. 尝试从本地缓存读取
  try {
    const cached = localStorage.getItem(cacheKey)
    if (cached) {
      const parsed = JSON.parse(cached)
      if (parsed && parsed.why_correct && parsed.why_wrong) {
        return parsed
      }
    }
  } catch (e) {
    // ignore
  }

  // 2. 调用 AI 生成结构化解析
  const prompt = `你是一位大学英语六级(CET-6)命题与解题专家。\n请根据以下阅读理解文章及题目，进行深度逻辑解析与题眼定位。\n\n【文章内容】：\n${params.passageText}\n\n【题目】：\nQuestion ${params.questionNumber}: ${params.stem}\n\n【选项】：\n${params.options.map(o => `${o.label}. ${o.text}`).join('\n')}\n\n【官方标准答案】：[${params.correctLabel}]\n\n【请输出严格合法的 JSON 对象】：\n{\n  "clue_sentence": "原文题眼句子英文（摘录自原文核心证据句）",\n  "clue_sentence_zh": "题眼句子的准确中文翻译",\n  "clue_paragraph": 1,\n  "why_correct": "详细阐述正确选项为什么对：指出与原文哪处对应，同义词/短语是如何替换改写的，逻辑主线是什么",\n  "why_wrong": {\n    ${params.options.filter(o => o.label !== params.correctLabel).map(o => `"${o.label}": "分析选项${o.label}为什么错（如无中生有/偷换概念/与原文相反/过度推论等）"`).join(',\n    ')}\n  }\n}\n\n注意：务必只输出严格合法的 JSON，不要包含任何 markdown 标记或多余文字。`

  const rawContent = await requestCPA({
    messages: [
      { role: 'system', content: '你是一位精通大学英语六级考试命题规律的高考/六级英语教研总监。不得输出思考过程或思考标签。只输出严格合法的 JSON 对象。' },
      { role: 'user', content: prompt }
    ],
    response_format: { type: 'json_object' },
    reasoning_effort: 'none'
  })
  const cleanJson = rawContent.replace(/^```json\s*/, '').replace(/\s*```$/, '').trim()
  const parsed: AIQuestionExplanation = JSON.parse(cleanJson)

  // 尝试在文章的句子列表中匹配出最相似的 sentence_id
  if (params.sentences && params.sentences.length > 0 && parsed.clue_sentence) {
    const targetWords = parsed.clue_sentence.toLowerCase().split(/\s+/).filter(w => w.length > 3)
    let bestScore = 0
    let matchedId = ''
    for (const s of params.sentences) {
      const sWords = s.text.toLowerCase().split(/\s+/)
      let count = 0
      for (const tw of targetWords) {
        if (sWords.includes(tw)) count++
      }
      const score = count / (targetWords.length || 1)
      if (score > bestScore) {
        bestScore = score
        matchedId = s.sentence_id
      }
    }
    if (bestScore > 0.3) {
      parsed.clue_sentence_id = matchedId
    }
  }

  // 存入缓存
  try {
    localStorage.setItem(cacheKey, JSON.stringify(parsed))
  } catch (e) {
    // ignore
  }

  return parsed
}

/**
 * 针对当前题目与解析进行多轮 AI 追问
 */
export async function askFollowUpQuestion(params: {
  questionNumber: number
  stem: string
  options: { label: string; text: string }[]
  correctLabel: string
  passageText: string
  explanation?: AIQuestionExplanation | null
  history: QAHistoryItem[]
  questionText: string
}): Promise<string> {
  const expContext = params.explanation
    ? `【已有基础解析】：\n题眼：${params.explanation.clue_sentence}\n为什么选${params.correctLabel}：${params.explanation.why_correct}\n干扰项错因：${JSON.stringify(params.explanation.why_wrong, null, 2)}`
    : ''

  const messages: CPARequestOptions['messages'] = [
    {
      role: 'system',
      content: `你是一位专业亲切的大学英语六级(CET-6)AI助教名师。\n你的任务是解答学生针对本题的个性化追问。\n回复风格：通俗易懂、直击考点、要点清晰、口语化解答，适当给出解题心法或词汇辨析。控制在250字以内。使用简洁 Markdown：分段、加粗关键词，按需使用列表、行内代码或引用口诀。只展示结论、必要的依据和教学说明，不输出内部思考过程或思考标签。`
    },
    {
      role: 'user',
      content: `【阅读文章】：\n${params.passageText}\n\n【题目】：Question ${params.questionNumber}: ${params.stem}\n【选项】：\n${params.options.map(o => `${o.label}. ${o.text}`).join('\n')}\n【答案】：${params.correctLabel}\n\n${expContext}`
    },
    {
      role: 'assistant',
      content: '我是你的 CET-6 专属 AI 助教。针对这道题的题眼定位、选项辨析或长难句，有什么疑问随时问我！'
    }
  ]

  // 加入历史追问记录
  for (const h of params.history) {
    messages.push({
      role: h.role,
      content: h.content
    })
  }

  // 加入最新追问
  messages.push({
    role: 'user',
    content: params.questionText
  })

  return requestCPA({ messages, reasoning_effort: 'low', timeoutMs: 30_000 })
}
