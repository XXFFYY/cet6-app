# CET-6 工作台 Phase 2：AIProvider 抽象与依赖注入 —— 技术规范

> 角色分工：Claude Sonnet 5.5（架构 + 测试先行）→ Gemini 3.8 Flash High（Pi 跑绿自愈）
> 工作目录：`/home/ubuntu/cet6-app`　计划书出处：`docs/CET6_OPENCORE_IMPLEMENTATION_PLAN.md` §四 Phase 2、`docs/CET6_APP_OPENCORE_AND_REFACTOR_PLAN.md` §2.2–2.3
> 本规范配套红灯测试：`tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs`（55 条断言用例，当前全红）

---

## 1. 改动背景

### 1.1 现状（已读代码确认）

| 事实 | 位置 |
| :--- | :--- |
| 翻译管线 `aiTranslate.ts` 的“静态译文”这一级**不存在于服务层**：各组件自己先判 `s.translation_zh \|\| getSyncTranslation(...)`，只把缺口交给 `translateTextItems` / `translateSingleSentence`。优先级靠组件约定，不是服务保证。 | `src/components/{ReadingPane,SectionABankedCloze,SectionBLongReading,ListeningWorkspace,SentenceFocusDock}.vue` |
| `aiTranslate.ts` 直接 `import { requestCPA } from './cpa'` 并内联提示词、批量解析逻辑，与具体上游强耦合。 | `src/services/aiTranslate.ts:2,88,141` |
| Provider 配置（`default` / `custom` / `offline`）只在 `requestCPA` 内部分支；`offline` 靠抛 `CPARequestError` 表达“不可用”，`custom` 缺 Key 时仍会带着 `Bearer ` 空凭据出站。 | `src/services/aiProvider.ts`、`src/services/cpa.ts:66-76` |
| 模块级内存缓存（`Map`）是单例，无法注入替身，也就无法在 node 单测中隔离。 | `aiTranslate.ts:5-10` |
| 单句翻译成功后无条件 `saveTranslationCache(..., content)`，无空白保护。 | `aiTranslate.ts:94` |
| 另有 8 个服务直接调用 `requestCPA`（`aiExplanation`、`aiListeningCoach`、`aiSectionABAnalysis`、`dictionary`、`confusingWords`、`wordBankTranslations` 等）。 | 见 `grep requestCPA src` |
| 仓库内尚无 `AIProvider` 接口、`CapabilityGate`、`packages/ai-contract`。 | — |

### 1.2 目标

1. **抽象契约**：定义统一 `AIProvider` 接口（模型标识、非流式/流式问答、单词/句子翻译能力），以及 `AIError`、`NullAIProvider`、能力查询工具。契约文件**零依赖**，可原样搬进未来的 `packages/ai-contract`。
2. **能力网关 + 降级**：运行时根据用户配置解析出当前 Provider（可热插拔、可测试注入）；无凭据 / 纯离线 → `NullAIProvider`（能力集为空）；提供 `<CapabilityGate>`，能力缺席时**不输出任何元素**（计划书 R1）。
3. **重构 `aiTranslate.ts`**：把优先级固化到服务层，并与具体上游解耦：

   ```
   1. 静态预置译文（调用方传入 staticZh）   ← 命中即截断，不碰内存/IDB/Provider
   2. 内存缓存 → 本地 IndexedDB 缓存        ← 命中即截断，不碰 Provider
   3. AIProvider 运行时调用                  ← 仅在以上全部未命中、且 Provider 声明了该能力时
   ```
4. **零破坏**：`aiTranslate.ts` 旧导出的名称与调用方式保持兼容；`requestCPA` 与其余 8 个 AI 服务**本阶段不改**；既有单测与 `npm run build` 保持全绿。

### 1.3 非目标（明确不做）

