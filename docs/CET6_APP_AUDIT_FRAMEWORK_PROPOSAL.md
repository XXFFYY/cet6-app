# CET-6 App 深度审查维度与评估体系框架提案

> 任务标识：`cet6-audit-framework-opus` · 编制：Claude Opus 5.5 · 日期：2026-10-18
> 性质：**框架提案（只读调研产物）**，未修改任何业务代码。
> 文中「调研信号」均为只读代码阅读得出的**待证假设**（证据等级 E1，定义见 §4.4），正式审查时须复现后才能定级入账。

---

## 0. 执行摘要

1. **本项目的核心风险不在 UI，而在「静默」本身。** 产品哲学要求一切持久化与同步对用户不可见，这意味着**任何数据缺陷都没有被用户察觉和纠正的机会**。所以审查的第一原则定为：**对用户静默，对系统绝不静默**。每一次静默写入都必须有可验证的成功路径、可观测的失败路径和可回放的恢复路径。
2. 据此，本框架不按「UI / 安全 / 性能」这种技术分层组织，而是先回答**三个问题**，再展开成 **10 个审查维度**：
   - **真相**：用户的学习数据与题库内容是否始终正确、不丢、不复活（D1、D2）；
   - **心流**：备考者的注意力是否被保护，没有被打断或误导（D3、D4、D5、D8）；
   - **可持续**：代码能否在不破坏前两条的前提下继续演进（D6、D7、D9、D10）。
3. 只读调研已经发现几条**高价值信号**，用来校准本框架的权重设定（详见各维度「调研信号」）：
   - 删除操作在开启云同步后**可能被合并逻辑复活**：`studyMerge.ts` 是并集合并，没有墓碑记录；
   - 客户端源码中**硬编码了上游 AI 网关密钥**（`src/services/cpa.ts:3`）；
   - IndexedDB **未申请持久化存储**，也**未处理 `versionchange`/`blocked`**，Safari 的存储回收与多标签升级场景缺少防护；
   - 3.5MB 以上的题库 JSON 被**静态 import 并内联进 5MB 的单文件 HTML**，首启解析开销大；
   - 静默契约存在破口：`GlobalLookupModal.vue:23` 的 `alert()`，以及多处原生 `confirm()`。
4. 落地建议**先止血、再立护栏、后重构**：先封堵 P0 级的数据与密钥风险；再建立「数据一致性回归台架」作为后续一切重构的安全网；最后才拆分百 KB 级组件、按需加载资源、统一设计令牌（§5）。

---

## 1. 审查哲学与方法论

### 1.1 三条审查公理

| 公理 | 含义 | 对审查的约束 |
| :--- | :--- | :--- |
| **A1 静默 ≠ 忽略** | 用户界面不打扰，但系统内部必须感知每一次失败 | `catch {}` 吞错、`void promise` 不追踪失败，默认按缺陷候选处理 |
| **A2 学习数据是第一资产** | 一道题的作答、一个生词的复习阶段，背后是用户真实付出的时间 | 涉及数据丢失、错乱、复活的问题，严重度下限是 P1 |
| **A3 注意力是稀缺资源** | 考场仿真场景下，打断一次的代价远不只是那一秒 | 主路径上的任何非用户发起的视觉跳变、弹窗、焦点抢夺，都按心流缺陷处理 |

### 1.2 三重透镜

同一段代码要用三种视角各看一遍，单一视角看不出跨层缺陷：

- **用户心流透镜**：考生此刻在看哪里、想什么？这次交互会不会把视线从题眼拉走？
- **数据真相透镜**：这个状态的唯一事实源在哪里？它在内存、`localStorage`、IndexedDB、云端各有几份副本？谁会覆盖谁？
- **工程结构透镜**：如果要改这一处，需要读懂多少行代码？影响半径有多大？

### 1.3 现状快照（用于确定审查重心）

| 指标 | 观测值 | 含义 |
| :--- | :--- | :--- |
| 最大 SFC | `ListeningWorkspace.vue` 1730 行 / 100KB，188 个顶层声明，178 处 `store.` 引用 | 职责高度聚合，与 Store 深度耦合 |
| 最大 Store | `paperStore.ts` 1644 行 / 77KB（Options API） | 导航、会话、阅读、听力、错题、查词混居一处 |
| 其他大文件 | `SectionABankedCloze.vue` 1435 行、`QuestionPanel.vue` 1400 行、`SectionBLongReading.vue` 1030 行、`storage.ts` 854 行 | 第二梯队治理对象 |
| 构建产物 | `dist/index.html` 5.0MB（单文件内联），`dist/audio` 598MB，`dist/data` 18MB | 首包巨大，离线缓存策略至关重要 |
| 持久化介质 | IndexedDB（4 个 store）+ `localStorage`（会话锚点、AI 缓存、令牌）+ 云端快照 | 三介质并存，存在分裂风险 |
| 测试 | `tests/unit` 50 个、`tests/e2e` 42 个 `.cjs` 脚本，自研 runner，无 lint | 有覆盖，但以「功能交付验收」为主，缺少「不变量」测试 |
| 文档与实现漂移 | 任务书称使用 Tailwind，但 `package.json` 中并无 tailwindcss | 设计系统的事实源需要重新确认 |

---

## 2. 审查维度矩阵

### 2.1 总览与权重

