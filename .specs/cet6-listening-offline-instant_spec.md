# 听力原文译文与题目离线秒出 · 设计规范

## 1. 背景与目标
内置包 `public/data/packs/cet6-builtin/papers/*/listening.json` 已含全部 `transcript[].translation_zh`（≈9,290 句）与 `questions[].stem_zh` / `options_zh`（≈1,025 题）。
`ListeningWorkspace.vue` 目前仍用「ref + watch 填充 + 异步 loadXxx + pending 占位」链路：`sentenceTranslations`/`quizTranslations` 是 watcher 回填的 ref，模板里还有“获取译文中…”“⏳ 译文解析中...”“译文暂未获取”占位，切卷/切 Unit/开关译文时存在一帧空窗或异步抖动。

目标：静态译文成为**同步派生数据**（不经 watcher、不经 Promise、不经 IDB/Provider），渲染第一帧即有；联网翻译仅作为理论上不会触发的兜底，且不再渲染任何加载占位。

## 2. 设计决策
1. 新增**纯函数模块** `src/services/listeningStaticTranslations.ts`：零副作用、零异步、零存储/网络/AI 依赖（Open-Core：核心不得引入 CPA/商业 API 耦合）。仅允许 `import type` 自 `../types/`。
2. `ListeningWorkspace.vue` 用 `computed` 调用该模块得到静态译文表（`staticTranscriptMap`、`staticQuizMap`），模板直接读取；远程兜底结果放入独立 ref 作叠加层（静态优先）。切卷/切 Unit/切题/开关译文都因 computed 依赖自动同步生效，无需等待 watcher。
3. 保留 `syncStaticTranscriptTranslations` / `syncStaticQuizTranslations` 函数名（既有测试/习惯依赖），但内部改为委托新模块并同步写入 memory cache（`setMemoryTranslation`），`flush` 不得延迟渲染。
4. 删除模板中的加载占位：“获取译文中…”、“译文解析中”、`transcript-translation-pending` 元素（及无用的 pending ref）。无译文时渲染空，不渲染占位文案。
5. `loadTranscriptTranslations` / `loadQuizTranslations` 仅对 `listMissing*Items` 返回的条目发起请求；对内置数据该列表恒为空，因此不发起 `translateTextItems`。
6. 不动：4 层工作区布局、错题本、音频播放/循环/单句高亮/原声透镜逻辑、`aiTranslate.ts` 公共 API。

## 3. 接口契约（仅签名）
```ts
// src/services/listeningStaticTranslations.ts
import type { ListeningTranscriptSentence, ListeningQuestion } from '../types/paper' // 仅类型

export type OptionLabel = 'A' | 'B' | 'C' | 'D'
export interface MissingItem { key: string; text: string }

/** `${unitId || 'listening'}_s${sentenceId}`，与现有 getSentenceKey 一致。 */
export function sentenceTranslationKey(unitId: string | undefined, sentenceId: number | string): string
/** `listening:${paperId}:${unitId}:q${number}:${part}`，part 为 'stem' 或 A-D，与现有 quizTranslationKey 一致。 */
export function quizTranslationKey(paperId: string | undefined, unitId: string | undefined, number: number, part: string): string

/** 返回 trim 后的 translation_zh；非字符串/空白/入参为空 → ''。绝不返回 undefined/null，不改写内部内容。 */
export function staticSentenceZh(sentence: unknown): string
/** 同上，针对 q.stem_zh。 */
export function staticStemZh(question: unknown): string
/** 同上，针对 q.options_zh[label]。 */
export function staticOptionZh(question: unknown, label: OptionLabel): string

/** key→译文；仅含非空静态译文；sentences 为 null/undefined → {}。新对象，不改入参。 */
export function buildStaticTranscriptMap(unitId: string | undefined, sentences: readonly unknown[] | null | undefined): Record<string, string>
/** 题干（key 末段 'stem'）+ A-D 选项；仅含非空静态译文；questions 为空 → {}。 */
export function buildStaticQuizMap(paperId: string | undefined, unitId: string | undefined, questions: readonly unknown[] | null | undefined): Record<string, string>

/** 原文非空白且无静态译文的句子 → [{key,text}]。 */
export function listMissingTranscriptItems(unitId: string | undefined, sentences: readonly unknown[] | null | undefined): MissingItem[]
/** 选项文本非空白且无 options_zh 的项 + （stems 给出该题非空题干原文且无 stem_zh 的）stem 项。stems 为 Map<题号, 题干原文>，可省略。 */
export function listMissingQuizItems(paperId: string | undefined, unitId: string | undefined, questions: readonly unknown[] | null | undefined, stems?: ReadonlyMap<number, string>): MissingItem[]
```

