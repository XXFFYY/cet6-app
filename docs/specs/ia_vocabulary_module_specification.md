# CET-6 单词模块信息架构（IA）与 Claude 视觉体系规范

版本：1.0 · 日期：2026-10-11 · 状态：设计与工程交付规范，待 Sol 实现

**架构决策：以「词汇中心」统一入口，以「语境生词本 / 六级核心词书」双轨组织任务；一次仅渲染一个搜索框和一套词表。Apple HIG 保留交互骨架，所有视觉皮肤回归 Claude Warm Paper。**

本次只修改规范文档，不实施业务代码、不迁移用户数据、不声称已经通过浏览器或真机验收。

## 范围、依据与规范优先级

1. 本规范是词汇模块 **IA、配色、字体和组件分工的当前基线**。
2. [Apple HIG 沉浸背词规范](apple-hig-vocabulary-study-spec.md) 的两阶段学习、事务、音频、触控、焦点及模态规则继续适用；其第三章与本规范共享同一暖纸契约。不得继续采用旧版蓝灰/自动深色 Token。
3. [整体 IA v1.0](../ia_design_specification.md) 的任务入口、原位复盘、语境回源原则继续适用；其中“生词本”作为完整模块名称、尚无核心词书的历史描述，由本规范细化替代。
4. 项目 [cet6-frontend-design-spec](../../../.hermes-personal/skills/productivity/cet6-frontend-design-spec/SKILL.md) 的暖纸、陶土红、英文衬线与 1.72 阅读行距适用于本次设计。该技能曾允许蓝色焦点；**本任务明确要求词汇模块全暖色，因此焦点也改为深陶土红**。
5. HIG 中原生字体、系统外观和系统色相关建议是参考，不覆盖本任务的品牌皮肤要求。44 是本页最小热区；50/56、Sheet 尺寸和弹簧参数是项目规格，不能全部称为 Apple 官方统一数值。

已核对：[全站样式](../../src/style.css)、[study 样式](../../src/styles/study.css)、[词汇页](../../src/components/VocabularyView.vue)、[生词复习](../../src/components/VocabularyReviewModal.vue)、[词书入口](../../src/components/ShanbayBookCard.vue)、[词书学习](../../src/components/ShanbayStudyModal.vue)、[导航](../../src/components/StudyNavBar.vue)、[单词卡](../../src/components/WordFlashcard.vue)、[展开详情](../../src/components/WordBreakdownView.vue)、[操作栏](../../src/components/StudyActionBar.vue)，以及来源定位、存储与词书 Store。

---

## 第一部分：单词模块整体信息架构

### 1.1 名称、用户心智与职责

| 层级 | 名称 | 用户心智 | 规则 |
|---|---|---|---|
| 全局导航 Tab | **词汇** | 找到所有词汇学习任务 | 取代显示文案“生词”，内部 `vocabulary` 标识不变；不新增第六个 Tab |
| 页面 H1 | **词汇中心** | 决定复习薄弱词，还是系统学词书 | 全页只有一个主标题，不显示混合总词数 |
| 轨道 A | **语境生词本** | 我在题目里遇到、希望巩固的词 | 个人收藏、多语境、七阶段复习 |
| 轨道 B | **六级核心词书** | 按计划通刷核心词 | 1,854 词、单元批次、自评、例句跟读 |
| A 沉浸任务 | 生词复习 | 回忆个人词汇并更新复习时间 | `VocabularyReviewModal`；七阶段算法 |
| B 沉浸任务 | 核心词学习 | 回忆、核对义项、听原声并继续 | `ShanbayStudyModal`；词书自己的进度和队列 |

不把 1,854 与个人生词数量相加成“总学习词数”：两集合有交集、任务目的和掌握口径也不同。“已加入生词本”是成员关系，不是“词书已掌握”。

### 1.2 现状与必须修正的问题

| 当前代码 | 目标行为 |
|---|---|
| `VocabularyView` 的生词页中直接嵌入完整 `ShanbayBookCard` | Hub 提供轨道切换，只有当前轨道的主行动、检索与词表 |
| `ShanbayBookCard` 同时拥有统计、搜索、分页、列表和学习 Modal | 卡片只保留词书行动概览；浏览区独立；Modal 由 Hub 级宿主管理 |
| `study.css` 自己跟随系统 dark，使用冷白蓝黑 Token | 跟随全站唯一 Warm Paper 浅色皮肤，不因操作系统变暗而局部翻黑 |
| Hero 用 `--study-font-sans`，英文例句继承 sans | Hero、英文例句、统计大数字使用全站衬线栈 |
| `--study-good/hard/again` 当前是背景 RGBA | 拆成语义前景和 `*-fill`；必须同时修改消费组件 |
| 词书总览将导入初始分类混入用户进度 | 本机状态与数据集初始分类分开，首页主进度只使用本机记录 |
| 词书 Modal 挂载时读取一次 `bookContext` 形成 `addedWords` | 从响应式生词成员索引推导，并响应新增、删除、导入和清空 |
| `vocabularyReturnState` 只有一个搜索/筛选/scrollTop | 扩展为按轨道独立的浏览快照，并保留当前复习会话上下文 |

现有 `contextSource/contextSources` 与 `jumpToContextSource()` 已支持真题回源，应该复用。词书的 `bookContext` 只有词书与例句元数据，**不能假装拥有真题库定位**。

### 1.3 层级图与页面骨架

```text
词汇 Tab → 词汇中心
├── 页面标题：词汇中心
├── 双轨切换器：语境生词本 | 六级核心词书
├── 当前轨道面板〔只挂载其一〕
│   ├── A 语境生词本
│   │   ├── 当前到期复习行动卡
│   │   ├── 另一轨一行提示：核心词书 · 本机已学 N/1854 →
│   │   ├── 单一搜索框 + 阶段筛选
│   │   ├── 语境词条列表 / 空态
│   │   └── 本轨数据管理入口
│   └── B 六级核心词书
│       ├── 词书学习行动卡：开始/继续本组、批次、本机分布
│       ├── 另一轨一行提示：生词本 · N 词到期待复习 →
│       ├── 单一搜索框 + 词书状态筛选
│       └── 核心词条列表 + 分页 / 空态
└── Hub 级沉浸任务宿主〔同一时间最多一个〕
    ├── A 生词复习
    ├── B 核心词学习
    └── 来源查看子任务 → 原路返回面板或原复习会话
```

选择双轨切换器，而非两张大型行动卡常驻并列：移动端保留清晰单一主任务，避免两份进度争抢首屏。另一轨仅以一行可点击文本提示，不包含搜索、列表、第二个主按钮或完整阶段图。

### 1.4 切换器与浏览层几何