| 编号 | 维度 | 回答的问题 | 权重 | 一票否决 |
| :--- | :--- | :--- | :---: | :---: |
| **D1** | 学习数据真相与离线韧性 | 数据会不会丢、错、复活、串号？ | **18** | ✅ |
| **D2** | 题库内容与语料保真 | 答案、原文、时间轴、译文、AI 解析是否正确？ | **10** | ✅ |
| **D3** | 认知心流与考场仿真动线 | 视线与注意力是否被正确引导和保护？ | **14** | |
| **D4** | 静默契约与产品语义一致性 | 有没有打断、裸露算法、硬编码考试级别？ | **8** | |
| **D5** | 交互边界与视口/手势死角 | 极端尺寸、键盘、手势下会不会失控？ | **10** | |
| **D6** | 架构边界与复杂度治理 | 改一处要读多少、会波及多少？ | **10** | |
| **D7** | 资源生命周期与运行时开销 | 长时间备考后会不会卡、漏、耗电？ | **9** | |
| **D8** | 设计系统保真与排版工程（含无障碍） | 是否还原 Editorial 质感？令牌是否统一？ | **8** | |
| **D9** | 安全、隐私与密钥治理 | 密钥、令牌、富文本、隐私是否受控？ | **9** | ✅ |
| **D10** | 可验证性与交付工程 | 能否持续证明以上各项没有退化？ | **4** | |

**权重依据**：D1/D2 关乎「备考结果是否可信」，属于产品存在的根基；D3 是产品差异化的核心价值；D9 的权重虽然不高，但存在外部攻击面，因此设为一票否决；D10 本身不产生用户价值，但它是其余九个维度可持续的前提，所以用 Phase 1 的硬门槛来保证执行（§5），而不是靠调高权重。

### 2.2 维度依赖关系

```
D10 可验证性 ──支撑──▶ D6 架构治理 ──支撑──▶ D7 运行时 / D8 设计系统
     │                      │
     └──支撑──▶ D1 数据真相 ◀──约束── D4 静默契约（静默要求「不可见的失败」必须被测出）
                    │
D2 内容保真 ──┬──▶ D3 认知心流 ◀── D5 交互边界
              └── 错误答案对心流的伤害大于任何 UI 缺陷
```

---

## 3. 维度详解：检查项、判据与调研信号

> 每个维度的结构：**审查目标 → 重点对象 → 检查清单（编号可直接用于缺陷单）→ 反模式 / 黄金标准 → 调研信号（E1 待证）**。

### D1 学习数据真相与离线韧性（权重 18，一票否决）

**审查目标**：在「完全静默」的前提下，证明每一条学习记录都满足**不丢失、不错写、不复活、不串号、不分裂**。

**重点对象**：`services/storage.ts`、`services/sync.ts`、`services/studyMerge.ts`、`services/storageTracking.ts`、`stores/paperStore.ts`（`saveSessionState`/`initSession`）、`stores/shanbayStore.ts`、`main.ts`（用户切换时的重挂载）、`App.vue`（`pagehide`/`visibilitychange` 检查点）、`backend/cet6_auth_sync.py`。

**检查清单**

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D1-01 | **唯一事实源映射** | 为每类状态（作答、错题、生词、复习阶段、扇贝进度、打卡、会话锚点）画出「内存 / localStorage / IDB / 云端」四列矩阵，标出权威副本。凡是出现两个权威副本的，即为缺陷候选 |
| D1-02 | **删除语义** | 删除、清空、重置操作经过一轮云同步往返后是否仍然生效？需要墓碑（tombstone）或版本向量 |
| D1-03 | **读-改-写原子性** | 所有 RMW 是否在同一个 `readwrite` 事务内完成？事务内部是否夹带了 `await` 非 IDB 操作，导致事务自动提交？ |
| D1-04 | **整表覆盖写** | 是否存在用「本标签页内存中的整份 Map」覆盖持久层的写法？这类写法在多标签或多设备下会互相覆盖 |
| D1-05 | **多标签并发** | 同一用户开两个标签页：一个作答，另一个是否会感知变化，或者用旧的内存状态覆盖新数据？事件是否只在 `window` 内部派发？ |
| D1-06 | **Schema 升级** | 打开数据库时是否处理了 `blocked`/`blocking`/`terminated`？旧标签页是否会让新版本的升级永久挂起？ |
| D1-07 | **存储驱逐** | 是否调用了 `navigator.storage.persist()`？Safari 对 7 天未交互站点的存储回收、隐私模式、配额超限（`QuotaExceededError`）是否都有降级路径？ |
| D1-08 | **合并的时钟语义** | LWW（后写胜出）依赖客户端时钟。设备时钟偏差、回拨、跨时区、跨零点（`localStudyDate`）时，打卡与时长是否正确？ |
| D1-09 | **身份隔离** | 游客 → 登录 → 切换账号 → 登出的全链路中，是否有任何写入落进错误的数据库？`identityStorageKey` 覆盖 localStorage 的全部键了吗？迟到的异步回调能否被 `storageGeneration` 拦截？ |
| D1-10 | **崩溃一致性** | 在 `pagehide` 之前被杀进程（iOS 后台回收）时，localStorage 锚点与 IDB 作答是否可能指向不同的进度？冷启动时如何对账？ |
| D1-11 | **同步可扩展性** | 每次同步都是全量拉取 + 全量推送吗？词书和作答增长到 1 万条以上时，耗时、流量与服务端冲突窗口会怎样？ |
| D1-12 | **失败可观测性** | 静默写入失败时，是否至少记录到可导出的诊断日志里？是否存在 `catch(e){}` 空吞？ |

**反模式**：硬删除 + 并集合并；整份 state 覆盖写；`try{localStorage.setItem(...)}catch(e){}`；事务里 `await fetch`；事件只在 `window.dispatchEvent` 内传播，却假定多标签一致。

**黄金标准**：每条记录带 `updated_at` + `deleted`（墓碑）+ 来源设备 ID；所有写入走单一的 Repository 层，并且是「事务内 RMW + 字段级合并」；跨标签用 `BroadcastChannel` 广播失效通知；启动时调用 `navigator.storage.persist()`；为 IDB 打开注册 `blocking` 回调，主动 `close()` 并静默重载；会话锚点与作答记录写入同一个事务。

**调研信号（E1）**

