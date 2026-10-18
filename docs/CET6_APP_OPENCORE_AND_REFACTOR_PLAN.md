# CET-6 App 开源基础版与商业 AI 版双轨架构拆分及演进计划书

> 任务标识：`cet6-opencore-evolution-plan` · 编制：Claude Opus 5.5 · 日期：2026-10-18
> 性质：**只读规划产物**，未修改任何业务代码。
> 上游输入：《CET-6 App 深度审查维度与评估体系框架提案》（下称「审查框架」，`docs/CET6_APP_AUDIT_FRAMEWORK_PROPOSAL.md`）。本文沿用其维度编号（D1~D10）与信号编号（S1-a、S9-a 等），以便缺陷单与路线图双向追溯。
> 文中凡标注「**[实测]**」的，是本次只读调研在仓库中直接核实的事实；标注「**[决策点]**」的，需要产品负责人拍板（汇总见 §8）。涉及著作权、商标和监管备案的结论属于工程侧风险判断，**不构成法律意见**，正式开源与上架前须经法务确认。

---

## 0. 执行摘要

1. **Open-Core 的护城河在服务端，不在客户端代码。** 商业版真正需要保护的只有三样东西：上游模型凭据、名师提示词与 RAG 知识库、会员权益判定。这三样**全部放在服务端**之后，客户端代码（包括商业版客户端）是否开源，只是商业选择，不再是安全问题。所以本方案的主线是「**能力契约开源，能力实现分级，权益判定上云**」。
2. **AI 抽象要按能力定义，不能按聊天接口定义。** 如果 `AIProvider` 暴露的是 `chat(messages)`，提示词就必然留在客户端，也就必然随开源仓库公开。正确的契约应当是 `explainQuestion({ paperId, questionId })` 这类**领域能力接口**：输入领域标识，输出带 schema 的结构化结果，提示词由 Provider 实现方自行持有。
3. **代码拓扑推荐「公开上游仓 + 私有下游仓」，依赖只允许单向。** 公开仓 `cet6-core`（pnpm workspace）是唯一的上游；私有仓 `cet6-pro` 以依赖方式消费 Core，再叠加 Pro 插件、原生壳和后端。不推荐「单仓 + 构建期 Feature Flag」：Flag 只能让产物不含商业代码，**源码本身仍然在同一个仓库里**，无法满足「开源仓库不含商业代码」这一硬约束。
4. **开源前的净化，首选新仓库孤立导入，`filter-repo` 只作为补充。** [实测] 网关密钥 `<REDACTED>` 从首个提交 `e92ca6b` 起就存在于历史中，并已推送到 `origin/main`（`XXFFYY/cet6-app`，匿名访问返回 404，推断为私有仓库）。仓库里还有 131 个文件含内部主机路径或公网 IP，55MB 的 `verification/` 产物，18MB 的语料与第三方词书。这种情况下，按**白名单**向全新仓库做单次孤立导入，比按黑名单改写历史更可靠。**密钥轮换是前提**，不能用净化替代轮换。
5. **语料与音频不进开源仓库，也不进开源构建产物。** 引擎只认「内容包（Content Pack）」协议。Core 自带一套**自编的演示包**，真题语料由用户自行导入或挂载。[实测] 当前 `public/data` 中有新东方乱序、恋恋有词、闪过、扇贝核心等第三方商业词书；真题语料来自第三方 GitHub 仓库，该仓库并未授予我方再分发授权。这些都必须从开源面移除。商业版的内容来源同样需要单独解决授权问题（[决策点] D-7）。
6. **商业后端奉行零信任前端。** 应用商店凭据先在服务端校验，再写入权益表，然后签发短期 JWT；AI 网关**只接受能力枚举和资源 ID，不接受任意提示词**，配合预扣与结算两段式配额、单用户并发闸和全局熔断。按题目确定的 AI 内容（题目解析、长难句语法树）走**全局共享缓存**，边际成本趋近于零；真正按用户计费的只有追问和个性化诊断。
7. **路线图把审查框架的「先止血、再立护栏、后重构」与开源节奏对齐**，分为 Phase 0~4，每个阶段都有可验证的出口门槛（§5）。与审查框架原排期相比，有三处调整：
   - 墓碑机制提前到 Phase 0。[实测] 服务端 `backend/cet6_auth_sync.py` 的 `merge_data` 与前端 `studyMerge.ts` 是**两份独立实现的并集合并**，只修前端无法止住复活，必须两端同时改，并在协议版本上设闸。
   - 语料懒加载提前到 Phase 2，因为它是语料外置的前置条件。
   - 大组件重构放在开源首发之后（按任务书要求），并为此设计了「贡献冻结区」机制，降低重构期间外部 PR 的冲突成本。

---

## 1. 现状基线（只读调研结论）

### 1.1 AI 能力入口清单 [实测]

所有 AI 调用都汇聚到 `src/services/cpa.ts` 的 `requestCPA`。这对抽象来说是好消息：**只有一个咽喉点**。

| # | 能力 | 服务模块 | UI 消费方 | 本地兜底现状 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | 句子 / 段落翻译 | `aiTranslate.ts` | `ReadingPane`、`QuestionPanel`、`SectionABankedCloze`、`SectionBLongReading`、`SentenceFocusDock` | 无，仅有 localStorage 缓存 |
| 2 | 听力题目解析 | `aiExplanation.getOrGenerateListeningExplanation` | `ListeningWorkspace` | 无 |
| 3 | 阅读题目解析 + 追问 | `aiExplanation.getOrGenerateExplanation` / `askFollowUpQuestion` | 阅读解析面板 | 无 |
| 4 | 听音教练 + 追问 + 预热 | `aiListeningCoach.ts` | `ListeningWorkspace`（`createListeningCoachPrewarmer`）、`ListeningCoachSheet` | 无；**预热会在后台静默发请求** |
| 5 | 选词填空 / 长篇阅读分析 | `aiSectionABAnalysis.ts` | `SectionABankedCloze`、`SectionBLongReading` | 无 |
| 6 | 词库释义补全 | `wordBankTranslations.ts` | `SectionABankedCloze` | **有**：`getLocalWordMeanings` |
| 7 | 划词查词 | `dictionary.lookupWordOrPhrase` | `paperStore`、`customSelection` | **有**：本地词典 → 在线 → AI → fallback |
| 8 | 易混词辨析 | `confusingWords.ts` | `shanbayStore` | 部分：IDB 中已校验的结果 |
| 9 | 弱项诊断 | `analysisService.ts` | `WeaknessAnalysisModal` | **本身就是纯本地规则引擎，不调用 AI** |

由此得出两个结论：

- 「考前个性化弱项诊断」在 Core 中**已经有完整的非 AI 实现**（`computeWeaknessAnalysis`）。Pro 版的诊断应当定位为**叠加在本地统计之上的 AI 叙事与学习计划层**，而不是替换它。
- [实测] `dictionary.ts:120` 还会调用第三方 `api.mymemory.translated.net`。Core 承诺「零 AI」时，也必须对**所有第三方网络请求**有明确交代（见 §2.5 不变量 I-3）。

### 1.2 内容与数据资产清单 [实测]

| 资产 | 位置 | 体量 | 是否入 Git | 开源处置 |
| :--- | :--- | :--- | :---: | :--- |
| 真题阅读 / 选词 / 长篇 bundle | `src/assets/all_*_bundle.json` | ~4MB，**静态 import 后打进首包** | ✅ | 移出，转为内容包 |
| 听力原文与时间轴 | `src/assets/all_listening_bundle.json`、`public/data/listening` | 1.8MB+ | ✅ | 移出 |
| 真题分卷 JSON | `public/data/papers` 等 | 18MB | ✅ | 移出 |
| 第三方词书 | `public/data/book_cet6_{lianlian,shanguo,xdf_luanxu}_*.json`、`shanbay_cet6_core_1854.json` | — | ✅ | **移出，且不得作为默认数据随 Core 分发** |
| 词典压缩包 | `src/assets/cet6_dict_compact.json` 等 | 0.5MB | ✅ | 需追溯来源；不明则替换为开源词典 |
| 听力音频 | `public/audio/*.mp3` → 符号链接到 `/home/ubuntu/cet6-data` | 598MB（数据目录 3.4GB） | 仅符号链接 | 移出；符号链接同时暴露了主机目录结构 |
| 审查 / 验收产物 | `verification/` | 55MB | ✅ | 不进开源仓库 |
| 任务书 | `docs/task_*.md` 等 60 余份 | — | ✅ | 只白名单导出整理后的公开文档 |

语料来源：`/home/ubuntu/cet6-data/GITHUB_GROUND_TRUTH_PIPELINE.md` 记载其来自 `github.com/0609x/CET46-Resources`。第三方仓库公开托管，**并不代表它有权授权，也不代表它授予了再分发许可**。

