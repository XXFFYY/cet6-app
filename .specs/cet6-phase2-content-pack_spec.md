# CET-6 Phase 2：Content Pack 校验/加载器 与 纯离线零-AI 模式

## 1. 背景与目标
- 已有：`src/services/contentPack/{types,packIndex,packLoader,packCache}.ts`（协议 `cet-content-pack/1`、内置包 `public/data/packs/cet6-builtin/pack.json`、基于 fetch+IDB 的运行时懒加载），以及 `src/ai-contract` / `aiRuntime` / `aiProvider`（`NullAIProvider`、`resolveAIProvider`，55 项门禁 `npm run test:ai:abstraction`）。
- 缺口：(1) 清单没有可复用的**纯函数校验器**，坏包只能在运行时炸；(2) 没有与运行时（fetch/IDB/vue）解耦的**索引构建 + 加载器 + 回退**；(3) “离线/无 Key”状态没有统一的判定、错误分类与**强制阻断层**。
- 目标：新增三个**零依赖纯模块**，不改变现有 `packLoader` 运行时行为，不破坏 55 项门禁与 `npm run build`。

## 2. 设计决策
1. 校验器、索引、加载器全部是纯 TS，不得 fetch / 触碰存储 / import vue、idb、packLoader、packCache（测试做源码扫描；注释里也不要出现 `fetch(`、`localStorage`、`indexedDB`、`WebSocket` 字样，也不要在注释中写 `from '...'`）。I/O 通过注入的 `PackTextSource.readText` 完成。
2. 校验**不抛异常、收集全部问题**，按固定遍历顺序输出（确定性）：顶层字段顺序 `schema,id,name,exam,version,stats,papers`；每卷顺序 `id,title,session,set,reading,sectionAB,listening`；块内先 `chunk` 后题组。输入对象可能被 deep-freeze，不得修改。
3. 版本兼容：`schema` 必须严格等于 `cet-content-pack/1`；其他字符串（含 `/2`、空串）→ `schema_unsupported`；非字符串 → `field_type`；缺失 → `field_missing`。
4. 离线阻断层 `createOfflineGuardedProvider` 包装任意 `AIProvider`：离线时能力集为空、`allowsBackgroundWork=false`、`invoke` 返回 rejected Promise（`AIError('unavailable')`，message 含 reason 字符串），**不调用**内部 provider。下游 `createTranslationService` 因 `providerSupports=false` 自然静默降级（静态译文/缓存命中照常，未命中返回空，无 console 报错）。
5. 本阶段**不**要求把 guard 接入 `aiRuntime.getAIProvider()`；若接入，必须保证 Node 环境（`navigator.onLine` 为 undefined 视为在线）下 55 项门禁仍全绿，且默认路径行为不变。接入属可选加分，不在测试范围。

## 3. 接口契约

### 3.1 `src/services/contentPack/packValidator.ts`
```ts
import type { ContentPackManifest, PackChunkRef } from './types'

export type PackIssueCode =
  | 'not_object' | 'field_missing' | 'field_type'
  | 'schema_unsupported' | 'duplicate_paper_id'
  | 'chunk_path_unsafe' | 'chunk_sha256_invalid' | 'answers_mismatch'

export interface PackIssue { code: PackIssueCode; /** 形如 papers[0].reading.chunk.path；根为 '' */ path: string; message: string }

export type ValidateResult = { ok: true; manifest: ContentPackManifest } | { ok: false; issues: PackIssue[] }

/** 校验未知输入是否为合法 v1 清单。不抛异常、不修改输入；ok 时 manifest 与输入深相等。 */
export function validateManifest(raw: unknown): ValidateResult

export class PackValidationError extends Error { readonly code: PackIssueCode; readonly issues: PackIssue[]; /* name='PackValidationError' */ }

/** 合法则返回 manifest；否则抛 PackValidationError（code = issues[0].code）。 */
export function assertValidManifest(raw: unknown): ContentPackManifest

/** UTF-8 编码后的 SHA-256 小写十六进制（globalThis.crypto.subtle）。 */
export function sha256Hex(data: string | Uint8Array): Promise<string>

/** 先比字节数（UTF-8 字节，非字符数）再比摘要。 */
export function verifyChunkBytes(data: string | Uint8Array, ref: PackChunkRef): Promise<{ ok: true } | { ok: false; code: 'chunk_size_mismatch' | 'chunk_hash_mismatch' }>
```