- **S1-a 删除复活（候选 P0）**：`storage.ts` 中 `removeWordFromNotebook`（约 787 行）、`clearAllVocabulary`（约 781 行）、`clearAttempt`（约 354 行）都是硬删除；而 `studyMerge.ts` 中 `mergeStudyData` 对远端存在、本地缺失的记录直接 `records.set`。推断结果：已登录用户删除生词或清空记录后，下一轮同步会把数据拉回来。`VocabularyView.vue` 清空确认文案中的「此操作无法撤销」，与实际行为恰好相反。`saveSectionABAnswers` 以整份 `answers` 覆盖写入，而合并时 `answers` 按键取并集，所以「重置选词填空」也可能被复活。
- **S1-b 无持久化申请、无版本变更处理**：全仓库检索不到 `navigator.storage`、`blocking`、`blocked` 或 `QuotaExceeded`。
- **S1-c 会话锚点高频写同步存储**：`App.vue` 约 150 行在音频播放期间约每秒调用一次 `store.saveSessionState()`，后者对含 `browsingSnapshots` 的整份对象做 `JSON.stringify` 后同步写入 `localStorage`，并在 `paperStore.ts` 中 `catch (e) {}` 空吞异常。这同时触及 D1-10、D1-12 和 D7。
- **S1-d 多标签**：业务事件（`ATTEMPTS_CHANGED_EVENT` 等）只在本窗口派发，跨标签同步仅 `theme.ts` 监听了 `storage` 事件。
- **S1-e 全量快照同步**：`sync.ts` 的 `readSnapshot` 每次读取全部 vocabulary、attempts、settings，推送也是全量。
- **正面样本**：`addStudyDuration` 采用事务内增量累加，并在注释中写明了防多标签覆盖的意图；`switchStorageUser` 用串行队列 + generation 拦截迟到写入；`main.ts` 在切换用户时销毁整棵 Pinia 树。这些是本维度应推广的范式。

---

### D2 题库内容与语料保真（权重 10，一票否决）

**审查目标**：备考工具最致命的错误是**教错**。错误的标准答案、错位的原文时间轴、错误的译文或 AI 解析，都会直接污染学习结果，而且用户几乎无法察觉。

**重点对象**：`assets/all_papers_bundle.json`、`all_sections_ab_bundle.json`、`all_listening_bundle.json`、`library_manifest.json`、`cet6_dict_compact.json`、`services/questionMetadata.ts`、`services/ai*.ts`、`services/confusingWordsValidation.ts`、`scripts/verify_*`。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D2-01 | 答案键完整性 | 每套试卷每道题都恰好有一个合法的 `correctOptionId`；选词填空 15 词选 10、长篇阅读段落匹配可重复，这些约束都要成立 |
| D2-02 | 题号与 ID 稳定性 | `wrongQuestionId`、`secA_${k}` 这类 ID 在语料更新后是否保持稳定？语料更新会不会让历史作答错配到别的题？ |
| D2-03 | 听力时间轴 | `start_ms`/`end_ms` 单调、无重叠、覆盖音频时长；单句循环边界与真实语音对齐（抽样人工听审） |
| D2-04 | 段落与原文还原 | Section C 段落切分、Section B 段落字母标签与真题一致（参考 `restore_section_c_paragraphs.py`） |
| D2-05 | AI 输出边界 | AI 解析、听音教练是否有「仅基于文本」的免责框定？结构化输出是否校验 schema？缓存键是否同时绑定原文哈希（`aiListeningCoach` 已做，其他 AI 服务是否一致）？ |
| D2-06 | 词典与释义 | 词形还原（`wordLemma`）误判率；释义兜底文件的覆盖率；易混词校验是否会放过拼写变体 |
| D2-07 | 历史兼容映射 | 例如 `paperStore`/`storage` 中 `cet6_2023_12_set1 → cet6_2023-12_01` 这类硬编码迁移，是否集中管理并有测试覆盖？ |

**反模式**：语料修订后不跑全量校验；AI 返回内容不经 schema 校验直接渲染；以题目数组下标作为持久化 ID。
**黄金标准**：语料带版本号和内容哈希；CI 中加入 `verify:corpus`，校验答案键、时间轴单调性和 ID 稳定性；对 AI 内容统一做「schema 校验 → 安全渲染 → 失败不缓存」。

---

### D3 认知心流与考场仿真动线（权重 14）

**审查目标**：用教育认知心理学的标准，审视「读题 → 定位题眼 → 回原文 → 判断 → 作答 → 复盘」这条视线与思维路径，确认产品在**降低外在认知负荷**，而不是增加它。

**理论锚点**：
- **认知负荷理论**：内在负荷（题目本身的难度）不应被外在负荷（界面噪音）放大；
- **分散注意效应**（Split-attention）：题干与原文分隔越远，工作记忆的消耗越大；60:40 分屏正是为了降低这种消耗；
- **测试效应 / 必要难度**：复盘环节应当「先回忆、再揭示」，不能提前给出答案；
- **考场迁移性**：练习环境与真实考场的差异（例如真实听力试卷不印题干）应当被有意识地设计，而不是偶然出现。

