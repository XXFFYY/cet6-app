/**
 * CET-6 选词填空 (Section A) 与长篇阅读 (Section B) 结构化解析服务
 */

import { requestCPA } from './cpa'

export interface BankedClozeBlankAnalysis {
  blank_id: number
  correct_letter: string
  correct_word: string
  word_pos: string // 词性 (n., v., adj., adv.)
  grammar_clue: string // 句法考点与空缺词性分析
  context_logic: string // 上下文语义对应与搭配依据
  translation_zh?: string // 该空所在整句译文
}

export interface SectionAAnalysisResult {
  paper_id: string
  blanks_analysis: Record<number, BankedClozeBlankAnalysis>
}

export interface LongReadingQuestionAnalysis {
  question_id: number
  target_paragraph: string
  statement_en: string
  statement_zh: string
  clue_quote: string
  clue_quote_zh: string
  paraphrase_logic: string // 同义改写与核心替换逻辑
}

export interface SectionBAnalysisResult {
  paper_id: string
  questions_analysis: Record<number, LongReadingQuestionAnalysis>
}

/**
 * 针对选词填空生成单空或批量深度语法与语义解析
 */
export async function getOrGenerateSectionAAnalysis(params: {
  paperId: string
  passageText: string
  blanks: { id: number; answer: string; correct_word?: string }[]
  wordBank: { letter: string; word: string }[]
}): Promise<Record<number, BankedClozeBlankAnalysis>> {
  const cacheKey = `cet6_ab_analysis_secA_${params.paperId}`

  try {
    const cached = localStorage.getItem(cacheKey)
    if (cached) {
      const parsed = JSON.parse(cached)
      if (parsed && Object.keys(parsed).length >= 10) {
        return parsed
      }
    }
  } catch (e) {
    // ignore
  }

  const prompt = `你是一位精通大学英语六级(CET-6)选词填空(Banked Cloze)的教研名师。
请对以下选词填空短文及 10 个挖空题目生成逐空的深度语法考点与语境辨析解析。

【短文内容】：
${params.passageText}

【15 个备选词 (Word Bank)】：
${params.wordBank.map(w => `${w.letter}. ${w.word}`).join(', ')}

【10 个挖空的官方答案】：
${params.blanks.map(b => `[${b.id}]: ${b.answer} (${b.correct_word || ''})`).join(', ')}

【请输出严格合法的 JSON 对象】：
输出格式为：
{
  "26": {
    "blank_id": 26,
    "correct_letter": "选项字母",
    "correct_word": "单词",
    "word_pos": "词性（如 adj. 形容词）",
    "grammar_clue": "句法结构与空缺语法分析（说明此处缺少什么成分）",
    "context_logic": "上下文语义逻辑与搭配线索（说明为何选该词）"
  },
  ...（涵盖 26 到 35 每一个空）
}

注意：务必只输出严格合法的 JSON，不要输出任何 markdown 格式标记或额外闲聊。`

  const rawContent = await requestCPA({
    messages: [
      { role: 'system', content: '你是一位精通六级选词填空的教研总监。不得输出思考过程或思考标签。只输出严格合法的 JSON 对象。' },
      { role: 'user', content: prompt }
    ],
    response_format: { type: 'json_object' }
  })
  const cleanJson = rawContent.replace(/^```json\s*/, '').replace(/\s*```$/, '').trim()
  const parsed = JSON.parse(cleanJson)
  const result: Record<number, BankedClozeBlankAnalysis> = {}
  for (const b of params.blanks) {
    const item = parsed[String(b.id)] || parsed[b.id]
    if (item) {
      result[b.id] = {
        blank_id: b.id,
        correct_letter: item.correct_letter || b.answer,
        correct_word: item.correct_word || b.correct_word || '',
        word_pos: item.word_pos || '',
        grammar_clue: item.grammar_clue || '',
        context_logic: item.context_logic || ''
      }
    } else {
      result[b.id] = {
        blank_id: b.id,
        correct_letter: b.answer,
        correct_word: b.correct_word || '',
        word_pos: '',
        grammar_clue: '句法搭配考查',
        context_logic: '根据上下文逻辑与词性对应选择'
      }
    }
  }
  try {
    localStorage.setItem(cacheKey, JSON.stringify(result))
  } catch (e) {}
  return result
}

