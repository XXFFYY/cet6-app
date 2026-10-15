# CET-6 沉浸背词体验规范 · Apple HIG 骨架 × Claude Warm Paper

版本：1.1 · 日期：2026-10-11 · 状态：供 Sol 实现与验收的设计基线

适用页面：词汇中心「六级核心词书」轨道 → `ShanbayStudyModal.vue`；技术环境：Vue 3、TypeScript、Pinia、IndexedDB、浏览器音频。

**设计决策：移动端大挡位 Page Sheet、宽屏居中 Form Sheet；一个单词、两个学习阶段；评分后原位揭示，主动点击下一词；所有进度、音频与反馈都围绕当前词组织。视觉统一使用全站 Claude 暖纸，Hero、例句英文与统计大数字使用衬线。**

**v1.1 修订：** 词汇模块的页面级结构以[词汇模块 IA 规范](ia_vocabulary_module_specification.md)为准；本规范负责 B 轨道沉浸学习。A 轨道生词复习保留先揭示后评分的业务流程，两者不共用调度记录。本次修订只修改 docs。

## 阅读约定与来源边界

- **[HIG]**：所调阅本地 HIG 蒸馏库中的原文、数值或明确建议，保留其平台、条件及推荐强度。
- **[产品]**：本项目选定的尺寸、颜色解析值、动效参数、文案和业务规则，是工程验收值，不能宣传为 Apple 的统一常量。
- **[Web]**：浏览器中的实现映射或降级。HIG 描述的 UIKit / SwiftUI API 不等于 Vue 可直接调用的能力。
- 未另行注明的页面几何尺寸均是 **[产品] 1× 设计单位**；设计稿按 pt 标注，Web 基准按同数值 CSS px 实现。**不要使用 CSS `pt` 单位，也不要乘 `devicePixelRatio`。** 字体采用 rem 与可调文本级别，允许放大。
- 本地库版本为 2026-09-27，声明的 Apple 来源快照为 2026-09-12。本文依据该快照，不声称已逐条核验 Apple 官网当前版本。完整引用见附录 A。
- v1.0 制定时读取了路由工具返回的 57 个规范文件，包括全部 16 个基础规范及任务明确指定的主题；引用只采用与 iOS、宽屏适配和本任务相关的条款。自动关联的 visionOS 等条款不移植为 iPhone 的尺寸或行为要求。

### 先校正六个容易混淆的要求

| 项目 | 本地依据 | 本规范处理 |
|---|---|---|
| Clarity / Deference / Depth | 本地 `design-principles.md` 当前列出 Purpose、Agency、Responsibility、Familiarity、Flexibility、Simplicity、Craft、Delight 八项原则 | 三个主题作为本任务的体验组织框架，与八项原则对应；不伪称它们是该文件当前的三条标题 |
| iOS Headline | Typography 默认 L 为 **17/22 pt、Semibold** | 使用 600 字重；需要 Bold 时单独标为项目强调，不能写成默认 17pt Bold |
| SF Serif | 本地 Typography 将系统衬线字体命名为 **New York** | 本版 Hero、英文例句和统计大数字默认复用全站 Charter/Georgia 衬线；New York 仅是系统衬线名称，不使用不存在的“SF Serif”字体名 |
| 44pt 导航栏、50pt 按钮、3pt 进度条 | 已读条目未统一规定这三个数值 | 分别作为任务要求和本项目几何规格；44×44pt 热区引用 Buttons 的一般规则 |
| Spring、模糊与圆角 | Motion / Materials / Sheets 未提供本页面通用的时长、阻尼、blur 半径或 Sheet 圆角 | 本文给出可实现、可测试的项目参数，并标为 [产品] |
| 系统语义色 | Color 明确反对将系统值视为恒定颜色；提供部分系统色参考 RGB | 本项目所有颜色使用全站暖纸品牌角色；HIG 语义层级不要求复制系统蓝灰色值 |

本地 Accessibility 的 Mobility 表同时列出 iOS 默认 44×44pt、minimum 28×28pt；Buttons 则写一般热区至少 44×44pt。两处口径不同，本文保留这一差别，并按任务要求将 **所有主要控件热区至少 44×44** 设为更严格的产品验收线。[H03][H10]

### 现有代码与资产核对

| 已有事实 | 对本规范的影响 |
|---|---|
| 本地 JSON 实读 1,854 词、4,839 条例句，其中 2,984 条 `type=exam`；统计记录 4,839 条例句带音频 | 4,839 不应标成全部为官方真题例句；音频入口区分“真题例句原声”和“例句原声”。带音频字段也不等于已验证每个远程文件可播放 |
| 当前单词最多 15 个字符、最多 12 个义项、最多 10 条例句 | 使用真实长内容验收；同时覆盖未来更长单词、音标缺失和无例句的兼容状态 |
| `rate()` 原子保存评分与 `revealed=true`；`advance()` 再更新队列 | 保留先提交评分、再揭示、再推进的事务边界 |
| `good` 在下一词时进入 `completedIds`；`hard/again` 排到队尾 | 顶部数值表示本组完成词数，不能使用当前题序或总评分次数代替 |
| 单词原声失败可降级系统发音，例句没有 TTS 降级 | UI 明确区分录音、系统合成、加载和失败，不将 TTS 标成真人原声 |
| `shanbayFrequency()` 返回真题例句 `sense_frequency` 最大值 | 显示“真题义项考频 N”，附来源口径；不写“近十年考了 N 次”，也不把义项频次相加 |
| 现有库按 HTTP 路径加载 JSON，音频走远程资源 | 不因主应用支持离线就声称词书及所有音频已打包离线 |
| 词书进度和生词本复习是不同记录；词书 `good/hard/again` 当前分别安排约 7天/1天/6小时后复习 | 本次视觉重构不暗改调度算法；加入生词本不等于合并两套进度 |

代码依据：[学习容器](../../src/components/ShanbayStudyModal.vue)、[词书入口](../../src/components/ShanbayBookCard.vue)、[Store](../../src/stores/shanbayStore.ts)、[业务与频次](../../src/services/shanbay.ts)、[音频服务](../../src/services/shanbayAudio.ts)、[持久化](../../src/services/storage.ts)、[数据类型](../../src/types/shanbay.ts)。

---

## 第一章：核心设计哲学与认知动线

### 1.1 清晰、内容优先与层次

| 主题 | 具体设计 | 对应当前 HIG 原则 |
|---|---|---|
| Clarity：清晰 | 首屏只出现单词、音标、播放、简短提示、三档自评；隐藏释义不放进可访问树 | Simplicity、Familiarity |
| Deference：遵从内容 | 移除 `ACTIVE RECALL` 等装饰性小字；不常驻资源总量、品牌标识和“熟练度 +1”等算法提示 | Purpose、Agency |
| Depth：表达关系 | 词书作为背景，学习 Sheet 在前；揭示内容从同一单词下方展开；声音状态附着于对应播放控件 | Familiarity、Craft |
| 直接操作与一致反馈 | 评分、收藏、播放都就地响应；下一词有明确按钮；不借动画偷偷跳过学习阶段 | Agency、Familiarity |
| 用户控制 | 可暂停、修正自评、关闭后续做；长内容可完整滚动；手势均有按钮替代 | Agency、Flexibility |

HIG 原文：“Stay out of the way”。用于本页的含义是让词义回忆成为第一任务，而非不断要求用户处理弹窗和设置。[H01]

HIG 原文：“Middle or lower controls tend to be easier to reach”。本页将评分与推进放在底部，关闭与学习选项放在顶栏；这不是要求把所有内容都移至屏幕下方。[H02]

### 1.2 卡片物理隐喻

采用“一张卡片逐步展示内容”的隐喻：单词始终是当前学习对象，释义和例句是同一对象的展开内容。

- State 1 留白承载回忆；不渲染真实释义再加模糊遮罩，避免读屏、选取和视觉轮廓泄题。
- State 2 保留同一个 Hero 元素，移动到内容顶部后展开详情；不旋转 180°、不显示镜像文字、不用夸张纸张阴影。
- 下一词才替换对象；评分后的揭示不会改变 `vocabularyId`。
- 背景滚动锁定，只允许当前学习内容滚动；内容不会随一次评分被抛出视口。