**重点对象**：`ReadingPane.vue`、`QuestionPanel.vue`、`SectionBLongReading.vue`、`SectionABankedCloze.vue`、`ListeningWorkspace.vue`、`ContextRibbon.vue`、`SentenceFocusDock.vue`、`composables/useQuestionSwipe.ts`、`services/reviewContext.ts`。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D3-01 | 题眼定位往返成本 | 从题目跳到原文线索、再回到题目，需要几次操作、几次视线大跳？回跳后能否恢复原来的滚动位置与焦点？ |
| D3-02 | 分屏视线流 | 60:40 下题干与原文是否始终同时可见？在窄屏回退为单栏时，有没有「原文锚点胶囊」这类补偿机制？ |
| D3-03 | 非自发运动 | 任何不是由用户发起的滚动、高亮、布局位移（CLS）都要逐一列出；自动跟随滚动（听力原文）在用户手动浏览时是否让位？ |
| D3-04 | 揭示时机 | 答案、解析、译文是否只在用户提交之后、或主动请求时才出现？有没有越过「测试效应」提前泄题的路径（例如译文预加载后被可见渲染）？ |
| D3-05 | 考场模式保真 | 练习模式与模考模式在计时、可回看、是否显示题干等方面的差异是否清晰？听力「不印题干」的考场特性是否可以选择开启？ |
| D3-06 | 状态恢复心智 | 冷启动或切换模块后回到原题，用户是否「感觉没有离开过」？包括题号、滚动位置、播放位置、展开状态 |
| D3-07 | 复盘动线 | 错题本 → 重测 → 弱项分析的闭环里，用户每一步是否清楚「为什么看这道题」？ |
| D3-08 | 手势歧义 | 左右滑动切题与横向选词、拖动进度条是否会冲突？有冷却与意图判定吗（见 `useQuestionSwipe`）？ |

**反模式**：作答后自动跳到下一题，打断用户的回看；听力自动跟随时抢回用户的手动滚动；解析面板展开时挤压原文造成布局位移。
**黄金标准**：任何自动行为都有「用户介入即让位，空闲后温和恢复」的策略；回跳时同时保存并恢复滚动位置与焦点；揭示类内容默认折叠。

**审查方法**：用「认知走查」（Cognitive Walkthrough）配合视线热区推演，每个题型选 3 个真实任务，逐步记录视线落点、操作次数和工作记忆中需要保持的条目数，再与纸质考场做对照。

---

### D4 静默契约与产品语义一致性（权重 8）

**审查目标**：核查产品的三条硬契约：**不打断**、**不裸露算法**、**通用模块不绑定考试级别**。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D4-01 | 阻断式对话框 | 全仓库检索 `alert(`、`confirm(`、`prompt(`。非破坏性操作一律禁用；破坏性操作改为站内确认，或「执行 + 可撤销」 |
| D4-02 | 状态噪音 | 同步状态灯、未读小红点、非必要的加载动画（例如 <300ms 的操作也显示 spinner） |
| D4-03 | 算法裸露 | 界面文案中是否出现「艾宾浩斯」「第 N 遍」「stage」「间隔天数」这类机制名词 |
| D4-04 | 考试级别硬编码 | **通用模块**（词书、易混辨析、生词本、复习）禁止写「六级」或 CET-6；**试卷绑定模块**的文案与 AI 提示词应从 `paper.meta` 推导级别，不应写死 |
| D4-05 | 失败的静默降级 | 网络或 AI 失败时：保留用户输入、提供轻量重试、不弹窗；但内部必须记录（与 A1 呼应） |
| D4-06 | 乐观更新回滚 | 乐观写入失败后，界面能否静默回滚到真实状态，而不是停留在「看似成功」？（参考 `task_profile_optimistic_silent_save.md`） |

**调研信号（E1）**
- `GlobalLookupModal.vue:23`：`alert(\`已将 "${word}" 收藏至生词本！\`)`，属于对**非破坏性**操作的阻断式提示，直接违反契约。
- 原生 `confirm()`：`ContextRibbon.vue:18-22`、`VocabularyView.vue:113`、`BookSelectorModal.vue:48`。原生对话框无法套用设计系统样式，在 iOS PWA 中体验突兀。
- 「六级」硬编码：AI 翻译上下文字符串出现在 `ListeningWorkspace.vue:210,304`、`QuestionPanel.vue:106`、`ReadingPane.vue:37`、`SectionBLongReading.vue:134,188`、`SectionABankedCloze.vue:335`；界面文案出现在 `ListeningWorkspace.vue:1231` 的考场说明。这些属于试卷绑定模块，目前合规，但引入四级试卷后会立即出错，应当改为从 `meta` 推导。通用模块（Vocabulary* 系列）的检索结果目前是干净的，可以作为正面样本。

---

### D5 交互边界与视口/手势死角（权重 10）

**审查目标**：找出那些「在开发机上永远看不到」的交互失控场景。

**重点对象**：`InteractiveText.vue`、`CustomSelectionPopover.vue`、`services/customSelection.ts`、`services/longPress.ts`、`ListeningWorkspace.vue`（拖拽、Scrubber、抽屉）、`ListeningCoachSheet.vue`、`QuestionPanel.vue`（AI 追问输入框）、`composables/useStudySheet.ts`。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D5-01 | Popover 碰撞 | 查词浮层在视口四角、分屏中缝、滚动容器边缘、横屏、缩放 200% 下是否翻转或收缩？是否会被 `overflow:hidden` 裁切？ |
| D5-02 | 软键盘遮挡 | AI 追问输入框、登录表单在 iOS/Android 软键盘弹出后是否仍可见？是否使用了 `visualViewport` 或 `interactive-widget`？ |
| D5-03 | 视口单位 | `100vh` 与 `dvh`/`svh` 混用；底部 Sheet 用 `vh` 计算高度时，在地址栏伸缩时会不会抖动？ |
| D5-04 | 指针事件完备性 | 拖拽是否处理了 `pointercancel`/`lostpointercapture`/多指/中途切后台？（`handleLostPointerCapture` 是正面样本） |
| D5-05 | 嵌套滚动 | 分屏双滚动容器 + Sheet 内滚动 + body 滚动锁的链式滚动穿透；iOS 橡皮筋回弹 |
| D5-06 | 选区残留 | 长按选区、手柄 DOM、原生 Selection 在组件卸载或切题后是否彻底清理（ISSUE-004 同类问题） |
| D5-07 | 键盘与焦点 | 全局 `keydown`（捕获阶段）快捷键是否会吞掉输入框里的按键？模态框焦点陷阱与焦点恢复 |
| D5-08 | 安全区 | `env(safe-area-inset-*)` 在 ActionDock、底部 Sheet、听力播放坞上是否一致应用？ |