### 1.3 密钥与敏感信息暴露面 [实测]

| 编号 | 暴露物 | 位置 | 暴露范围 | 处置 |
| :--- | :--- | :--- | :--- | :--- |
| X-1 | `CPA_API_KEY = '<REDACTED>'` | `src/services/cpa.ts:3`，自 `e92ca6b` 起存在于全部历史 | Git 历史、私有远端、**线上 `dist/index.html`（任何访客可见）** | **立即轮换**，改为服务端注入 |
| X-2 | 公网 IP `82.157.95.75` + 明文 HTTP 端口 `8317` 直连后备 | `cpa.ts` `requestCPA` | 同上；直连后备**绕过了反向代理** | 删除直连后备，8317 端口只监听回环地址 |
| X-3 | 内部路径 `/home/ubuntu/.hermes-personal/...`（DB、邮件配置、`.env`） | `backend/`、`scripts/` 等共 131 个文件 | Git 历史 | 不进开源仓库；Pro 仓库改为配置化 |
| X-4 | `refs/stash`（`09fd007`） | 本地 | 本地 | 净化或孤立导入时一并排除 |
| X-5 | 当前客户端提示词 | `services/ai*.ts` | **已随线上构建产物公开** | 视为已公开资产（见 §2.4） |

### 1.4 同步与合并现状 [实测]

- 前端 `studyMerge.mergeStudyData` 与后端 `cet6_auth_sync.merge_data` 是**同一套语义的两份实现**（TS 与 Python 各一份），都是「远端有、本地无，则保留」的并集合并。
- 服务端在 `/api/sync/push` 时会执行 `merge_data(data, incoming)`，因此**即使前端引入了墓碑，服务端合并也会把被删除的记录重新并回来**。审查框架中的 S1-a 必须两端同时修复。
- 正面样本：`isStudySetting` 的正则已经排除了 `token|password|secret|api.?key`，这意味着 BYOK 场景下用户自填的 Key 天然不会进入同步，可以直接复用。

---

## 2. 双轨架构设计（Open-Core Architecture）

### 2.1 版本能力矩阵

| 能力域 | Core（GitHub 开源） | Pro（商店付费） | 说明 |
| :--- | :---: | :---: | :--- |
| 4 层工作区 UI、做题判分、听力播放器、错题本、打卡、生词本、词书学习流 | ✅ | ✅ | 同一套代码 |
| 本地 IndexedDB 存储、JSON 备份导入导出、Anki 导出 | ✅ | ✅ | |
| 内容包导入与挂载 | ✅ | ✅ | Pro 可额外提供官方授权内容（D-7） |
| 本地规则弱项诊断（`computeWeaknessAnalysis`） | ✅ | ✅ | |
| 本地词典查词 | ✅ | ✅ | |
| **T1 通用 AI 能力**：翻译、题目解析、追问、听音教练、选词 / 长篇分析、AI 查词、易混词 | ⚪ BYOK（v1.1 起） | ✅ 托管 | 契约与渲染器开源 |
| **T2 Pro 专属能力**：长难句语法树、名师思路点拨（RAG）、AI 个性化诊断与计划 | ❌ | ✅ | 契约、渲染器和提示词全部私有 |
| 云同步 | ❌（v1 为纯本地） | ✅ 托管 | [决策点] D-5：是否开源同步协议与参考服务端 |
| 账号体系 | ❌ | ✅ | Core 无账号、无登录入口 |

⚪ 表示可选。Core v1.0 只发布**纯零 AI 模式**，在 Provider 契约稳定后的 v1.1 再开放 BYOK。

**T1 / T2 分级的理由**：T1 能力的提示词已经随线上产物公开（X-5），把它们当作秘密没有意义，开源反而能换取社区口碑；T2 是新研发的能力，价值集中在提示词质量、RAG 语料和托管算力上，是付费壁垒的实际承载者。

### 2.2 能力契约：`AIProvider`

#### 2.2.1 设计原则

1. **按领域能力定义，不按传输协议定义。** 输入是领域标识与必要上下文，输出是带 schema 的结构化对象。提示词、模型和推理强度都是 Provider 的内部实现。
2. **能力可发现。** Provider 声明自己支持哪些能力，UI 依据声明决定是否渲染入口，**而不是渲染后再置灰**。
3. **失败可分类。** Provider 统一抛出 `AIError`，其中 `code` 取值为 `unavailable | quota_exhausted | rate_limited | timeout | invalid_output | unauthorized`。UI 按审查框架 D4-05 静默降级，同时内部必须记录（公理 A1）。
4. **缓存与 Provider 解耦。** 缓存键为 `capability + inputFingerprint + providerId + promptVersion`。这样切换 Provider 或升级提示词时会自然失效，修复了当前各 AI 服务各自管理 localStorage 缓存、绑定方式不一致的问题（审查框架 D2-05）。

#### 2.2.2 契约草案（落在 `packages/ai-contract`，开源）

```ts
// packages/ai-contract/src/index.ts —— 只有类型与 schema，没有任何实现和提示词
export type CapabilityId =
  // T1：契约开源，BYOK 与 Pro 均可实现
  | 'translate.sentences' | 'explain.readingQuestion' | 'explain.listeningQuestion'
  | 'explain.followUp' | 'listening.coach' | 'analysis.sectionA' | 'analysis.sectionB'
  | 'lookup.contextual' | 'vocab.confusingWords'
  // T2：只在 Pro 插件包中声明，Core 中不出现
  // | 'pro.grammarTree' | 'pro.examinerHints' | 'pro.personalPlan'

export interface CapabilityMap {
  'translate.sentences': { input: { items: { id: string; text: string }[]; context?: ExamContext }; output: Record<string, string> }
  'explain.readingQuestion': { input: { paperId: string; questionId: string; source: QuestionSource }; output: ReadingExplanation }
  'explain.followUp': { input: { threadId: string; question: string; anchor: FollowUpAnchor }; output: { markdown: string } }
  // ……其余能力同理，每个输出类型都附带运行时 schema 校验器
}

export interface ExamContext { examLevel: 'CET4' | 'CET6' | string; section?: string } // 由 paper.meta 推导，修复 D4-04

export interface AIProvider {
  readonly id: string                      // 'null' | 'byok:openai-compatible' | 'pro'
  readonly capabilities: ReadonlySet<CapabilityId>
  invoke<C extends CapabilityId>(cap: C, input: CapabilityMap[C]['input'], opts?: { signal?: AbortSignal; priority?: 'foreground' | 'background' }): Promise<CapabilityMap[C]['output']>
  /** 后台预热类调用（如听音教练预热）只有在 Provider 声明允许时才执行 */
  readonly allowsBackgroundWork: boolean
}

export class AIError extends Error {
  constructor(readonly code: 'unavailable' | 'quota_exhausted' | 'rate_limited' | 'timeout' | 'invalid_output' | 'unauthorized', message?: string) { super(message) }
}
```

关键约束：Pro 的 `invoke('explain.readingQuestion', { paperId, questionId })` 只把**资源标识**发给服务端，题面由服务端从自身的内容库中取出（若内容来自用户导入，则附带内容指纹，由服务端校验长度与格式）。客户端无法借此把网关当作通用大模型代理来使用（§4.4）。

#### 2.2.3 依赖注入机制

DI 分为三层，越往下越晚绑定：

| 层 | 机制 | 作用 |
| :--- | :--- | :--- |
| 构建期 | Vite 虚拟模块 `virtual:cet6-edition`，由 `apps/web`（Core）或 `apps/pro-*`（Pro）的入口各自提供 | 决定**哪些 Provider 与插件进入产物**。Core 的入口根本不 import Pro 代码，所以 tree-shaking 不是隔离手段，**物理不存在**才是 |
| 启动期 | `createApp` 时调用 `app.use(aiPlugin, { providers, select })` 注册 Provider 注册表；`select` 依据用户设置（BYOK 是否启用）或 Pro 权益状态做选择 | 运行时可切换 Provider，例如 Pro 用户会员到期后自动回落到 Null 或 BYOK |
| 组件期 | `provide/inject` + composable：`const ai = useAI(); ai.can('analysis.sectionA')` 返回响应式布尔值 | 组件只依赖契约，便于测试时注入 Fake Provider |

`useAI()` 同时托管**统一的请求队列**：前台优先，后台限流。当前 `confusingWords.ts` 中「两路并发、前台可插队」的队列（`createConfusingWordsService`）设计成熟，可以直接提升为全局 AI 调度器，避免 9 个入口各自为政。

#### 2.2.4 三种 Provider 实现