主动回忆是本产品的学习设计选择；HIG 指导其可理解性、反馈和控制方式，不是记忆算法的效果证明。

### 1.3 两阶段状态机

```mermaid
stateDiagram-v2
    [*] --> Hidden: 恢复或创建学习会话
    Hidden --> SavingRating: 认识 / 不确定 / 不认识
    SavingRating --> Hidden: 保存失败，保留当前词并显示重试
    SavingRating --> Revealed: 原子保存成功
    Revealed --> SavingCorrection: 修正自评
    SavingCorrection --> Revealed: 保存成功或失败，保留已揭示内容
    Revealed --> SavingAdvance: 下一词
    SavingAdvance --> Revealed: 保存失败
    SavingAdvance --> Hidden: 队列仍有词
    SavingAdvance --> Complete: 队列清空
    Hidden --> Suspended: 关闭，保留已保存进度
    Revealed --> Suspended: 关闭，保留当前揭示状态
    Suspended --> Hidden: 恢复未揭示卡片
    Suspended --> Revealed: 恢复已揭示卡片
    Complete --> [*]: 返回词书
```

`Saving*` 是交互锁定状态，不是第三个学习阶段；完整状态还包括资源加载、可重试错误、完成及已关闭。

| 项目 | State 1：Hidden Meaning | State 2：Revealed Breakdown |
|---|---|---|
| 核心问题 | 我能回忆出词义吗？ | 我的理解与释义、真题用法是否一致？ |
| 展示 | 单词、音标、播放、可选考频、回忆提示 | 原单词、所选自评、义项、考频解释、例句、收藏 |
| 隐藏 | 所有释义、例句译文和语义提示 | 无强制隐藏内容；额外例句折叠 |
| 底部 | 三个等权自评按钮 | 一个 Filled“下一词”按钮 |
| 评分成功 | 原位显示“自评：认识/不确定/不认识” | 不自动计作已完成，不自动跳下一词 |
| 用户纠错 | 尚未评分可直接选择 | “修正自评”展开同级内联按钮，不再打开一张 Sheet |
| 保存失败 | 当前词、队列、已完成数均不变 | 保留详情及旧已保存评分，显示重试 |

**事务顺序：** 按下反馈 → 锁定重复提交 → IndexedDB 提交 → 揭示内容 → 播报短状态。动画完成不是写入成功条件。

### 1.4 三档评估与进度口径

| 用户文案 | 内部值 | 当前调度与队列行为 | 就地反馈 |
|---|---|---|---|
| 认识 | `good` | 保存认识记录；点击下一词后计入本组完成 | “自评：认识” |
| 不确定 | `hard` | 下一词后排至本组队尾 | “自评：不确定 · 稍后再认一次” |
| 不认识 | `again` | 下一词后排至本组队尾 | “自评：不认识 · 稍后再认一次” |

- 任务书中的“模糊/不确定”和“忘记/不认识”采用短标签“不确定”“不认识”。首次提示可解释同义关系。
- 默认从左到右为“认识／不确定／不认识”，保留现有顺序和数字快捷键 1/2/3。
- 三档是主观评估，不存在系统期待的正确选项。认识不能比另外两项更大、更亮或预先选中。
- 胶囊显示 `completedIds.length / wordIds.length`，可访问名称为“本组完成 7，共 15 词”。`7/15` 不代表当前第 7 词。
- `hard/again` 复现时分母不增大；`attempts` 是自评次数，不能当词数。
- 队尾反复出现时显示“再次回忆”，不展示增长到 18/15 的题序。
- 完成文案为“本组 15 词已完成”，辅助文案“完成 21 次自评，6 词曾再次回忆”。不承诺“永久记住”。
- 未完成可以随时关闭续做，不强制本组所有词必须认识才能退出。

### 1.5 修正自评是必需的容错

State 2 的“修正自评”用于误触或发现回忆有误；三档按钮内联展开，操作完成后保留 State 2。

工程应保留并验证已接入的 `correctRating()`：基于本次首次评分前的进度快照重新计算结果，而不是再次调用现有 `rate()`。修正不增加 `attempts/reviewCount`，不提前移动队列；推进时使用最终评分。原始自评与修正后值可分别保存，但界面只展示最终值。

当前组件已接入修正自评；横滑评分仍须在修正能力与误触验收通过后启用，以免把误触固化成学习记录。

---

## 第二章：视口架构与模态规格

### 2.1 容器选择与适用范围

HIG 原文：“Consider alternatives for complex or prolonged flows”。本页以一组 10/15/20/30 词或单词浏览构成有边界的任务，适合 Sheet；若后续扩成长期阅读、跨词导航和多级管理，应另评估全屏工作台。[H12]

| 环境 | 呈现 | 尺寸与交互 [产品] |
|---|---|---|
| 紧凑竖屏，基准 390×844 | Page Sheet，大挡位 | 全宽；上边距 `safeTop + 8`；底部延伸至视口边缘；顶部圆角 28；遮罩保持父页可辨识 |
| 紧凑横屏、可用高度不足 600 或极大字号 | 适配为全高学习容器 | 上下安全区内排布控件；去掉抓手占位和装饰留白；始终保留 Close |
| 宽屏：可用宽度至少 768，且可用高度至少 600 | 居中 Form Sheet 风格 | 宽 `min(560, viewportWidth - 64)`；高 `min(760, viewportHeight - 64)`；四角 28；外侧至少 32 |
| 宽屏窗口继续缩小 | 自动回到紧凑布局 | 依据可用空间，不按设备名称或 User-Agent 判断 |

768/600/560/760/28 等均为项目规格，**不是 HIG 保证的 Page/Form Sheet 固定尺寸**。iPadOS 的 Page/Form Sheet 居中于遮罩之上有明确依据；桌面浏览器采用此视觉适配，不冒充 macOS 原生 `NSWindow`。[H12]

尺寸或字号变化引起呈现切换时，保留同一会话、词 ID、阶段与滚动锚点，不以重建 Modal 的方式重新开始任务。宽屏 Form Sheet 受浏览器可视区域约束，底栏属于容器布局；不得定位到可能位于屏幕外的原生窗口底部。

手机端保留大挡位 `.large` 的概念，不提供 `.medium`：本任务同时需要单词、自评与展开详情，半高会频繁挤压内容。HIG 明确允许内容在全高更有用时不采用 medium。[H12]

### 2.2 Detents、Grabber 与关闭

- 常态只有一个 large 挡位，评分揭示不改变 Sheet 高度。
- 手机顶部显示 36×5 的可见抓手，位于 44 高的拖动区域中心；抓手为装饰，设置 `aria-hidden=true`，Close 是明确的可访问关闭操作。
- 单挡位不提供“点抓手切换挡位”的虚假交互。未来若增加 medium，必须同时实现抓手拖动及可访问的挡位切换；HIG 对可调整 Sheet 的抓手明确支持拖动和点按循环挡位。[H12]
- 宽屏不显示抓手，不模拟触控拖拽窗口；点击遮罩默认不关闭，使用 Close 或 Esc。
- 紧凑屏下拉关闭仅从顶部拖动区域开始；内容滚动不转译成关闭，底部按钮与选词不触发关闭。
- 没有待处理写入且全部变更已保存时直接关闭；不例行弹“是否保存”。Close 本身不撤销已提交的评分。

HIG Sheets 的按钮表将 Cancel/Close 描述为退出而不保存，Done 为完成或显式保存后退出。本页采用**即时持久化的关闭语义**：Close 不触发新的保存，也不撤销之前已保存记录；因此不标成“取消本组”，不暗示整组回滚。需要舍弃尚未保存操作时另给明确选项。[H12]

### 2.3 390×844 基准几何

下表为**设计验收示例**，假设顶部安全区 47、底部 34；这两个值只用于画板，不允许在产品代码硬编码。浏览器工具栏存在时，实际 CSS 视口可能更小，必须重新计算。