**调研信号（E1）**：全仓库检索不到 `visualViewport`；`vh` 单位有 20 余处，其中 3 处 `100vh`；`ListeningWorkspace.vue:748` 以捕获阶段注册了 `keydown`，需要核查对 AI 输入框的影响。

**审查方法**：建立「设备 × 场景」矩阵。设备覆盖 iPhone SE（375）、iPhone 15 Pro（393）、iPad 分屏、1280 桌面、2560 宽屏；场景覆盖横竖屏切换、键盘弹出、系统字体放大、减少动效。每个格子由 Playwright 截图，再加真机抽检。

---

### D6 架构边界与复杂度治理（权重 10）

**审查目标**：把「百 KB 级工作区」从**单体巨石**治理为**职责清晰、通信显式**的模块。目标不是为了拆而拆，而是**降低每次需求的认知半径**。

| ID | 检查项 | 判断准则 / 阈值建议 |
| :--- | :--- | :--- |
| D6-01 | SFC 体量 | `<script>` 超过 400 行或顶层声明超过 60 个即触发审查；超过 800 行必须给出拆分方案 |
| D6-02 | Store 内聚 | 单个 Store 的 action 应围绕同一个聚合根。`paperStore` 至少应按导航 / 会话、阅读工作区、听力播放、错题复盘、查词拆分 |
| D6-03 | 隐式命令总线 | 用「写 Store 字段 + 远端 `watch`」代替函数调用的写法（例如 `store.audioSeekTargetMs` 配合 `flush:'sync'`）要盘点；这种写法难以追踪、也难以测试 |
| D6-04 | 组件到持久层的穿透 | 组件直接调用 `storage.ts` 或 `localStorage` 的地方；理想分层是 组件 → composable/store → repository → IDB |
| D6-05 | 全局事件 | `window.dispatchEvent(new Event('cet6:*'))` 的生产者与消费者清单，确认无环、无遗漏注销 |
| D6-06 | 大静态依赖扇出 | 多个 service 各自静态 import 同一个 MB 级 JSON（`questionMetadata`、`dashboardPlanner`、`vocabularyContext`、`sectionAContext`），形成隐式全局依赖 |
| D6-07 | 类型边界 | `as any`、`raw.default as any`、`value: any`（settings store）的数量；IDB 中 settings 无类型约束 |
| D6-08 | 代码风格可读性 | 单行压缩写法（一行包含多条语句或整段 CSS）会降低 diff 与 review 的可读性，需要统一格式化策略 |

**拆分范式建议（以 `ListeningWorkspace.vue` 为例）**：
- `useListeningPlayback`：audio 元素、播放/暂停/seek、循环模式、rAF 边界监测、媒体焦点；
- `useTranscriptFollow`：原文自动跟随、用户手势让位、ResizeObserver 布局；
- `useListeningTranslation`：批量翻译、缓存与并发；
- 展示组件：`TranscriptDrawer`、`AudioDock`、`UnitQuestionsBar`、`ListeningExplanation`；
- 通信：父组件持有 composable 实例，通过 props/emit 显式传递；与 Store 只交换**领域状态**，不交换**命令**。

**调研信号（E1）**：见 §1.3 的量化指标；`paperStore.ts:1160` 对 `public/data` 中的 JSON 做动态 import，与其余数据的加载方式不一致。

---

### D7 资源生命周期与运行时开销（权重 9）

**审查目标**：保证 2 小时连续备考之后仍然流畅；保证切换模块 50 次之后内存不爬升。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D7-01 | 注册/注销配对 | 每个 `addEventListener`、`setInterval`、`setTimeout`、`requestAnimationFrame`、`ResizeObserver`、`IntersectionObserver` 都要有对称的释放（全仓库约 68 处 `setTimeout`/`setInterval`，`clear*` 约 59 处，需要逐一配对） |
| D7-02 | 媒体资源 | `AudioContext` 单例与 suspend/resume；`<audio>` 卸载时 `removeAttribute('src')` + `load()`（已有正面样本）；`new Audio()`（`speech.ts`、`shanbayAudio.ts`）实例是否复用、是否在失败时释放 |
| D7-03 | 高频回调 | `timeupdate`、`scroll`、`pointermove`、ResizeObserver 回调内是否触发同步布局读取（`getBoundingClientRect`）与 Store 写入的组合，导致强制同步布局？是否节流或用 rAF 合帧？ |
| D7-04 | 响应式开销 | 对 MB 级 JSON 是否使用了 `markRaw`/`shallowRef`？`deep` watch 与大数组 computed 的重算频率 |
| D7-05 | 首启成本 | 5MB 单文件 HTML 的解析与编译时间；静态 import 的 3.5MB+ JSON 都在主线程同步解析；低端 Android 上的 TTI |
| D7-06 | 长会话内存 | 用 Chrome DevTools 堆快照对比：进出听力工作区 20 次后，Detached DOM 与 listener 的数量 |
| D7-07 | 存储写放大 | 每秒级的 `localStorage` 同步写、每次同步全表读，在弱设备上的主线程占用 |
| D7-08 | Service Worker | 预缓存清单是否与产物文件名一致？缓存版本号与发布联动吗？598MB 音频的缓存策略（按需 / Range 请求 / 配额）是什么？ |

**调研信号（E1）**
- `public/sw.js` 的 `PRECACHE_ASSETS` 写的是 `./cet6-app.html` 和 `./manifest.json`，但构建产物是 `index.html` 和 `cet6-manifest.json`。这需要结合实际部署路径（`/files/`）确认预缓存是否部分失效。`CACHE_NAME` 固定为 `v1`，配合 SWR 策略，存在旧壳与新数据库 schema 版本错位的风险。
- `vite-plugin-singlefile` 使代码分割失效，因此所有题库、词典 JSON 都进入首包。
- 正面样本：`ListeningWorkspace.vue` 的 `onBeforeUnmount`/`onUnmounted` 释放了 rAF、ResizeObserver、keydown 与媒体后端，可以作为其他工作区的对照标准。