- 不改 `src/services/cpa.ts` 的行为（`test_ai_provider.cjs` 的全部断言必须原样通过）。其余 8 个服务迁到 `AIProvider` 留给后续阶段。
- 不实现 `chat.stream` 的真实流式传输：契约里定义，内置/BYOK 适配器**不声明**该能力（诚实表达能力集）；留给 Phase 3+ 的 BYOK / Pro Provider。
- 不在现有页面批量套 `<CapabilityGate>`，也不改变“纯离线”模式下现有按钮的显示行为（避免 UI 回归）。组件只落地并被测试，接线属后续任务。
- 不改任何 Vue 组件调用点（可选的 `staticZh` 透传见 §7“后续”）。
- 不抽 `packages/` workspace（`tsconfig.include` 只含 `src/**`，现在建 workspace 会破坏 `vue-tsc -b`）。契约先落在 `src/ai-contract/`，目录自洽，之后整体平移即可。
- 不改 `preloadTranslations` 的语义：它只读 IndexedDB 回填内存，**从不**触发 Provider，因此不受 `allowsBackgroundWork` 约束（对计划书 R3 的有意收窄：此函数不属于“后台 AI 调用”，且离线用户仍需要它读取历史 AI 译文）。

---

## 2. 受影响文件

绝对路径前缀 `/home/ubuntu/cet6-app/`，下表用相对路径。

| 操作 | 相对路径 | 说明 |
| :--- | :--- | :--- |
| **新增** | `src/ai-contract/index.ts` | 契约：类型、`AIError`、`NullAIProvider`、`providerSupports`、`assertCapability`。**不得有任何 import / `export … from`**，不得出现 `fetch` / `localStorage`。 |
| **新增** | `src/services/cpaProvider.ts` | 适配器：把现有 `requestCPA` 包成 `AIProvider`；承载提示词（从 `aiTranslate.ts` 原样迁入）与 `toAIError` 错误分类。 |
| **新增** | `src/services/aiRuntime.ts` | 运行时：`resolveAIProvider`、`getAIProvider`、`setAIProviderOverride`、`useCapability`、`canUseCapability`。 |
| **新增** | `src/components/CapabilityGate.ts` | `<CapabilityGate cap="…">`，**渲染函数组件（.ts，非 SFC）**，便于在 node 里用 SSR 直接断言。 |
| **修改** | `src/services/aiTranslate.ts` | 引入 `createTranslationService(deps)`；默认实例绑定真实 storage + `getAIProvider`；旧导出保持。不再 import `./cpa`。 |
| **修改** | `package.json` | 新增脚本 `"test:ai:abstraction": "node tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs"`。 |
| **不动** | `src/services/aiProvider.ts`、`src/services/cpa.ts`、`src/services/storage.ts`、所有 `.vue` | 见 §1.3。**`aiProvider.ts` 不得 import 新模块**（避免循环：`aiRuntime → aiProvider`、`cpa → aiProvider`）。 |
| **新增（已交付）** | `tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs` | 红灯测试。`scripts/test_unit.cjs` 会自动收录 `tests/unit/*.cjs`。 |

依赖方向（必须保持单向、无环）：

```
ai-contract  ←  cpaProvider  ←  aiRuntime  ←  aiTranslate  ←  components
                    ↑              ↑
                   cpa        aiProvider(providerState)
```

---

## 3. 契约（`src/ai-contract/index.ts`）

