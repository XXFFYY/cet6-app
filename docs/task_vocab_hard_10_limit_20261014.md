# 任务书：背单词小组复习硬性 10 词步长门禁

## 1. 任务背景与核心目标
用户在六级真题核心词汇学习中反馈：“最后有点长了，改成不管有多少单词重复，只要点击了 10 个单词就弹出小组复习”。
此前最后一组由于“本轮预约复测词顺延（dueInRound）”以及“尾巴收尾免打扰（isTailShanbayRecall）”机制，会抑制阶段小结，导致用户连续学习了 14 个甚至更多单词，产生疲劳感。

本次任务目标：
**解除重测词顺延与收尾阶段对阶段小结的抑制，将小组复习触发机制改为硬性 10 词步长门禁。无论队列中有多少重复重测词，只要当前批次累计点击推进达到 10 个单词（或队列提前清空），必须立即触发小组复习小结（`checkpointReview = true`）。**

---

## 2. 涉及文件与技术要点

### A. 核心调度逻辑 (`src/services/shanbay.ts`)
1. **硬性 10 词步长门禁**：
   在 `advanceShanbaySession` 中重构 `shouldReview` 的判定：
   - 只要当前批次推进次数达到 10 次（`checkpointAdvanceCount >= 10`），**无条件触发小结**（`checkpointReview = true`），不再被 `!tail`（尾巴收尾免打扰）或 `!dueInRound`（本轮仍有预约词）阻断。
   - 若队列完全清空（`!queueIds.length`），无条件触发最终通关小结（`checkpointReview = true`）。
   - 在推进尚未达到 10 次时（`checkpointAdvanceCount < 10`）：
     - 保持原有在轮次空挡（`waitingForRound`）或阶段完成（`!session.firstPassComplete && firstPassComplete`）时的自然小结能力。
2. **小结后状态重置与流转**：
   - 确认用户在阶段小结中点击“进入下一组”（`continueShanbayBatch`）后，`checkpointAdvanceCount` 正确重置为 0，`checkpointBatchIds` 正确重置为 `[]`，批次递增；
   - 未掌握/待复测的单词在后续组次中继续按照间隔正常呈现，不会丢失。
3. **会话归一化审查**：
   - 检查 `normalizeShanbaySession` 与 `resizeShanbaySession` 中涉及 `checkpointReview` 的逻辑，确保与硬性 10 词步长对齐。

### B. 测试套件对齐与新增验证 (`tests/unit/*` 与 `tests/e2e/*`)
1. **测试断言对齐**：
   - 审查并更新 `tests/unit/test_tail_checkin.cjs`、`tests/unit/test_shanbay_interleaved.cjs`、`tests/unit/test_shanbay_three_pass.cjs` 等文件中之前断言“尾巴收尾阶段完全不弹小结”的旧测试用例；
   - 在测试用例中加入对小结的正常处理（遇 `checkpointReview: true` 时调用 `continueShanbayBatch`），并断言无论在何种阶段，推进次数绝不会在未弹小结的情况下超过 10。
2. **新增针对性测试**：
   - 编写针对性测试，模拟收尾尾巴（Tail）阶段以及大量重叠重测词场景，验证点击推进满 10 次时，`checkpointReview` 准时置为 `true`。

### C. 构建与发布
1. 运行 `npm run build`，确保 0 报错、0 警告生成单文件打包产物；
2. 运行所有关联单元测试及端到端验证，确保全部测试通过；
3. 运行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site。

---

## 3. 交付纪律
- 任务执行完毕后，汇报只需包含两段：**结论一句话** 与 **下一步建议**，不要输出过程流水账日志。
