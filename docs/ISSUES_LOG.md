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