```ts
export type CapabilityId =
  | 'chat'                 // 非流式问答
  | 'chat.stream'          // 流式问答（Phase 2 仅定义，内置/BYOK 不声明）
  | 'translate.sentence'   // 单句翻译
  | 'translate.sentences'  // 批量句子/题干/选项翻译
  | 'translate.word'       // 单词释义

export type AIErrorCode =
  | 'unavailable' | 'quota_exhausted' | 'rate_limited'
  | 'timeout' | 'invalid_output' | 'unauthorized'

export class AIError extends Error {
  constructor(code: AIErrorCode, message?: string, options?: { cause?: unknown })
  readonly code: AIErrorCode        // name === 'AIError'；message 缺省取 code
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatRequest {
  messages: ChatMessage[]
  responseFormat?: 'json_object'
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high'
  maxTokens?: number
  timeoutMs?: number
}
export interface TranslateItem { id: string; text: string }

export interface CapabilityMap {
  'chat':                { input: ChatRequest;                                    output: string }
  'chat.stream':         { input: ChatRequest;                                    output: AsyncIterable<string> }
  'translate.sentence':  { input: TranslateItem;                                  output: string }
  'translate.sentences': { input: { items: TranslateItem[]; contextHint?: string }; output: Record<string, string> }  // id → 译文，允许只返回子集
  'translate.word':      { input: { word: string; context?: string };             output: string }
}

export interface InvokeOptions { signal?: AbortSignal; priority?: 'foreground' | 'background' }

export interface AIProvider {
  readonly id: string                                   // 'null' | 'builtin:cpa' | 'byok:openai-compatible' | …
  readonly model: string | null                         // 模型标识；Null 为 null
  readonly capabilities: ReadonlySet<CapabilityId>
  readonly allowsBackgroundWork: boolean
  invoke<C extends CapabilityId>(cap: C, input: CapabilityMap[C]['input'], opts?: InvokeOptions): Promise<CapabilityMap[C]['output']>
}

export class NullAIProvider implements AIProvider {   // id 'null'，model null，capabilities ∅，allowsBackgroundWork false
  invoke(): Promise<never>                            // 一律 reject AIError('unavailable')
}

export function providerSupports(provider: AIProvider, cap: CapabilityId): boolean
export function assertCapability(provider: AIProvider, cap: CapabilityId): void   // 不支持 → throw AIError('unavailable')
```

约定：

- **“不可用”与“失败”分离**：能力缺席是正常状态，调用方先用 `providerSupports` 判断而不是靠 catch；`invoke` 抛出的 `AIError` 一律表示“尝试过但失败”。
- 与计划书 §2.2.2 的草案相比，`CapabilityId` 只落 Phase 2 需要的子集（其余如 `explain.*` 随各服务迁移时增补，联合类型可向后扩展）。

---

## 4. 适配器（`src/services/cpaProvider.ts`）

```ts
import type { CPARequestOptions } from './cpa'

/** 提示词原样自 aiTranslate.ts 迁入；aiTranslate.ts 继续 re-export，scripts/frontend_translation_request.cjs 的载荷必须逐字节不变。 */
export function singleSentenceRequest(text: string): CPARequestOptions

/** 错误分类。AIError 原样返回；其余包装并保留 cause。 */
export function toAIError(error: unknown): AIError

export interface CPAProviderOptions {
  id: string                                              // 'builtin:cpa' | 'byok:openai-compatible'
  model: string
  request?: (options: CPARequestOptions) => Promise<string>  // 默认 requestCPA；单测注入
}
export function createCPAProvider(options: CPAProviderOptions): AIProvider
```

行为：

- 能力集固定为 `{'chat','translate.sentence','translate.sentences','translate.word'}`，`allowsBackgroundWork = true`，**不含 `chat.stream`**。调用未声明的能力 → `AIError('unavailable')`，且**不调用** `request`。
- `chat`：`ChatRequest → CPARequestOptions`（`responseFormat:'json_object'` → `response_format:{type:'json_object'}`；`reasoningEffort/maxTokens/timeoutMs` 对应 `reasoning_effort/max_tokens/timeoutMs`），返回文本。
- `translate.sentence`：`request(singleSentenceRequest(text))`，返回 `trim()` 后文本（`text` 先 trim）。
- `translate.sentences`：沿用现有批量提示词（system 含 `当前翻译内容所属场景：${contextHint}`，`contextHint` 缺省 `'英语六级阅读与试题'`；user 为 `[ITEM_n] 原文` 逐行）。解析规则同现有实现：`/^\[ITEM_(\d+)\]\s*(.+)$/`，序号越界/空译文/坏行忽略，返回 `id → 译文`（可能是子集，**不是错误**）。
- `translate.word`：自拟简短系统提示（只输出简明中文释义）；user 消息必须同时含 `word` 与（若有）`context`；返回 `trim()` 后文本。
- 任何上游异常经 `toAIError` 统一抛出。

`toAIError` 分类表（`requestCPA` 的错误信息形如 `"<endpoint>: HTTP 401 Unauthorized: …"`）：