| Provider | 所在包 | 行为 |
| :--- | :--- | :--- |
| `NullAIProvider` | `packages/ai-contract`（开源） | `capabilities = ∅`，`allowsBackgroundWork = false`；`invoke` 一律抛出 `AIError('unavailable')`，正常情况下不会被调用，因为 UI 不会渲染入口 |
| `ByokProvider` | `packages/ai-byok`（开源，v1.1） | 面向 OpenAI 兼容端点：用户填写 Base URL、Model、Key；使用**社区提示词**（即迁移后的现有提示词）；Key 只存放在本机 IDB `settings`，并被 `isStudySetting` 天然排除在同步之外 |
| `ProGatewayProvider` | `cet6-pro/packages/ai-pro`（私有） | 携带短期 JWT 调用 Pro AI 网关；客户端**不包含任何提示词**；额外注册 T2 能力及其渲染组件 |

**BYOK 的工程注意事项**：

- 浏览器直连第三方模型 API 会受到 CORS 限制。部分厂商要求显式开启浏览器直连（例如 Anthropic 需要附带 `anthropic-dangerous-direct-browser-access` 请求头），部分厂商完全不支持。设置页要提供「连通性测试」，失败时明确提示用户改用支持 CORS 的端点或自建转发。
- 在设置页明示隐私边界：开启 BYOK 后，题目与句子文本会发送到用户自选的服务商。
- 入口位置：「我的 → 高级 → 自带模型」，默认折叠，**不出现在任何学习主路径上**。

### 2.3 无 AI 状态下的 UI 自洽规则

**核心原则：能力缺席 ≠ 功能残缺。** Null 模式下，用户应当感知不到这里「本来有个功能」。

| 规则 | 内容 |
| :--- | :--- |
| R1 不渲染，不置灰 | 所有 AI 入口都包裹在 `<CapabilityGate cap="...">` 中；能力不存在时**连占位 DOM 都不输出**，布局不预留空位 |
| R2 本地优先 | 存在本地兜底的能力（查词、词库释义、弱项诊断）在 Null 模式下走本地路径，入口照常显示，用户无从察觉差异 |
| R3 不发后台请求 | `allowsBackgroundWork = false` 时，预热器（`createListeningCoachPrewarmer`）、批量预翻译（`preloadTranslations`）一律不执行 |
| R4 无诱导付费 | Core 中不存在「升级 Pro」文案、锁图标或 Pro 功能预览。Pro 的营销只出现在商店页与官网 |
| R5 Pro 能力由插件注入 | T2 能力的 UI 组件通过**插槽注册表**（`registerSlot('reading.questionFooter', GrammarTreeEntry)`）注入，Core 只定义插槽位置，不认识具体组件 |

Null 模式下各入口的行为：

| 入口 | Null 模式行为 |
| :--- | :--- |
| 阅读 / 题目 / 句子聚焦中的「译」按钮 | 不渲染 |
| 听力解析页签、听音教练 Sheet | 不渲染；原文、时间轴、单句循环照常可用 |
| 选词填空、长篇阅读的 AI 分析 | 不渲染；作答、判分与原位答案照常显示 |
| 选词填空的词库释义 | 只走 `getLocalWordMeanings`；缺失项不显示释义行 |
| 划词查词 | 本地词典 → fallback 词表；在线源由不变量 I-3 管控 |
| 易混词 | 只展示本地已校验数据；没有数据时整个区块不出现 |
| 弱项诊断 | 完整可用（本身就是本地实现） |

### 2.4 代码物理隔离与工程拓扑

#### 2.4.1 方案评估

| 方案 | 隔离强度 | 日常开发成本 | 同步上游成本 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| A. 单仓 + 构建期 Feature Flag（`VITE_EDITION=pro`） | **弱**：产物可以干净，但**源码同仓**，开源即公开商业代码 | 低 | 无 | ❌ 不满足硬约束 |
| B. 公开仓 + Git Submodule 引入私有目录 | 中：子模块指针与目录名会泄露结构；克隆者会遇到子模块缺失报错 | 高（子模块的分离 HEAD、双重提交） | 中 | ❌ 体验差，容易误提交 |
| C. **公开上游仓（Monorepo）+ 私有下游仓，以包依赖消费** | **强**：物理隔离；依赖单向 | 中 | 低（升级依赖版本即可） | ✅ **推荐** |
| D. 私有主仓 + 定期向公开仓导出子集（Copybara 类） | 强 | 低（私有侧） | 高（双向回流困难，社区 PR 难以合入） | ⚪ 备选，适用于不打算接收社区贡献的情形 |

#### 2.4.2 推荐拓扑（方案 C）

```
github.com/<org>/cet6-core            （公开，AGPL-3.0 + CLA，见 §3.4）
├── apps/web                          Core 版 PWA 入口；只注册 Null / BYOK
├── packages/app                      全部业务 UI、Store、Service（从当前 src/ 迁入）
├── packages/ai-contract              能力契约 + schema + NullAIProvider + CapabilityGate + 插槽注册表
├── packages/ai-byok                  BYOK Provider + 社区提示词（v1.1）
├── packages/content-pack             内容包格式定义、校验器、导入器（§3.3）
├── packs/demo                        自编演示包（原创文本 + TTS 音频）
└── tools/pack-builder                把用户合法持有的资料转换为内容包的 CLI

github.com/<org>/cet6-pro             （私有）
├── packages/ai-pro                   ProGatewayProvider + T2 能力契约与渲染组件
├── packages/billing                  商店 IAP 适配（Capacitor / Tauri 插件桥）
├── apps/pro-mobile                   Capacitor 壳（iOS / Android）
├── apps/pro-desktop                  Tauri 壳（Windows / macOS 直装）
└── server/                           Auth、Entitlement、Token、AI Gateway、Sync（§4）
```

- **依赖方向**：`cet6-pro` → `@cet6/app`、`@cet6/ai-contract`（通过私有 npm registry 或 `git+ssh` 锁定 tag）。**Core 永远不 import Pro**，在 Core CI 中用 `dependency-cruiser` 规则强制执行。
- **扩展点**：Core 只暴露四个扩展点：Provider 注册表、插槽注册表、设置页分区注册、启动钩子（用于 Pro 登录与权益刷新）。Pro 的一切差异都通过这四个点注入，**不 fork 业务组件**。如果 Pro 需要改动某个 Core 组件，正确做法是先在 Core 中开一个插槽。
- **当前代码的迁移路径**：先在现有仓库内把 `src/` 改造成 `packages/app` + `packages/ai-contract` 的 workspace 结构（Phase 1），等结构稳定后，再按 §3.2 用白名单导出到 `cet6-core`（Phase 2）。现有私有仓库 `XXFFYY/cet6-app` **原地转为 `cet6-pro`**，以保留完整的历史与验收产物。

#### 2.4.3 构建产物「绝对不含商业代码与提示词」的证明链

物理隔离是第一道防线。下面四道 CI 门禁负责**证明**隔离成立，并防止日后退化：

| 门禁 | 位置 | 内容 |
| :--- | :--- | :--- |
| G1 密钥扫描 | Core 的 pre-commit + CI | `gitleaks detect --log-opts="--all"` 扫描全部历史；`trufflehog` 做二次校验 |
| G2 拒绝词表 | Core CI，对**源码与 `dist/`** 同时扫描 | `cpa`、`8317`、`82.157.`、`hermes-personal`、`/api/cpa`、`sk-`、Pro 包名 `@cet6-pro/` 等；词表本身保存在 Core 仓库中（不含敏感值，只含模式） |
| G3 金丝雀 | Pro 服务端 | 在每个 Pro 提示词模板中嵌入唯一的金丝雀串（例如 `⟦pro-canary-7f3a⟧` 这类不可能自然出现的片段），Core CI 拉取**金丝雀清单的哈希**并扫描产物；万一提示词被误拷贝进 Core，可以立即被发现 |
| G4 依赖图 | Core CI | `dependency-cruiser` 禁止任何对 `@cet6-pro/*` 的引用；`dist` 的模块清单（`rollup-plugin-visualizer` 输出的 JSON）中只允许 `ai-contract`、`ai-byok` 两个 AI 相关包 |

---

## 3. 开源合规与供应链 / 密钥安全防线

### 3.1 原则顺序

**轮换 → 收口 → 净化 → 证明。** 净化历史只能防止**未来**的泄露；已经进入线上产物和远端仓库的凭据，必须假定已经被获取。

### 3.2 Git 历史密钥净化方案

#### 3.2.1 方案选择

| 方案 | 适用 | 本项目评估 |
| :--- | :--- | :--- |
| `git filter-repo --replace-text` / `--path` 改写现有仓库后公开 | 历史有价值、敏感物少且边界清晰 | ❌ 敏感物分散（131 个文件含内部路径、55MB 产物、语料、第三方词书），黑名单很难列全；私有远端上的 PR 引用、fork 和缓存不受改写影响；**直接把现有仓库改为公开风险极高** |
| **全新仓库 + 白名单孤立导入** | 历史价值低、敏感面广 | ✅ **推荐**：历史只有 23 个提交，价值有限；白名单天然安全，「没列出的就不导出」 |

