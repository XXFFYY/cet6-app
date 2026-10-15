# 任务书：CET-6 备考 APP - P3 阶段第三步：题型薄弱分布统计与连续专项批刷（闯关模式）

## 1. 目标与背景
在 P3 第一步（错题归集、原位复盘跳转与已攻克标记）和第二步（单题盲测重新挑战、攻克状态流转已就绪）的基础上，推进 P3 第三步：**题型薄弱分布统计看板与按题型连续专项批刷（闯关流）**。

### 核心用户体验目标：
1. **题型薄弱分布看板**：
   - 在错题大厅（`WrongQuestionsModal.vue`）中，直观展示四大题型（仔细阅读 C / 听力 / 选词 A / 长篇 B）的薄弱分布：
     - 每个题型显示当前「待攻克数 / 总错题数」或攻克进度比例；
     - 点击题型小卡片或统计胶囊可直接联动切换题型筛选。
2. **按题型连续专项批刷（闯关模式）**：
   - 解决目前只能单题卡片逐个点开做、效率低的痛点；
   - 在错题大厅顶部提供「⚡ 开始专项批刷（N题待攻克）」主操作按钮；
   - 点击后呼出轻量沉浸批刷浮层（`WrongQuestionBatchModal.vue`）：
     - 仅载入当前所选题型且处于「待攻克（`!reviewed`）」状态的题目（支持选择批次，如 5 题 / 10 题 / 全部）；
     - 连续答题流：顶部进度条（第 K/N 题） -> 题干与选项单选 -> 点击提交核对 -> 答对直接提示「攻克成功！」并流转到下一题；答错保留提示解析并允许「看解析后下一题」；
     - 刷完弹出结算战报（例如：“本次挑战 N 题，成功攻克 M 题！”），点击完成自动关闭批刷并刷新错题大厅与首页推荐卡片。
3. **数据契约与持久化联动**：
   - 复用既有的 `recordWrongQuestionRetest` 存储与状态流转机制；
   - 批刷中答对的题目自动标为已攻克（`reviewed = true`，扣减 `pendingReviewCount`），保持 IndexedDB 数据真实可靠。

---

## 2. 涉及文件与具体修改要求

### A. 全局状态扩展 (`src/stores/paperStore.ts`)
1. 增加题型错题统计派生属性（Getter / computed）：
   - `wrongQuestionsStats`：计算各题型（`sectionC`, `listening`, `sectionA`, `sectionB`）的待攻克数 (`pending`)、总错题数 (`total`)、攻克率 (`ratio`)。
2. 增加专项批刷控制状态与 Action：
   - `showWrongBatchModal: boolean`
   - `batchRetestQueue: WrongQuestionItem[]`
   - `openBatchRetest(filter?: string, countLimit?: number)`：提取符合条件的待攻克错题进入批刷队列。

### B. 新增连续批刷组件 (`src/components/WrongQuestionBatchModal.vue`)
1. 浮层结构：
   - 顶部：题型标签、当前进度（第 K/N 题）、退出按钮；
   - 中部：题干（支持摘要或文本展示）、选项列表（A/B/C/D 单选）；
   - 底部：提交核对按钮 / 下一题按钮 / 即时正误反馈区；
   - 结算态：若题目刷完，展示本次战报（挑战数、攻克数、待巩固数）及「返回错题大厅」主按钮。
2. 无障碍与单手交互：
   - 严格遵循移动端单手操作与居中安全视口（约 600px 居中）；
   - 支持键盘 Esc 退出与无障碍属性（`role="dialog"`，`aria-modal="true"`）。

### C. 错题大厅改造 (`src/components/WrongQuestionsModal.vue` & `src/App.vue`)
1. 在 `WrongQuestionsModal.vue`：
   - 在原有过滤器上方或整合处，增加题型分布统计看板胶囊；
   - 增加「⚡ 专项批刷」快捷动作入口（若当前题型待攻克数为 0 则禁用或提示已全通关）；
2. 在 `src/App.vue` 挂载 `WrongQuestionBatchModal`（或在 `WrongQuestionsModal` 内部触发子组件）。

---

## 3. 构建与交付规范
1. **构建与测试**：
   - 必须通过 `npm run build`（TypeScript 严格检查，零编译报错）；
   - 必须通过 `npm run test:review`（既有 14 项单元测试 100% 保持通过）；
2. **发布分发**：
   - 执行 `python3 scripts/publish_ground_truth.py` 将最新前端产物同步分发到 briefing-site（`cet6-app.html` 等）。
3. **编写端到端验证脚本并执行**：
   - 编写 Playwright E2E 脚本（如 `tests/e2e/test_p3_step3_batch.cjs`），验证：
     1. 错题大厅显示题型分布统计数据；
     2. 点击「专项批刷」可成功拉起连续闯关浮层；
     3. 选项提交与对错流转正常，答对可计入攻克；
     4. 结算战报展示正常，退出后列表与计数即时更新。
4. **汇报规范**：
   - 汇报只给结论与关键验证结果两段，不要输出冗长的流水账。