| 区域 | 坐标或尺寸 | 说明 |
|---|---|---|
| 设备画板 | 390×844 | 1× 逻辑画板 |
| Sheet 顶部 | y=55，即 47+8 | Sheet 高 789 |
| 抓手区 | y=55…99，高 44 | 抓手居中，不与顶栏控件重叠 |
| 导航栏 | y=99…143，高 44 | 高度不含系统安全区 |
| 内容滚动区 | y=143…730，高 587 | 唯一主体滚动区 |
| 默认底栏 | y=730…844，高 114 | 12 上内边距 + 56 按钮 + 12 下间距 + 34 安全区 |
| 正文左右边距 | 20 | 内容宽 350 |
| 三按钮网格 | 两个 12 间距，三列等宽 | 每列约 108.67，按钮高 56 |

在 State 2 中底栏仍保留相同高度；按钮从三档变为“下一词”，避免页面整体上下抖动。文本放大时该高度可增长，不得固定裁切。

### 2.4 安全区与单一滚动所有权

HIG 原文：“Respect system safe areas, margins, and guides”。本页背景可到边缘，交互内容必须在可用安全区域内。[H04]

实现原则：

1. 使用 `viewport-fit=cover`、`env(safe-area-inset-*)` 和动态视口；允许用户缩放。
2. 顶部安全区由 Sheet 外部 top gap 或全高容器内 padding **二选一**负责，不重复加两次。
3. 底部安全区由学习底栏负责，父应用的 Tab 安全区不参与学习 Sheet 布局。
4. Header、Footer 在 grid 中占位；主体 `min-height:0; overflow-y:auto`，不依赖 fixed Footer 遮住文本再补不准确的 padding。
5. 手机父页面锁滚动，记录其位置；关闭后恢复。模态 Teleport 到独立层，底层 app 设为 inert。
6. 文本放大或横屏导致内容区不足 160 时，将底栏移入同一滚动流；不得让三行按钮和顶栏吃掉全部阅读区域。

CSS 安全区来自浏览器环境值，矩形无遮挡视口可能返回 0；因此 0 是合法值，不要一律补成“iPhone 47/34”。[MDN：CSS env()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env)

### 2.5 Navigation Bar

| 元素 | 规格 [产品] | 行为 |
|---|---|---|
| 导航栏 | 默认高 44，左右内边距 12 | 大字模式允许增高或分行，不截断进度和关闭 |
| Leading | `xmark` 18，44×44 热区，Plain | 可访问名“关闭学习，保留已保存进度”；不是返回箭头 |
| Center | 进度胶囊 min-width 112、高 32，最大宽不挤占两侧按钮 | `book.closed` 14 + 7/15，数字等宽；下面 3 高进度条 |
| Trailing | `ellipsis` 20，44×44 热区，Plain | 名称“学习选项”；不是无意义齿轮装饰 |
| 导航身份 | 对话框标题“六级真题核心词汇学习” | 可视短提示“本组完成”或进入时的短标题，不能只让读屏读一串数字 |

胶囊内部：水平 padding 12，图标与数字间距 6；数字用 Subheadline 15/20、Semibold；进度条 Track 使用独立填充 Token、Fill 使用强调色，圆角 1.5。进度胶囊本身不可点击，不伪装额外设置入口。

顶栏用 `44px minmax(0, 1fr) 44px` 的对称三列，中间胶囊在中列居中；在 390 宽、左右各 12 的基准中，未计列间距时中列宽 278，实际需再减去两处 gap。若改用文字“关闭”，左右列同步扩大；大字放不下时依第三章字体与字阶契约换行。

`role=progressbar` 只设置在一个元素上，包含 `aria-valuemin=0`、`aria-valuemax=total`、`aria-valuenow=completed`。分母为 0 时显示“正在准备”，不产生除零比例。不得把词书总进度与本组进度放在同一胶囊里。

更多内容限制为本任务所需：发音偏好、美音/英音、字号、交互提示。主题跟随全站 Warm Paper 浅色，不随操作系统深色切换；不得另设局部皮肤。紧凑屏在**同一 Sheet 内**切到选项子页，顶部用“返回学习”；宽屏可用锚定按钮的短 Popover。底层学习状态和滚动位置均保留，不叠第二张 Sheet。[H07][H11][H12][H23]

### 2.6 Hero Word Area

State 1 的 Hero 组中心位于主体可用高度约 **38.2%** 处，是项目采用的视觉构图选择，HIG 没有黄金分割规定。按上述画板，组中心约 y=367。尺寸不足时采用正常内容流，优先保证完整阅读。

Hero 顺序与间距：

```text
单词：Large Title，默认 34/41，Semibold
  ↓ 8
音标 + 口音标记 + 发音按钮：行最小高 44
  ↓ 12
真题义项考频徽标：默认高 28，Caption 1 12/16
  ↓ 24
回忆提示：先回忆词义，再选择熟悉程度。
```

- 默认只显示当前偏好的一个发音按钮；美/英口音在学习选项中选择。不得每到下一词强制重置偏好为美音。
- Speaker 图标 20，视觉圆底 36，热区 44；热区不能与音标、考频操作重叠。
- 音标与播放间距 8；音标为空时不显示空斜线或伪造音标；另一口音可用时标明实际播放口音。
- 考频胶囊为低强调内容标签：前后 padding 10，图标与文案 gap 4。不套红色通知 badge，不播放火焰动效。
- 考频未知则不展示数字，State 2 中可显示“考频未标注”。频次不推导“必考”“高频第一名”等未有依据的等级。
- Hero 长词允许换行，优先保留完整拼写；不通过无限缩小字体适配。音标 `overflow-wrap:anywhere`，独立行不挤压播放按钮。

### 2.7 State 2 详情层级

展开后，Hero 进入正文顶部，容器上内边距 24，单词字阶保持，不同时缩字与移动。后续内容：

1. 自评状态：Footnote，距离 Hero 16；“修正自评”热区至少 44。
2. 义项列表：每项“词性 + 中文释义”，项间 12；默认完整展示，不将 12 个义项做横向轮播。
3. 考频与来源说明：与上一组间隔 24；完整说明可在当前区域内展开。
4. 第一条例句：优先 exam，其后保持现有排序；来源、播放、英文、中文分别成层。
5. “更多例句（N）”：高至少 44，原位展开；关闭多余例句前若焦点在其中，先移回展开按钮。
6. “加入生词本”：Gray/Tinted 次级按钮，高 50；成功变为“已加入生词本”，不跳页。

例句容器左右 padding 16、上下 16、圆角 16；来源与英文间距 12，英文与中文间距 8。例句英文及释义使用实底，不在文字背后放动画或强模糊。

例句按自身 `type` 显示“真题例句”或“例句”；原声按钮可访问名随之变化。来源为空则省略该行，不能凭全书标题补造具体考期。

---

## 第三章：Claude 暖纸色彩与印刷排版

本章与[词汇模块 IA 规范](ia_vocabulary_module_specification.md)的视觉契约同步；取代 v1.0 系统蓝灰、自动深色和英文默认无衬线指令。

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

### F. 图标与交互结构延续

HIG 原文：“Use variable color for change, not depth.” 层次用 Hierarchical，播放活动可以用 Variable color；二者不互相替代。[H09]

| 用途 | 原生 SF Symbol 设计名 | 模式 | Web 现有库对应建议 |
|---|---|---|---|
| 关闭 | `xmark` | Monochrome | Lucide `X` |
| 学习选项 | `ellipsis` | Monochrome | `Ellipsis` |
| 本组进度 | `book.closed` | Hierarchical | `Book` |
| 发音 | `speaker.wave.2` | Hierarchical；播放时局部活动 | `Volume2` |
| 例句播放 / 停止 | `play.fill` / `stop.fill` | Monochrome | `Play` / `Square` |
| 收藏 / 已收藏 | `bookmark` / `bookmark.fill` | Monochrome / Palette | `Bookmark`，选中配文字 |
| 完成 | `checkmark.circle.fill` | Palette：暖橄榄语义色与暖灰填充层 | `CircleCheck` |
| 重试 | `arrow.clockwise` | Monochrome | `RotateCw` |

SF 名称是原生设计语义参考；本次 Web 实现复用现有 Lucide 矢量库，统一约 1.75 的项目描边和视觉重量。不是把 Lucide 命名为 SF Symbols，也不为相似度新增位图图标库。若未来采用 Apple 符号资源，需单独确认目标平台、可用性与使用条款。[H09]

默认图标 18/20，匹配相邻文字重量；进度辅助图标 14。点击区域与图形尺寸分离。装饰 SVG `aria-hidden=true`；按钮提供完整动作名称，不能让读屏读出 `speaker.wave.2`。