---

### D8 设计系统保真与排版工程（含无障碍）（权重 8）

**审查目标**：确保「Notion 暖灰 + Editorial 印刷」不只是若干组件各自追求的效果，而是**令牌驱动、全局一致、可证伪**的系统。

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D8-01 | 阅读行高 | 英文正文（阅读原文、听力原文、例句）统一使用 1.72~1.75，并由令牌提供（如 `--leading-reading`），不在组件里直接写数值 |
| D8-02 | 字体层级 | 全局字号阶梯 ≤ 7 级；衬线只用于英文正文与标题；中文使用无衬线；同一层级在不同模块中保持一致 |
| D8-03 | 色彩令牌 | 组件内裸写的 hex 色值数量（目前 `.vue` 中约 77 处）；暗色模式下每个令牌都有对应值 |
| D8-04 | 层级（z-index）刻度 | 目前取值包括 30/35/40/45/50/60/70/100/999/2500/3000/3100/3200/9999/10000，没有统一刻度。应当定义 `--z-dock / --z-sheet / --z-popover / --z-modal / --z-toast` |
| D8-05 | 断点刻度 | 目前有 350/420/600/640/767/899/900 等零散断点，应收敛为 3~4 个命名断点 |
| D8-06 | 视距与测度 | 英文正文行宽控制在 60~75 字符（`max-width: ~68ch`）；60:40 分屏下左栏行宽是否失控 |
| D8-07 | 对比度 | 暖灰次级文字在亮色和暗色下都满足 WCAG AA（4.5:1）；`prefers-contrast: more` 下有增强 |
| D8-08 | 动效纪律 | 所有过渡都遵循 `prefers-reduced-motion`（已有 20 余处，需核查覆盖是否完整）；动效时长与缓动曲线令牌化 |
| D8-09 | 无障碍 | 触控目标 ≥ 44px；题目选项可用键盘作答；音频控件有 aria-label；读屏顺序与视觉顺序一致 |

**调研信号（E1）**：行高的实际分布是 1.5（50 余处）、1.6（30 余处），以及 1.4、1.45、1.55、1.65、1.7、1.8 等，只有 `ReadingPane.vue:298`、`SectionBLongReading.vue:756`、study 系列组件采用 1.72/1.75；`style.css` 中没有行高令牌（`study.css` 有 `--study-english-leading:1.72`，可提升为全局令牌）。

**审查方法**：先导出全部 CSS 声明的值分布（行高、字号、色值、z-index、断点），形成「设计令牌偏离报告」；再对 6 个核心页面与 Editorial 参考稿逐一比对。

---

### D9 安全、隐私与密钥治理（权重 9，一票否决）

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D9-01 | 客户端密钥 | 前端源码与构建产物中不得出现任何长期有效的上游凭据；必须经过后端代理，并按用户鉴权、限流 |
| D9-02 | 富文本渲染 | 所有 `v-html` 的输入源都经过转义渲染器；不允许 URL 和属性透传 |
| D9-03 | 令牌存储 | Bearer 令牌放在 `localStorage` 时会被 XSS 读取。需要评估改用 HttpOnly Cookie 的可行性，或至少缩短有效期并支持吊销 |
| D9-04 | 隐私数据 | 头像、邮箱、学习记录在本地和云端的存储范围；登出时是否清理 profile 缓存与本地头像数据 |
| D9-05 | 后端鉴权 | `backend/cet6_auth_sync.py` 的验证码频控、密码哈希算法、同步接口对用户 ID 的越权校验、请求体大小限制 |
| D9-06 | 导出注入 | 导出 Anki TSV 时已做转义（`VocabularyView.vue:116`，正面样本）；JSON 导出与导入路径是否校验 schema |
| D9-07 | 供应链 | 依赖数量少（4 个运行时依赖），风险较低；仍需检查 lockfile 完整性，以及 `scripts/test_unit.cjs` 从 `/tmp/...` 回退加载 Playwright 的做法（可被同机其他进程植入代码） |

**调研信号（E1）**
- **S9-a（候选 P0）**：`src/services/cpa.ts:3` 定义了 `CPA_API_KEY = '<REDACTED>'`，并作为 `Authorization` 请求头随所有 AI 请求发出，同时会被内联进公开的 `dist/index.html`。任何访问者都可以提取该密钥，直接调用上游模型网关。即便它是本地网关密钥，也应当视为已泄露、需要轮换。
- **正面样本**：`utils/renderMarkdown.ts` 对全部片段先转义，再生成白名单标签，且不支持链接和属性；`v-html` 仅出现在 2 处，均经过该渲染器。这是本维度的基线标准。

---

### D10 可验证性与交付工程（权重 4）

| ID | 检查项 | 判断准则 |
| :--- | :--- | :--- |
| D10-01 | 不变量测试 | 除功能验收脚本外，是否有针对 D1 的**性质测试**（例如任意顺序的增删改 + 同步往返后，状态收敛且删除不复活） |
| D10-02 | 静态检查 | 引入 ESLint（`vue/no-v-html` 白名单、`no-empty` catch、listener 配对规则）与格式化 |
| D10-03 | 测试环境确定性 | Playwright 依赖固定在 `devDependencies`，不依赖 `/tmp` 下的路径 |
| D10-04 | 发布可回滚 | `sync_release.sh` 的发布流程能回滚吗？SW 缓存版本与 git tag 联动吗？ |
| D10-05 | 文档事实源 | `docs/` 下 60 余份任务书与实现是否同步（例如 Tailwind 的描述）；`ISSUES_LOG.md` 中 `QUEUED` 条目的真实状态 |

---

## 4. 缺陷分级策略与权重模型

