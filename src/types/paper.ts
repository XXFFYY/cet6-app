import type { AIQuestionExplanation } from '../services/aiExplanation'
export interface WrongQuestionRetestRecord {
  retestCount: number
  lastRetestCorrect?: boolean
  lastRetestOptionId?: string
  lastRetestAt?: number
}

export interface WrongQuestionOption {
  id: string
  label: string
  text: string
}

export interface WrongQuestionItem extends Partial<WrongQuestionRetestRecord> {
  id: string
  paperId: string
  paperTitle?: string
  mode: 'reading' | 'listening'
  sectionMode?: 'sectionA' | 'sectionB' | 'sectionC'
  unitIndex?: number
  questionIndex?: number
  questionNumber?: number
  questionText?: string
  selectedOptionId: string
  correctOptionId?: string
  clueSentenceIds?: string[]
  timestamp: number
  reviewed?: boolean
  sourceQuestionId?: string
  options?: WrongQuestionOption[]
}

export interface VocabularySourceContext {
  paperId: string
  paperTitle: string
  mode: 'reading' | 'listening'
  readingSectionMode?: 'sectionA' | 'sectionB' | 'sectionC'
  passageIndex?: number
  questionId?: string
  sentenceId?: string
  timestamp?: number // Audio time in seconds; passageIndex is zero-based.
  snippet?: string
}

export interface VocabularyItem {
  bookContexts?: import('./shanbay').VocabularyBookContext[]
  bookContext?: import('./shanbay').VocabularyBookContext
  word: string
  lemma: string
  sentence_context: string
  sense_zh: string
  added_at: number
  review_count: number
  stage?: number
  last_reviewed_at?: number
  next_review_at?: number
  lapse_count?: number
  contextSource?: VocabularySourceContext
  contextSources?: VocabularySourceContext[]
}

export interface Span {
  start: number
  end: number
  quote: string
}

export interface Token {
  token_id: string
  lemma: string
  surface: string
  span: Span
  syllabus_source_id: string
  sense_zh: string
}

export interface Sentence {
  sentence_id: string
  text: string
  translation_zh: string | null
  speaker?: string | null
  core_tokens: Token[]
}

export interface Paragraph {
  paragraph_id: string
  translation_zh: string | null
  sentences: Sentence[]
}

export interface Option {
  option_id: string
  label: 'A' | 'B' | 'C' | 'D'
  text: string
  translation_zh?: string | null
}

export interface Paraphrase {
  sentence_id: string
  source_span: Span
  option_id: string
  target_span: Span
  relation: 'synonym' | 'paraphrase' | 'inference'
  explanation_zh: string
}

export interface Distractor {
  option_id: string
  error_type: string
  reason_zh: string
  evidence_sentence_ids: string[]
}

export interface Question {
  question_id: string
  number: number
  kind: 'single_choice'
  stem: string | null
  stem_translation_zh?: string | null
  options: Option[]
  answer_option_id: string
  answer_source_id: string
  clue_sentence_ids: string[]
  explanation_zh: string
  /** 离线静态深度解析（题眼句/同义替换/干扰项错因）；存在时前端直出，不请求网络 AI */
  explanation?: AIQuestionExplanation | null
  paraphrase_matrix: Paraphrase[]
  distractors: Distractor[]
  review_status: 'draft' | 'reviewed'
}

export interface Unit {
  unit_id: string
  type: 'careful_reading' | 'listening_conversation'
  title: string
  source_ids: string[]
  paragraphs: Paragraph[]
  questions: Question[]
}

export interface Paper {
  schema_version: string
  content_version: string
  paper_id: string
  meta: {
    title: string
    exam_session: string
    variant: string
    authenticity: string
    coverage: string[]
    source_ids: string[]
  }
  sources: Array<{
    source_id: string
    kind: string
    locator: string
    verification: string
  }>
  audio_assets: any[]
  units: Unit[]
}

export interface UserAnswerRecord {
  question_id: string
  selected_option_id: string
  is_correct: boolean
  timestamp: number
}

// ================= 选词填空 (Section A) 数据模型 =================
export interface BankedClozeBlankStaticAnalysis {
  grammar_role: string
  explanation: string
  word_pos?: string
}

export interface BankedClozeBlank {
  id: number
  answer: string
  correct_word: string
  /** 离线注水的逐空解析；缺省时回退在线 AI 解析 */
  analysis?: BankedClozeBlankStaticAnalysis
}

export interface BankedClozeWord {
  letter: string
  word: string
  /** 离线注水的词性 + 中文释义，如 "adv. 自动地" */
  meaning_zh?: string
}

export interface SectionABankedCloze {
  instructions: string
  passage: string
  blanks: BankedClozeBlank[]
  word_bank: BankedClozeWord[]
  /** 离线译文 [段落][句子]，与 SectionABankedCloze.vue 的分段/分句 1:1 对齐，挖空已按答案补全 */
  sentences_zh?: string[][]
}

// ================= 长篇阅读 (Section B) 数据模型 =================
export interface LongReadingParagraph {
  letter: string
  text: string
  translation_zh?: string
}

export interface LongReadingEvidence {
  clue_sentence: string
  clue_sentence_zh: string
  why_matched: string
}

export interface LongReadingQuestion {
  id: number
  statement: string
  answer: string
  statement_zh?: string
  evidence?: LongReadingEvidence
}

export interface SectionBLongReading {
  title: string
  instructions: string
  paragraphs: LongReadingParagraph[]
  questions: LongReadingQuestion[]
}

export interface SectionABBundleItem {
  paper_id: string
  exam_session: string
  set_num: number
  title: string
  sectionA?: SectionABankedCloze
  sectionB?: SectionBLongReading
}

// ================= 六级听力数据模型 =================
export interface ListeningQuestion {
  number: number
  options: {
    A: string
    B: string
    C: string
    D: string
  }
  official_answer: string
  audio_start_ms: number | null
  audio_end_ms: number | null
  audio_stem?: string | null
  /** Offline-injected Chinese for the spoken question stem (resolveListeningQuestionStem). */
  stem_zh?: string
  options_zh?: { A: string; B: string; C: string; D: string }
  explanation?: ListeningQuestionExplanation
}

export interface ListeningQuestionExplanation {
  clue_sentence: string
  clue_sentence_zh: string
  clue_sentence_id: number
  why_correct: string
  why_wrong: Record<string, string>
}

export interface ListeningTranscriptSentence {
  sentence_id: number
  start_ms: number
  end_ms: number
  text: string
  translation_zh?: string
}

export interface ListeningUnit {
  unit_id: string
  title: string
  audio_start_ms: number | null
  audio_end_ms: number | null
  questions: ListeningQuestion[]
  transcript?: ListeningTranscriptSentence[]
}

export interface ListeningSection {
  section_id: string
  title: string
  audio_start_ms: number | null
  audio_end_ms: number | null
  units: ListeningUnit[]
}

export interface ListeningPaper {
  schema_version: string
  paper_id: string
  meta: {
    title: string
    exam_session: string
    set_num: number
    has_audio: boolean
    audio_duration_ms: number
    alignment_type?: string
  }
  audio_file: string
  audio_url: string
  sections: ListeningSection[]
}