| 输入 | `code` |
| :--- | :--- |
| 已是 `AIError` | 原样返回同一实例 |
| `CPARequestError` 且 `isTimeout === true` | `timeout` |
| message 匹配 `/HTTP (401\|403)\b/` | `unauthorized` |
| message 匹配 `/HTTP 429\b/` | `rate_limited` |
| 其他（含 `TypeError: Failed to fetch`、HTTP 5xx、非 Error 值） | `unavailable` |

> 已知限制：`requestCPA` 不接受 `AbortSignal`，适配器暂不消费 `opts.signal`（契约保留该字段供后续 Provider 使用）。

---

## 5. 运行时与能力网关

### 5.1 `src/services/aiRuntime.ts`

```ts
export function resolveAIProvider(state: AIProviderState): AIProvider   // 纯函数
export function setAIProviderOverride(provider: AIProvider | null): void  // DI：注入优先；null 还原
export function getAIProvider(): AIProvider                              // override ?? resolve(providerState.value)
export function useCapability(cap: CapabilityId): ComputedRef<boolean>   // 响应式
export function canUseCapability(cap: CapabilityId): boolean
```

`resolveAIProvider` 规则：

| `state.type` | 结果 |
| :--- | :--- |
| `'offline'` | `new NullAIProvider()` |
| `'custom'` 且 `validateCustomConfig(custom) !== ''`（缺 Key / 坏端点 / 缺模型） | `NullAIProvider`（**无凭据降级：不出站**） |
| `'custom'` 且配置完整 | `createCPAProvider({ id:'byok:openai-compatible', model: custom.model })` |
| `'default'` | `createCPAProvider({ id:'builtin:cpa', model: CPA_MODEL })` |

实现要点：

- `getAIProvider` 用 `computed(() => override.value ?? resolveAIProvider(providerState.value))`，`override` 为 `shallowRef`。**`providerState` 不变时必须返回同一实例**（测试 D3 断言 `===`，也保证 `<CapabilityGate>` 不会无谓重渲）；`saveProviderState` / `loadProviderState` 替换 `providerState.value` 即触发热切换。
- 注入的 Provider **不被**配置切换覆盖，直到 `setAIProviderOverride(null)`。
- 不缓存“能力判断”以外的任何东西；不在模块加载时读取 `window`/`document`。

### 5.2 `src/components/CapabilityGate.ts`

```ts
export const CapabilityGate: DefineComponent<{ cap: CapabilityId }>   // 具名导出
// setup → () => canUseCapability(props.cap) ? slots.default?.() : null
```

- 有能力：只渲染默认插槽，**不包裹**任何元素。
- 无能力：返回 `null`。Vue 对 `null` 只会产生注释节点（`<!---->`），不产生元素 —— 这是“连占位 DOM 都不输出”在 Vue 下的最小实现；测试剥离注释后断言为空串。
- 必须读取响应式状态（经 `canUseCapability` → computed），以便配置切换后自动更新。

---

## 6. 翻译管线（`src/services/aiTranslate.ts` 重构）

### 6.1 对外签名

```ts
export interface TranslationItem { key: string; text: string; staticZh?: string }

export interface TranslationCacheDeps {            // 形状与 storage.ts 现有四个函数一致，可直接绑定
  get(id: string, text?: string): Promise<string | null>                     // getTranslationCache
  getBatch(items: { id: string; text?: string }[]): Promise<Record<string, string>>  // getBatchTranslationCache
  save(id: string, text: string, zh: string): Promise<void>                  // saveTranslationCache
  saveBatch(items: { sentence_id: string; text_en: string; translation_zh: string }[]): Promise<void>  // saveBatchTranslationCache
}
export interface TranslationServiceDeps { cache: TranslationCacheDeps; getProvider: () => AIProvider }

export interface TranslationService {
  getSyncTranslation(id: string, text?: string): string | null
  setMemoryTranslation(id: string, text: string, translation: string): void
  preloadTranslations(items: { id: string; text?: string }[]): Promise<void>
  translateSingleSentence(sentenceId: string, text: string, options?: { staticZh?: string }): Promise<string>
  translateTextItems(items: TranslationItem[], contextHint?: string): Promise<Record<string, string>>
}
/** 每个实例独立的内存缓存与 in-flight 表；getProvider 每次请求重新调用（热插拔）。 */
export function createTranslationService(deps: TranslationServiceDeps): TranslationService
```

