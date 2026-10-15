# Task Brief: CET-6 单词释义页面二次精调 (P4-Step3)

## 1. 目标概述
根据用户的真机体验反馈，对 `cet6-app` 中扇贝核心词学习弹窗（`ShanbayStudyModal.vue`、`WordFlashcard.vue`、`WordBreakdownView.vue`）进行例句排布、右上角状态反转控件、单词色彩联动与连播音频顺序的精确优化。

## 2. 具体任务清单与技术要求

### 任务 1：例句排布调优与标签去噪
- **目标组件**：
  - `src/components/ShanbayStudyModal.vue`
  - `src/components/WordBreakdownView.vue`
- **实现细节**：
  - **排序调整**：在 `ShanbayStudyModal.vue` 的 `examples` 计算属性中，将普通标准例句（`type === 'general'`）排在真题例句（`type === 'exam'`）**上面**（即 `Number(a.example.type === 'exam') - Number(b.example.type === 'exam')`），使标准例句紧贴词义下方第一条展示。
  - **默认展示前两条（或标准例句+首条真题例句）**：
    - 当同时存在标准例句和真题例句时，建议在未点击“更多例句”前默认展示排在最前面的标准例句与第 1 条真题例句（即 `slice(0, 2)`，或者如果用户期望看到标准例句在真题例句上面，至少让标准例句和首条真题例句同时可见，如果总数 > 2 再显示“更多例句”按钮；若只有 1 条则直接显示）。
  - **标签精简**：
    - 当 `example.kind !== 'exam'`（即标准例句）时，顶部标签只显示 `例句`，**不显示** `扇贝标准例句` 的 `sourceLabel`（即若 `sourceLabel === '扇贝标准例句'` 或 `kind === 'general'`，隐藏 `sourceLabel`），避免冗余文案。
    - 真题例句保持显示 `真题例句` 及年份试卷出处 `sourceLabel`。

### 任务 2：释义页连播音频对应首条标准例句
- **目标组件**：`src/components/ShanbayStudyModal.vue`
- **实现细节**：
  - 由于 `examples` 已将标准例句（`general`）排在首位（`examples.value[0]`），进入释义页（`phase === 'revealed'`）时：
    - 先朗读单词发音；
    - 单词朗读完毕后，自动接续朗读排在首位的标准例句（若该标准例句有音频则播放它，若无音频则回退查找第一条有音频的例句）。

### 任务 3：移除旧版「自评：认识 / 修正自评」整行
- **目标组件**：`src/components/WordBreakdownView.vue`
- **实现细节**：
  - 彻底删除 `.shanbay-rating-note`（包含 `自评：...` 和 `修正自评` 按钮）以及 `.study-correction` 面板和相关无用样式与状态。

### 任务 4：单词右上方新增「不认识 ↔ 稍后会继续学习 撤销」交互控件
- **目标组件**：
  - `src/components/WordFlashcard.vue`
  - `src/components/ShanbayStudyModal.vue`
- **实现细节**：
  - **位置**：在 `phase === 'revealed'`（释义页面）下，位于单词卡片右上方（即顶栏右侧三个点 `...` 按钮的正下方区域，`.shanbay-word-hero` 的右上角或顶部右对齐栏）。
  - **状态与交互逻辑**：
    - **状态 A（当前 rating !== 'again'，如初次点认识或想起来了）**：
      - 显示一个符合纸质学术风格的轻量小图标（如 `RotateCcw` 或 `CircleAlert` / `HelpCircle` 等契合图标）+ 文字 `不认识`。
      - 点击该按钮后：触发 `correctRating('again')`，将该词状态改为 `again`（不认识）。
    - **状态 B（当前 rating === 'again'，包括从词卡正面直接点「不认识」进来的情况，或在释义页刚点了右上角「不认识」的情况）**：
      - 显示文案：`稍后会继续学习`，后面紧跟可点击的 `撤销` 按钮（只有当初次自评不是 `again`、或者支持恢复为 `good` 时，点击「撤销」调用 `correctRating('good')` 恢复为认识状态，并变回 `[图标] 不认识`）。
      - 注意：为了保证任何时候在状态 B 点击「撤销」都能顺畅恢复为“认识（不认识之前的状态）”，点击「撤销」统一触发 `correctRating(previousNonAgainRating || 'good')`（默认切回 `'good'`），让界面立即恢复为 `[图标] 不认识`。

### 任务 5：不认识状态下单词标题变红联动
- **目标组件**：
  - `src/components/WordFlashcard.vue`
  - `src/styles/study.css`
- **实现细节**：
  - 在 `phase === 'revealed'`（释义界面）下，当该单词当前状态为不认识（`rating === 'again'`）时：
    - 无论是从词卡正面直接点击「不认识」进入释义界面，还是在释义界面点击了右上角的「不认识」按钮：
    - 单词主标题（`h2.shanbay-study-word`）的颜色变为符合暖纸主题配色的砖红/陶土红色（例如 `color: var(--study-again-ink)`，在浅色模式下为 `#b55235`，深色模式下为 `#ffb4a8`）。
  - 当点击「撤销」恢复为认识状态时，单词颜色恢复为默认的深墨色 `var(--study-label)`。

## 3. 验收与交付要求
1. 运行 `npm run build` 确保零错误打包通过；
2. 更新并运行相关单元测试（如 `tests/unit/test_shanbay.cjs` 等），确保全部通过；
3. 将最终打包产物同步更新至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`，确保公网 `http://82.157.95.75:8080/files/cet6-app.html` 实时生效。