### 4.1 严重度定义

| 级别 | 定义 | 典型判据 | 处置时限 |
| :--- | :--- | :--- | :--- |
| **P0 致命** | 破坏备考结果的可信度，或造成不可逆损失 | 学习数据丢失、串号、删除复活；标准答案错误；密钥或凭据泄露；主路径白屏或无法作答 | 立即止血，阻断发布 |
| **P1 严重** | 严重损害专注，或造成重大性能问题，但数据可恢复 | 主路径被弹窗打断；自动滚动抢夺视线；作答状态需要刷新才能恢复；低端机首启 > 5s；连续使用 1 小时后明显卡顿；软键盘遮挡主输入框 | 当前迭代内修复 |
| **P2 一般** | 视觉违和，或非主路径瑕疵 | 令牌偏离；边缘断点错位；次级模块文案硬编码；非主路径 listener 未释放但影响有限 | 排入治理批次 |
| **P3 建议** | 轻微优化或代码卫生 | 命名、注释、格式化；可抽取复用 | 随手修 / 技术债池 |

**升降级规则**：
- **A2 下限规则**：凡涉及持久化学习数据的缺陷，不低于 P1；
- **静默放大规则**：如果缺陷发生时用户**无法察觉**（例如静默写入失败），严重度上调一级，因为它没有被人工纠正的机会；
- **考场关键窗口规则**：听力播放中、计时作答中发生的缺陷，上调一级；
- **可绕过降级**：存在显而易见的用户自救路径（例如刷新即恢复，且不丢数据）时，可以下调一级，但不能降到 P2 以下。

### 4.2 风险评分模型

每条缺陷计算：

```
风险分 R = S × E × V × C
  S 严重度基分：P0=10, P1=6, P2=3, P3=1
  E 暴露面：    主路径高频=1.0, 主路径低频=0.7, 次路径=0.4, 边缘=0.2
  V 可见性：    用户无感（静默）=1.3, 用户可见=1.0
  C 置信度：    E3 真机复现=1.0, E2 脚本复现=0.9, E1 代码推断=0.6
```

R 用于同一级别内部的排序；跨级别的处置顺序仍以 P 级为准。

### 4.3 维度健康度与综合评分

每个维度按 0~5 分评级：

| 分值 | 状态 | 判据 |
| :---: | :--- | :--- |
| 5 | 卓越 | 无 P0/P1；有自动化护栏防止退化；可以作为其他模块的范式 |
| 4 | 健康 | 无 P0/P1；P2 ≤ 3 个 |
| 3 | 可用 | 无 P0；P1 ≤ 2 个 |
| 2 | 脆弱 | 无 P0；P1 > 2 个，或缺少关键护栏 |
| 1 | 危险 | 存在 1 个 P0 |
| 0 | 失控 | 存在多个 P0，或存在系统性问题（例如删除语义整体缺失） |

**综合健康指数** `H = Σ(维度得分 / 5 × 权重)`，满分 100。
**一票否决**：D1、D2、D9 中任一维度得分 ≤ 1 时，无论 H 是多少，整体结论都是「不可发布」。

### 4.4 证据等级与缺陷单模板

| 等级 | 含义 |
| :--- | :--- |
| E1 | 代码阅读推断（本提案中的所有「调研信号」都属于此级） |
| E2 | 自动化脚本或单测复现 |
| E3 | 真机或真实浏览器复现，附录屏 |

```markdown
### [P?] AUD-<维度>-<序号>：<一句话标题>
- 维度/检查项：D1-02
- 证据等级：E2（附脚本路径）
- 位置：src/services/studyMerge.ts:L?
- 复现：前置状态 → 操作 → 实际结果 / 期望结果
- 影响：用户 / 数据 / 心流 三方面
- 风险分：S×E×V×C = ?
- 修复方向：（只写方向，不写实现）
- 回归护栏：将新增的测试或 lint 规则
```

---

## 5. 落地行动路线

**排序原则**：**先止血、再立护栏、后重构、最后打磨**。重构必须建立在已有的回归护栏上，不能先拆组件、后补测试。

### Phase 0 · 止血验证（约 2~3 天）

目标：把 E1 级的 P0 候选升级为 E2/E3 并确认或排除；对已确认的问题做最小修复。

1. **D9 密钥**：确认 `CPA_API_KEY` 的暴露范围，轮换密钥，并把 AI 请求改为经由 `backend` 代理、按用户令牌鉴权（这是与业务代码无关的独立工作项）。
2. **D1 删除复活**：编写同步往返脚本（本地删除 → `importAndMergeStudyData(remote)` → 断言），确认后引入墓碑方案的设计评审。
3. **D1 存储驱逐**：评估 `navigator.storage.persist()` 与 IDB `blocking` 处理（改动小、收益大）。
4. **D4 阻断弹窗**：移除 `GlobalLookupModal` 中的 `alert()`。

### Phase 1 · 护栏建设（约 1 周）

是后续所有重构的前置门槛。

1. **数据一致性回归台架**：基于 `fake-indexeddb` 或 Playwright 多上下文，覆盖多标签并发、用户切换、崩溃中断、同步往返、时钟偏移五类场景，并用性质测试生成随机操作序列。
2. **语料校验** `verify:corpus`：答案键、时间轴单调性、ID 稳定性（D2-01~03）。
3. **静态规则**：ESLint 配置 `no-empty`（catch）、`no-alert`、受控 `v-html` 白名单，并补充自定义规则检查 listener/timer 配对。
4. **设计令牌偏离报告脚本**：统计行高、色值、z-index、断点的分布（D8），作为基线。
5. 修正测试运行环境对 `/tmp` 的依赖（D10-03）。

### Phase 2 · 数据层收敛（约 1~2 周）

