# 任务书：阅读操作条触控提升与听力/阅读双端滑动手势切题

## 1. 任务背景与核心痛点
1. **阅读操作条位置过低且不易点按**：
   - `src/components/QuestionPanel.vue` 底部的 `.bottom-action-bar`（包含“‹ 上一题”、“下一题 › / 完成本篇 ✓”）高度过小且紧贴屏幕物理底边缘，容易被手机系统底部横条（Home Indicator）遮挡或误触，按键触控面积小。
2. **缺乏滑动手势切题**：
   - 移动端做题的核心交互习惯是通过左右划屏流畅切题。当前阅读和听力模块均仅能通过点击小按钮切题，缺少自然的左右滑动手势（Swipe）。

---

## 2. 具体需求与技术方案

### A. 阅读底部操作条抬高与触控优化 (`src/components/QuestionPanel.vue`)
1. **安全区垫高与尺寸舒展**：
   - `.bottom-action-bar` 增加底部安全区边距：`padding-bottom: max(14px, env(safe-area-inset-bottom, 14px));`
   - 将弹性最小高度提升至 `min-height: 58px; height: auto; padding-top: 8px;`，让按钮整体向上抬升，彻底脱离屏幕危险边缘。
2. **按键触控热区升级**：
   - `.nav-step-btn` 高度增至 40px，横向 padding 适当放大（如 14px~18px），字号调至 13.5px，圆角调整为 8px，满足 iOS HIG 44pt 触控靶心规范；
   - 视觉上保持当前雅致纸质配色，按钮具有清晰的点按反馈（active 缩放或微弱阴影变化）。
3. **滚动内容底部防遮挡**：
   - 增加 `.sheet-scroll-viewport` 或内容末尾的 `padding-bottom`（建议 ≥ 80px），保证题目、全部选项及长解析滚动到底部时绝不被抬高的操作条遮挡。

### B. 阅读答题卡左右滑动切题 (`src/components/QuestionPanel.vue`)
1. **手势捕获与计算**：
   - 在答题卡区域（如 `.sheet-scroll-viewport`）绑定 Touch 事件：`@touchstart`、`@touchmove`、`@touchend`、`@touchcancel`。
   - 记录触摸起点 `startX`, `startY`，触摸终点 `endX`, `endY`。
   - 计算位移：`deltaX = endX - startX`, `deltaY = endY - startY`。
2. **防误触与判定条件**：
   - 必须满足横向位移绝对值足够大：`Math.abs(deltaX) >= 45px`；
   - 必须满足横向意图明显，避免上下滑动阅读长解析或题干时误切：`Math.abs(deltaX) > 1.3 * Math.abs(deltaY)`；
   - 滑动耗时在合理窗口内（如 `<= 600ms`），避免长按拖拽误判；
   - 如果手势发生在文本选区查词或内部特定滑动组件上，不拦截。
3. **触发动作**：
   - **向左滑 (`deltaX <= -45`)**：触发 `nextQuestion()`（下一题 / 下一篇 / 完成本篇）；
   - **向右滑 (`deltaX >= 45`)**：触发 `prevQuestion()`（上一题）。

### C. 听力答题卡左右滑动切题 (`src/components/ListeningWorkspace.vue`)
1. **手势捕获与计算**：
   - 在题目答题主容器（`.listening-quiz-viewport` 或 `.questions-flow`）接入相同的手势识别逻辑。
2. **判定与状态隔离**：
   - 当逐句精听抽屉展开（`showTranscript` 为 true）、单元切换器打开或选词查词窗口激活时，禁用全局左右切题手势，防止手势冲突；
   - 防误触标准同上（`|deltaX| >= 45px` 且 `|deltaX| > 1.3 * |deltaY|`）。
3. **触发动作**：
   - **向左滑**：
     - 若当前题目不是本单元最后一题，切换至下一题；
     - 若当前题目是本单元最后一题，且存在下一单元，切换至下一单元第一题；
   - **向右滑**：
     - 若当前题目不是本单元第一题，切换至上一题；
     - 若当前题目是第一题且存在上一单元，切换至上一单元最后一题。

---

## 3. 验收与交付标准
1. **构建与单元测试**：
   - 执行 `npm run build`，确保 0 报错、0 警告输出单文件产物；
   - 执行 `npm run test:review`，保证 14 项测试全绿通过。
2. **Playwright 端到端手势验证**：
   - 编写自动化测试脚本（使用 Playwright dispatch touch/drag 事件）：
     - 验证移动端（390×844 视口）下，在阅读和听力工作台向左滑动能否正确切入下一题，向右滑动能否切回上一题；
     - 验证上下滚动页面时（`deltaY >> deltaX`）不误切题；
     - 测量阅读底栏离视口底部距离，确认安全区已垫高且按钮热区高度达标（>= 40px）。
3. **部署同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新成果至 briefing-site。