---

## 第四章：交互微动效、手势与反馈

### 4.1 三档自评控制区

采用**三个等宽、独立的 Tinted / Gray 大按钮组成的操作组**，不是带持久选择态的 Tab 或 Radio。外层可有统一胶囊式视觉轮廓，但子项各自有间隔和点击区域。

HIG Segmented Controls 允许 momentary action segments；因此三档并非原则上不能使用分段组件。本页选择独立按钮，是为清楚表达“一次评分动作”，避免与美音/英音这种持久选项混淆。两类不能混在同一分段控制中。[H13]

| 属性 | 工程值 [产品] |
|---|---|
| 默认按钮尺寸 | 三列等宽、最小高 56；最小宽 44 |
| 横向间距 | 12 |
| 圆角 | 16；不为了胶囊外形牺牲文字空间 |
| 标签 | 17/22 Semibold；认识／不确定／不认识 |
| 内边距 | 水平至少 12，垂直至少 12，必要时增高 |
| 小屏 / 大字 | 改为满宽单列；每项最小高 56，文字可两行 |
| State 2 下一词 | 满宽，最小高 56，Filled 主按钮 |
| 次级收藏 | 满宽或内容区宽，最小高 50，Gray/Tinted |

按钮常态为 `scale(1)`。指针按下时**内部视觉层** `scale(.96)`，80ms 收缩；外层 button 热区保持不变。松开约 160ms 返回；移动超出按钮、`pointercancel` 或滚动接管时取消，不提交动作。

HIG 原文：“Always give a custom button a press state”。0.96、80ms、160ms 为任务与项目参数，不是 HIG 标准数值。[H10]

| 状态 | 视觉 | 语义与行为 |
|---|---|---|
| Normal | 正常底色与 `label` 标签 | `<button type=button>` |
| Pressed | 内部缩放 0.96 + 轻度底色加深 | 保持外层命中面积，pointerup/click 才提交 |
| Focus-visible | 2px focus 环，offset 3 | 不以颜色或缩放独自表示焦点 |
| Saving | 所选按钮内局部 spinner +“正在保存” | 三个评分按钮锁定重复操作，容器 `aria-busy=true` |
| Disabled | 中性底、禁用文字；无按压动画 | 原生 `disabled`；附近说明不可用原因 |
| Error | 返回可操作状态，旁边短错误及重试 | 不依赖红色；不自动改变评分 |

不要将整个底栏直接 opacity .45：它会同时削弱必要说明、错误和焦点可见性。

四类样式的页面分工：**Filled** 只用于下一词、完成及入口开始；**Tinted** 用于认识/不确定的轻状态底和发音；**Gray** 用于次级收藏；不认识使用暖陶土 Tinted 浅底；**Plain** 用于顶栏、更多例句、修正与重试。样式名是本项目采用的按钮配置分类，本地 Buttons 文件没有给出四套统一 HEX 或圆角参数。

### 4.2 动效参数表

HIG 原文：“Keep feedback animations brief and precise”。规范也建议避免频繁自定义交互的过度动画，并尽量允许取消。故本页不在每次评分播放成功徽章或大范围翻牌。[H14]

| 动作 | 参数 [产品] | 目的与中断规则 |
|---|---|---|
| 手机 Sheet 出现 / 关闭 | 320ms / 240ms；初次从底部位移 | 父层不同时大幅缩放；关闭中停止音频 |
| 宽屏 Form Sheet 出现 | 180ms opacity + y 8→0 | 不从屏幕底部飞越整屏 |
| State 1→2 原位展开 | Spring `mass=1, stiffness=260, damping=30`；默认初速度 0，阻尼比约 0.93；目标约 420ms 内视觉稳定 | 只在需要移动 Hero 时做一次；用户滚动立即完成布局，不抢滚动 |
| 展开文本 | opacity 0→1，140ms；无逐字出现 | `revealed` 提交成功后开始；不延迟可操作状态 |
| 下一词 | 120ms 短淡出淡入；不从远处飞入 | 老音频先取消；新词写入成功再替换 |
| 进度 Fill | 180ms width / scaleX ease-out | 数值立即更新；动画仅表现已有真实值 |
| 更多例句 | 180ms 高度变化或 FLIP | 不改变已读段落的可视锚点 |
| 横滑取消回弹 | Spring 同上，初速度取释放手势 | 不触发评分，偏移回 0 |
| 播放状态图标 | 波纹层 900ms 一周期、opacity .35→1；最多两圈，扩展不超过 4 | 仅实际播放，控件周边预留空间 |

物理参数采用 `x'' + (damping/mass)x' + (stiffness/mass)(x-target)=0` 定义。阻尼比 `30/(2√260)≈0.93`；“420ms”是验收参考稳定窗口，不是该方程固定结束时间。不得同时声称给定弹簧参数就具有严格恒定时长。

工程可采用已有可靠弹簧实现，或生成 WAAPI keyframes；无需为这一页面引入大型动画框架。无弹簧支持时用 `280ms cubic-bezier(.2,.8,.2,1)` 降级，并标明是近似。FLIP 只移动容器/锚点，不长时间非等比缩放正文。

### 4.3 Reduced Motion

当 `prefers-reduced-motion:reduce`：

- 取消 Sheet 长距离平移、Hero 位置弹簧、卡片横移装饰和 Active Scale，使用即时布局或不超过 100ms 的淡变。
- 进度数值与 Fill 直接更新。
- 声波扩散、呼吸及持续脉动关闭；以静态停止图标和“播放中”表达状态。
- 横滑仍可被识别，但不要求用户观看回弹；按钮始终可替代。
- Spinner 可改静态“正在加载”，不得靠旋转才表达加载状态。
- 任何系统偏好改变立即生效，不影响学习记录。

本地 Accessibility 明确要求 Reduce Motion 时降低自动和重复动画、缩放及 z 轴变化。[H03]

### 4.4 手势规范与仲裁

HIG 原文：“Supplement standard gestures, don't replace them”。自定义手势只能作为高频动作的补充，所有任务仍可由按钮、键盘与读屏完成。[H16]

#### A. 点按与长按

- State 1 点击三档自评即评分后展开；**整卡任意点击不翻页、不评分**，避免点击音标、播放或选词时误触。
- 不新增“点任何空白都认识”的隐形热区。若后续加入“查看释义”，必须新增无评分揭示分支及持久化字段；不能暗中映射 `rate('again')`。本版不加入该分支。
- State 2 释义与例句允许原生长按选取/复制；不自定义抢占系统文本菜单。
- 长按、双击均不改变队列。声音、更多例句、收藏的点击事件不冒泡成卡片手势。

#### B. 横向轻扫评分 [可选增强，修正能力完成后启用]

| 参数 | 规格 [产品] |
|---|---|
| 范围 | 仅 State 1 的 Hero 非交互区域，单指 |
| 映射 | 右滑＝认识 `good`；左滑＝不认识 `again`；不确定用中间按钮 |
| 起始排除 | 视口左右各 24 的边缘、所有控件、文本选区、当前浮层 |
| 锁定 | 位移至少 12 且 `abs(dx) > 1.5 × abs(dy)` 才确认为横向 |
| 提交 | 松手时 `abs(dx) ≥ max(80, .25 × cardWidth)`；v1 不设仅靠速度触发的捷径 |
| 预览 | 轻移最多 48，显示“松开：认识/不认识”；不提前写记录 |
| 取消 | 未到阈值、第二指加入、pointercancel、方向转为竖向，均回原位 |
| 成功 | pointerup 后执行与按钮相同的评分事务，再原位展开；不飞走直接下一词 |

中文 LTR 版本固定上述方向，首次可通过“学习选项→交互提示”发现；若未来支持 RTL，应重审提示与方向，不能只镜像画面而不改文案。使用 `touch-action:pan-y pinch-zoom` 的专门 Hero 区域，正文维持原生滚动与缩放。

#### C. Sheet 下拉关闭