- 页面主宽继续约 600 CSS px 居中；左右 20，320 窄屏可 16；大屏也不同时展示两套列表。
- 页面标题与切换器间隔 16；切换器与行动卡间隔 20；行动卡与检索区间隔 24；搜索和筛选之间 12。
- 切换器两列等宽，外层 padding 4、gap 4、底色 `surface-2`、圆角 14；每个选项最小高 50、热区至少 44×44；选中底 `surface-card`、主墨文字、600 字重、陶土下划线/状态标识。
- 默认标签完整显示“语境生词本”“六级核心词书”；窄屏或放大允许两行并增高，不删成含义不明的 A/B。
- 使用 `role=tablist`、`role=tab`、`aria-selected`、`aria-controls`；按左右键移动焦点，Enter/Space 激活，Home/End 到两端。选择手动激活，避免资源未加载时仅移动焦点便发起重任务。
- `tabpanel` 只渲染当前轨道。可以共享同一个搜索组件，但其值与标签由轨道控制；**禁止用 `v-show` 隐藏另一套搜索/列表，禁止依赖 CSS 把两套 DOM 藏起来**。
- 外层采用 `vocabulary-hub study-theme`，显式使用 `background:var(--study-canvas)`；主题层与视图协调层保持分离。轨道 Tab 的可访问名称固定为两个完整轨道名，数量用独立描述关联，避免徽标改变自动化定位与读屏名称。
- 切换器不发起学习、不自动打开词书浏览弹窗，只改变当前面板。活动任务打开时底层 inert，不能从后方点到切换器。
- 双轨切换不追加浏览器历史项；进入学习或真题语境是子任务导航。每轨保留独立搜索、筛选和批次偏好；用户切轨时从目标轨道总览顶部开始，清除该轨道旧滚动锚点。

```text
A 面板                                 B 面板
词汇中心                               词汇中心
[语境生词本 ✓] [六级核心词书]           [语境生词本] [六级核心词书 ✓]
┌ 当前到期 12 词 ───────────┐           ┌ 本机已学 48 / 1854 ──────┐
│ 开始复习         每组 15 │           │ 继续本组 7/15   每组 15  │
└─────────────────────────┘           └─────────────────────────┘
核心词书 · 本机已学 48/1854 →           生词本 · 当前到期 12 词 →
[搜索生词或中文释义             ]       [搜索核心词或中文释义           ]
全部 待复习 学习中 已掌握               全部 未学 在学 已掌握
〔生词条目、释义、来源、下次时间〕       〔核心词、状态、已入生词本标记〕
                                      上一页    1/62    下一页
```

示例 12、48、7 为设计示意，不是用户实际学习数据。

### 1.5 轨道 A：语境生词本

**主行动卡**：标题“当前待复习”，数字以 `stage < 6 && next_review_at <= now` 的词条计数。不要将它混称为“今天结束前到期”。需要“今日”文案时明确写“今天已到期待复习”。

- 第一操作“开始复习 N 词”；N 为当前到期数量与批次大小的较小值。
- 批次保留 5/10/15/20/30；新批次建立时冻结队列，后台新增收藏不插入正在复习的队列。
- 到期为 0 时显示“当前没有到期词”，主区完成态；“提前复习”作为次级动作，明确会更新调度，不伪装仍有待办。
- 七阶段分布折叠在“学习进度”详情中，默认只显示新词/学习中/已掌握三个摘要，避免首屏出现七列细小数字。
- 七个显示阶段沿用“新词、1天、2天、4天、7天、15天、已掌握”；具体下次时间由调度服务计算，不把阶段标签理解为从加入日期算起的固定日历日。

**检索和列表**：单一 `type=search`，标签“搜索生词或中文释义”；筛选为“全部、待复习、学习中、已掌握”。具体阶段 0—6 可放到“阶段”次级选择中，两条件取交集，并提供清除条件。

- 阶段数量以全生词本为范围；搜索后显示“匹配 N 词”。计数作用域写明，不随过滤后结果偷偷变义。
- “待复习”是时间集合，可与新词/学习中重叠；阶段集合互斥。总数不能把所有标签数量相加。
- 词条信息顺序：英文词 → 中文释义 → 收藏语境 → 来源入口 → 复习时间与阶段。
- 每张卡保留一个主要来源；多来源收起为“其他语境（N）”，同一卡片内展开，避免多行标签占满页面。
- 有真实定位的来源标签是按钮；无定位时为普通来源文字及“暂无原文定位”，不能展示可点击但跳错卷的按钮。
- 删除、JSON 备份、Anki 导出放在本轨“管理生词本”。“清空”必须明确仅清空个人生词与其复习记录，不清词书进度。
- 当前读取到的页面提供导出/清空，未见可直接复用的导入 UI；本轮不把“导入已实现”写成事实。如新增导入，沿用相同成员通知和去重规则。

空态分别表达：无收藏、无匹配、当前无到期、读取失败。无收藏时主次入口为“从真题收藏”和“学习核心词书”；不要求先收藏才能进入 B。

### 1.6 轨道 B：六级核心词书

**行动卡**：词书名、1,854 词与 2,984 条真题例句摘要；“开始学习/继续本组”、批次 10/15/20/30、本机进度。4,839 是当前资产中带音频的例句记录量，包含通用例句，不写成全部为官方真题原声。

**统一本机进度口径：**

```text
本机已学 = 本机存在有效学习记录的不同 vocabularyId 数量
本机已掌握 = 有本机记录且 status=mastered
本机在学 = 有本机记录且 status=learning
本机未学 = 1854 - 本机已学
本机已学 = 本机在学 + 本机已掌握
```

按当前三状态模型计算，忽略不属于该词书的记录 ID。必要时先校验记录完整性，损坏记录不伪算为已学。

总进度条标为“本机已学”，Fill 为 `localLearned / total`；分段采用深橄榄的已掌握与陶土的在学，文字同时给出各自数量。它不使用当前组的 `completedIds`，也不与 A 的七阶段分布合成一个百分比。

- 资源自带 `category=simple/learning` 是导入初始分类，不能作为本机已掌握/在学。可在“词书说明”展示来源分类，数量从资产派生，不再硬编码 320/144/1390。
- 列表状态筛选、主进度、候选队列需要共用“本机状态”选择器。无本机记录的词在首次本机计划中算未学，避免界面显示未学而调度排除它。
- 这是明确的**候选词状态解释调整**，不是 UI 改色的副作用；Sol 必须独立验收。保留已有有效本机评分与复习时间，不清空进度，不改变 7天/1天/6小时调度规则。
- 已掌握但到期的词仍可被再次安排；“已掌握”是当前学习状态，不代表永久完成。
- 有未完成批次时默认继续；批次选择显示“用于下一组”，不会改变当前组分母。重新开始属于单独明确操作，不能由更改下拉值自动触发。

**检索和浏览**：一个搜索框“搜索核心词或中文释义”，一个“全部/未学/在学/已掌握”过滤组，一个分页词表。