#### 3.2.2 操作规程（在 Phase 2 执行）

```bash
# 0) 前置条件：X-1 已轮换（新密钥只存在于服务端环境变量中），Phase 1 的 workspace 结构已稳定
# 1) 维护白名单清单（提交在私有仓库中，接受评审）
cat tools/opensource/EXPORT_ALLOWLIST.txt
#   apps/web/**  packages/app/**  packages/ai-contract/**  packages/content-pack/**
#   packs/demo/**  tools/pack-builder/**  docs/public/**  LICENSE  README.md ...
# 2) 从干净的检出导出到全新目录（不经过 .git，不带任何 ref、stash 或 reflog）
git -C /path/to/cet6-pro archive --format=tar HEAD $(cat EXPORT_ALLOWLIST.txt) | tar -x -C /tmp/cet6-core-export
# 3) 初始化孤立仓库，生成单个根提交
cd /tmp/cet6-core-export && git init -b main && git add -A && git commit -m "chore: initial open-source release"
# 4) 发布前证明
gitleaks detect --source . --log-opts="--all" --redact
grep -rnE "8317|82\.157\.|hermes-personal|sk-[A-Za-z0-9-]{8,}|/api/cpa" . && exit 1
pnpm install --frozen-lockfile && pnpm build && node tools/opensource/scan-dist.mjs   # G2、G3、G4
# 5) 人工双人复核导出差异，再推送到新建的公开仓库
```

补充说明：

- 私有仓库 `cet6-pro` 是否也用 `filter-repo` 清除旧密钥？**建议做**，作为纵深防御，但优先级低于轮换：`git filter-repo --replace-text <(echo '<REDACTED>==>***REMOVED***')`，随后执行 `git stash drop`、`git reflog expire --expire=now --all`、`git gc --prune=now`，并通知所有克隆者重新克隆。
- 以后的版本采用**上游即 Core** 的模式：开源后，Core 的开发直接在公开仓库进行，不再需要从私有仓库导出。白名单导出只执行一次。

#### 3.2.3 Phase 0 的密钥收口（在开源之前，立刻执行）

1. 轮换上游网关密钥，旧密钥立即作废。
2. 在 Nginx 反向代理的 `/api/cpa/` 路径上注入 `Authorization` 头（值取自服务端环境变量），并通过 `auth_request` 调用现有的 `/api/auth/me` 校验用户会话；同时配置 `limit_req` 限流。
3. 删除 `cpa.ts` 中的 `CPA_API_KEY`、`CPA_HEADERS` 里的鉴权头，以及 `http://${host}:8317` 直连后备；8317 端口只监听 `127.0.0.1`。
4. 发布后，扫描线上 `dist/index.html`，确认不再含有 `sk-`；同时提升 SW 的 `CACHE_NAME`，迫使旧壳失效（审查框架 S7-b）。

这一套是**过渡方案**：它让现有的自用部署继续可用，在 Phase 4 由正式的 Pro 网关替代。

### 3.3 真题语料与音频的版权隔离方案

#### 3.3.1 资产分级

| 级别 | 定义 | 本项目资产 | 处置 |
| :--- | :--- | :--- | :--- |
| **C0 可开源** | 我方原创，或采用兼容的开源许可 | 引擎代码、内容包 schema、自编演示包、工具链 | 进入 Core 仓库 |
| **C1 可开源，需替换** | 功能必需，但当前来源不明 | `cet6_dict_compact.json`、`cet6_definition_fallback.json`、`cet6_word_whitelist.json` | 追溯来源；无法确认的，替换为开源词典（例如 MIT 许可的 ECDICT，带 `cet6` 标签）重新生成，并在 `NOTICE` 中署名 |
| **C2 不可分发** | 第三方享有著作权，我方未获授权 | 历年真题文本、听力音频与原文、第三方商业词书、基于真题生成的 AI 译文与解析缓存 | 不进入 Core 仓库与产物；**也不进入 Pro 产物**，除非取得授权（D-7） |
| **C3 用户私有** | 用户自行导入的资料 | 用户导入的内容包 | 只存在用户本机；Core 不上传、不同步 |

注：考试真题与官方录音的著作权通常归命题与组织机构所有；民间整理仓库公开托管，并不改变其权属。AI 基于真题生成的译文与解析属于演绎内容，同样不应随仓库分发。

#### 3.3.2 内容包协议（`packages/content-pack`）

引擎与内容之间唯一的接口：

```jsonc
// pack.json
{
  "schema": "cet-pack/1",
  "packId": "user.cet6-2016-2026",          // 用户或社区自定义，引擎不得硬编码任何 packId
  "title": "我的真题合集",
  "examLevel": "CET6",                       // 驱动 ExamContext，修复 D4-04 的「六级」硬编码
  "license": "personal-use",                 // 引擎只展示，不做判断
  "papers": [
    { "id": "2023-12-01", "title": "2023 年 12 月 第 1 套",
      "sections": { "reading": "papers/2023-12-01/reading.json",
                    "listening": "papers/2023-12-01/listening.json",
                    "audio": { "path": "audio/2023-12-01.mp3", "sha256": "…", "bytes": 15234567 } },
      "contentHash": "sha256:…" }             // 支撑 D2-02：语料更新后识别历史作答是否错配
  ]
}
```

- **稳定 ID**：作答记录的键改为 `packId/paperId/questionId`，并保存 `contentHash`。语料修订后，如果哈希改变，相关历史作答标记为「题目已更新」，**不会静默错配**（审查框架 D2-02）。
- **迁移映射集中化**：`paperStore`、`storage` 中硬编码的 `cet6_2023_12_set1 → cet6_2023-12_01` 迁移，以及 `paperStore.ts:1160` 对 `public/data/2023-12-set1-careful-reading.json` 的动态 import，统一收进 `content-pack/legacyMigrations.ts`，并补充测试。

#### 3.3.3 导入与挂载形态

| 形态 | 平台 | 存储 | 说明 |
| :--- | :--- | :--- | :--- |
| 文件导入（`.cetpack` zip 或文件夹） | 全平台 | 元数据与 JSON 存 IDB；音频存 OPFS（不支持时退回 Cache Storage） | 默认形态；导入时校验 schema、哈希与体积 |
| 本地目录挂载 | 桌面（Tauri），以及支持 File System Access API 的 Chromium | 只记录目录句柄，不复制 | 适合数百 MB 的音频，不占应用存储 |
| URL 订阅 | 全平台 | 同文件导入，按卷懒下载 | 由**用户提供** URL；Core 不内置任何源，也不维护源列表 |

配套工作：

- 导入时调用 `navigator.storage.persist()`，并提示剩余配额（审查框架 S1-b）。音频支持 Range 读取，按卷缓存，设置配额上限（D7-08）。
- 首次启动没有内容包时，自动挂载**演示包**，引导页只说明「如何导入你自己的资料」，**不提供下载链接**。
- `tools/pack-builder` 开源，用户可以把自己合法持有的 PDF / Word / 音频转换成内容包。

#### 3.3.4 商标与命名

- 「扇贝」是第三方商标。Core 中的模块名、类型名与用户可见文案（`shanbay*`、`ShanbayStudyModal` 等）应统一改为中性名（如 `wordbook*`）。学习流程本身（三遍学习、比例批次）属于我方实现，可以保留。
- 项目名与图标建议注册商标。开源许可证不授予商标权，fork 必须改名，这是 Open-Core 防止「同名竞品」的常规手段。

### 3.4 开源许可证与贡献治理

| 选项 | 优点 | 风险 |
| :--- | :--- | :--- |
| **AGPL-3.0 + CLA**（推荐） | 阻止他人闭源改造后商用或以 SaaS 方式提供；CLA 让我方能以专有许可把 Core 带进 Pro 商店包 | CLA 会提高贡献门槛；GPL 系代码与 App Store 条款存在已知冲突，因此**Pro 商店包必须以我方专有许可发布**，这依赖 CLA |
| MPL-2.0 | 文件级 copyleft，对商店分发更友好，没有 CLA 也能闭源组合 | 对「整体闭源分叉」的约束较弱 |
| MIT / Apache-2.0 | 采用门槛最低 | 竞品可以直接闭源商用 |

[决策点] D-4：默认推荐 **AGPL-3.0-only + CLA**（可用 CLA Assistant 机器人）。如果更看重社区贡献的流畅度，改选 MPL-2.0。运行时依赖 vue（MIT）、pinia（MIT）、idb（ISC）、lucide（ISC）与上述三种许可均兼容。

### 3.5 供应链防线

