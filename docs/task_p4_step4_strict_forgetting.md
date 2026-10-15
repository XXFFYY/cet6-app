# Task Brief: CET-6 单词遗忘严苛降级算法升级与撤销防线验证 (P4-Step4)

## 1. 目标概述
将 `cet6-app` 中扇贝核心词的遗忘算法调整为**扇贝同款严苛模式**（点「不认识」熟练度直接归 0 重新走满 5 阶艾宾浩斯周期），同时构建坚固的**撤销防线**，确保在释义页面点击「撤销」后能够 100% 满血复原到未被污染的原始等级，严禁出现撤销失效或数据死锁问题。

## 2. 具体任务清单与技术要求

### 任务 1：升级严苛遗忘结算算法 (`src/services/shanbay.ts`)
- **文件**：`src/services/shanbay.ts` 中的 `settleShanbayProgress` 函数
- **改动逻辑**：
  - 将原先的温和降级 `rating === 'again' ? Math.max(0, level - 1)` 改为**严苛降级模式**：
    ```ts
    const proficiency = rating === 'good'
      ? Math.min(4, level + (promoted ? 1 : 0))
      : rating === 'hard'
        ? Math.max(1, level)
        : 0 // again 严苛模式：任何老词（无论是 1、2、3 还是 4 级已掌握）一旦点「不认识」，熟练度直接打回 0 级
    ```
  - 当 `rating === 'again'` 时：
    - `proficiency` 必须结算为 `0`；
    - `status` 必须为 `'learning'`（哪怕之前是 `'mastered'` 也立即撤回为学习中）；
    - `interval` 锁定为 1 天（`nextReviewAt = now + 1 * DAY_MS`）；
    - 之后该词必须重新从头完整历经 `1天 -> 2天 -> 4天 -> 7天 -> 15天`（共 5 轮跨天复习成功）才能重新升至 `'mastered'`。

### 任务 2：验证并保障「释义页面撤销」无损恢复防线
- **核心机制**：
  - `src/services/storage.ts` 中的 `recordShanbayStudyRating` 在初次自评时已锁定原始快照 `event.baseline`（包含评分前原本的完整 `level`、`proficiency`、`status`）。
  - 当用户在释义页面点击右上角「撤销」时，触发 `correctRating`（传入 `undoRating`，如 `good` 或 `hard`，并带 `correcting = true`）。
  - **关键保障**：必须确保 `deriveShanbayProgress` 在 `correcting = true` 时，使用的是原始快照 `event.baseline`，而不是被打回 0 后的残血数据。
  - **验收效果**：
    - 例如原本 3 级词，手滑点了「不认识」-> 熟练度被打回 0；
    - 紧接着在当前释义页点击「撤销」-> 系统根据 `event.baseline` 重新计算 `good` -> 熟练度**毫发无损地恢复并升为 4 级（或 hard 保持 3 级）**！绝不能出现“点撤销也回不去，一棒子打死”的 bug。

### 任务 3：编写专项单元测试与回归保障
- **测试文件**：`tests/unit/test_shanbay.cjs`（或新增测试用例）
- **必须覆盖的断言**：
  1. **严苛打回测试**：针对 3 级/4 级老词，打分 `again` 时，断言 `proficiency === 0`，`status === 'learning'`，`nextReviewAt === now + 86400000`；
  2. **撤销回滚专项测试（防一棒子打死）**：
     - 模拟一个 baseline 为 3 级的词；
     - 第一步：评分 `again`，验证其入库进度为 `proficiency: 0`；
     - 第二步：立即对同一上下文执行修正（撤销为 `good`），验证其入库进度**完全恢复为 `proficiency: 4`**，证明基准快照机制完全生效；
     - 第三步：再次修正为 `hard`，验证其入库进度**完全恢复为 `proficiency: 3`**。
  3. 确保所有现有测试用例及新增测试全部 100% 绿色通过。

### 任务 4：构建与同步上线
- 运行 `npm run build`，确保 0 报错、0 警告；
- 产物同步更新至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`，确保公网体验与构建一致。