模块级默认实例与**旧导出**（名称、位置参数完全兼容，新增的是可选参数）：

```ts
export const { getSyncTranslation, setMemoryTranslation, preloadTranslations, translateSingleSentence, translateTextItems }
  = createTranslationService({ cache: { get: getTranslationCache, getBatch: getBatchTranslationCache, save: saveTranslationCache, saveBatch: saveBatchTranslationCache }, getProvider: getAIProvider })
export { singleSentenceRequest } from './cpaProvider'      // 兼容 scripts/frontend_translation_request.cjs / verify_translation.cjs
```

### 6.2 `translateSingleSentence(id, text, { staticZh }?)`

按序执行，**任一级命中立即返回，后续级别零调用**：

| 步骤 | 条件 | 行为 |
| :--- | :--- | :--- |
| 0 | `id` 为空或 `text.trim()` 为空 | 返回 `''`，零依赖调用 |
| 1 静态 | `staticZh?.trim()` 非空 | 返回 `staticZh.trim()`。**不读内存/IDB、不调 Provider、不写任何缓存** |
| 2a 内存 | `getSyncTranslation(id, text)` 命中 | 返回 |
| 2b in-flight | 同 `JSON.stringify([id, text.trim()])` 已有请求 | 共享同一 Promise（同 ID 异文不共享） |
| 2c IDB | `cache.get(id, text.trim())`（**必须带原文**做一致性校验）返回非空白 | `trim` 后回填内存并返回；**不再写 IDB**。`get` 抛错 → `console.warn`，继续下一步 |
| 3 Provider | `providerSupports(getProvider(), 'translate.sentence')` 为假 | 返回 `''`（优雅降级，不调 `invoke`） |
| 3 Provider | 为真 | `invoke('translate.sentence', { id, text: text.trim() })`；结果 `trim` 后若为空 → 返回 `''` 且**不写任何缓存**；否则写内存，并**发起**（不等待）`cache.save(id, text.trim(), zh)`，`save` 失败只 `console.warn`；返回 `zh` |
| 失败 | `invoke` 抛错 | **向调用方 reject（保持 `AIError` 及其 `code`）**，不写缓存，in-flight 在 `finally` 清理，下次可重试 |

> 为何“能力缺席 → `''`”而“调用失败 → reject”：现有三个调用点都以 `content` 为空视为失败并展示“翻译获取失败”，两种路径在 UI 上都能落到同一处，但前者不产生 `console.error` 噪音、不产生网络请求，后者保留可重试语义与错误分类。

### 6.3 `translateTextItems(items, contextHint = '英语六级阅读与试题')`

返回 `key → 译文`，**包含**静态命中项（调用方 `Object.assign` 后得到完整结果）。

| 步骤 | 行为 |
| :--- | :--- |
| 0 | `items` 为空 → `{}`，零依赖调用 |
| 1 静态 | `staticZh?.trim()` 非空 → 直接入结果；该项不参与后续任何环节 |
| 2a 内存 | `getSyncTranslation(key, text)` 命中 → 入结果 |
| 跳过 | 其余项中 `text.trim()` 为空者**不参与 IDB 查询与 Provider 请求** |
| 2b IDB | 对剩余项**一次** `cache.getBatch(剩余.map(i => ({ id: i.key, text: i.text })))`；命中者 `trim` 后入结果并回填内存。抛错 → `console.warn`，继续。剩余为空则**不调用** `getBatch` |
| 3 Provider | 仍缺失的项为空 → 返回结果；`!providerSupports(getProvider(), 'translate.sentences')` → 返回已命中部分；否则 `invoke('translate.sentences', { items: 缺失项.map(i => ({ id: i.key, text: i.text })), contextHint })` |
| 落盘 | 仅对**返回了非空白译文**的项：`trim` 后入结果、写内存，汇总一次 `cache.saveBatch([{ sentence_id, text_en, translation_zh }])`（不等待，失败只 `console.warn`）。静态与 IDB 命中项**不**写入 `saveBatch` |
| 失败 | `invoke` 抛错 → `console.error`，**不抛**，返回已命中部分（与现行行为一致），不写缓存 |