### 3.2 `src/services/contentPack/packBundle.ts`
```ts
import type { ... } from './types'   // 仅类型 + ./packValidator

export interface PackTextSource { readText(relPath: string): Promise<string> }   // 失败即 reject

export interface QuestionLocation { paperId: string; kind: 'sectionA'|'sectionB'|'sectionC'|'listening'; unitIndex: number; questionIndex: number; number: number; answer: string }

export interface PackIndex {
  readonly packId: string; readonly version: string
  readonly counts: { papers: number; questions: number }
  paperIds(): string[]                                  // 清单顺序
  getPaper(id: string): PackPaperEntry | null
  findQuestion(paperId: string, number: number): QuestionLocation | null
  chunkRef(paperId: string, kind: PackChunkKind): PackChunkRef | null
}
/** 纯函数。reading→sectionC(unitIndex=passage 序)；sectionAB.sectionA/B→unitIndex 0；listening→跨 section 扁平单元序号。题号索引按卷隔离，重复题号取先出现者。 */
export function buildPackIndex(manifest: ContentPackManifest): PackIndex

export interface LoadFailure { code: 'read_failed'|'invalid_json'|'invalid_manifest'|'pack_id_mismatch'; message: string; issues?: PackIssue[] }
export type LoadPackResult =
  | { ok: true; manifest: ContentPackManifest; index: PackIndex; source: 'primary'|'fallback'; primaryError?: LoadFailure }
  | { ok: false; error: LoadFailure; fallbackError?: LoadFailure }

/** 只读取 'pack.json'。永不抛出。主包失败且给了 fallback → 尝试 fallback（成功则 source='fallback'+primaryError）；主包有效时绝不读 fallback。全失败返回主包 error，并附 fallbackError。expectedPackId 不符 → pack_id_mismatch。 */
export function loadContentPack(source: PackTextSource, options?: { fallback?: PackTextSource; expectedPackId?: string }): Promise<LoadPackResult>

export type LoadChunkResult =
  | { ok: true; data: unknown; verified: boolean }
  | { ok: false; code: 'chunk_not_listed'|'read_failed'|'chunk_size_mismatch'|'chunk_hash_mismatch'|'invalid_json' }

/** 读取 index.chunkRef(...).path，校验后 JSON.parse。integrity 默认 'strict'：任何不符直接失败；'warn'：不符仍返回 data 但 verified=false。无 crypto.subtle 时 strict 失败(chunk_hash_mismatch)、warn 返回 verified=false。永不抛出。 */
export function loadChunk(source: PackTextSource, index: PackIndex, paperId: string, kind: PackChunkKind, options?: { integrity?: 'strict'|'warn' }): Promise<LoadChunkResult>
```

### 3.3 `src/services/offlineMode.ts`
```ts
import { AIError, type AIProvider, ... } from '../ai-contract'
import { validateCustomConfig, type AIProviderState } from './aiProvider'

export type OfflineReason = 'provider_offline' | 'network_offline' | 'custom_config_invalid'
export interface OfflineStatus { offline: boolean; reason: OfflineReason | null }

/** 优先级：type==='offline' → provider_offline；type==='custom' 且 validateCustomConfig!=='' → custom_config_invalid；env.online===false → network_offline；否则 {false,null}。env.online 缺省时读 navigator.onLine（undefined/无 navigator 视为在线）。 */
export function getOfflineStatus(state: AIProviderState, env?: { online?: boolean }): OfflineStatus

export type AIFailureClass = AIErrorCode | 'offline' | 'unknown'
/** AIError → 其 code；其余错误：env.online===false → 'offline'，否则 'unknown'。 */
export function classifyAIFailure(error: unknown, env?: { online?: boolean }): AIFailureClass

/** 每次访问 capabilities/allowsBackgroundWork/invoke 都实时调用 getStatus（动态，不缓存）。id/model 透传。 */
export function createOfflineGuardedProvider(inner: AIProvider, getStatus: () => OfflineStatus): AIProvider
```