- 移除测试 runner 回退到 `/tmp` 下 Playwright 的逻辑，改为固定在 `devDependencies` 中（审查框架 D9-07、D10-03）。
- Core 仓库启用 Dependabot / Renovate，`pnpm install --frozen-lockfile`，开启 `npm provenance` 发布，Release 产物附带 SHA-256 与 SLSA provenance。
- 新增 `SECURITY.md`，写明漏洞私下披露渠道。

---

## 4. 商业付费版后端：防白嫖与鉴权架构

### 4.1 零信任前端：为什么客户端打包防不住逆向

| 形态 | 攻击方式 | 结论 |
| :--- | :--- | :--- |
| Web / PWA | 查看源码、DevTools、拦截请求 | 一切都是明文 |
| Electron | `asar extract` 直接解包 | 与 Web 相同 |
| Tauri | 前端资源嵌在二进制中，可以提取；运行时可通过代理抓包 | 只是多了一步 |
| Capacitor / 原生 WebView | 解包 APK / IPA；用 Frida 挂钩 JS 桥与 IAP 回调；安装自签 CA 做中间人 | 「本地判断是否已付费」可以被直接改写 |
| 任何形态 | 代码混淆、证书固定、完整性校验 | 只能**提高成本**，不能**改变结论** |

**推论**（作为 Pro 架构的不变量）：

1. 客户端**永远不持有**长期上游凭据；
2. 「是否付费」**只由服务端判定**，客户端的会员状态只是缓存，用于显示；
3. 提示词与 RAG 语料**只存在于服务端**；
4. 客户端拿到的任何令牌都是**短期、绑定用户与设备、带配额上限**的，被盗后的损失有上界。

### 4.2 总体架构

```
┌────────────── Pro 客户端（Capacitor / Tauri / Web）──────────────┐
│ ProGatewayProvider ── access JWT（10 分钟）── refresh（安全存储）   │
│ BillingBridge ── StoreKit 2 / Play Billing / MS Store / Web 支付    │
└────────┬──────────────────────────────┬──────────────────────────┘
         │ ① 购买凭据（JWS / purchaseToken）   │ ④ invoke(capability, resourceId)
         ▼                                  ▼
┌──────────────────┐   ② 校验        ┌──────────────────────────────────┐
│ Entitlement 服务 │◀── 商店服务端通知 │ AI Gateway                         │
│ · Apple App Store│   （续订/退款/撤销）│ · 验签 JWT（EdDSA，kid 轮换）        │
│   Server API     │                 │ · 能力白名单 + 输入 schema 校验      │
│ · Google Play    │                 │ · 限流（用户 / 设备 / IP 三维令牌桶） │
│   Developer API  │                 │ · 配额预扣 → 调用 → 结算 / 退还       │
│ · Web 支付回调    │                 │ · 全局缓存（按题目确定的内容）        │
└────────┬─────────┘                 │ · 提示词模板 + RAG 检索（仅服务端）   │
         │ ③ 写权益，签 JWT            │ · 输出 schema 校验，失败不缓存不计费 │
         ▼                           └──────────────┬───────────────────┘
┌──────────────────────────────┐                    │
│ Postgres：users / devices /    │◀── 计量流水 ────────┤
│ store_transactions /           │                    ▼
│ entitlements / quota_ledger /  │          上游大模型（多供应商，服务端密钥）
│ ai_cache / prompt_versions     │
│ Redis：限流、并发信号量、预扣    │
└──────────────────────────────┘
```

### 4.3 凭据校验 → 会员状态 → 短期 JWT

**凭据校验**：

| 渠道 | 客户端提交 | 服务端校验 | 状态变更来源 |
| :--- | :--- | :--- | :--- |
| Apple（iOS / macOS） | StoreKit 2 的 `signedTransaction`（JWS） | 本地验证 JWS 证书链，必要时调用 App Store Server API 查询 `originalTransactionId` 的订阅状态；区分 Sandbox 与 Production | App Store Server Notifications V2（`DID_RENEW`、`EXPIRED`、`REFUND`、`REVOKE` 等） |
| Google Play | `purchaseToken` | Play Developer API `purchases.subscriptionsv2.get`；校验 `obfuscatedExternalAccountId` 与我方用户 ID 是否一致 | RTDN（Pub/Sub） |
| Microsoft Store / Web | 订单号 | 对应渠道的服务端 API 或支付回调验签 | 回调与定期对账 |

**防重放**：同一个 `originalTransactionId` / `purchaseToken` 只能绑定一个我方账号；重复绑定时进入人工审核或拒绝。

**权益表**：`entitlements(user_id, plan, source, expires_at, status, ent_ver)`。每次权益变化时 `ent_ver + 1`。

**令牌体系**：

| 令牌 | TTL | 存储 | 内容 |
| :--- | :--- | :--- | :--- |
| Access JWT | 10 分钟 | 内存 | `sub`、`did`（设备 ID）、`plan`、`ent_ver`、`quota_tier`、`aud=ai-gateway`、`jti` |
| Refresh Token | 30 天，**每次使用即轮换** | Keychain / Android Keystore / Tauri Stronghold；Web 端用 HttpOnly + SameSite=Strict Cookie | 不透明随机串，服务端只存哈希 |

- 检测到 refresh token 被重复使用时，吊销该设备的整条令牌链（这是令牌被盗的典型信号）。
- 网关验签后比对 Redis 中的 `ent_ver`：退款或撤销后，**最迟在 Access JWT 过期之前**失效；对于高价值能力，可以立即检查。
- 签名使用 EdDSA 或 ES256，公钥通过 JWKS 发布，`kid` 定期轮换。
- 这一套同时解决了审查框架 D9-03 指出的「Bearer 令牌放在 localStorage」问题：Pro 原生壳中不再使用 localStorage 存放长期令牌。

### 4.4 配额与防刷

**1. 请求形态白名单（最关键的一条）**

网关只接受 `{ capability: CapabilityId, resource: { packId, paperId, questionId } | { text, maxLen } }`：

- **不接受 `messages` 数组，也不接受 `model` 和 `max_tokens`**，这些参数都由服务端的能力配置决定；
- 自由文本输入（追问、句子分析）设置长度上限（例如 500 字），每个线程设置轮数上限；
- 这样就杜绝了把网关当作「免费通用 ChatGPT」使用的可能性。这是成本上最大的一个漏洞。

**2. 配额两段式**

```
预扣：Redis Lua 原子执行  remaining ≥ est_cost(capability)  → remaining -= est_cost，生成 reservation_id
调用：上游返回 usage
结算：Postgres 写 quota_ledger(actual_cost)，Redis 退还 est_cost - actual_cost
失败：上游错误 / 超时 / 输出 schema 校验失败 → 全额退还，且不写缓存
```

- 计量单位是「AI 点数」，按各模型的 token 单价折算，便于以后更换模型时不改套餐。
- 设置日、月两级桶：日桶防止突发，月桶决定套餐。

**3. 并发与速率**

- 每个用户最多 2 个在途请求（与现有 `confusingWords` 队列的并发上限保持一致，客户端与服务端语义统一）；
- 令牌桶按用户、设备、IP 三个维度分别限流；
- 每个账号的设备数上限为 3 台，防止共享账号；超出时踢掉最久未用的设备。

**4. 全局缓存（经济模型的关键）**

| 内容类型 | 举例 | 缓存范围 | 计费 |
| :--- | :--- | :--- | :--- |
| 按题目确定 | 题目解析、选词 / 长篇分析、长难句语法树、名师思路点拨 | **全局共享**，键为 `capability + contentHash + promptVersion` | 命中缓存时按 0 点或极低点数计费 |
| 按用户确定 | 追问、个性化诊断与计划 | 只缓存在该用户名下 | 按实际用量计费 |

热门真题的解析在首次生成后，对所有用户的边际成本都趋近于零，甚至可以离线**预生成**并经过人工抽检（这同时满足审查框架 D2 对内容保真的要求）。

**5. 熔断与告警**

- 设置全局日预算上限，达到 80% 时告警，达到 100% 时只服务缓存命中的请求；
- 单用户用量超过同档位 P99 的 5 倍时自动降速，并转人工复核。

**6. 审计**

每次调用记录 `user, device, capability, cache_hit, est/actual_cost, latency, prompt_version`。这些数据同时用于做毛利分析。

### 4.5 后端技术形态

- [实测] 现有 `backend/cet6_auth_sync.py` 使用标准库 HTTP 与 SQLite，路径硬编码在个人目录下，与站点进程同居。它适合自用，但**不适合作为商业版底座**。
- 推荐：在 `cet6-pro/server` 中新建单体服务，按模块划分（auth / entitlement / token / gateway / sync），使用 FastAPI（沿用 Python 技术栈）+ Postgres + Redis，以容器化方式部署。等到负载确有需要时，再把 Gateway 单独拆出来水平扩展。
- 同步模块继承 Phase 0 改造后的墓碑合并语义，并用 Phase 1 的跨语言合并契约测试来保证 TS 与 Python 两份实现等价（§5 Phase 1 第 3 项）。

