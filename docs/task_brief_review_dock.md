# 任务书：CET-6 单词复习弹窗底部操作栏固定化（方案 A）

## 1. 任务背景与核心目标
在 CET-6 App（`/home/ubuntu/cet6-app`）的单词学习/复习弹窗中，点击“查看答案”后展开的释义面板会急剧增加卡片高度，将底部的「忘记 / 模糊 / 掌握」评级按钮挤出视口下方，导致手机端必须手动下滑翻动才能点击评级。

**核心目标**：
实施**方案 A（Sticky / Docked Footer 布局）**：
1. 将 `.review-dialog` 重构为 Flex 纵向容器，中间内容与单词卡片区设为自适应独立滚动（`flex: 1; overflow-y: auto;`）；
2. 将底部评级操作栏（`.review-controls`）固定贴底（`flex-shrink: 0;`），在移动端与桌面端均保证无论释义多长，三个评级按钮始终在视口内固定可见；
3. 答案揭晓后，精简或隐藏 `.reveal-button` 的冗余垂直占位（保留未揭晓时的选择器与点击行为，不影响自动化测试）；
4. 适配移动端安全区（`env(safe-area-inset-bottom)`），确保触摸热区与视觉呼吸感；
5. 完成构建、测试、发布到 `briefing-site/public/files/`，并进行真机视口截图验收。

---

## 2. 涉及的关键文件
- 组件源文件：`src/components/VocabularyReviewModal.vue`
- 测试脚本：`scripts/verify_vocabulary_review.cjs`、`scripts/test_ebbinghaus.cjs`
- 构建发布脚本：`scripts/publish_ground_truth.py`
- 发布目标文件：`/home/ubuntu/.hermes-personal/briefing-site/public/files/{cet6-app.html,cet6-master-workspace.html,cet6-master-demo.html}`

---

## 3. 具体实现要求

### 3.1 弹窗布局结构优化
在 `src/components/VocabularyReviewModal.vue` 中：
- 将 `<template v-if="current">` 内的内容组织为两部分：
  1. **可滚动的卡片内容主体容器**（例如 `<div class="review-scroll-body">`）：
     - 包含 `session-heading`, `session-progress`, `mode-switch`, `stage-overview`, `recall-card`, `review-meta`, `reveal-button`。
     - 样式：`flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding-right: 4px;`（保证滚动条平滑且不遮挡内容）。
  2. **固定的底部操作栏**（`<footer class="review-controls">`）：
     - 设为 `flex-shrink: 0; position: sticky; bottom: 0; background: #f5f4ed; z-index: 10;`。
     - 顶部可增加精致的轻微渐变或微边框（如 `border-top: 1px solid rgba(0, 0, 0, 0.06); padding-top: 12px;`），与上层可滚动内容自然区分。
     - 移动端适配：`padding-bottom: max(14px, env(safe-area-inset-bottom));`。

### 3.2 弹窗外层容器约束
- `.review-dialog`：
  - 样式：`display: flex; flex-direction: column; height: 100%; max-height: calc(100dvh - 48px); overflow: hidden;`。
  - 移动端（`@media (max-width: 600px)`）：`max-height: 100dvh; height: 100dvh; border-radius: 0; padding: ...;`，保证占满屏幕且操作栏稳稳贴底。

### 3.3 按钮占位优化
- 第 203 行的 `.reveal-button`：
  - 揭晓前正常显示供点击查看答案；
  - 揭晓后如果保留，可将其收起或压缩（如 `revealed ? 'display: none' : ''`），将视口空间留给释义和底部的评级按钮。
  - **重要约束**：不要破坏 `scripts/verify_vocabulary_review.cjs` 中未揭晓时查找 `.reveal-button` 的测试逻辑。

---

## 4. 验证与发布

1. **语法与自动化测试**：
   ```bash
   npm run build
   node scripts/verify_vocabulary_review.cjs
   ```
   确保构建无错误，现有 11 项端到端及算法测试全部通过。

2. **同步发布到静态站点**：
   ```bash
   python3 scripts/publish_ground_truth.py
   ```
   确保更新同步到了 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html` 等三个目标文件。

3. **视觉验收与截图**：
   使用 Playwright 启动无头浏览器，分别在移动端视口（390x844）和桌面端视口（1280x850）下：
   - 打开复习弹窗；
   - 触发查看答案（展开长释义）；
   - 验证「忘记 / 模糊 / 掌握」评级按钮是否全部完整可见，没有被推到视口外部；
   - 截图保存到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/review-dock-mobile.png` 与 `review-dock-desktop.png`。

---

## 5. 完成汇报标准
- 汇报修改的具体行数与样式选择器；
- 贴出 `npm run build` 和 `verify_vocabulary_review.cjs` 的通过结果；
- 给出 Playwright 验收截图的绝对路径。