## 4. 行为表
| 输入 | 期望 | 用例 |
|---|---|---|
| 合法清单 / 内置 pack.json | ok:true | test_validate_accepts_valid_manifest / _builtin_pack_json |
| null、数组、数字… | issues=[not_object @ ''] | test_validate_rejects_non_object_roots |
| 缺顶层/卷字段 | field_missing @ path | test_validate_reports_missing_required_fields |
| 类型错、bytes 非非负整数 | field_type @ path | test_validate_reports_wrong_field_types |
| schema `/2` 等 | schema_unsupported @ schema | test_validate_rejects_incompatible_schema_versions |
| 重复卷 id | duplicate_paper_id @ papers[i].id | test_validate_rejects_duplicate_paper_ids |
| `..`、绝对路径、反斜杠、空串、URL | chunk_path_unsafe | test_validate_rejects_unsafe_chunk_paths |
| sha256 非 64 位小写 hex | chunk_sha256_invalid | test_validate_rejects_malformed_sha256 |
| numbers 与 answers 长度不等 | answers_mismatch @ 题组路径 | test_validate_rejects_answers_length_mismatch |
| 多个错误 | 全收集、顺序固定 | test_validate_collects_all_issues_in_deterministic_order |
| 冻结输入 | 不抛、不改 | test_validate_does_not_mutate_frozen_input |
| assertValidManifest 失败 | PackValidationError | test_assert_valid_manifest_throws_typed_error_with_first_issue_code |
| 字节/摘要校验 | 先 size 后 hash | test_verify_chunk_bytes_checks_size_then_hash |
| buildPackIndex | 定位/隔离/chunkRef/counts | test_build_pack_index_locates_questions_and_chunks |
| loadContentPack | 仅读 pack.json；错误码确定；回退 | test_load_content_pack_* |
| loadChunk | 校验/strict/warn/各错误码 | test_load_chunk_* |
| 离线状态判定、错误分类 | 见 3.3 | test_get_offline_status_priority_matrix / test_classify_ai_failure_maps_offline_and_unavailable |
| 离线 guard | 全能力阻断、不碰内部 provider、动态 | test_offline_guard_* |
| 离线翻译流 | 静态/缓存命中，未命中空串，0 fetch 0 console.error | test_zero_ai_translation_flow_degrades_silently_when_guard_offline |
| 既有行为 | 保持 | 回归用例（见 contract.json） |

## 5. 边界与异常
- `answers_mismatch` 仅比较长度（`numbers.length === answers.length`），不校验字母范围；`startMs` 须为 `(number|null)[]`，`sentenceIds` 须为 `null` 或两个数字的数组（类型不符→`field_type`）。
- `stats` 只做类型检查（六个数字字段），不做与 papers 的一致性校验。
- **内置 pack.json 必须通过校验器**。若真实数据触发某条规则，放宽**校验器**（不要改数据，分块有哈希），并在 open_questions 里记录。
- 读取失败（reject）、JSON 非法、清单非法都以结果对象返回，加载器永不抛出。

## 6. 非目标
不改 `packLoader.ts` 的运行时（可选地在后续阶段复用本校验器）；不做包签名、不做导入 UI；不要求接入 `aiRuntime`；不新增依赖。

## 7. 给 Executor 的施工提示
- 新增 3 个模块（路径见 contract.json）；`package.json` 增加 `"test:content-pack:offline": "node tests/unit/test_cet6_phase2_content_pack_and_offline.cjs"`。
- 测试经 esbuild 打包，storage 被桩替换；`offlineMode` 与测试里的 `contract`/`translate` 在同一 bundle，`instanceof AIError` 成立。
- `sha256Hex` 用 `TextEncoder` + `crypto.subtle.digest`；Node ≥ 19 有全局 crypto。
- `vue-tsc -b` 严格模式必须通过：类型保持精确，避免 `any`。
- 完成后依次跑：本测试、`npm run test:ai:abstraction`、`npm run build`、`npm test`。
