# CET-6 App 需求与缺陷追踪台账 (Issues & Changelog)

> 本文件为项目需求、体验优化与缺陷修复的单一事实来源（Single Source of Truth）。  
> 每次功能交付或缺陷修复后，由自动化脚本执行测试验证、状态更新与 Git 提交，保证所有改动永久可追溯。

---

## 一、条目状态一览

| 编号 | 模块 | 事项描述 | 状态 | 提出时间 | 闭环提交/归档 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ISSUE-001** | 背词模块 | 组小结打卡流程重构（保留背景、精简按钮、达标静默） | `RESOLVED` | 2026-10-15 | 基线版本归档 |
| **ISSUE-002** | 听力模块 | 听力原文点击段落跳转平滑滚动与柔和聚焦 | `QUEUED` | 2026-10-15 | 任务 `cet6-listening-smooth-scroll-20261015` |
| **ISSUE-003** | 划词释义 | 长按选词弹窗联动生词本，已收藏词展示“✓ 已收藏” | `QUEUED` | 2026-10-15 | 任务 `cet6-selection-saved-and-handle-cleanup-20261015` |
| **ISSUE-004** | 划词释义 | 长按划词右下角范围小手柄（handle-right）残留清理 | `QUEUED` | 2026-10-15 | 任务 `cet6-selection-saved-and-handle-cleanup-20261015` |
| **ISSUE-005** | 听力模块 | AI 逐句听音教练：音变拆解、IPA、意群与上下文追问 | `RESOLVED` | 2026-10-15 | `feat(listening): 实现单句循环精听与 AI 听音教练` |
| **ISSUE-006** | 听力模块 | 无循环 / 篇章循环 / 单句循环三态精听 | `RESOLVED` | 2026-10-15 | 与 ISSUE-005 同批交付 |

---

## 二、详细事项台账

### [RESOLVED] ISSUE-001: 单词背诵组小结打卡流程重构与防打扰机制
- **问题现象**：完成今日单词学习时直接跳出学习页面，打卡弹窗按钮冗余（有关闭与稍后再记），做题中达标会突然弹窗打断。
- **改动方案**：
  1. `ShanbayStudyModal.vue` / `ShanbayBatchReview.vue`：点击完成今日背词时原地唤起打卡弹窗，背景保留组小结卡片，弹窗点击确认后一并退出回到主页；
  2. `CheckInModal.vue`：移除关闭 X 按钮和稍后再记，仅保留单个主确认按钮，弹窗呼出自动落盘打卡记录；
  3. 防打扰机制：工作区累计达到 20 分钟达标时静默记录资格，待主动退出回到主页时再触发打卡。
- **验证结果**：单测 35/35 通过，构建成功。

---

### [QUEUED] ISSUE-002: 听力原文点击段落跳转平滑滚动与柔和聚焦
- **问题现象**：听力原文点击句子或行首播放按钮跳转时，列表视口直接瞬时硬跳（闪过去），缺乏过渡动效，体验突兀。
- **解决方案**：
  1. `ListeningWorkspace.vue`：将 `playTranscriptSentence` 中的滚动行为由 `instant: true` 改为平滑滚动（`behavior: smooth`）；
  2. 高亮行过渡：为激活句子行 `.transcript-sentence` 添加背景与边框渐变缓动，消除闪跳感；
  3. 手势与展开兼容：保持手势触摸打断与抽屉展开初次校准逻辑。
- **任务书**：`/tmp/brief_cet6_listening_smooth_scroll_20261015.md`
- **当前进度**：排队等待执行。

---

### [QUEUED] ISSUE-003: 长按选词弹窗联动生词本识别已收藏状态
- **问题现象**：选词弹窗打开时，不管单词是否已在生词本中，按钮始终显示“★ 收藏”。
- **解决方案**：
  1. `customSelection.ts`：弹窗打开时调用生词本存储接口检查词条是否存在；
  2. 若已收藏，将 `isSaved` 初始置为 `true`，弹窗展示“✓ 已收藏”激活样式。
- **任务书**：`/tmp/brief_cet6_selection_saved_and_handle_cleanup_20261015.md`
- **当前进度**：排队等待执行。

---

### [QUEUED] ISSUE-004: 长按划词右下角范围小手柄残留彻底清理
- **问题现象**：划词选区关闭后，右下角的图钉/手柄（`.selection-handle.handle-right`）在特定情况下残留在 DOM 中。
- **解决方案**：
  1. `InteractiveText.vue`：监听全局弹窗可见性及激活实例，失活时强制清空 `selectedRange` 并卸载手柄 DOM；
  2. 清空全局原生选区（`removeAllRanges()`），彻底消除视觉残留。