- 只在抓手区域识别单指向下拖动；锁定阈值 12，且 `dy > 1.5 × abs(dx)`。
- 释放时 `dy ≥ max(96, .18 × sheetHeight)` 才申请关闭；不足则回弹。
- 关闭资格由容器统一判断，手势组件只 emit `request-close('drag')`。
- 写入中不能半途卸载容器：记录 `closeRequested`，显示“正在保存”；写入成功后关闭，失败后保留页面并给出明确选项。
- 如保存持续超过 5 秒，显示局部“保存尚未完成”；提供继续等待或取消未提交写入的明确路径。取消后需等待事务确认为 abort，再允许离开，不能让晚到回调重新修改已关闭会话。
- 内容中上拉/下拉、例句选区和浏览器边缘手势均不转为 Sheet dismiss。
- 系统/浏览器返回若接入应用历史，按“关闭局部选项→申请关闭学习”的顺序；不得同时由 popstate 与自定义栈各处理一次。

上述距离和 5 秒提示阈值是项目参数，不是 UIKit 原生手势阈值。

### 4.5 反馈与关闭确认

| 场景 | 反馈位置 | 文案 / 行为 |
|---|---|---|
| 自评保存成功 | 当前词义上方 | “自评：不确定 · 稍后再认一次”，无需 Toast 与成功音 |
| 收藏成功 | 收藏按钮及附近 | “已加入生词本”，保持页面 |
| 评分失败 | 自评控制区附近 | “自评未保存，请重试。” |
| 推进失败 | 下一词按钮上方 | “进度未保存，当前词已保留。” |
| 音频失败 | 对应播放控件附近 | “原声暂不可用，重试”，不阻塞评分 |
| 整组完成 | 同一 Sheet 内容区 | 完成标题与真实词数，主按钮“返回词书” |
| 全部变更已保存时关闭 | 不弹确认 | 退出后词书入口显示“继续本组” |
| 关闭会丢失未保存变更 | 一次有明确动作的确认 | 明确指出只丢失当前未保存操作，既有记录保留 |

对于用户主动关闭涉及多个处置选项的情况，优先 Action Sheet 式 confirmation：“重试保存并关闭／放弃未保存变更／取消”。它取代局部选项界面，暂停学习控件，不叠第二个独立学习 Sheet。[H11][H12][H18]

Alert 保留给真正意外且需要立即处理的错误，或只有“放弃／取消”的数据丢失确认；不能为普通学习退出弹出例行 Alert。一次最多一个确认界面，屏幕阅读器焦点限制于该界面。[H17]

### 4.6 触觉映射与 Web 降级

HIG 原文：“Use system patterns only for their documented meanings”。因此不能将认识/不认识简单映射成 Success/Error。[H15]

| 事件 | 原生 HIG 模式及含义 | Web 规格 |
|---|---|---|
| 口音选项改变 | Selection：值变化 | 原位选中态；支持时可做一次弱振动增强 |
| 卡片/Sheet 回到挡位 | Impact Light / Soft：轻物体碰撞 | 短回弹或静态到位；不是每个普通点击都触发 Impact |
| 一组完成且保存成功 | Notification Success：任务完成 | 完成图标与文字；可选一次振动增强 |
| 未保存离开确认 | Notification Warning：产生警示 | 文字说明为必需，触觉可选 |
| 真正持久化失败 | Notification Error：错误 | 错误文本、重试；可选一次振动增强 |
| 认识／不确定／不认识 | 普通自评，不是成功/警告/错误 | 默认只有按压与原位反馈，不分别震动惩罚用户 |

本地 HIG 描述 Success/Warning 各 2 pulses、Error 4 pulses、Impact/Selection 各 1 pulse，但未给出脉冲时长。**禁止据此编造“Apple 标准 vibrate 毫秒数组”。**[H15]