### 4.6 上架与监管合规（Pro 的外部门槛）

| 项目 | 说明 |
| :--- | :--- |
| iOS 内购 | 数字内容与订阅必须使用 IAP（App Store 审核指南 3.1.1）；会员状态以服务端为准，并提供「恢复购买」 |
| 中国大陆分发 | 应用备案、ICP 备案；安卓各主流商店通常要求软件著作权登记证书；各商店支付 SDK 需分别接入（Google Play 在大陆不可用） |
| 生成式 AI 服务 | 面向境内公众提供生成式 AI 服务，需关注《生成式人工智能服务管理暂行办法》下的备案 / 登记要求，以及所调用模型本身的备案状态；输出内容需要安全过滤 |
| 隐私 | 隐私政策、数据导出与注销通道；App Store 隐私营养标签；BYOK 不适用于 Pro（Pro 走托管） |
| 内容授权 | 如果 Pro 内置真题内容，需要取得授权（D-7），否则商店审核与投诉风险都很高 |

### 4.7 原生壳选型

[决策点] D-6：

| 平台 | 推荐 | 理由 |
| :--- | :--- | :--- |
| iOS / iPadOS | **Capacitor** | WebView 成熟；StoreKit 2 插件生态完善；Apple Silicon Mac 可以直接运行 iPad 版，「免费」覆盖 Mac App Store |
| Android | **Capacitor** | 与 iOS 共用一套壳，Play Billing 插件成熟 |
| Windows / macOS 直装 | **Tauri 2** | 体积小；本地目录挂载适合数百 MB 音频；Microsoft Store 允许非游戏应用使用第三方支付 |
| Electron | 不推荐 | 体积与内存开销对一个「专注」产品来说代价过高 |

**IAP 聚合**：初期可以接入 RevenueCat 这类聚合服务，减少各渠道适配工作量；但**权益的事实源必须留在自有后端**（通过 webhook 回写 `entitlements`），避免供应商锁定。

---

## 5. 演进路线图（Phase 0~4）

### 5.0 与审查框架原排期的映射

| 审查框架原阶段 | 本计划位置 | 调整原因 |
| :--- | :--- | :--- |
| Phase 0 止血 | Phase 0 | 增加：墓碑最小实现（两端同时改）、密钥服务端注入 |
| Phase 1 护栏 | Phase 1 | 增加：Provider 契约、workspace 结构、跨语言合并契约测试 |
| Phase 2 数据层收敛 | 拆分：墓碑并入 P0；Repository、BroadcastChannel、会话锚点入 IDB 并入 P3 | 开源首发不依赖这几项；墓碑必须提前 |
| Phase 4 性能与离线（懒加载） | 提前到 Phase 2 | 语料外置的前置条件 |
| Phase 3 架构解耦 | Phase 3 | 保持 |
| Phase 5 体验打磨 | 并入 Phase 3（令牌）与持续项 | |

### Phase 0 · 止血与隔离准备（约 1 周）

**目标**：消除 P0 级的数据与密钥风险；在开源动作开始前，冻结所有新的泄露源。

| # | 工作项 | 审查追溯 | 要点 |
| :-: | :--- | :--- | :--- |
| 0.1 | 密钥轮换与服务端注入 | S9-a / D9-01 | 按 §3.2.3 执行：轮换、Nginx 注入、`auth_request` 鉴权、`limit_req`、删除 8317 直连后备、提升 SW 缓存版本 |
| 0.2 | 墓碑机制最小实现 | S1-a / D1-02 | 见下文「墓碑设计」 |
| 0.3 | 同步协议版本闸 | D1-02 | 客户端请求携带 `X-Sync-Schema: 2`；服务端对没有该头的推送返回 `426`，并拒绝合并，**防止旧客户端（尤其是被 SW 缓存的旧壳）重新带回已删除的数据** |
| 0.4 | 移除 `GlobalLookupModal.vue:23` 的 `alert()` | S4-a / D4-01 | 改为与现有收藏交互一致的静默状态反馈（按钮状态变化） |
| 0.5 | 持久化申请与 IDB `blocking` 处理 | S1-b / D1-06、D1-07 | 改动小、收益大，顺手完成 |
| 0.6 | 冻结新的泄露源 | D9 | 安装 `gitleaks` pre-commit；新增 `.gitleaks.toml`，把 X-1~X-3 的模式加入规则 |

**墓碑设计（最小可行版）**：

- **单条删除**：`removeWordFromNotebook`、`clearAttempt` 改为写入 `{ ...key, deleted: true, updated_at: hlcNow(), device_id }`，不再执行物理 `delete`。读取层过滤 `deleted`。
- **整表清空**：`clearAllVocabulary` 写入水位线 `settings['vocabulary:cleared_at'] = hlcNow()`。合并时，`updated_at < cleared_at` 的记录一律丢弃。这比给每条记录写墓碑更省空间，也不需要遍历。
- **整体重置**：`saveSectionABAnswers` 的「重置」场景在 attempt 上写入 `answers_reset_at`。合并 `answers` 时，丢弃早于该时间点的答案键，修复「重置选词填空后又复活」的问题。
- **合并规则**：墓碑与活记录之间按 `updated_at` 做 LWW，平局时墓碑胜出。`stage`、`review_count` 的 `max` 合并只在双方都是活记录时生效。
- **时钟**：`hlcNow() = max(Date.now(), lastSeenServerTime + 1, lastLocal + 1)`。这是轻量的混合逻辑时钟，可以缓解设备时钟偏差（D1-08）。服务端在 pull 响应中已经返回了 `server_time`，可以直接利用。
- **两端同步修改**：`studyMerge.ts` 与 `cet6_auth_sync.py` 的 `merge_data` 同时实现上述规则。
- **墓碑回收**：墓碑保留 180 天。Phase 3 引入增量同步后，再基于「所有设备的同步游标都已越过」来回收。

**出口门槛 M0**：

- 线上产物与当前 HEAD 均扫描不到 `sk-`、`8317`；旧密钥调用上游返回 401；
- 同步往返脚本断言通过：删除、清空、重置三类操作经过「本地删除 → push → 另一设备 pull → 再 push」之后，**均不复活**；
- 旧协议客户端的推送被拒绝；
- 全仓检索不到 `alert(`。

### Phase 1 · 护栏与 Provider 抽象（约 2 周）

**目标**：建立重构与拆分的安全网；把 AI 从业务代码中剥离为可插拔的能力。

| # | 工作项 | 审查追溯 | 要点 |
| :-: | :--- | :--- | :--- |
| 1.1 | 数据一致性台架 | D10-01、D1 | `fake-indexeddb` + 性质测试（随机生成增、删、改、清空、重置、同步序列），断言**收敛**且**删除不复活**；覆盖多标签、用户切换、崩溃中断和时钟偏移 |
| 1.2 | 语料校验 `verify:corpus` | D2-01~03 | 答案键完整、时间轴单调、ID 稳定；之后成为内容包校验器的核心 |
| 1.3 | **跨语言合并契约测试** | D1、§1.4 | 同一组 JSON fixture 同时喂给 TS 的 `mergeStudyData` 与 Python 的 `merge_data`，断言输出逐字节一致。现有注释「shared by IndexedDB import and contract tests」说明已有此意图，应当把它补齐为强制门禁 |
| 1.4 | ESLint 与静态规则 | D10-02 | `no-alert`、`no-empty`（catch）、受控 `v-html`；新增**自定义规则**：`packages/app` 中禁止 import `cpa`，以及任何 `ai*` 实现模块 |
| 1.5 | Workspace 结构化 | §2.4 | 在现有仓库内把代码迁成 `packages/app` + `packages/ai-contract` + `apps/web`；纯目录迁移，不改逻辑；e2e 全绿 |
| 1.6 | 定义 `AIProvider` 契约 | §2.2 | 落地 `CapabilityMap`、输出 schema、`AIError`、`CapabilityGate`、插槽注册表、`useAI()` 与全局 AI 调度队列 |
| 1.7 | 现有 AI 抽取为 `ai-cpa` 插件 | §1.1 | 9 个入口全部改为 `ai.invoke(...)`；原 `services/ai*.ts` 与 `cpa.ts` 移入 `packages/ai-cpa`（**内部过渡 Provider**，在 Phase 4 被 Pro Gateway 取代，在 v1.1 被拆成 BYOK 的社区提示词）；提示词中的「六级」改为从 `ExamContext` 推导（D4-04） |
| 1.8 | Null 模式 e2e | §2.3 | 新增 `EDITION=core` 构建；Playwright 断言：① DOM 中不存在 `[data-ai-entry]`；② **网络请求白名单**为空（只允许同源静态资源）；③ 主要路径截图与 Pro 模式对比，没有空洞或占位符 |
| 1.9 | 测试环境确定性 | D10-03 | 移除测试 runner 对 `/tmp` 下 Playwright 的回退 |