- 词表常驻当前轨道，不再藏在行动卡的“词表浏览”开关后；行动卡不再拥有第二个输入框。
- 保留每页 30 项的分页；搜索或状态改变回第 1 页；从学习返回保留原页，若数据改变导致页越界则夹到最后有效页。
- 状态标签计数基于全词书本机状态，结果区域另显示匹配数量。
- 点击词条默认进入该词的单词学习，复用现有 suspendedSession；词表上的释义预览不写评分、不增加已学。
- 词行展示“已在生词本”文字或书签标识；没有收藏记录时不虚显“薄弱词”。
- 词书加载慢/失败只作用于 B；A 的本地词本和复习不等待词书网络请求。

### 1.7 双轨状态保持与入口意图

入口优先级：**有效回源返回上下文 > 用户明确的首页/深链轨道意图 > 上次选中轨道 > 初次默认语境生词本**。

默认 A 即使为空也保持可预测性；展示去 B 的空态入口，不在加载结果回来后自动切换轨道。

| 状态 | A | B | 保持策略 |
|---|---|---|---|
| 搜索 | `notebook.query` | `core.query` | 独立保存；切轨不会把阅读收藏词的搜索词带入词书 |
| 筛选 | 总状态 + 可选阶段 | 本机学习状态 | 独立保存 |
| 列表位置 | 词条 key + 相对偏移 + scrollTop | vocabularyId + 页码 + 相对偏移 | 返回先定位对象再用像素兜底 |
| 批次大小 | 5/10/15/20/30 | 10/15/20/30 | 继续使用不同偏好 key |
| 活动学习 | Notebook reviewSession | Core studySession | 数据分开，不做相互覆盖 |
| 查询加载/错误 | 本轨私有 | 本轨私有 | 旧异步结果按 requestId 丢弃，不能覆盖新轨道 |
| 冷启动 | 默认浏览层 | 默认浏览层 | 恢复最后轨道；不自动播放或弹出学习 |

目标接口（新增设计，不是当前 API）：

```ts
type VocabularyTrack = 'notebook' | 'core'
type VocabularyEntryIntent = {
  track: VocabularyTrack
  action?: 'browse' | 'start-review' | 'resume-study'
  focusWordId?: string
}
interface ListAnchor {
  id?: string
  offset: number
  scrollTop: number
}
interface VocabularyHubState {
  version: 1
  activeTrack: VocabularyTrack
  notebook: {
    query: string
    filter: 'all' | 'due' | 'learning' | 'mastered'
    stage: number | null
    batchSize: 5 | 10 | 15 | 20 | 30
    anchor: ListAnchor
  }
  core: {
    query: string
    filter: 'all' | 'unlearned' | 'learning' | 'mastered'
    batchSize: 10 | 15 | 20 | 30
    page: number
    anchor: ListAnchor
  }
}
interface VocabularyReturnContext {
  hub: VocabularyHubState
  triggerId: string
  task?: { kind: 'notebook-review' | 'core-study'; sessionId: string }
}
```

Hub 浏览状态可用 Pinia + 小型持久化偏好；学习答案与复习记录仍写 IndexedDB。冷启动保留偏好并清除两个轨道的滚动锚点；只有带明确目标词的语境返回快照或学习任务关闭可以恢复有效词条位置。没有有效词条 ID 的任意像素偏移不参与恢复。老 `VocabularyReturnState` 按 notebook 轨道迁移到新结构，不清除原搜索/复习队列。UI 面板卸载不等于删除状态。

### 1.8 跨轨与跨模块闭环

```mermaid
flowchart LR
  R[阅读/听力查词] -->|原句快照与真实锚点| A[语境生词本]
  B[核心词书学习] -->|加入生词本与词书语境| A
  A --> Q[七阶段间隔复习]
  Q -->|查看来源| C[语境子任务]
  C -->|原路返回| Q
  A -->|真实真题锚点| R
  A -->|成员关系通知| B
```

#### 1.8.1 真题 → 生词本

收藏保留 `word/lemma/sense_zh`、原句快照、来源类型、paperId、题型、单元/段落/句子 ID、可用题号；听力还保留时间。

兼容当前 `VocabularySourceContext.timestamp` **单位为秒**；音频工作台使用毫秒。适配层只转换一次，并在新字段名上明确 `timestampSeconds` 或 `startMs`，不能直接把旧值误当毫秒。

每段语境必须绑定自己的 locator 与 snippet。新收藏只有文本没有定位时，不能将旧定位贴给新例句。保留原有 `contextSources` 历史，不覆盖词条七阶段、评分次数和下次时间。

#### 1.8.2 核心词书 → 生词本

```text
State 2 点击“加入生词本”
→ 解析已排序的优选例句〔真题优先；无真题则标为通用例句〕
→ 事务合并词条、释义和 bookContext
→ 提交成功
→ 发布成员变化事件
→ 当前按钮变“已加入生词本”，B 词行和 A 标签数量同步
→ 留在当前词，继续学习
```

成员关系服务建议提供两类索引：

- `bookId + vocabularyId → notebookEntryKey`：精准词书关联。
- `normalizedExactWord → notebookEntryKey`：找到此前从阅读/听力收藏的同词。规范化限首尾空格、大小写及明确等价的字符形式；不擅自将所有词形按 lemma 合并，也不把短语合并成单词。

同词已经在生词本但尚无书源关联时显示“已在生词本”；提供“补充词书语境”次级动作，追加 bookContext 而非插入重复词。再次收藏不重置复习阶段/到期时间，不覆盖用户已有的主释义；追加来源释义或按已有规则明确合并。

当前 `saveWordToNotebook()` 已在提交后派发 `cet6:vocabulary-changed`，应复用它刷新共享索引。删除、清空、导入成功也发布同一事件；不要只依赖 Modal 的一次性 `addedWords` 快照。跨标签可增加 BroadcastChannel，或在 focus 时重新读取，不能假设 window event 天然跨标签。

“实时”指本机事务成功后的响应式更新：当前可见 UI 不等待重新打开页面或 60 秒定时器；失败不提前增加徽标。A 轨道数量是不同词条数，B 的“已加入”是成员状态，不与 A 学习进度联动评分。

#### 1.8.3 生词本 → 原文 → 原路返回

1. 点击来源时保存 Hub 全量快照、触发词条、返回焦点；来自 A 复习时额外保存 reviewSession、当前词、揭示状态和队列。
2. 使用现有来源跳转服务打开阅读/听力的语境子任务；不创建新的答题 attempt，不重置原来未完成的真题任务。
3. 阅读定位并高亮相应句子或段落；听力定位时间但保持暂停，用户点击再播。
4. 顶部“返回词汇”返回原轨道及列表锚点；来自复习则“返回生词复习”直接恢复原会话。
5. 本地来源不存在、锚点失效或加载失败时保留当前页和原句快照；不跳去默认试卷、随机段落或整卷顶部冒充精准定位。

