import type { ListeningPaper, SectionABBundleItem, SectionABankedCloze, SectionBLongReading } from '../../types/paper'

/**
 * Content Pack 协议 v1。
 *
 * 目录布局（内置包位于 public/data/packs/cet6-builtin/，第三方包同构）：
 *   pack.json                          ContentPackManifest：身份 + 全局轻量索引（首屏唯一必需的内容数据）
 *   papers/<paperId>/reading.json      PaperContentUnit      仔细阅读（Section C）
 *   papers/<paperId>/section_ab.json   SectionABContentUnit  选词填空 + 长篇匹配
 *   papers/<paperId>/listening.json    ListeningContentUnit  听力（含逐句时间轴、译文与解析）
 *
 * 清单只描述「怎么找、怎么校验、怎么定位」，题干/选项/译文这类重内容一律放在分块里按需拉取。
 */
export const CONTENT_PACK_SCHEMA = 'cet-content-pack/1'

export type PackChunkKind = 'reading' | 'sectionAB' | 'listening'

/** 分块文件引用。sha256 同时承担完整性校验与本地缓存失效键。 */
export interface PackChunkRef {
  /** 相对包根目录的路径，禁止 `..` 与绝对路径。 */
  path: string
  bytes: number
  sha256: string
}

/** 一个题组（一篇仔细阅读 / 一个听力单元 / 选词填空 / 长篇匹配）的题号与标准答案，按题序对齐。 */
export interface QuestionSetSummary {
  numbers: number[]
  /** 每题一个大写字母，长度与 numbers 相同。 */
  answers: string
}

export interface ListeningUnitSummary extends QuestionSetSummary {
  /** 每题在整卷音频中的起点（毫秒）。 */
  startMs: (number | null)[]
  /** 该单元逐句稿的 sentence_id 闭区间 [min,max]；无逐句稿时为 null。 */
  sentenceIds: [number, number] | null
}

export interface ReadingPackEntry {
  chunk: PackChunkRef
  /** 按 passage_index 对齐。 */
  units: QuestionSetSummary[]
}

export interface SectionABPackEntry {
  chunk: PackChunkRef
  sectionA?: QuestionSetSummary
  sectionB?: QuestionSetSummary
}

export interface ListeningPackEntry {
  chunk: PackChunkRef
  audioUrl: string
  sections: { title: string; units: ListeningUnitSummary[] }[]
}

export interface PackPaperEntry {
  id: string
  title: string
  /** 考试场次，如 2023-12。 */
  session: string
  /** 套数。 */
  set: number
  reading?: ReadingPackEntry
  sectionAB?: SectionABPackEntry
  listening?: ListeningPackEntry
}

export interface ContentPackManifest {
  schema: typeof CONTENT_PACK_SCHEMA
  /** 全局唯一的包 ID，也是本地缓存的命名空间。 */
  id: string
  name: string
  exam: string
  /** 由全部分块摘要派生；版本变化即淘汰旧缓存。 */
  version: string
  stats: { papers: number; reading: number; sectionAB: number; listening: number; chunks: number; chunkBytes: number }
  papers: PackPaperEntry[]
}

/** 仔细阅读分块内容（沿用创作期 all_papers_bundle 中单卷的形状）。 */
export interface PaperContentUnit {
  paper_id: string
  title: string
  exam_session: string
  set_num: number
  total_passages: number
  total_questions: number
  passages: {
    passage_index: number
    text: string
    paragraphs?: unknown
    sentences_zh?: unknown[]
    paragraphs_zh?: unknown[]
    questions: {
      number: number
      stem: string
      answer?: string
      official_answer?: string
      options: Record<string, string> | { label?: string; option_id?: string; text: string }[]
    }[]
  }[]
  sectionA?: SectionABankedCloze
  sectionB?: SectionBLongReading
}

export type SectionABContentUnit = SectionABBundleItem
export type ListeningContentUnit = ListeningPaper

export interface PackChunkTypes {
  reading: PaperContentUnit
  sectionAB: SectionABContentUnit
  listening: ListeningContentUnit
}