**出口门槛 M1**：

- 一致性台架与合并契约测试进入 `npm test`；
- `packages/app` 对 `cpa` 的引用数为 0（lint 强制）；
- Null 模式 e2e 全绿，且 0 个网络请求；
- `ai-cpa` 模式下，现有全部 AI e2e（`verify:ai:followup` 等）不退化。

### Phase 2 · 语料外置与开源基础版首发（约 2~3 周）

**目标**：引擎与内容分离；完成干净的历史切割；在 GitHub 发布 Core v1.0（纯零 AI 专注版）。

| # | 工作项 | 审查追溯 | 要点 |
| :-: | :--- | :--- | :--- |
| 2.1 | 内容包协议与导入器 | §3.3 | `packages/content-pack`：schema、校验器（复用 `verify:corpus`）、导入器（IDB + OPFS）、目录挂载、URL 订阅 |
| 2.2 | 去除静态语料 import | S7-a / D6-06、D7-05 | `questionMetadata`、`dashboardPlanner`、`vocabularyContext`、`sectionAContext` 不再静态 import MB 级 JSON，改为通过 `PackRepository` 异步按卷读取；对大型只读数据使用 `markRaw` / `shallowRef`（D7-04） |
| 2.3 | 构建形态调整 | S7-a、S7-b | Core 移除 `vite-plugin-singlefile`，启用代码分割（只把开屏关键 CSS 保留内联）；SW 的预缓存清单由构建产物自动生成，`CACHE_NAME` 与版本号联动 |
| 2.4 | 稳定 ID 与历史数据迁移 | D2-02、D2-07 | 作答键迁移为 `packId/paperId/questionId`；为现有用户提供一次性迁移：自动把现有真题数据识别为 `legacy.cet6` 包，**作答记录不丢失** |
| 2.5 | 第三方数据替换 | §3.3.1 | 词书移除；词典按 C1 处置（ECDICT 重新生成）；`shanbay*` 改为中性命名（§3.3.4） |
| 2.6 | 演示包 | §3.3.3 | 原创 1 套完整模拟卷（阅读三种题型 + 听力原创脚本 + TTS 音频）；同时作为 e2e 的固定 fixture，**让 CI 不再依赖真题语料** |
| 2.7 | 无账号模式 | §2.1 | Core 入口不注册 auth / sync；保留 JSON 备份导入导出（导入时做 schema 校验，D9-06） |
| 2.8 | 历史切割与仓库创建 | §3.2.2 | 白名单导出 → 孤立仓库 → G1~G4 门禁 → 双人复核 → 推送；现有私有仓库转为 `cet6-pro` |
| 2.9 | 开源配套 | §3.4 | `LICENSE`（AGPL-3.0）、`NOTICE`（第三方署名）、`README`（定位：离线真题备考引擎；**明确声明不含任何真题内容**）、`CONTRIBUTING`（含贡献冻结区，见下）、`SECURITY.md`、CLA 机器人、`docs/content-pack.md` |
| 2.10 | 发布 | — | 打 tag `v1.0.0`；GitHub Release 附带静态构建产物与 SHA-256；可选在 GitHub Pages 部署演示站（只加载演示包） |

**贡献冻结区**：`ListeningWorkspace.vue`、`paperStore.ts`、`QuestionPanel.vue`、`SectionABankedCloze.vue` 等即将在 Phase 3 重构的文件，在 `CONTRIBUTING` 中列为「重构中，暂不接受功能 PR」，并在 `CODEOWNERS` 中设置必需评审，避免社区 PR 与重构相互冲突。

**出口门槛 M2**：

- 新仓库全部历史通过 gitleaks 扫描，G2、G3 拒绝词与金丝雀命中数为 0；
- `dist/` 中不含任何真题文本（用真题样本句子的指纹抽样检索，命中数为 0）；
- 首包体积较当前 5MB 下降 80% 以上（目标：开屏 JS ≤ 300KB gzip）；
- 现有用户升级后作答记录完整（迁移脚本 E2 验证）；
- 只挂载演示包时，全部主路径 e2e 全绿。

### Phase 3 · 超大组件重构与体验工程（约 3~4 周，在 Core 公开仓库中进行）

**目标**：降低每次需求的认知半径；统一设计令牌；完成数据层收敛。

| # | 工作项 | 审查追溯 | 要点 |
| :-: | :--- | :--- | :--- |
| 3.1 | `ListeningWorkspace.vue` 拆分 | S6-a / D6-01 | `useListeningPlayback`、`useTranscriptFollow`、`useListeningTranslation`（**天然经由 `useAI()`**，Null 模式下不实例化）；展示组件 `TranscriptDrawer`、`AudioDock`、`UnitQuestionsBar`、`ListeningExplanation`（包在 `CapabilityGate` 中）；采用绞杀者模式逐块迁移，每一步都跑 e2e |
| 3.2 | `paperStore.ts` 拆分 | D6-02、D6-03 | `navigationStore`、`readingSessionStore`、`listeningPlaybackStore`、`reviewStore`、`lookupStore`；`audioSeekTargetMs` 这类隐式命令总线改为显式 action |
| 3.3 | `QuestionPanel.vue`、`SectionABankedCloze.vue`、`SectionBLongReading.vue` | D6-01 | 复用同一套范式；AI 分析区块统一改为插槽，给 Pro 的 T2 能力（思路点拨、语法树入口）留出注入位置 |
| 3.4 | Repository 层与数据收敛 | D6-04、D1-04、D1-05、D1-10 | 组件不再直接访问 `storage.ts` / `localStorage`；会话锚点写入 IDB，与作答记录同事务；用 `BroadcastChannel` 做跨标签失效通知；1Hz 的 localStorage 写入改为节流 + IDB（S1-c） |
| 3.5 | 增量同步协议 | S1-e / D1-11 | 基于 `updated_at` 游标的增量 pull / push；墓碑回收基于设备游标。这是 Pro 托管同步的协议基础 |
| 3.6 | 设计令牌统一 | S8-a / D8 | 行高（`--leading-reading: 1.72`，由 `study.css` 提升为全局）、z-index 刻度、3~4 个命名断点、色值令牌；令牌偏离报告从 Phase 1 的基线开始逐步收敛 |
| 3.7 | 阻断对话框清零 | S4-b / D4-01 | 原生 `confirm()` 改为站内的「执行 + 可撤销」；有了墓碑之后，撤销的实现非常自然 |
| 3.8 | 视口与手势 | S5-a / D5 | 引入 `visualViewport`；`vh` 统一为 `dvh` / `svh` |

**出口门槛 M3**：

- 不存在 `<script>` 超过 800 行的 SFC；
- Store 按聚合根拆分完毕；
- 令牌偏离报告中裸写的 hex 与 z-index 数值下降 90%；
- 审查框架综合健康指数 H ≥ 75，D1、D2、D9 均 ≥ 4；
- 发布 Core v1.1（开放 BYOK）。

### Phase 4 · 商业版后端构建与应用商店上架（约 4~6 周）

**目标**：交付 Pro 的服务端与原生壳，完成上架。

| # | 工作项 | 要点 |
| :-: | :--- | :--- |
| 4.1 | 服务端骨架 | 按 §4.5：FastAPI + Postgres + Redis；auth（从现有邮箱验证码体系迁移，密码哈希按审查框架 D9-05 复核）、sync（增量协议 + 墓碑） |
| 4.2 | Entitlement 与 Token 服务 | 按 §4.3：凭据校验、服务端通知、`ent_ver`、JWT 签发与 JWKS、refresh 令牌轮换与重用检测 |
| 4.3 | AI Gateway | 按 §4.4：能力白名单、三维限流、两段式配额、全局缓存、熔断、审计；`ai-cpa` 的提示词迁到服务端作为基线，再叠加 T2 名师提示词与 RAG |
| 4.4 | T2 能力研发 | `pro.grammarTree`（输出可渲染的成分树 JSON schema）、`pro.examinerHints`（RAG：名师讲义切片 + 题型策略库）、`pro.personalPlan`（输入 `computeWeaknessAnalysis` 的结构化结果，而不是原始作答，以减少 token 消耗并保护隐私） |
| 4.5 | 内容预生成与抽检 | 对授权内容（D-7）中的题目解析和语法树批量预生成，人工抽检后写入全局缓存（D2-05） |
| 4.6 | 原生壳与计费桥 | 按 §4.7：Capacitor（iOS / Android）、Tauri（桌面）；`packages/billing` 统一 `purchase()`、`restore()`、`manage()` 接口；安全存储 refresh token |
| 4.7 | 合规与上架 | 按 §4.6：隐私政策、备案、软著、生成式 AI 合规、商店素材与审核说明 |
| 4.8 | 运营可观测性 | 毛利看板（收入 / 订阅 vs 上游成本 / 用户）、缓存命中率、配额耗尽率、退款率 |