词书 `bookContext` 的来源名称不能自动解析成可靠 paperId。无核验映射时，“查看词书例句”只打开词书语境预览并返回，**不伪称“回到原题”**；该预览是只读，不调用 `store.start(1)`、不评分。未来补完数据映射后才提供真题定位。

回源过程中只保持一个交互中的模态：将复习保存并暂挂，再进入工作台；返回后恢复。不在学习 Sheet 上叠放真题工作台。正常返回恢复对象位置，字级变化时使用相对锚点，像素仅兜底。

### 1.9 首页联动

沿用整体 IA“一个主要行动”的原则：

| 首页条件 | 主要行动 | 词汇相关次级入口 |
|---|---|---|
| 存在最近阅读/听力续做 | 继续该真题任务 | “生词待复习 N”短卡；“核心词书”文本入口 |
| 没有真题续做且 A 有到期词 | 开始到期生词复习 | B 有会话则“核心词书：继续本组 7/15” |
| A 无到期且 B 有未完成会话 | 继续核心词书本组 | 查看词汇中心 |
| 两轨都无未完成任务 | 现有新任务入口 | 核心词书：开始一组；生词本：从真题收藏 |

明确入口携带 track 和 action。首页点击“复习生词”加载 A 并启动到期批次；点击“核心词书”进入 B 浏览，只有“继续本组”才直接恢复学习。加载失败留在目标轨道并可重试，不丢失首页返回路径。

### 1.10 两轨学习差异的保留

A 现有流程是“回忆→查看答案→自评并推进”；B 是“回忆自评→原位揭示→下一词”。统一入口、皮肤、音频和关闭体验，**不借本轮 IA 改造强行交换两条业务流程**。

当前 A 的快捷键 1/2/3 对应忘记/模糊/掌握，B 对应认识/不确定/不认识。各自仅在当前任务内监听，文案明确，不写成全站通用快捷键；未来统一顺序应另作行为变更，不在样式重构中悄然翻转。

---

## 第二部分：Apple HIG 骨架 × Claude 暖纸视觉契约

<!-- WARM-PAPER-CONTRACT:BEGIN -->
### A. 设计公式与主题策略

**HIG 负责结构与可操作性；Claude Warm Paper 负责所有可见颜色与字体搭配。** 保留 Page/Form Sheet、安全区、至少 44×44 的热区、主操作至少 50（现有学习按钮 56）、字号比例、焦点语义、原位揭示和克制动效。

唯一默认主题为 Warm Paper 浅色。`prefers-color-scheme:dark` 不改变词汇 Hub、学习 Sheet、复习 Modal 或词书卡颜色；删除局部自动深色覆盖及“显示随系统浅色或深色模式变化”文案。`color-scheme:light` 用于词汇表面和原生表单控件。

本轮**不交付可选深色**。若未来新增，必须通过全站根节点显式 `data-theme="dark"` 统一启用，画布/表面从 Claude 暖炭灰 `#191816 / #23211e` 起建并重新验算完整配色；不能只改学习 Modal。`prefers-contrast`、`prefers-reduced-motion` 和减少透明度支持继续保留，不能与系统深色开关联删。

### B. `--study-*` 完整视觉重映射表

下表全部为 **项目品牌 Token**，不冒称 Apple 系统 UIColor 固定值。主题中的颜色只有一个决策来源：复用现有全站变量，或使用明确的暖色可访问变体。

| Token | 目标值 / 全站映射 | 职责与使用限制 |
|---|---|---|
| `--study-canvas` | `var(--canvas-bg, #f5f4ed)` | 词汇中心画布 |
| `--study-surface` | `var(--surface-subtle, #faf9f5)` | 学习/复习 Sheet 主纸面，默认固定选此值 |
| `--study-card` | `var(--surface-card, #ffffff)` | Hub 行动卡、选中轨道卡面；独立于 Sheet surface |
| `--study-surface-2` | `var(--surface-muted, #f1f0ea)` | 例句底、进度胶囊、次级操作 |
| `--study-surface-3` | `#e7e5dc` | 按下态、三级填充 |
| `--study-label` | `var(--ink-primary, #1c1917)` | 主文字 |
| `--study-secondary-label` | `var(--ink-secondary, #44403c)` | 必要辅助信息、译文、来源 |
| `--study-tertiary-label` | `var(--ink-muted, #78716c)` | 仅在白卡或主纸面承载小字；其他背景见对比度规则 |
| `--study-muted-readable` | `#57534e` | 画布、次级表面、按下态上的小号辅助文字 |
| `--study-separator` | `rgba(28,25,23,.09)` | 装饰分隔，不承担唯一控件边界 |
| `--study-border` | `rgba(28,25,23,.09)` | 暖墨细边框，装饰用途 |
| `--study-control-border` | `#78716c` | 需要明确辨识边界的输入框/控件，至少 1px |
| `--study-fill` | `var(--surface-muted, #f1f0ea)` | 普通浅填充，不当文字色 |
| `--study-brand` | `var(--accent-terracotta, #c25e40)` | 陶土品牌标识、非文字强调、进度 Fill |
| `--study-primary` | `#b55235` | 主按钮可访问深陶土背景，配白字 |
| `--study-primary-hover` | `#a84a2f` | 指针悬停主按钮背景 |
| `--study-primary-active` | `#a84a2f` | 按下主按钮背景 |
| `--study-primary-text` | `#ffffff` | 仅用于深陶土实底等已验证深底 |
| `--study-link` | `#a84a2f` | 小号可点击文案；加下划线或明确按钮形态 |
| `--study-focus` | `#a84a2f` | 2px 实线焦点环，offset 3；不引用全站旧蓝 focus |
| `--study-good` | `#4d664c` | 鼠尾草深绿，语义图标/适宜表面上的语义字 |
| `--study-hard` | `#b45309` | 暖琥珀语义图标；不是任意底上的小字色 |
| `--study-again` | `#b55235` | 陶土语义图标；不代表 destructive |
| `--study-good-fill` | `rgba(90,115,89,.10)` | 认识轻底，底层为主纸面 |
| `--study-hard-fill` | `rgba(217,119,6,.10)` | 不确定轻底，底层为主纸面 |
| `--study-again-fill` | `rgba(194,94,64,.10)` | 不认识轻底，底层为主纸面 |
| `--study-hard-ink` | `#92400e` | 需要小号琥珀文字时的可读变体 |
| `--study-again-ink` | `#a84a2f` | 需要小号陶土状态文字时的可读变体 |
| `--study-highlight` | `rgba(194,94,64,.14)` | 例句目标词暖高亮；前景仍为主墨色 |
| `--study-error` | `#a84a2f` | 错误文字，必须同时有错误说明/符号/重试 |
| `--study-material` | `rgba(250,249,245,.96)` | 顶栏/底栏暖纸半透明材质；不透出其他轨道 |
| `--study-scrim` | `rgba(28,25,23,.28)` | 背景遮罩 |
| `--study-shadow` | `0 16px 48px rgba(28,25,23,.14)` | 宽屏 Sheet 微阴影；手机不叠多层阴影 |
| `--study-font-sans` | `var(--font-sans, -apple-system, BlinkMacSystemFont, system-ui, 'PingFang SC', sans-serif)` | 导航、按钮、中文释义、音标、说明 |
| `--study-font-serif` | `var(--font-serif, Charter, Georgia, 'Times New Roman', Cambria, serif)` | Hero、例句英文、词表英文、统计大数字 |