### 6.4 `getSyncTranslation` / `setMemoryTranslation` / `preloadTranslations`

语义与现状完全一致（`getSyncTranslation` 在有缓存原文且与传入 `text` trim 后不等时返回 `null`；`setMemoryTranslation` 忽略空 `id`/空白译文；`preloadTranslations` 只调用 `cache.getBatch`，失败 `console.warn` 后 resolve，**永不调用 Provider**）。区别仅在于缓存挂在实例闭包上。

### 6.5 优先级“不可逆”的具体含义

- 静态 > 内存 > IDB > Provider 的顺序写死在服务内部；调用方只能“提供静态译文”，不能改变顺序。
- 低优先级来源**永不覆盖**高优先级来源：Provider 结果只在更高级全部未命中时才产生，且不会写入已有静态项。
- 内存里已有 AI 译文时，传入 `staticZh` 仍以静态为准（测试 F2）。

---

## 7. 向后兼容与后续

- 旧调用方式 `translateSingleSentence(id, text)`、`translateTextItems(items, hint)`（`items` 不带 `staticZh`）行为不变，仅在**纯离线 / custom 无凭据**时由“抛 `CPARequestError`/请求失败”变为“单句 resolve `''`、批量返回命中部分”，UI 均落到“翻译获取失败”或保持原文，不崩溃。
- 其余 AI 服务仍直接用 `requestCPA`，其“纯离线抛错”行为不变。
- 后续（不在本阶段验收内）：① 组件调用点透传 `staticZh`（`ReadingPane.translateSentence`、`SentenceFocusDock.translateSentence`），让静态优先彻底由服务层兜底；② 把 `<CapabilityGate>` 逐步套到 AI 入口；③ 其余 8 个服务迁到 `invoke`；④ 平移 `src/ai-contract` 为 `packages/ai-contract`。

---

## 8. 测试

### 8.1 命令

```bash
# 本任务专属测试（TDD：实现前全红，实现后 55/55 全绿）
node tests/unit/test_cet6_phase2_aiprovider_abstraction.cjs
npm run test:ai:abstraction                # 同上（package.json 新增脚本）

# 既有 AI 配置/请求回归（必须保持通过）
node tests/unit/test_ai_provider.cjs
node tests/unit/test_vocab_card_and_bank.cjs
node tests/unit/test_word_lemma.cjs

# 全量单测（会自动收录新文件；注意它会改写 verification/unit-suite-results.json，提交前按需还原）
npm test

# 类型 + 构建（含 verify:packs → vue-tsc -b → vite build）
npm run build
```

### 8.2 用例矩阵（测试文件内编号）

| 组 | 编号 | 覆盖点 |
| :--- | :--- | :--- |
| A 结构 | A1–A3 | 契约零 import / 无 fetch·localStorage；`aiTranslate` 不再依赖 `./cpa`/`requestCPA`；package.json 脚本 |
| B 契约 | B1–B3 | `AIError.code`；`NullAIProvider` 全能力 `unavailable`；`providerSupports`/`assertCapability` |
| C 适配器 | C1–C8 | 身份/模型/能力集（无 `chat.stream`）；chat 参数映射；单句提示词沿用；批量解析（坏行/越界）；单词；未声明能力零请求；`toAIError` 分类；异常统一为 `AIError` |
| D 运行时 | D1–D5 | 三种配置的解析；**无凭据降级**（缺 Key/坏端点/缺模型）；热切换且实例稳定；注入优先与还原；`useCapability` 响应式 |
| E 网关 | E1–E3 | 有能力只渲染插槽、无包裹元素；离线/无凭据/Null → 无元素；按能力粒度判定 |
| F 管线 | F1–F13 | **静态优先截断**、静态胜内存、空白静态、IDB 命中回填且不重复写、同 ID 异文、Provider 兜底与写入顺序、in-flight 去重、**异常降级**（失败抛 `AIError`、不缓存、可重试；空白响应；无能力；IDB 读/写失败）、热插拔、空入参 |
| | F20–F27 | 批量四级穿透（`getBatch` 只收剩余项、`invoke` 只收缺失项、`saveBatch` 只含 AI 产出、空白文本被跳过）；全命中零 Provider；contextHint 缺省；Provider 失败/无能力/IDB 读失败/部分返回/写失败；空输入 |
| | F30–F31 | `getSyncTranslation` 原文校验；`preloadTranslations` 永不调 Provider |
| G 默认绑定 | G1–G10 | 旧导出齐全；**静态命中对上游零网络请求**；**IDB 命中零网络请求**，未命中才一次请求并落 IDB，二次走内存；批量请求体不含已命中项；纯离线零请求但缓存可读；custom 缺 Key 零请求、补全后走自定义端点与 Bearer；default→offline→default 热插拔；`setAIProviderOverride` 注入；网络异常（单句 `AIError(unavailable)`、批量返回命中部分、不落缓存）；HTTP 401/429 分类 |