## 4. 行为表
| 输入 | 期望 | 用例 |
|---|---|---|
| `sentenceTranslationKey('conversation_1',5)` / `(undefined,7)` | `conversation_1_s5` / `listening_s7`；quiz key 同现有格式 | test_module_key_formats_match_workspace |
| translation_zh `' 你好。 '` | `'你好。'`；内部空白/换行保留 | test_static_sentence_zh_trims_and_never_undefined |
| translation_zh 为 undefined/null/''/空白/数字/对象/数组 | `''` | 同上 |
| 入参 undefined/null/非对象；`options_zh:null` | `''` / `{}` / `[]`，不抛错 | test_static_sentence_zh_null_safe |
| 4 句中 2 句有译文 | map 仅含这 2 句，key 带 unitId | test_build_transcript_map_synthetic |
| 不同 unit 同 sentence_id | key 互不冲突 | test_build_transcript_map_unit_isolation |
| 完整题 | `stem` + A-D 共 5 个 key，值 trim | test_build_quiz_map_synthetic |
| options_zh 部分缺失/空白/null；无 options | 只含有效项，值均为 string | test_quiz_partial_and_malformed_options_zh |
| 缺失判定（空白原文不算缺失；有 stem_zh 不缺） | 见测试夹具 | test_missing_lists_synthetic |
| 调用后入参 | 深相等于调用前 | test_inputs_not_mutated |
| 全部内置 41 卷 | map 1:1 全覆盖、missing 恒空、过程中 `fetch` 调用 0 次 | test_real_data_zero_missing_and_zero_fetch |
| 返回值 | 非 Promise（同步） | test_real_data_results_are_synchronous_not_thenable |
| 模块源码 | 仅 type 导入；无 fetch/storage/async/商业 API 字样 | test_module_is_open_core_pure |
| Vue 源码 | 导入并使用新模块四个函数 | test_workspace_imports_static_module |
| Vue 源码 | 无“获取译文中”“译文解析中”“transcript-translation-pending” | test_workspace_has_no_loading_placeholders |
| 数据/既有函数保持 | 回归 | test_static_data_*、test_checkpoint_files_exist_and_parse、test_workspace_keeps_sync_functions_and_playback_controls |

## 5. 边界与异常
- 译文为空白串视为缺失，不得显示 `undefined`/`null`。
- 原文空白的句子/选项永不进入 missing（无需翻译）。
- sentence_id 可为 number 或 string；key 用模板字符串拼接。
- 模块对任何输入不抛异常。

## 6. 非目标
- 不修改 JSON 数据与 `scripts/cache/*`；不改 `aiTranslate.ts` 签名；不改播放/循环/错题本；不重做 UI 样式。
- 数据质量问题（见 contract 的 open_questions）不在本次范围。

## 7. 给 Executor 的施工提示
- 测试命令：`node tests/unit/test_cet6_listening_offline_instant.cjs`（node:test，esbuild 即时打包新模块，故模块不得依赖 `import.meta.env` 之外的浏览器全局）。
- 参考现有逻辑：`ListeningWorkspace.vue` 约 188–261（quiz）与 318–407（transcript）行、模板 1402/1429/1531–1532 行。
- 模板建议：句子行 `{{ staticTranscriptMap[getSentenceKey(id)] || remoteTranscript[key] }}`；选项行同理，去掉 `getSyncTranslation(...)` 与 pending 三元。
- 译文开关/`preserveTranscriptViewport` 保持原有视口锚定逻辑。
- 完成后依次跑：本测试 → `npm run test:content-pack:offline` → `npm run build`（vue-tsc -b + vite build 零错误）。