iOS Safari 的 Vibration API 当前兼容资料标为不支持；安装为 PWA 不应被当作获得 Core Haptics 的保证。现有 Vue Web 以视觉、文字为基线，`navigator.vibrate` 只能在能力存在、用户允许且页面已交互时尝试；返回 true 也不作为“用户实际感知振动”的证据。[MDN 兼容数据](https://github.com/mdn/browser-compat-data/blob/main/api/Navigator.json)、[Vibration API 行为](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate)

可选 Web 弱振动仅使用短单次项目参数如 10ms，默认不启用，不模仿 Apple Notification 波形；不支持时静默 no-op。不能通过隐藏开关、频繁设备调用或权限诱导获取触感。原生壳若后续提供 bridge，再按事件语义使用系统模式。

### 4.7 单词与例句音频 UX

#### 播放控制

- 首次入场、揭示释义、切换词和恢复会话均不自动发声；用户点击才播放。
- 单词播放按钮用 speaker；例句播放按钮用 play；本版沿用现有“再次点击停止、下次从头播放”的短音频行为，因此播放中使用 stop 图标，**不显示尚未实现暂停续播语义的 pause 图标**。
- 每个播放控件命中区至少 44×44；例句按钮固定在该例句来源行末端，来源可换行，按钮不能挤小。
- 全页只有一个声音源：单词、另一口音、例句和 TTS 互斥。新播放先取消旧加载、音频与系统发音。
- 展开例句、收藏与评分不弹出全屏播放器。用户仍能阅读和操作底栏。
- `playing` 期间仅波纹/活动层动；loading 不显示声波，以免误导为正在发声。
- 不改变用户系统音量，不用评分音效盖住原声。浏览器接管系统路由与中断，本页不声称能调用 `AVAudioSession`、`MPVolumeView`。[H19]

#### 媒体状态

| 状态 | 控件与文字 | 可用动作 |
|---|---|---|
| idle | Speaker / Play | 播放 |
| loading | 同位置 spinner；可访问名“取消加载” | 停止当前加载，学习仍可继续 |
| playing + recording | Stop + 局部波纹；“原声播放中” | 停止 |
| playing + speech | Stop；“系统发音”标识，仍可显示有限活动 | 停止 |
| ended / stopped | 恢复 idle | 重播 |
| error | 原控件变重试图标，附近短解释 | 重试；不强制退出 |
| unavailable | 文本“暂无原声”；若单词可合成可另显示系统发音按钮 | 没有来源就不挂空请求 |

旧实现的 `fallback` 混合了播放来源与播放状态。当前已拆分的目标模型必须继续保持 `phase` 与 `source`，使用实际 `onstart/onend/onerror` 收敛状态；不能一旦 fallback 就永远显示播放中。[MDN：SpeechSynthesisUtterance end](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisUtterance/end_event)

#### 加载、失败与来源

1. 用户点击即显示按下与加载反馈；若 150ms 内完成加载，可避免闪烁 spinner，但状态语义仍立即改变。[产品]
2. 维持现有每候选最多 3 秒、整次约 6 秒的等待上限作为当前实现基线；总超时不无限重试。
3. 优先选择用户偏好的口音录音。若换成另一口音，控件和音标同步标明实际口音；如果拿不到实际口音，只标“原声”，不伪称“美音”。
4. 单词录音失败可尝试系统发音，显示“原声暂不可用，已使用系统发音”；无法确认已经开口时先显示“正在启动系统发音”。
5. 例句录音失败保留英文、译文与重试，不用 TTS 冒充原声。
6. 回调绑定 `sessionId + vocabularyId + playbackGeneration`；快速换词后旧请求不得更新新词状态或迟到发声。
7. 当前例句 key 应使用稳定 ID；原数据无 ID 时由词 ID + 原始数组索引构造，排序前建立，不能使用展开后列表的可变索引。
8. 点击下一词即停音；若推进失败，仍保留当前词但保持静音，可由用户重播。
9. 关闭、卸载、页面隐藏时停音；返回保持暂停。设备来电/浏览器中断后不得无条件恢复语音。本任务不是后台音乐播放器。
10. 听力工作台等应用内其他播放器应接收全局音频互斥通知，避免背词 Modal 打开后仍有背景听力。

### 4.8 焦点、读屏与键盘

- Sheet 使用 `role=dialog`、`aria-modal=true` 与有意义标题；隐藏父层不可访问，但 Teleport 出去的对话框不能同时被设 inert。
- 入场焦点移到当前单词标题，设置 `tabindex=-1`；Tab 从可操作控件顺序移动。不要将含多个按钮的整张卡片设为 role=button。
- State 1 的释义和例句用条件渲染排除，不能只设置 opacity 0。
- 评分揭示后焦点移动到“词义与例句”标题；通过短 `aria-live=polite` 播报“已记录：不确定，词义已展开”，不一次朗读所有例句。
- 下一词成功后聚焦新单词，完成后聚焦完成标题或“返回词书”；关闭后回到打开它的词书按钮/词表词条。
- 播放状态只播报启动、失败、停止等事件，不随波纹周期或每帧朗读。
- 保留 1/2/3 自评快捷键，但仅在学习区域焦点有效、无弹出选项、无组合键、无输入/选区时响应；忽略按键重复与输入法 composing。
- Enter/Space 优先由焦点按钮处理。仅当前卡片标题聚焦且 State 2 时可作为“下一词”；正文滚动时 Space 仍用于滚动，不全局抢占。
- Esc 先关闭学习选项或确认，再申请关闭任务；不覆盖浏览器/系统 Command 快捷键。

---

## 第五章：组件解耦与前端落地

### 5.1 组件树与职责

```text
VocabularyView.vue / VocabularyTaskHost  双轨入口、恢复上下文、唯一任务宿主
├── ShanbayBookCard.vue                   B 轨道行动卡；不拥有搜索、词表或 Modal
└── ShanbayStudyModal.vue                 薄容器 / 任务协调者
    ├── StudySheetShell.vue               响应式 Sheet、安全区、焦点、关闭
    ├── StudyNavBar.vue                   标题、关闭、进度胶囊、学习选项
    ├── WordFlashcard.vue                 Hero、回忆提示、横滑意图
    │   └── WordBreakdownView.vue         义项、来源、例句、收藏
    │       └── StudyAudioButton.vue      统一媒体控件
    ├── StudyActionBar.vue                三档评分 / 下一词 / 完成出口
    └── StudyCompletionView.vue           本组统计

useShanbayStore                           学习会话与事务调度
useStudyAudio                            单播放器、来源、状态与取消
useStudyPresentation                     显示偏好、媒体查询、滚动锚点
useStudySheet                            顶层模态所有权、焦点、关闭请求
```

后面四个辅助组件/composable 可按复杂度合并实现；用户要求的四个主体子组件必须有独立职责。**子组件不直接 import 学习 Store，不读写 IndexedDB，不各自创建 Audio 实例。**

### 5.2 共享类型契约

以下是目标接口草案，属于新增实现指导，不是现有 API。

```ts
type StudyPhase = 'hidden' | 'revealed' | 'complete'
type StudyRating = 'good' | 'hard' | 'again'
type StudyMutation = 'idle' | 'rating' | 'correcting' | 'advancing' | 'closing'
type Accent = 'us' | 'uk'
type CloseSource = 'button' | 'drag' | 'escape' | 'history'

interface StudyActionContext {
  sessionId: string
  vocabularyId: string
  revision: number // 拒绝旧卡片/重复动作
}

interface StudyProgressVM {
  completed: number
  total: number
  repeated: boolean
}

interface StudyAudioVM {
  key: string | null
  phase: 'idle' | 'loading' | 'playing' | 'error'
  source: 'recording' | 'speech' | null
  requestedAccent: Accent | null
  actualAccent: Accent | 'unknown' | null
  message: string | null
}

interface StudyExampleVM {
  id: string
  kind: 'exam' | 'general'
  sourceLabel: string | null
  englishParts: ReadonlyArray<{ text: string; isTarget: boolean }>
  chinese: string | null
  hasRecording: boolean
}

interface WordBreakdownVM {
  senses: ReadonlyArray<{ pos: string; definition: string }>
  frequency: number | null
  frequencyLabel: string // 真题义项考频；不可混成整词考次
  examples: ReadonlyArray<StudyExampleVM>
}
```

`phase` 从学习会话派生；`mutation` 从持久化动作派生；收藏保存另用 `notebookStatus`，避免一条 `busy` 把播放、关闭、设置全部无理由锁死。具体能否离开由未完成写入集合判断。

### 5.3 `StudyNavBar.vue`

**职责：** 显示任务身份、真实本组进度，发出关闭和选项意图。

```ts
defineProps<{
  title: string
  progress: StudyProgressVM
  preparing: boolean
  closePending: boolean
  optionsOpen: boolean
}>()

defineEmits<{
  'request-close': [source: 'button']
  'open-options': []
}>()
```

- 不自行计算词序或 `completedIds`。
- `total=0` 使用准备态，不渲染无效 progressbar。
- `closePending` 显示关闭请求已接收；不重复 emit 多个并行关闭。
- 胶囊仅显示，不新增点击行为。

### 5.4 `WordFlashcard.vue`

**职责：** 稳定 Hero、两阶段布局、发音意图、可选评分手势；详情通过 slot 组合。

```ts
defineProps<{
  context: StudyActionContext
  phase: 'hidden' | 'revealed'
  word: string
  ipa: string | null
  accent: Accent
  frequency: number | null
  audio: StudyAudioVM
  gesturesEnabled: boolean
  interactionLocked: boolean
  reducedMotion: boolean
}>()

defineEmits<{
  'request-word-audio': [context: StudyActionContext, accent: Accent]
  'request-stop-audio': []
  'request-rate': [context: StudyActionContext, rating: StudyRating, via: 'swipe']
}>()
// slot: breakdown；仅 phase === 'revealed' 时挂载
```

- 只传回动作，不自行 `session.revealed=true`。
- 保持 Hero DOM 身份直到真正换词；`key` 使用 `vocabularyId`，不能用 `phase` 导致重建。
- 修正自评不会重置正文滚动或重播音频。
- 指针监听在卸载、pointercancel 时解除；不把整个滚动区域设置 `touch-action:none`。

### 5.5 `WordBreakdownView.vue`

**职责：** 语义内容、例句列表、来源说明、评分修正入口和收藏表现。

```ts
defineProps<{
  context: StudyActionContext
  data: WordBreakdownVM
  rating: StudyRating
  correcting: boolean
  examplesExpanded: boolean
  audio: StudyAudioVM
  notebookStatus: 'idle' | 'saving' | 'saved' | 'error'
  notebookMessage: string | null
  mutationError: string | null
}>()

defineEmits<{
  'update:examplesExpanded': [expanded: boolean]
  'request-example-audio': [context: StudyActionContext, exampleId: string]
  'request-stop-audio': []
  'request-add-notebook': [context: StudyActionContext]
  'request-correct-rating': [context: StudyActionContext, rating: StudyRating]
}>()
```

- 不直接暴露远程 URL 给按钮；容器通过稳定 ID 在可信资产中解析。
- 英文片段沿用现有 `shanbayExampleParts()`，使用文本节点和 `<mark>`，不直接 `v-html` 注入原始标签。
- 展开状态由容器保存；切词才重置，不因音频状态刷新而丢失。
- 空义项显示“暂无释义”；空例句显示“暂无例句”，照常允许推进。来源和译文缺失只影响对应区域。
- “已加入”是成功状态，不通过灰到不可读的禁用样式表达；保留可读文字。

### 5.6 `StudyActionBar.vue`

**职责：** 显示当前阶段的动作集合，维持按钮稳定与保存反馈。

```ts
defineProps<{
  phase: StudyPhase
  context: StudyActionContext | null // complete 时为 null
  mutation: StudyMutation
  pendingRating: StudyRating | null
  selectedRating: StudyRating | null
  error: string | null
  isFinalCandidate: boolean
}>()

defineEmits<{
  'request-rate': [context: StudyActionContext, rating: StudyRating, via: 'button']
  'request-advance': [context: StudyActionContext]
  'request-finish': []
}>()
```

- hidden 显示评分组；revealed 显示下一词；complete 显示“返回词书”。
- 仅当队列只剩当前词且最终评分为 good 时可将主按钮写成“完成本组”；hard/again 仍会复现，不能提前显示完成。
- 重试分别重发失败动作，不能通过“下一词”无意重复上一次评分。
- 评分是动作组 `role=group`，不使用 `role=tablist`。美音/英音选择则可以采用独立的 radiogroup/分段选项。

### 5.7 Store、存储与媒体改造

| 改造 | 约束 | 优先级 |
|---|---|---|
| `rate/advance/close` 返回明确成功结果 | 保留当前 discriminated union 返回值；所有调用者按成功/失败处理，不能仅 await 后无条件推进 | P0 |
| 每个评分/推进携带 context + revision | 检查 session、词 ID、当前 revision；过期事件 no-op 或返回 stale，不影响新卡片 | P0 |
| 原子写入评分与揭示 | 保留 `recordShanbayStudyRating` 的单事务设计，防刷新后重复计数 | P0 |
| 保存修正基线 | 本次评分前 progress 快照、原始 rating、最终 rating、事件身份随 session 持久化；用于同一轮的替换计算 | P1 |
| `correctRating()` | 同事务替换评分与当前记录，计数不增加；刷新后仍可修正；跨标签需按 revision 在事务内校验 | P1 |
| `advance()` 成功后才 reset view | 当前已有依结果判断的推进逻辑；继续保证失败保留原视口，仅成功后重置 | P0 |
| `closeRequested` 与未提交取消 | 关闭时等待真实事务结果；若取消未提交事务，明确 abort；禁止保存 Promise 未决就卸载并遗留写入 | P1 |
| 会话视图快照 | 持久保存词 ID、phase；额外保存例句展开、正文锚点；音频只保存偏好，不恢复 playing | P1 |
| 词表单词临时学习 | 保留现有 suspendedSession 恢复机制；关闭后回到触发词条及原列表位置 | P0 |
| 音频状态标准化 | phase/source 分离，补 TTS start/end/error，稳定例句 key，统一应用内互斥 | P1 |
| 旧会话兼容 | 新字段可缺省；旧 revealed 卡片不再自动重评分；无修正快照时显示“此记录暂不支持修正”并禁用该轮横滑入口 | P1 |

返回值草案：

```ts
type StudyResult =
  | { ok: true; revision: number }
  | { ok: false; kind: 'storage' | 'stale' | 'aborted'; message: string }

// 容器中的动作次序
const result = await store.advance(context)
if (!result.ok) return // 保留当前词、更多例句、scrollAnchor
audio.stop()
resetPerWordView()
await nextTick()
focusCurrentWordOrCompletion()
```

实际点击下一词时先停音；上面的成功后 `stop()` 作为幂等清理保留。刷新恢复到 State 2 时读入已有 rating，不再次触发保存或 Success 反馈。

### 5.8 词书入口 `ShanbayBookCard.vue` 的配套调整

- 标题使用 Headline 17/22；副标题 Footnote 13/18，显示“1,854 词 · 2,984 条真题例句”。4,839 的音频相关统计放到词书说明，不占据学习页面。
- 首次“开始学习”，有队列时“继续本组”；按钮 min-height 50，采用与学习页相同主操作 Token。
- 批次保留现有 10/15/20/30 词，用户在入口选择；打开会话后不能因修改入口设置改变当前分母。
- 普通词书搜索结果仍可查看释义。点击词条进入单词学习不代表一次独立盲回忆，不能拿这一动作作记忆测验准确率依据。
- 当前 `category=simple` 会被视作 mastered，且 `stats.started` 包含它；需区分导入初始状态与用户在本机学习记录，避免首次打开显示“你已学过”并不真实的数量。主进度、筛选与候选均按 Hub 规范采用本机记录；初始分类仅在词书说明中展示，不混入本机已学。
- 关闭学习恢复 B 轨道原入口/词条的焦点、搜索条件、分页和位置；添加生词提交后更新共享成员索引，沿用 `notebook` emit 通知父层。行动卡的搜索、分页、列表和 Modal 按 Hub 新规范移出。

### 5.9 样式实现骨架

下例只展示容器与安全区结构；主题值取第三章 Token，实际断点由可用高度和文字大小共同决定。

```css
.study-overlay {
  position: fixed;
  inset: 0;
  block-size: 100vh;
  block-size: 100dvh;
  display: grid;
  place-items: end center;
  background: var(--study-scrim);
  --study-safe-top: env(safe-area-inset-top, 0px);
  --study-safe-bottom: env(safe-area-inset-bottom, 0px);
  --study-top-gap: calc(var(--study-safe-top) + 8px);
}
.study-sheet {
  inline-size: 100%;
  block-size: calc(100% - var(--study-top-gap));
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  overflow: hidden;
  border-radius: 28px 28px 0 0;
  background: var(--study-surface);
  color: var(--study-label);
}
.study-grabber-zone { min-block-size: 44px; }
.study-nav { min-block-size: 44px; }
.study-scroll {
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-inline: max(20px, env(safe-area-inset-left, 0px))
                  max(20px, env(safe-area-inset-right, 0px));
}
.study-actions {
  padding: 12px 20px calc(12px + var(--study-safe-bottom));
}
.study-rating-group {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.study-action {
  min-inline-size: 44px;
  min-block-size: 56px;
  font-size: 1.0625rem; /* 基准 root=16px 时 17px；应用字号映射可覆盖 */
  line-height: 1.2942;
}
@media (min-width: 768px) and (min-height: 600px) {
  .study-overlay { place-items: center; }
  .study-sheet {
    inline-size: min(560px, calc(100% - 64px));
    block-size: min(760px, calc(100% - 64px));
    border-radius: 28px;
    box-shadow: var(--study-shadow);
  }
  .study-grabber-zone { display: none; }
  .study-sheet { grid-template-rows: auto minmax(0, 1fr) auto; }
  .study-actions { padding-bottom: 12px; }
}
.study-sheet[data-large-text="true"] .study-rating-group {
  grid-template-columns: 1fr;
}
@media (prefers-reduced-motion: reduce) {
  .study-motion, .study-button-visual, .study-audio-wave {
    animation: none;
    transition: none;
    transform: none;
  }
}
```

注意：短高全屏与极大字模式还需按 2.1/2.4 实现，不能只复制该片段就声称覆盖所有场景。组件布局必须以 `min-height` 为主；不要对全部元素使用 `transition:all`。

### 5.10 实施顺序

1. **P0：稳定契约和静态布局。** 修正结果返回值、数字口径、媒体标签；拆四个主组件；落实安全区、字阶、Warm Paper 皮肤、等权自评和可访问焦点；已实现契约保留而非重建。
2. **P1：可恢复的精细交互。** 修正自评、关闭事务、音频状态、例句锚点；加入克制动效与 Reduced Motion。
3. **P2：可选操作增强。** 完成真机误触验证后开启横滑评分与下拉关闭；无触觉平台维持相同功能。任何手势未通过验收，不影响按钮主流程交付。

设计重构阶段保留现有 7天/1天/6小时调度间隔、组末复现及生词本联动；候选词的本机状态解释按 Hub 新规范明确调整，不清除已有本机记录。其他调度变更另立任务。

### 5.11 工程验收 Checklists

以下为**待实现后的验收标准**，不是本文已完成的运行验证。

#### A. 布局与视觉

- [ ] 在 390×844 的指定 47/34 安全区画板中，默认区域尺寸与 2.3 一致，主要对齐误差不超过 1 CSS px；字体光栅化差异单独评估。
- [ ] 在真实 iPhone Safari、PWA 可用环境、宽屏 Safari/Chromium 检查；桌面模拟器不代替安全区、音频和手势真机验证。
- [ ] 覆盖 320×568、390×844、430×932、844×390、768×1024、1280×800，以及窗口连续缩放。
- [ ] 系统 light/dark 及运行中切换均保持相同暖纸配色；增强对比、减少透明度分别及组合验证。
- [ ] L、xxxL、AX1、AX3、AX5 与浏览器 200% 缩放下，可以完成评分、查看完整释义和关闭。
- [ ] 44×44 热区全部达标，三档与下一词默认至少高 56，次级收藏至少高 50。
- [ ] 评分三个选项等宽等权，只有揭示后的推进操作使用主要 Filled 强调。
- [ ] 长词、长音标、12 义项、10 例句、长来源标题均无横向溢出或不可到达内容。
- [ ] 主要正文与交互必要文字对比度至少 4.5:1；检查最终合成材质背景，不只检查 HEX。

#### B. 学习状态与持久化

- [ ] State 1 的释义不存在于可访问树，不能从隐藏 DOM 选取出来。
- [ ] 评分保存成功才进入 State 2；失败保持当前词及已完成数，并能重试。
- [ ] good 后不立即自动换词；下一词成功才使本组完成 +1。
- [ ] hard/again 推进后排队复现，分母不增加；多次复现不出现 18/15 进度。
- [ ] 修正评分不增加自评次数、reviewCount 或重复熟练度；刷新后仍符合相同规则。
- [ ] 推进失败不清空当前展开例句、滚动位置或评分说明。
- [ ] 连续点击、键盘与手势同时输入只提交一次；过期 revision 不作用于新词。
- [ ] 关闭后恢复同一词、同一阶段与有效锚点；刷新已揭示词不会重复计分。
- [ ] 临时单词学习关闭后能恢复原 suspendedSession。
- [ ] 已保存退出不出现多余确认；存在真实未保存变更时才显示处置选择。
- [ ] 多标签页同时操作同一会话时，旧版本不能覆盖新版本；事务内校验可用。

#### C. 媒体与异常

- [ ] 单词、另一口音、例句与 TTS 同时最多一项发声；切词、关闭、页面隐藏立即停止。
- [ ] idle/loading/recording playing/speech playing/error 均有正确且可读的状态。
- [ ] loading 时显示加载，实际 playing 才出现声波；Reduced Motion 下全部状态仍可辨识。
- [ ] 美音缺失回退英音时，不继续误标“美音”；系统发音不会被标为真人原声。
- [ ] 例句无音频或失败不合成假原声，英文与译文可继续阅读。
- [ ] 模拟慢网、离线、全部候选失败、媒体权限拒绝、TTS 结束/报错；没有无限 spinner。
- [ ] 快速换词后老请求与 TTS 回调不会在新卡片上发声、报错或复活动画。
- [ ] exam/general 文案正确，4,839 条带音频例句不统一写成官方真题原声。

#### D. 手势、辅助技术与性能

- [ ] 手势不可用时所有操作仍可由可见按钮完成；不存在滑动独占的核心功能。
- [ ] 横向阈值未达、竖向滚动、选词、第二指、pointercancel 均不会评分。
- [ ] 浏览器边缘后退、系统底部 Home 手势不被抢占。
- [ ] 抓手拖动与内容滚动互不干扰；写入中下拉遵循统一关闭流程。
- [ ] VoiceOver 能听到单词语言、按钮含义、评分反馈、进度和播放状态；不朗读装饰 SVG 名称。
- [ ] Tab 焦点不逃到父页；Esc 逐层关闭；关闭后焦点回到正确触发位置。
- [ ] Space 在正文中仍能滚动，在按钮上只执行该按钮，不误跳词。
- [ ] 无 Vibration API 时无异常、无反复提示，体验完整。
- [ ] 默认动效在目标真机上平滑；评分按下反馈在下一可绘制帧出现，不等待网络音频。
- [ ] 同时仅有必要材质层与单个播放器；关闭后没有遗留监听、计时器、焦点陷阱或 body 滚动锁。

建议验证记录至少包含：两阶段在系统 light/dark 环境下保持同一暖纸皮肤的截图、AX5/200% 截图、评分与推进故障注入结果、音频竞态用例、真实设备手势录像、键盘/VoiceOver 检查结论。尚未实测的项目明确标记，不能以视觉截图代替行为验收。

### 5.12 本规范文件已完成的静态核验

- 五章结构、代码围栏、23 项本地引用及工程文件相对路径已检查。
- HIG 短引文与本地原文比对；数值已区分来源与项目选择。
- v1.1 已重新计算暖纸色对：白字/主按钮 `#b55235` 为 **4.97:1**，主墨/纸面 `#faf9f5` 为 **16.60:1**；其余通过与失败边界见第三章，旧蓝灰色对不再作为验收基线。
- 以上结果只证明所列颜色对及文档结构的静态性质；透明材质合成、浏览器排版、真实触控、语音和辅助技术仍按验收清单验证。

---

## 附录 A：HIG 追溯索引

引用根目录：`/home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/`。以下短引文保持原文含义与条件；工程参数另行标记为 [产品]。

| 编号 | 本地文件及具体条目 | 本文应用 |
|---|---|---|
| H01 | [design-principles.md][H01]：Agency / Familiarity / Simplicity / Craft | 内容优先、可纠错、熟悉隐喻、节制装饰 |
| H02 | [designing-for-ios.md][H02]：Best practices | 中下部控件、少量主要操作、文字与方向适配 |
| H03 | [accessibility.md][H03]：Vision / Mobility / Cognitive | 200% 放大、44 默认热区与 28 最低表项的区别、减少动画 |
| H04 | [layout.md][H04]：Adaptability and size classes / Guides and safe areas | 按可用空间布局、安全区和大字重排 |
| H05 | [typography.md][H05]：Using system fonts / Supporting Dynamic Type / iOS, iPadOS Dynamic Type sizes | L/AX 数值、Semibold、New York、禁止嵌入系统字体 |
| H06 | [color.md][H06]：System colors / Specifications / iOS, iPadOS | 仅参考语义层级与非颜色独占表达；实际配色全部由暖纸契约定义 |
| H07 | [dark-mode.md][H07]：Best Practices / Dark Mode Colors / iOS, iPadOS | 历史平台建议与对比度参考；本任务明确采用全站暖纸浅色，不启用自动深色 |
| H08 | [materials.md][H08]：Liquid Glass / Standard materials and effects | 控制层与内容层区分、thin/regular/thick |
| H09 | [sf-symbols.md][H09]：Rendering modes / Variable color / Weights and scales / Animations | Hierarchical、Palette、播放活动与字重匹配 |
| H10 | [buttons.md][H10]：Best practices / Style / Role / iOS, iPadOS | 44×44 一般规则、按下反馈、有限主操作、保存 spinner |
| H11 | [modality.md][H11]：Best practices | 可退出、保存风险确认、避免模态嵌套 |
| H12 | [sheets.md][H12]：Anatomy / Best practices / iOS, iPadOS | Page/Form、large/medium、grabber、下拉关闭 |
| H13 | [segmented-controls.md][H13]：定义 / Best practices | 瞬时动作与持久选项区分、不混用 |
| H14 | [motion.md][H14]：Best practices | 简短、精确、可取消；没有通用 Spring 常量 |
| H15 | [playing-haptics.md][H15]：Principles / iOS | 反馈含义、脉冲数量；没有 Web 波形标准 |
| H16 | [gestures.md][H16]：Best practices / Custom gestures | 手势替代入口、及时预览、不冲突系统手势 |
| H17 | [alerts.md][H17]：Best practices / iOS, iPadOS | 少用 Alert，重要错误、可操作性 |
| H18 | [action-sheets.md][H18]：Best practices | 用户发起动作的多个处置选项 |
| H19 | [playing-audio.md][H19]：Best practices / Handling interruptions | 用户音量、发声控制、系统中断、避免不必要打断 |
| H20 | [toolbars.md][H20]：Titles and navigation / Item groupings | Close 与 Back 分工、Leading/Center/Trailing |
| H21 | [feedback.md][H21]：Best practices | 原位状态、多通道反馈、不为普通成功打断 |
| H22 | [icons.md][H22]：Best Practices / Standard SF Symbols | 一致图标、矢量、可访问名称 |
| H23 | [popovers.md][H23]：Best practices / iOS, iPadOS | 紧凑屏避免 Popover、宽屏小量选项 |

原生 API 在这里用于溯源和语义说明，Vue 工程实现以 Web 能力为准。该文档交付的是设计与工程规范；不代表 UI 已重构，也不代表已经通过 Apple 官方认证或全部真机验收。

[H01]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/design-principles.md
[H02]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/designing-for-ios.md
[H03]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/accessibility.md
[H04]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/layout.md
[H05]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/typography.md
[H06]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/color.md
[H07]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/dark-mode.md
[H08]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/materials.md
[H09]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/sf-symbols.md
[H10]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/buttons.md
[H11]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/modality.md
[H12]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/sheets.md
[H13]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/segmented-controls.md
[H14]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/motion.md
[H15]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/playing-haptics.md
[H16]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/gestures.md
[H17]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/alerts.md
[H18]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/action-sheets.md
[H19]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/playing-audio.md
[H20]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/toolbars.md
[H21]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/feedback.md
[H22]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/icons.md
[H23]: /home/ubuntu/.hermes-personal/skills/apple-hig/references/hig/popovers.md