- **任务书**：`/tmp/brief_cet6_selection_saved_and_handle_cleanup_20261015.md`
- **当前进度**：排队等待执行。

---

### [RESOLVED] ISSUE-005: AI 逐句听音教练与交互答疑
- **需求背景**：复杂连读和弱读难以分辨，学习者需要围绕当前原句查看 IPA、发音线索、意群直译，并自由追问听不清的细节。
- **实现范围**：
  1. 新增 `src/services/aiListeningCoach.ts`，定义 `PhoneticPhenomenon`、`AIListeningCoachReport` 和对话接口；分析与追问均通过 `requestCPA` 使用统一的 `gemini-3.8-flash-high`，采用 `low` 推理配置，分析要求 JSON，追问返回 Markdown。
  2. 连读、弱读、失爆、同化、省音和重音按需提取；提示明确只有文本、未听到录音，说明常见可能读法，避免把失爆直接等同省音或把 going to 一律断言为 gonna。
  3. 使用 `cet6_ai_coach_${sentence_id}` 本地缓存并核对原文与完整数据结构，防止跨试卷同编号句子串用；合并同句并发请求，缓存受限不阻断功能，错误结果不缓存并允许重试。
  4. 新增 `ListeningCoachSheet.vue`：底部 Page Sheet、拖动手柄、关闭/遮罩/Escape、毛玻璃与滑入滑出动画、焦点约束与恢复、背景交互锁定、小屏及减少动效适配。
  5. 展示原句和录音回放、可展开的彩色音变徽标与 IPA、听辨要点、意群直译；提供三条快捷问题和自由输入，携带原句、报告及近期对话上下文。Markdown 复用安全渲染器；请求失败保留问题，切换单元或关闭后忽略过期响应。
  6. 原文激活/选中句增加「听力教练」入口；回放复用当前原始音轨和统一播放器。
- **验证**：
  - `tests/unit/test_ai_listening_coach.cjs`：统一模型、缓存命中与同编号异文失效、非法缓存、并发去重、格式校验、失败重试、存储不可用、追问上下文与参数校验。
  - `tests/e2e/test_listening_coach.cjs`：390px / 1280px 原生浏览器交互，展开 IPA、Markdown 答疑与注入转义、缓存重开、回放、焦点恢复、分析失败重试及换单元时丢弃迟到回复。AI 接口使用可重复的模拟响应，不将其当作真实录音的发音评估。
  - 验收命令：`npm test`、`npm run build`；截图与浏览器结果保存在 `verification/listening-coach/`。
- **交付方式**：执行 `scripts/sync_release.sh "feat(listening): 实现单句循环精听与 AI 听音教练"` 运行全量测试与构建，再提交并同步 GitHub。

---

### [RESOLVED] ISSUE-006: 三态循环与精准单句循环精听
- **问题现象**：播放器仅有篇章循环，难句无法在其 `[start_ms,end_ms]` 区间内自动重复。
- **实现范围**：
  1. `ListeningWorkspace.vue` 引入 `LoopMode = 'none' | 'unit' | 'sentence'`，`loopUnit` 为派生状态；底栏按关闭、篇章、单句循环切换，提供状态文字、图标、高亮、tooltip 和无障碍标签。
  2. 新增 `src/services/listeningLoop.ts`，处理合法时间范围、循环模式切换、句子选择与边界判断；无有效句子时间时跳过单句模式，避免无效跳转。
  3. 固定单句循环目标，在发布新播放时间和更新高亮前检查结束边界，避免边界恰落到下一句时错误换目标；通过统一 `setAudioPosition` 跳回起点，沿用旧媒体事件防护。
  4. 使用帧检查补足原生 `timeupdate` 间隔，支持媒体结束时继续循环、倍速、暂停和拖动兼容；手动点击原句或跳转时迁移目标，自动循环保持原目标。
  5. 激活原句显示「循环中」徽标；换卷清空模式，换单元重新选择可用句子；上下文单句播放在关闭循环时保留原有到句尾暂停行为。
- **验证**：
  - `tests/unit/test_listening_sentence_loop.cjs`：三态切换、编号 0、句间空白、合法/非法区间、精确或越界结束点、暂停、篇章起点 0、点击换句及连续循环与旧事件防护。
  - `tests/e2e/test_listening_coach.cjs`：390px / 1280px 使用真实 HTMLAudioElement 和可跳转音频，验证连续循环、目标迁移、徽标与暂停。
  - 既有 `tests/e2e/test_listening_unit_scrubber.cjs`：原文抽屉展开定位、单元内进度条、拖动取消、单元切换及缺失元数据回退回归通过。
  - 验收命令：`npm test`（37 项测试文件）、`npm run build`（TypeScript 与 Vite）；与 ISSUE-005 同批发布。
