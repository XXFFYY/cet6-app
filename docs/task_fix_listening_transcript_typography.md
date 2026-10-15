# 任务书：修复听力精听原文排版、字号过大与词间距异常

## 1. 目标与背景
用户在进行听力训练时反馈：“听力原文字体太大了，而且词间距很大，排版太差”。

### 核心排版问题与根因：
1. **词间距异常过大 & 单词碎裂断行**：
   - `ListeningWorkspace.vue` 中的 `.transcript-text` 设置了 `white-space: pre-wrap;` 和 `overflow-wrap: anywhere;`。
   - `InteractiveText.vue` 模板中词元标签和文本之间包含换行与多空格缩进，在 `pre-wrap` 下被渲染为多重连续空白；`anywhere` 导致英文单词被硬拆成两半断行。
2. **字号偏大臃肿**：
   - `.transcript-text` 硬编码了 `font-size: 17px; line-height: 1.72;`。在高度仅 36vh 的精听滚动面板内过于巨大，一屏仅容纳两三行破碎长句。

---

## 2. 涉及文件与具体修改要求

### A. 听力工作台样式优化 (`src/components/ListeningWorkspace.vue`)
1. 修改 `.transcript-text`：
   - `font-size: 14.5px;`（从 17px 下调至 14.5px）；
   - `line-height: 1.6;`；
   - `white-space: normal;`（替换掉 `pre-wrap`，恢复英文自然连贯排版）；
   - `overflow-wrap: break-word; word-break: normal;`（替换掉 `overflow-wrap: anywhere`，确保只在空格或连字符处换行，严禁中途拆字）。
2. 修改配套元素比例：
   - `.transcript-translation`：`font-size: 12.5px; line-height: 1.5;`；
   - `.transcript-sentence`：内边距微调为 `padding: 8px 10px; gap: 10px;`（原 12px 10px），增加屏效，一屏可阅读更多上下文；
   - `.transcript-number` 与 `.transcript-time`：保持小巧精致的 10px 灰度样式。

### B. 交互分词组件清理 (`src/components/InteractiveText.vue`)
1. 压缩紧凑化 template 中 `<template v-for=...>` 的标签结构，确保 `<span class="word-token">`、手柄与 `<span class="sep-token">` 之间无多余源码缩进空白；
2. 保持查词、长按选区、高亮及点击回调等核心交互 100% 正常。

---

## 3. 构建与验收规范
1. **编译构建**：
   - 执行 `npm run build`，0 报错、0 警告完成单文件打包。
2. **测试回归**：
   - 执行 `npm run test:review`，确保既有 14 项单元测试 100% 通过。
3. **端到端视觉与样式验证**：
   - 编写或运行 Playwright 脚本（如 `tests/e2e/test_listening_typography.cjs`），自动导航至听力工作台并展开原文：
     - 检查 `.transcript-text` 的计算样式：`font-size` 为 `14.5px`，`white-space` 为 `normal`；
     - 截取听力面板截图验证词间距正常自然，无巨大空隙，英文排版美观；
4. **发布同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site。
5. **汇报规范**：
   - 汇报只输出结论与关键指标两段，不要堆砌流水账。
