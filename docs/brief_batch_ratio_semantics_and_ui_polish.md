# 任务书：核心词书批次语义修正（基数=新词）与选择面板极简美化重构

## 1. 任务背景与核心问题
在《六级真题核心词汇书》（`ShanbayBookCard.vue`）中，用户指出前版实现的两个核心缺陷：
1. **批次配比数学模型理解有误（核心语义错误）**：
   - **错误现状**：原先将选定的批次词数当成了整组总词数（例如 40 词强行拆成了 10 新词 + 30 复习）。
   - **用户明确要求**：**每组选择的词数代表的是「新学词数」基数（$N$）**，而复习词数（$R$）按「新学:复习」比例 $1:k$（$k=2,3,4$）成倍扩展：
     - 当选定基数 $N$、比例 $1:k$ 时：
       - **新学词数** = $N$
       - **复习词数** = $N \times k$
       - **整组总词数** = $N \times (1 + k)$
     - **以默认推荐比例 1:3 为例**：
       - `10 词`：新学 10 词 · 复习 30 词（整组共 40 词）
       - `15 词`：新学 15 词 · 复习 45 词（整组共 60 词）
       - `20 词`：新学 20 词 · 复习 60 词（整组共 80 词）
       - `30 词`：新学 30 词 · 复习 90 词（整组共 120 词）
       - `40 词`：新学 40 词 · 复习 120 词（整组共 160 词，正好拉满单日上限：40新词上限 + 120复习上限）
     - **在 1:2 比例下**：
       - `40 词`：新学 40 词 · 复习 80 词（整组共 120 词）
       - `20 词`：新学 20 词 · 复习 40 词（整组共 60 词）
     - **在 1:4 比例下**：
       - `40 词`：新学 40 词 · 复习 160 词（整组共 200 词）
       - `20 词`：新学 20 词 · 复习 80 词（整组共 100 词）
2. **选择框尺寸过大、破坏美感（UI 过度设计）**：
   - 原版 Popover 塞入了大标题、副标题、关闭按钮、底部长文案，高度近 500px，宽度 360px，在手机上几乎遮挡全屏，笨重且不美观。
   - **重构要求**：彻底改造为紧凑、轻巧、精致的极简下拉面板（Dropdown / Popover），宽度收紧至 240~260px，高度收紧至 200~230px，去除所有废话标题和叉号，选项即点即生效并自动关闭，与暖纸设计风格高度契合。

---

## 2. 具体改造要求与技术实现

### A. 算法与数学模型改造 (`src/services/shanbay.ts`)
1. **重写 `calculateBatchSplit`**：
   ```ts
   export function getRatioMultiplier(ratio: ShanbayStudyRatio): number {
     if (ratio === '1:2') return 2
     if (ratio === '1:4') return 4
     return 3 // '1:3' default
   }

   export function calculateBatchSplit(newWordBase: number, ratio: ShanbayStudyRatio = DEFAULT_STUDY_RATIO): { review: number; newWords: number; total: number } {
     const multiplier = getRatioMultiplier(ratio)
     const review = Math.round(newWordBase * multiplier)
     const newWords = Math.max(1, newWordBase)
     return { review, newWords, total: review + newWords }
   }
   ```
2. **出词算法 `createShanbaySession` 与动态扩缩容 `resizeShanbaySession`**：
   - `count` 参数统一代表【目标新学词数基数】（合法档位：10、15、20、30、40，默认 20）。
   - 目标出词配额按 `targets = calculateBatchSplit(count, ratio)` 进行出词调度：
     - 理想配额：`targets.review` 个到期复习词，`targets.newWords` 个未学新词。
     - 当复习词不足时（如到期复习词只有 10 个，但目标为 60 个），差额由未学新词或其他可用候选顺延补齐，确保整组总词数达到 `targets.total`。
   - 在 `resizeShanbaySession` 中，以传入的目标新词基数计算整组目标词数，保留已学习卡片、已评分状态和当前单词，仅对未展示队列进行平滑补齐或截断。

### B. 选择面板 UI 极简重构 (`src/components/ShanbayBatchSelectPopover.vue` & `ShanbayBookCard.vue`)
1. **触发按钮瘦身 (`ShanbayBookCard.vue`)**：
   - 将原先笨重的全宽/半宽 58px 高大卡片，缩减为精致的胶囊/药丸按钮（高度约 38~40px，padding 8px 12px）。
   - 文案紧凑精致：如 `新学 {{ batchSize }} 词 · {{ ratio }} ▾` 或类似说明，不抢占“开始今日学习”主按钮视觉焦点。
   - 卡片说明文案与副标题根据当前配额准确计算展示，如“每组新学 40 词、搭配复习 120 词 · 四阶跨天巩固”。
2. **弹出面板极简瘦身 (`ShanbayBatchSelectPopover.vue`)**：
   - **尺寸约束**：
     - 宽度：240px ~ 260px（绝不超过 280px）；
     - 高度：约 200px ~ 230px。
   - **视觉结构**：
     - **去除所有冗余内容**：删除 Header 区域（“学习批次设置”大标题及副标题全部移除）、删除右上角 `X` 关闭按钮、删除底部长句注释（“某类词不足时自动补齐...”）。
     - **顶部比例选择器（Segmented Control）**：
       - 高度约 28px，包含 `1:2`、`1:3 推荐`、`1:4` 三个胶囊选项；
       - 选中态使用 `--study-brand` 或暖纸高亮，文字精致清晰。
     - **下方 5 档批次列表**：
       - 包含 10、15、20、30、40 词 5 行选项，每行高约 34~36px；
       - 左侧显示基准新学词数：`10 词`、`20 词`、`40 词` 等（加粗）；
       - 右侧显示浅灰小字明细：`新 10 · 复 30`、`新 20 · 复 60`、`新 40 · 复 120`；
       - 选中行右侧展示细致的小对勾（14px），背景轻微微亮；
     - **交互行为**：
       - 点击任意批次选项，立即发出更新事件并自动关闭浮层；
       - 点击外部（outside click）或按 `Esc` 键自动收起。
     - **设计系统**：
       - 背景使用 `--study-surface`，边框 `1px solid var(--study-border)`，圆角 12px，阴影轻盈温润（`0 4px 16px rgba(0,0,0,0.08)`）。

### C. 单测与回归验证
1. **更新单元测试 (`tests/unit/test_shanbay_strategy.cjs`)**：
   - 彻底修正对 `calculateBatchSplit` 的断言，验证 `40` 对应 `{ review: 120, newWords: 40, total: 160 }`，`20` 对应 `{ review: 60, newWords: 20, total: 80 }` 等所有 15 组组合；
   - 验证出词总数、新词与复习词的配额分配以及不足时的自动补齐逻辑；
   - 运行测试确保所有断言 100% 通过。
2. **端到端构建与截图验证**：
   - 运行 `npm run build`，确保 0 报错、0 警告；
   - 运行 Playwright 验证脚本在 1280px 桌面端与 390px 移动端下的视觉表现，生成截图存至 `verification/`；
   - 运行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site（8080 端口），核验 SHA-256。

---

## 3. 交付纪律
- **只给结论 + 下一步建议两段，过程日志不要写。**
- 不贴冗长流水账，交付结果后直接给出简洁有力的结论与下一步建议。