**出口门槛 M4**：

- 渗透自测清单（§6.3）全部通过；
- 在沙盒中完整验证购买、续订、退款、撤销、恢复购买五条路径；
- 全局缓存命中率 ≥ 60%（按题目确定类能力）；
- 单个付费用户的月上游成本低于订阅收入的 30%；
- 商店审核通过。

### 5.6 总体排期

```
周次    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16+
P0   ███
P1        ██████████
P2                  ███████████████
                                   ▲ Core v1.0 GitHub 首发
P3                                 ████████████████████
                                                       ▲ Core v1.1（BYOK）
P4（后端可与 P3 并行）            ░░░░░░░░░░███████████████████████████████
                                                                             ▲ Pro 上架
```

P4 中的服务端（4.1~4.3）与客户端无关，可以在 P2 结束后与 P3 并行启动（░ 段）；原生壳与 T2 能力依赖 P3 中开出的插槽。

---

## 6. 质量门禁与验证体系

### 6.1 双版本 CI 矩阵

| 作业 | Core 仓库 | Pro 仓库 |
| :--- | :---: | :---: |
| 单元测试 + 一致性台架 + 合并契约测试 | ✅ | ✅（另加 Python 端） |
| Null 模式 e2e（0 网络请求） | ✅ | ✅（以 Core 依赖的形式回归） |
| BYOK 模式 e2e（Mock 端点） | ✅（v1.1 起） | — |
| Pro 模式 e2e（Mock Gateway） | — | ✅ |
| G1~G4 隔离门禁 | ✅ | —（Pro 侧做金丝雀清单生成） |
| `verify:corpus` | 演示包 | 授权内容包 |

### 6.2 Core 的产品不变量

| 编号 | 不变量 | 验证方式 |
| :--- | :--- | :--- |
| I-1 | Null 模式下 DOM 中不出现任何 AI 入口或占位 | e2e 选择器断言 |
| I-2 | Core 中不存在付费、升级、锁定类文案 | 拒绝词扫描（「Pro」「升级」「会员」「解锁」） |
| I-3 | Null 模式下除同源静态资源外，**零网络请求** | Playwright `page.on('request')` 白名单。`mymemory` 在线查词默认关闭，改为在设置中显式开启（[决策点] D-3） |
| I-4 | 删除、清空、重置在任意同步与导入往返后不复活 | 性质测试 |
| I-5 | 产物不含真题文本、提示词或商业代码 | G2~G4 + 真题指纹抽检 |

### 6.3 Pro 渗透自测清单（M4 门槛）

- 篡改 JWT 中的 `plan`（验签失败）；重放过期 JWT；以已撤销的 `ent_ver` 发起调用；
- 向网关提交 `messages`、`model` 或超长文本（应返回 400）；
- 在 1 秒内并发 50 个请求（应被并发闸与令牌桶拦截，且配额不会被超扣）；
- 把同一个 `purchaseToken` 绑定到第二个账号；
- 退款通知到达后，最迟 10 分钟内失去权益；
- 重复使用 refresh token（应吊销整条令牌链）；
- 用 Frida 修改客户端的会员状态（服务端仍然拒绝提供 Pro 能力）。

---

## 7. 风险登记

| 风险 | 可能性 | 影响 | 缓解 |
| :--- | :---: | :---: | :--- |
| 旧客户端（SW 缓存的旧壳）带回已删除的数据 | 高 | 高 | 0.3 协议版本闸 + 提升 SW 缓存版本 |
| 语料迁移导致历史作答错配 | 中 | 高 | `legacy.cet6` 包 + `contentHash` + E2 迁移验证 |
| 开源后重构引发社区 PR 冲突 | 中 | 中 | 贡献冻结区 + `CODEOWNERS` |
| BYOK 用户的 CORS 失败，转化为差评 | 中 | 中 | 连通性测试 + 文档；v1.1 默认关闭 |
| Pro 内容授权无法取得 | 中 | **高** | D-7 早做决策；备选：原创模拟卷与讲义 + 用户导入 |
| AI 上游成本失控 | 低（有网关） | 高 | 白名单 + 全局缓存 + 熔断 + 毛利看板 |
| 生成式 AI 监管或备案周期长 | 中 | 高 | Phase 2 期间就启动材料准备；上游选用已备案的模型 |
| AGPL 劝退部分贡献者 | 中 | 低 | 接受；或改选 MPL-2.0（D-4） |

---

## 8. 待决策事项汇总

| 编号 | 事项 | 推荐 | 影响阶段 |
| :--- | :--- | :--- | :--- |
| D-1 | 代码拓扑 | 公开上游 Monorepo + 私有下游（§2.4） | P1 |
| D-2 | T1 能力是否在 Core 中提供 BYOK | 是，v1.1 开放，复用现有提示词 | P3 |
| D-3 | 在线查词（mymemory）在 Core 中的默认值 | 默认关闭，在设置中显式开启 | P1 |
| D-4 | 开源许可证 | AGPL-3.0-only + CLA | P2 |
| D-5 | 是否开源同步协议与参考服务端 | v1 不开源；Phase 3 增量协议稳定后再评估 | P3 |
| D-6 | 原生壳选型 | Capacitor（移动端）+ Tauri（桌面直装）（§4.7） | P4 |
| D-7 | Pro 的真题内容来源 | 尽早与授权方接洽；同时储备原创模拟卷，并保留用户导入作为兜底 | P2 起 |
| D-8 | 历史切割方式 | 全新仓库 + 白名单孤立导入；旧仓库转为 Pro 私有仓库 | P2 |

---

## 附录 A · 工作项与审查信号追溯表

| 审查信号 | 级别 | 本计划工作项 |
| :--- | :---: | :--- |
| S9-a 客户端硬编码网关密钥 | P0 | 0.1、0.6、2.8、4.3 |
| S1-a 删除复活 | P0 | 0.2、0.3、1.1、1.3、3.5 |
| S1-b 无持久化申请 / 版本变更处理 | P1 | 0.5、2.1 |
| S1-c 1Hz 同步写 localStorage | P1 | 3.4 |
| S1-d 跨标签 | P1 | 3.4 |
| S7-a 5MB 单文件首包 | P1 | 2.2、2.3 |
| S7-b SW 预缓存与版本 | P1 | 0.1、2.3 |
| S4-a `alert()` | P1 | 0.4 |
| S1-e 全量快照同步 | P2 | 3.5 |
| S4-b 原生 `confirm()` | P2 | 3.7 |
| S4-c「六级」硬编码 | P2 | 1.7（`ExamContext`）、2.1（`examLevel`） |
| S5-a 视口单位 | P2 | 3.8 |
| S6-a 巨型组件与 Store | P2 | 3.1~3.3 |
| S8-a 设计令牌 | P2 | 3.6 |
| S10-a `/tmp` 依赖 | P3 | 1.9 |
| **新增** N-1：前后端合并逻辑双实现 | P1 | 0.2、1.3 |
| **新增** N-2：第三方词书与真题语料随仓库分发 | P0（开源阻断项） | 2.5、2.8 |
| **新增** N-3：`mymemory` 第三方请求 | P2 | 1.8、D-3 |
| **新增** N-4：8317 明文直连后备绕过代理 | P0 | 0.1 |

## 附录 B · 开源首发检查单（Phase 2 出口前逐项勾选）

- [ ] 旧密钥已轮换，旧密钥调用上游返回 401
- [ ] 白名单 `EXPORT_ALLOWLIST.txt` 已经过双人评审
- [ ] 新仓库只有单个根提交；`gitleaks --log-opts=--all` 结果为 0
- [ ] G2 拒绝词、G3 金丝雀、G4 依赖图检查全部通过
- [ ] `dist/` 中真题指纹抽检命中数为 0；`public/` 中无符号链接
- [ ] 词典与词表来源已在 `NOTICE` 中署名；第三方词书已移除
- [ ] `shanbay` 等第三方商标未出现在代码标识符与界面文案中
- [ ] README 声明「不包含任何考试真题内容」，并附内容包导入指南
- [ ] `LICENSE`、`CONTRIBUTING`（含冻结区）、`SECURITY.md`、CLA 机器人就绪
- [ ] Null 模式 e2e 全绿，网络请求白名单为空
- [ ] 现有用户升级迁移已通过 E2 验证（作答记录零丢失）
- [ ] 法务已复核许可证选择与内容隔离方案