/**
 * 针对长篇阅读匹配生成逐题题眼定位、原句摘录与同义改写解析
 */
export async function getOrGenerateSectionBAnalysis(params: {
  paperId: string
  title: string
  paragraphs: { letter: string; text: string }[]
  questions: { id: number; statement: string; answer: string }[]
}): Promise<Record<number, LongReadingQuestionAnalysis>> {
  const cacheKey = `cet6_ab_analysis_secB_${params.paperId}`

  try {
    const cached = localStorage.getItem(cacheKey)
    if (cached) {
      const parsed = JSON.parse(cached)
      if (parsed && Object.keys(parsed).length >= 10) {
        return parsed
      }
    }
  } catch (e) {
    // ignore
  }

  // 整理题目列表和包含答案段落的文本
  const prompt = `你是一位精通大学英语六级(CET-6)长篇阅读(Matching)的教研名师。
请对以下文章及 10 道题目匹配进行深度题眼定位与同义替换改写解析。

【文章篇名】：${params.title}
【文章段落】：
${params.paragraphs.map(p => `[${p.letter}] ${p.text}`).join('\n\n')}

【10 道匹配题目及官方匹配段落】：
${params.questions.map(q => `Question ${q.id}: "${q.statement}" -> 对应 [${q.answer}] 段`).join('\n')}

【请输出严格合法的 JSON 对象】：
输出格式为：
{
  "36": {
    "question_id": 36,
    "target_paragraph": "目标段落字母",
    "statement_zh": "陈述句准确中文翻译",
    "clue_quote": "该段落中对应的核心题眼原英文句子",
    "clue_quote_zh": "核心题眼句子的中文翻译",
    "paraphrase_logic": "核心改写逻辑剖析：指出题目陈述句与原文题眼句存在哪些词汇同义替换、句式转换或概念对应"
  },
  ...（涵盖全部 10 道题）
}

注意：务必只输出严格合法的 JSON，不要输出任何 markdown 格式标记或额外文本。`

  const rawContent = await requestCPA({
    messages: [
      { role: 'system', content: '你是一位精通六级长篇阅读匹配的教研总监。不得输出思考过程或思考标签。只输出严格合法的 JSON 对象。' },
      { role: 'user', content: prompt }
    ],
    response_format: { type: 'json_object' }
  })
  const cleanJson = rawContent.replace(/^```json\s*/, '').replace(/\s*```$/, '').trim()
  const parsed = JSON.parse(cleanJson)
  const result: Record<number, LongReadingQuestionAnalysis> = {}
  for (const q of params.questions) {
    const item = parsed[String(q.id)] || parsed[q.id]
    if (item) {
      result[q.id] = {
        question_id: q.id,
        target_paragraph: item.target_paragraph || q.answer,
        statement_en: q.statement,
        statement_zh: item.statement_zh || '',
        clue_quote: item.clue_quote || '',
        clue_quote_zh: item.clue_quote_zh || '',
        paraphrase_logic: item.paraphrase_logic || ''
      }
    } else {
      result[q.id] = {
        question_id: q.id,
        target_paragraph: q.answer,
        statement_en: q.statement,
        statement_zh: '',
        clue_quote: '',
        clue_quote_zh: '',
        paraphrase_logic: `此题信息对应 [${q.answer}] 段的相关论述。`
      }
    }
  }
  try {
    localStorage.setItem(cacheKey, JSON.stringify(result))
  } catch (e) {}
  return result
}
