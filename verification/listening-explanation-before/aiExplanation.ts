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