`--study-good/hard/again` 从“填充色”变为“前景语义色”是**破坏性 Token 语义变更**。`StudyActionBar` 中的 `.good/.hard/.again { background:var(...) }` 必须同时改为 `*-fill`；三档标签统一 `--study-label`，不能把深色前景直接作为按钮底色。保留等权尺寸、轻填充，不将“认识”设成默认主操作。

已有 `--accent-olive:#5a7359` 和 `--accent-amber:#d97706` 保留为品牌辅助角色；需要文字时使用经过测试的深色变体。`--ink-faint:#a8a29e` 只用于无关紧要装饰/禁用，不用于来源、音标、日期或占位提示。

### C. 精确对比度与适用条件

采用 WCAG 相对亮度公式：sRGB 分量归一化为 c；c≤0.04045 时 c/12.92，否则 `((c+.055)/1.055)^2.4`；亮度为 `.2126R + .7152G + .0722B`；对比度为 `(L亮+.05)/(L暗+.05)`。透明底先按其不透明父背景合成，再计算亮度，不先取整 RGB。

本产品必要正文、小字和按钮标签统一以 **≥4.5:1** 验收；需要辨识的非文字控件/状态边界以 **≥3:1** 验收。装饰边框、禁用控件不等于可读正文，也不能凭一张 Token 表声称整页已通过 WCAG。[WCAG 文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[非文字对比度](https://www.w3.org/WAI/WCAG22/understanding/non-text-contrast.html)

| 前景 / 背景 | 计算值 | 判定与用途 |
|---|---:|---|
| `#1c1917` / `#f5f4ed` | 15.86:1 | 主文字通过 |
| `#1c1917` / `#faf9f5` | 16.60:1 | Sheet 主文字通过 |
| `#44403c` / `#f1f0ea` | 9.00:1 | 次级表面必要说明通过 |
| `#57534e` / `#e7e5dc` | 6.04:1 | 最深浅表面的小字通过 |
| `#78716c` / `#ffffff` | 4.80:1 | 白卡小字通过 |
| `#78716c` / `#faf9f5` | 4.55:1 | 主纸面小字通过，不能再叠 opacity |
| `#78716c` / `#f5f4ed` | 4.35:1 | 小字不通过，改 `muted-readable` |
| `#78716c` / `#f1f0ea` | 4.20:1 | 小字不通过；作为控制边界可满足 3:1 |
| 白字 / 品牌 `#c25e40` | 4.23:1 | 小字不通过，禁止作为默认白字主按钮 |
| 白字 / 主按钮 `#b55235` | 4.97:1 | 通过 |
| 白字 / 按下态 `#a84a2f` | 5.70:1 | 通过 |
| 链接 `#a84a2f` / `#e7e5dc` | 4.51:1 | 通过；实际值约 4.5147，不允许降低不透明度 |
| 绿 `#4d664c` / `#f1f0ea` | 5.54:1 | 通过 |
| 橄榄 `#5a7359` / `#e7e5dc` | 4.13:1 | 此组合不作小字，使用深绿 |
| 琥珀 `#d97706` / `#faf9f5` | 3.02:1 | 小字不通过，仅非文字辅助或浅底来源 |
| 深琥珀 `#b45309` / `#f1f0ea` | 4.40:1 | 小字不通过；用 `hard-ink` |
| `#92400e` / `#f1f0ea` | 6.21:1 | 琥珀小字通过 |
| 主墨 / highlight 合成于 `#f1f0ea` | 13.02:1 | 通过；合成 RGB≈234.42,219.56,210.20 |
| 深绿 / good-fill 合成于 `#faf9f5` | 5.30:1 | 通过；三档主标签仍统一主墨 |
| `#b45309` / hard-fill 合成于 `#faf9f5` | 4.30:1 | 不通过，不能沿用前景当标签 |
| `#a84a2f` / again-fill 合成于 `#faf9f5` | 4.80:1 | 可用于附加状态；主标签仍主墨 |
| `border` 合成色 / `#faf9f5` | 1.20:1 | 仅装饰，不能作输入框唯一可辨边界 |

所有“通过”均针对表中指定前景/背景，不能推广成“该 HEX 在任何地方都 AA”。进度条/选中轨道需同时有文字数值/选中属性，不能只凭浅色背景差异表达状态。搜索框若依边界辨识，使用 `--study-control-border`；分隔卡片才使用 whisper border。

增强对比时将次/三级必要文字提升为主墨，关键边界加深为 `--study-secondary-label`；所有半透明材质改实底。减少透明度或无 `backdrop-filter` 时直接使用 `--study-surface`；默认不把 blur 当精致感的必要条件。若使用 blur，最多对导航/底栏小面积应用约 12px 的项目效果，正文保持实底，不模糊文字。

### D. 字体与字阶契约

**所有英文学习内容和统计大数字默认衬线；所有 UI、中文及音标默认无衬线。** 复用根 `--font-serif` 的 Charter 优先顺序，不在子组件另建 New York 优先栈。New York 是未来全站统一可选回退，不是本次局部默认；不下载或打包系统字体。

| 元素 | 字体 Token | 默认字号 / 行高 | 字重 | 说明 |
|---|---|---|---|---|
| Hero 单词 | `font-serif` | 34 / 41 | 600 | HIG Large Title 比例，项目衬线表现 |
| 行动卡大数字 | `font-serif` | 28 / 34 | 600 | 大号本机已学或到期数 |
| 词表英文词 | `font-serif` | 20 / 28 | 600 | 完整拼写，长词可换行 |
| 例句英文 | `font-serif` | 17 / 29.24 | 400 | **line-height:1.72**，与阅读及生词复习同体系 |
| 页面标题 / 完成标题 | `font-serif` | 28 / 34 | 600 | 与词汇工作台印刷风格一致；顶栏仍用 sans |
| 顶栏与主按钮 | `font-sans` | 17 / 22 | 600 | Headline 比例，不缩字挤进控件 |
| 中文释义 | `font-sans` | 17 / 26 | 400 | 中英混排宽行距 |
| 中文译文 | `font-sans` | 16 / 25 | 400 | secondary-label |
| 音标 | `font-sans` | 16 / 21 | 400 | 保证 IPA 字形覆盖 |
| 轨道标签 / 提示 | `font-sans` | 15 / 20或22 | 600 / 400 | 轨道标签换行时增高 |
| 来源 / 时间 / 说明 | `font-sans` | 13 / 18 | 400 | 小字受背景对比度限制 |
| 考频 / 口音 | `font-sans` | 12 / 16 | 600 | 不小于 12 的必要徽标 |
| 紧凑 `7 / 15` 胶囊 | `font-sans` | 15 / 20 | 600 | `tabular-nums`；它是导航状态，不是统计 Hero |

衬线字体的字形与 SF 不同，HIG 字号比例是布局参考，不代表两种字体光学等价。实机检查长词、IPA 与中文行盒；`font-weight:600` 在只有常规/粗体的回退字体中可能映射近似重量，不承诺完全同形。

当前 L 字阶 CSS 变量完整保留：`--study-hero-size:2.125rem`、`--study-hero-leading:2.5625rem`、`--study-title-size:1.75rem`、`--study-body-size:1.0625rem`、`--study-button-leading:1.375rem`、`--study-callout-size:1rem`、`--study-subhead-size:.9375rem`、`--study-footnote-size:.8125rem`、`--study-caption-size:.75rem`。根字号 16px 时与表中值对应；新增 `--study-english-leading:1.72`。

大字映射沿用[本地 HIG Typography](../../../.hermes-personal/skills/apple-hig/references/hig/typography.md) 的 L/xxxL/AX1/AX3/AX5 字号与控件 leading，不因更换字体皮肤删除：

| 样式 | L | xxxL | AX1 | AX3 | AX5 |
|---|---|---|---|---|---|
| Hero 字号/leading | 34/41 | 40/48 | 44/52 | 52/61 | 60/70 |
| Body/Headline 字号/基础 leading | 17/22 | 23/29 | 28/34 | 40/48 | 53/62 |
| Callout | 16/21 | 22/28 | 26/32 | 38/46 | 51/60 |
| Subhead | 15/20 | 21/28 | 25/31 | 36/43 | 49/58 |
| Footnote | 13/18 | 19/24 | 23/29 | 33/40 | 44/52 |
| Caption 1 | 12/16 | 18/23 | 22/28 | 32/39 | 43/51 |

英文例句 leading 始终为字号×1.72；中文释义取 `max(HIG 基础 leading, 字号×26/17)`，译文取 `max(HIG 基础 leading, 字号×25/16)`；不要把英文段落行距套在所有按钮上。`--study-title-size` 也应按 Title 1 更新：28/34、34/41、38/46、48/57、58/68，避免大字设置只放大正文而完成标题保持原样。

正文、控件和轨道切换支持 200% 缩放；不禁用浏览器缩放。大字时三档自评由三列改一列，轨道标签可换行，音标/播放拆行；默认最小 44 热区与主操作 50/56 高度均为下限。Reduced Motion 与键盘/读屏能力不受暖纸换肤影响。

### E. Token 消费示例与主题继承

```css
.study-theme {
  --study-canvas: var(--canvas-bg, #f5f4ed);
  --study-surface: var(--surface-subtle, #faf9f5);
  --study-card: var(--surface-card, #ffffff);
  --study-surface-2: var(--surface-muted, #f1f0ea);
  --study-surface-3: #e7e5dc;
  --study-label: var(--ink-primary, #1c1917);
  --study-secondary-label: var(--ink-secondary, #44403c);
  --study-tertiary-label: var(--ink-muted, #78716c);
  --study-muted-readable: #57534e;
  --study-primary: #b55235;
  --study-primary-hover: #a84a2f;
  --study-primary-active: #a84a2f;
  --study-primary-text: #ffffff;
  --study-link: #a84a2f;
  --study-focus: #a84a2f;
  --study-good: #4d664c;
  --study-hard: #b45309;
  --study-again: #b55235;
  --study-good-fill: rgba(90,115,89,.10);
  --study-hard-fill: rgba(217,119,6,.10);
  --study-again-fill: rgba(194,94,64,.10);
  --study-highlight: rgba(194,94,64,.14);
  --study-font-serif: var(--font-serif, Charter, Georgia, 'Times New Roman', Cambria, serif);
  --study-font-sans: var(--font-sans, -apple-system, BlinkMacSystemFont, system-ui, 'PingFang SC', sans-serif);
  color-scheme: light;
}
.shanbay-study-word { font-family:var(--study-font-serif); }
.example-english { font-family:var(--study-font-serif); line-height:1.72; }
.book-progress-copy strong { font-family:var(--study-font-serif); }
.shanbay-rating-buttons .good { background:var(--study-good-fill); color:var(--study-label); }
.shanbay-rating-buttons .hard { background:var(--study-hard-fill); color:var(--study-label); }
.shanbay-rating-buttons .again { background:var(--study-again-fill); color:var(--study-label); }
.shanbay-target-word {
  color:var(--study-label); background:var(--study-highlight);
  font-weight:600; text-decoration:underline;
}
```

片段展示关键消费关系，剩余 Token 必须按完整表设置，不能只粘贴片段就视为完成。全站变量目前定义在 `:root`，Teleport 到 body 后仍可继承；若未来移至 App 局部根，必须把主题应用于 `html/body` 或显式同步到模态宿主。不要只在 `VocabularyView` 加 CSS，遗漏 Teleport 出去的学习/复习容器。

表单 `accent-color`、选中轨道标识、进度条、音频加载和焦点环也使用暖色 Token；只改按钮背景、保留蓝色 radio 或蓝色 focus 不算完成。Filled 的 disabled/hover/active/focus、链接、收藏成功、错误重试都按实际背景测试。
<!-- WARM-PAPER-CONTRACT:END -->

---

## 第三部分：面向 Sol 的组件改造清单与验收

### 3.1 目标组件结构与业务边界

```text
VocabularyView.vue〔Hub 协调容器〕
├── VocabularyTrackSwitch.vue
├── VocabularyNotebookPane.vue       v-if activeTrack=notebook
│   ├── NotebookReviewOverview.vue
│   └── 搜索/筛选/单一 NotebookWordList
├── CoreVocabularyPane.vue           v-else
│   ├── ShanbayBookCard.vue          只保留行动卡
│   └── 搜索/筛选/单一 CoreWordList/分页
└── VocabularyTaskHost.vue
    ├── VocabularyReviewModal.vue
    ├── ShanbayStudyModal.vue
    └── BookContextPreview.vue       仅无真题定位时的只读词书语境
```

组件命名可按仓库约定调整；面板互斥、状态上提、Modal 单一宿主和行动卡减负不可省略。不要将 A/B 的 Store 强行合并成一套调度器。

### 3.2 文件级改动契约

| 文件 | 必须改动 | 必须保留 |
|---|---|---|
| `VocabularyView.vue` | 页面改“词汇中心”；控制 activeTrack；互斥挂载面板；搜索/筛选/scroll 快照上提；管理入口限定 A；协调 Modal 宿主 | 已有生词读取、评分反馈、回源上下文；拆组件不丢记录 |
| `VocabularyReviewModal.vue` | 复用暖纸语义色与衬线；将 32/36/38 的交互热区提升至至少 44；暗系统环境不翻黑；返回带 track/session；小字改对比度合格颜色 | 七阶段、挖空/闪卡、先揭示后评分、复习回源恢复；不被 B 先评分后揭示规则覆盖 |
| `ShanbayBookCard.vue` | 只呈现词书行动卡；移出搜索、词表、分页和 Modal；统计只用本机进度；大数字衬线；移除硬编码初始计数 | 开始/继续和批次能力，经 emit 交给宿主 |
| `ShanbayStudyModal.vue` | 全部使用暖纸主题；删除“随系统深色”文案；成员关系改响应式索引；关闭返回 B 原位置；收藏去重和补语境 | 已实现事务成功后推进、correctRating、音频 generation、焦点与大字适配 |
| `StudyNavBar.vue` | 胶囊底暖灰、Fill 陶土、标签墨色、焦点深陶土；必要时接收 origin 标题 | 44 热区、真实 completed/total、关闭与选项 emits |
| `WordFlashcard.vue` | Hero 改 serif；音标/提示 sans；考频低饱和底；不得残留冷色 | 稳定 Hero DOM、Hidden/Revealed、单词发音契约 |
| `WordBreakdownView.vue` | 例句 serif 1.72；高亮暖陶土；收藏成员状态与来源明确 | 稳定例句 ID、exam/general 区分、修正评分、展开锚点 |
| `StudyActionBar.vue` | `.good/.hard/.again` 使用 `*-fill`，文字主墨；主按钮深陶土白字 | 三档等权、至少 56 高、pending 锁定、错误重试、原有 emits |
| `src/styles/study.css` | 全表替换视觉 Token；删除自动深色块；保留大字/对比/减少动效；补 title 大字映射 | 动效节制、安全区变量消费、disabled 与 focus 可达性 |
| 全局导航与 Dashboard | Tab“词汇”、页面标题“词汇中心”；首页显式轨道意图 | `vocabulary` 内部标识、五个顶层入口、既有任务栈 |
| 存储/词书 selectors | 本机状态统一、成员索引、可追溯语境合并、跨轨快照 | 现有学习记录、数据库兼容、调度时间规则 |

未来实现 `VocabularyView` 的公共导出/清空作用域不得扩散到 B；新增文案和样式不要求注册、后端同步或外部服务。

### 3.3 Props / Emits 与所有权

`ShanbayBookCard` 目标由“内含页面”改为受控行动卡：

```ts
interface CoreBookOverview {
  total: number
  localLearned: number
  localLearning: number
  localMastered: number
  localUnlearned: number
  resume: { completed: number; total: number } | null
}
// Props: overview, batchSize, loading, saving, error
// Emits: update:batchSize(value), start(), resume(), retry()
// 禁止拥有 query/page/browsing 或直接挂载 ShanbayStudyModal

// VocabularyTrackSwitch
// Props: modelValue: VocabularyTrack, notebookDue: number, coreLearned: number
// Emits: update:modelValue(track)

// NotebookPane / CorePane
// Props: 各自只读状态快照、rows、counts、loading、error、membership
// Emits: query-change, filter-change, anchor-change, open-word,
//        request-review / request-study, request-context, request-manage

// TaskHost 只接收一个 discriminated union
type VocabularyTask =
  | { kind: 'none' }
  | { kind: 'notebook-review'; sessionId: string }
  | { kind: 'core-study'; sessionId: string }
  | { kind: 'book-context'; bookId: string; vocabularyId: string }
```

Hub 负责导航和浏览状态，业务 Store 负责评分/事务，成员索引服务负责“是否在生词本”，四个学习子组件继续通过已有 emits 表达动作。不要让各组件各自订阅数据库并维护不一致的数量副本。

### 3.4 必备测试钩子

| 钩子 / 语义 | 要求 |
|---|---|
| `data-testid=vocabulary-hub` | `data-track=notebook/core`；背景显式 canvas |
| `vocabulary-track-switch` | tablist，内含两个有中文名称的 tab |
| `notebook-panel` / `core-panel` | 非活动面板 DOM 数量为 0；活动面板 role=tabpanel |
| `vocabulary-search` | 活动搜索唯一 testid、明确 label；两个轨道不会同时挂载 |
| `vocabulary-list` | 活动集合唯一 testid；加载/空态仍保留集合容器 |
| `notebook-action-card` / `core-action-card` | 仅活动轨道主行动卡存在 |
| `data-word-id` | 核心词稳定 ID；生词使用稳定 entry key |
| `data-membership=saved/unsaved` | 由实际持久化成员索引决定 |
| `study-dialog` / `study-primary-action` | 学习 Sheet 与当前主操作 |
| `study-hero-word` / `study-example-english` | 字体与排版断言 |
| `vocabulary-scroller` | 返回锚点与滚动检查，不能混用 window.scrollY |

这些是待实现的钩子，当前组件不存在时不能将示例测试描述为已运行通过。

### 3.5 Playwright 视觉断言

使用官方自动重试断言 `toHaveCSS`、`toHaveCount`、`toHaveAttribute`，并以 `emulateMedia` 检查操作系统暗色下仍为暖纸。截图用于层级/布局补充，不能替代语义和精确颜色断言。[Playwright Assertions](https://playwright.dev/docs/test-assertions)、[Emulation](https://playwright.dev/docs/emulation)

下例在未来测试文件内使用；`seedVocabularyFixture()`、`openVocabularyHub()` 由项目测试层实现，**本次不新增运行时代码或测试后门**。fixture 至少有：A 到期词、两轨同词、B 未学词及可恢复会话、一个真题可定位来源、一个仅词书语境来源。

```ts
import { expect, test } from '@playwright/test'

test('单轨 DOM 与暗系统下的暖纸皮肤', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await seedVocabularyFixture(page)
  await openVocabularyHub(page, { track: 'notebook' })

  const hub = page.getByTestId('vocabulary-hub')
  await expect(hub).toHaveCSS('background-color', 'rgb(245, 244, 237)')
  await expect(hub).toHaveCSS('color-scheme', 'light')
  await expect(hub.getByRole('searchbox')).toHaveCount(1)
  await expect(hub.locator('input[type="search"]')).toHaveCount(1)
  await expect(hub.getByTestId('vocabulary-list')).toHaveCount(1)
  await expect(hub.getByTestId('core-panel')).toHaveCount(0)
  await expect(hub.getByTestId('core-action-card')).toHaveCount(0)

  await hub.getByRole('tab', { name: '六级核心词书', exact: true }).click()
  await expect(hub).toHaveAttribute('data-track', 'core')
  await expect(hub.getByTestId('notebook-panel')).toHaveCount(0)
  await expect(hub.getByRole('searchbox')).toHaveCount(1)
  await expect(hub.locator('input[type="search"]')).toHaveCount(1)
  await expect(hub.getByTestId('vocabulary-list')).toHaveCount(1)
  await expect(hub.getByRole('searchbox')).toHaveAccessibleName('搜索核心词或中文释义')

  await hub.getByRole('button', { name: '继续本组', exact: true }).click()
  const sheet = page.getByTestId('study-dialog') // Teleport 不在 hub 内找
  await expect(sheet).toHaveCSS('background-color', 'rgb(250, 249, 245)')
  await expect(sheet).not.toHaveCSS('background-color', 'rgb(242, 242, 247)')
  await expect(sheet).not.toHaveCSS('background-color', 'rgb(28, 28, 30)')
  await expect(sheet).not.toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await sheet.getByRole('button', { name: '认识', exact: true }).click()
  await expect(sheet).toHaveAttribute('data-phase', 'revealed')
  await page.mouse.move(1, 1) // 离开新出现按钮，断言常态而非 hover 色
  const next = page.getByTestId('study-primary-action')
  await expect(next).toHaveCSS('background-color', 'rgb(181, 82, 53)')
  await expect(next).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(next).not.toHaveCSS('background-color', 'rgb(30, 110, 244)')
  await expect(next).not.toHaveCSS('background-color', 'rgb(0, 145, 255)')
  await expect(page.getByTestId('study-hero-word')).toHaveCSS('font-family', /Charter.*Georgia/i)
  await expect(page.getByTestId('study-example-english').first()).toHaveCSS('font-family', /Charter.*Georgia/i)

  const english = page.getByTestId('study-example-english').first()
  const ratio = await english.evaluate(el => {
    const s = getComputedStyle(el)
    return parseFloat(s.lineHeight) / parseFloat(s.fontSize)
  })
  expect(ratio).toBeCloseTo(1.72, 2)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(sheet).toHaveCSS('background-color', 'rgb(250, 249, 245)')
})
```

fixture 的可恢复词必须处于 hidden；若 seed 为 revealed 则直接断言下一词，不再评分。按钮点击后指针悬停可能触发主按钮 hover，应把鼠标移至中性区域再检查常态色；触屏项目则以实际触屏上下文验收。

断言不只检查“不是蓝色”：必须同时验证暖纸背景、深陶土主按钮、墨色正文、衬线内容和原生表单 `accent-color` 的正向值。字体栈断言不证明具体操作系统已安装 Charter，实际回退效果用各平台独立截图验收。

### 3.6 Playwright 行为断言矩阵

| 场景 | 必须断言 |
|---|---|
| A 搜索、筛选、滚动后切 B 再回 A | query/filter 保留；每次切换 scrollTop=0，标题与切换器稳定；B 的 query/page 独立 |
| B 第 2 页某词→单词学习→关闭 | 回 B 第 2 页相同词条/偏移；原批次 suspendedSession 恢复 |
| A 词条回阅读/听力→返回 | activeTrack=notebook，恢复搜索、筛选、词条；音频不自动播放 |
| A 复习中回源再返回 | sessionId、当前词、队列、揭示状态、复习位置不变 |
| B 加入生词本 | 等待事务成功后按钮与词行标记 saved；切到 A 有同词和例句；已有词不重复计数 |
| 同词从真题已收藏再从 B 收藏 | 合并语境，原 stage/next_review_at/review_count 不被重置；不覆盖旧锚点与其 snippet |
| A 删除或清空后切 B | B 收藏标记同步消失；B 学习状态、评分次数、待学队列不清空 |
| 无真实 paperId 的词书例句 | 不出现“回到原题”假入口；只读预览不增加学习次数 |
| B 读取失败 | A 可用；错误只显示 B；切轨不清空 A 筛选 |
| 过滤无结果 | 只有活动面板空态及单个检索区，无第二列表兜底 |
| 本机新安装但资产带已掌握分类 | 本机已学=0、未学=1854；没有伪用户进度；候选包含无本机记录的词 |
| 系统 dark、light 动态变化 | Hub 与两种 Modal 颜色不变，当前词/队列/进度不变 |
| AX5/200%/横屏 | 无横向溢出，主操作可达；两个轨道标题完整；仍只一个活动列表 |
| 键盘/读屏 | tablist 状态正确，焦点不落到未挂载面板；Modal 只一个交互宿主 |
| 快速切轨与异步回调 | 旧面板回调不改变当前轨道、搜索或滚动；无重复播放/重复评分 |

语境返回和学习任务关闭的滚动断言以目标词相对滚动容器的 top 偏移误差 ≤2 CSS px 为目标，在字体、视口不变时执行；当词被删除或筛选不再匹配时，回到总览顶部，不强行恢复旧像素值。普通切轨逐帧检查 scrollTop=0，标题与切换器相对顶部的几何位置不变。

视觉截图至少覆盖：A/B 默认、A 空态、B 搜索结果、核心词 hidden/revealed、Notebook review、更多例句、保存错误；每种核心状态在系统 light/dark 各一张，默认颜色应一致。桌面 1280×800、移动 390×844 与 320×568、大字和减弱动画分项目验收；截图基线不能跨字体平台强行共用。

### 3.7 交付顺序与不变量

1. **视觉修复**：先迁移整套 Token 和全部消费者、字体、选项文案；验证系统暗色不再局部翻黑。
2. **IA 拆分**：Hub/双轨/卡片减负/单一检索列表/Modal 宿主；保存各轨浏览状态。
3. **数据闭环**：本机进度口径、收藏成员索引、回源返回上下文与词书只读语境。
4. **联合验收**：静态色对计算、精确 CSS/DOM 断言、故障注入、截图、键盘/读屏和真机触控。

验收不变量：一个页面主标题、一个激活轨道、一个搜索框、一套词表、最多一个交互中的学习任务；一份共享品牌皮肤；两套独立学习记录；每条语境有明确来源；持久化成功才显示成功。

### 3.8 本次文档核验与尚未执行项

本规范中的配色数值已按 sRGB/WCAG 公式本地计算；同步文档需逐字共享暖纸视觉契约并消除旧蓝灰、自动深色及英文默认无衬线指令。组件拆分、数据迁移、Playwright 截图与行为验证均为 Sol 后续实施项，本次不改 `src/`，也不把验收计划写成已通过结果。