### 8.3 测试夹具说明（给实现者）

- 测试用 esbuild **异步** `build` 把 `ai-contract`、`aiRuntime`、`cpaProvider`、`aiTranslate`、`aiProvider`、`cpa`、`CapabilityGate`、`vue`、`vue/server-renderer` 打成**同一个 bundle**（共享 `providerState` 等模块状态），并用插件把 `./storage` 替换为读取 `globalThis.__translationStore` 的桩 —— 因此 `aiTranslate.ts` 里 storage 的 import 路径必须仍以 `/storage` 结尾（现状即是）。
- 模块路径必须与 §2 完全一致：`src/ai-contract`（目录 + `index.ts`）、`src/services/aiRuntime`、`src/services/cpaProvider`、`src/components/CapabilityGate`（具名导出 `CapabilityGate`）。
- `createTranslationService`、`createCPAProvider`、`toAIError`、`singleSentenceRequest`、`resolveAIProvider`、`setAIProviderOverride`、`getAIProvider`、`useCapability`、`canUseCapability` 的名称与签名以本规范为准，测试按名取用。

### 8.4 验收标准

1. 新测试 55/55 通过。
2. `npm test` 全量通过（新增文件不破坏其他测试；`test_ai_provider.cjs`、`test_vocab_card_and_bank.cjs`、`test_word_lemma.cjs` 无需改动即通过）。
3. `npm run build` 通过（`vue-tsc -b` 无新增类型错误，尤其 `invoke<C>` 的泛型签名与适配器内部 `any` 的边界）。
4. `git diff --stat` 中**没有**对 `cpa.ts`、`aiProvider.ts`、`storage.ts`、任何 `.vue` 的改动。
5. 实机冒烟（可选）：默认配置下阅读页点“译”仍能得到译文；设置页切到“纯离线”后，已翻译句子仍显示、未翻译句子显示“翻译获取失败”且 DevTools Network 无 `/api/cpa` 请求。

### 8.5 实现风险提示

- **循环依赖**：`cpa.ts → aiProvider.ts`、`aiRuntime.ts → aiProvider.ts + cpaProvider.ts → cpa.ts`；`aiProvider.ts` 不得反向 import。
- **提示词零漂移**：`singleSentenceRequest` 与批量系统提示词必须从现有 `aiTranslate.ts` 逐字迁入；`scripts/frontend_translation_request.cjs` 通过 `aiTranslate` 的 re-export 取用，其输出载荷不得变化。
- **微任务时序**：写 IDB 必须在返回前**已调用**（测试 F6/F12 在 `await` 之后立即断言 `calls.save.length`），但不等待其完成。
- **in-flight 去重**：第二个并发调用必须在同步阶段就命中 `pending`（F7），静态/内存检查须在 `async` IIFE 之外同步完成。
- **computed 稳定性**：不要在 `getAIProvider` 内每次 `new` Provider；否则 D3 的实例稳定断言与 Gate 的渲染都会失败。