1. 建立统一的 Repository 层，收口组件对 `storage.ts`/`localStorage` 的直接访问（D6-04）；
2. 统一记录元数据：`updated_at`、`deleted`、`device_id`；改造 `studyMerge` 支持墓碑与字段级合并；
3. 让会话锚点进入 IDB，与作答记录走同一个事务，消除双介质分裂（D1-10）；
4. 用 `BroadcastChannel` 做跨标签失效通知（D1-05）；
5. 同步改为增量模式（基于 `updated_at` 游标），替代全量快照（D1-11）。

### Phase 3 · 架构解耦（约 2~3 周，以 Phase 1 的台架护航）

1. 按 §D6 的范式，将 `ListeningWorkspace.vue` 拆成 3 个 composable + 4 个展示组件。采用绞杀者模式逐块迁移，每迁移一块就跑一次 e2e；
2. 将 `paperStore` 拆为 `navigationStore`、`readingSessionStore`、`listeningPlaybackStore`、`reviewStore`、`lookupStore`；
3. 把隐式命令总线（`audioSeekTargetMs` 这一类）改为显式 action 或事件；
4. 第二梯队 `SectionABankedCloze`、`QuestionPanel`、`SectionBLongReading` 复用同一套拆分范式。

### Phase 4 · 性能与离线（约 1~2 周）

1. 题库 JSON 从静态 import 改为按卷懒加载，首次加载后写入 IDB 或 Cache Storage。需要重新评估 `vite-plugin-singlefile` 的必要性，可以只对开屏保留内联；
2. 对大型只读数据使用 `markRaw`/`shallowRef`；高频回调用 rAF 合帧；
3. Service Worker 预缓存清单与构建产物自动对齐，缓存版本号与发布联动；音频采用按需缓存并设置配额上限。

### Phase 5 · 体验打磨（持续）

1. 设计令牌统一：行高、z-index、断点、色值（D8）；
2. 认知走查与真机设备矩阵（D3、D5）；
3. 原生 `confirm()` 改为站内的「执行 + 撤销」模式（D4）；
4. 试卷绑定模块的考试级别文案与提示词改为从 `meta` 推导（D4-04）。

### 里程碑验收

| 里程碑 | 验收标准 |
| :--- | :--- |
| M0（Phase 0 完成） | 所有 E1 级 P0 候选均已确认或排除；密钥已轮换 |
| M1（Phase 1 完成） | 一致性台架进入 `npm test`；lint 零新增告警；令牌偏离基线已存档 |
| M2（Phase 2 完成） | D1 得分 ≥ 4；删除、重置在同步往返后仍然有效 |
| M3（Phase 3 完成） | 不存在 `<script>` 超过 800 行的 SFC；Store 按聚合根拆分；e2e 全绿 |
| M4（Phase 4~5 完成） | 低端机首启 TTI 下降 50% 以上；综合健康指数 H ≥ 80，且一票否决维度均 ≥ 4 |

---

## 附录 A · 审查执行速查（可直接运行的检索配方）

```bash
# D4 阻断式对话框
grep -rnE "\b(alert|confirm|prompt)\(" src --include=*.vue --include=*.ts
# D1/A1 空吞异常
grep -rnE "catch\s*(\([^)]*\))?\s*\{\s*\}" src
# D1 硬删除点（与合并语义交叉核对）
grep -rnE "\.(delete|clear)\(" src/services src/stores
# D7 注册/注销配对
for k in addEventListener setInterval requestAnimationFrame ResizeObserver; do echo "$k: $(grep -rc "$k" src | awk -F: '{s+=$2} END{print s}')"; done
# D9 富文本与密钥
grep -rn "v-html" src; grep -rnE "sk-|api.?key|secret" src --include=*.ts -i
# D8 令牌偏离分布
grep -rhoE "line-height:\s*[0-9.]+" src | sort | uniq -c | sort -rn
grep -rhoE "z-index:\s*[0-9]+" src | sort | uniq -c | sort -rn
grep -rhoE "@media[^{]*" src | sort | uniq -c | sort -rn
# D4 考试级别硬编码
grep -rnE "六级|CET-?6" src --include=*.vue
```

## 附录 B · 调研信号汇总（E1，待正式审查确认）

| 编号 | 维度 | 信号 | 候选级别 |
| :--- | :--- | :--- | :---: |
| S1-a | D1 | 硬删除 + 并集合并，导致删除与重置在同步后可能复活 | P0 |
| S9-a | D9 | `cpa.ts:3` 客户端硬编码网关密钥 | P0 |
| S1-b | D1 | 未申请持久化存储；未处理 IDB `blocking`/`blocked`/配额 | P1 |
| S1-c | D1/D7 | 播放期间约 1Hz 同步写 `localStorage`，且空吞异常 | P1 |
| S1-d | D1 | 业务事件不跨标签传播；多标签可能出现陈旧覆盖 | P1 |
| S7-a | D7 | 单文件 5MB 首包，3.5MB+ JSON 被静态 import | P1 |
| S7-b | D7 | SW 预缓存文件名与产物不一致；缓存版本固定 | P1（待确认部署路径） |
| S4-a | D4 | `GlobalLookupModal.vue:23` 使用 `alert()` | P1 |
| S1-e | D1 | 全量快照同步，规模增长后存在性能与冲突风险 | P2 |
| S4-b | D4 | 原生 `confirm()` 共 5 处 | P2 |
| S4-c | D4 | 试卷绑定模块的「六级」写死在提示词与文案中 | P2 |
| S5-a | D5 | 未使用 `visualViewport`；`vh` 单位混用 | P2（待真机确认，可能升至 P1） |
| S6-a | D6 | `ListeningWorkspace` 1730 行、`paperStore` 1644 行；存在隐式命令总线 | P2（治理项） |
| S8-a | D8 | 行高、z-index、断点、色值缺少统一令牌 | P2 |
| S10-a | D10 | 测试 runner 回退依赖 `/tmp` 下的 Playwright | P3（同时登记为 D9 供应链项） |
