# 任务书：CET-6 备考 APP - P3 第五项：薄弱题型深层分析与学情诊断报告

## 1. 目标与背景
在完成 P3 错题归集、单题重新挑战与连续专项批刷（闯关流）的基础上，推进 P3 规划第 5 项：**基于历史做题数据的薄弱题型深层分析与学情诊断报告**。

### 核心用户体验目标：
1. **真实数据驱动的学情诊断**：
   - 遍历 IndexedDB `attempts` 表全部历史做题数据（含最新作答记录与正误判定）以及 `wrong_question_retests` / `reviewed_questions`；
   - 聚合四大核心题型：仔细阅读 Section C、听力 Listening、选词填空 Section A、长篇匹配 Section B；
   - 计算每个题型的核心学情指标：
     - 累积做题数 (`totalAnswered`)、正确题数 (`correctCount`)、正确率 (`accuracyRate`)；
     - 待攻克错题数 (`pendingWrongCount`)；
     - 顽固错题数 (`repeatedWrongCount`，指重练依然未通过或多次做错的题目)。
2. **第一薄弱短板（Top Weakness）智能识别与综合诊断**：
   - 在有作答样本（建议 ≥ 3 题）的题型中，自动锁定正确率最低的模块为「主要薄弱项（Primary Weakness）」；
   - 若做题量不足（全部作答 < 5 题），展示友好新手引导：“完成一套真题后即可生成完整学情雷达”。
3. **可解释的提分抓手与定向突破建议**：
   - 根据薄弱题型与错题分布，生成 2~3 条可落地的具体提分建议（例如：“选词填空正确率偏低（45%），建议配合生词本巩固高频核心词汇”、“检测到 3 道高频顽固错题，建议优先启动错题专项批刷攻克”）；
   - 在建议卡片旁提供「一键专项突破」快捷按钮：
     - 若为错题顽固项，点击直接拉起错题批刷（`openBatchRetest`）；
     - 若为某题型薄弱项，点击可直达该题型的真题练习或专项模式。
4. **首页看板与独立深度报告弹层**：
   - 首页 `DashboardView.vue` 增设「📊 学情诊断与薄弱分析」概览卡片，显示主要薄弱项标签与各题型正确率微缩指示；
   - 点击首页卡片或进入入口，呼出完整「学情诊断报告」浮层（`WeaknessAnalysisModal.vue`）。

---

## 2. 涉及文件与具体修改要求

### A. 聚合分析计算引擎 (`src/services/analysisService.ts`，新建)
1. 实现函数 `computeWeaknessAnalysis(attempts, wrongQuestions, retests)`：
   - 提取每个题型作答总数、正确数、正确率百分比；
   - 识别最高正确率题型（优势项）与最低正确率题型（薄弱项）；
   - 计算各题型的薄弱等级标签（如：亟需强化 / 稳步提升 / 表现良好）；
   - 生成结构化的诊断总结（`diagnosisSummary`）与可操作建议列表（`actionableAdvice`）。

### B. 学情诊断弹层组件 (`src/components/WeaknessAnalysisModal.vue`，新建)
1. 界面结构：
   - **头部**：标题「六级备考学情与薄弱诊断」、总刷题量、总正确率、关闭按钮；
   - **薄弱短板卡片**：醒目标记「当前核心薄弱：XXX」，附带简明诊断分析；
   - **题型横向对比列表**：四大题型（仔细阅读 C / 听力 / 选词 A / 长篇 B）的指标卡，包含进度条可视化展示正确率、做题量与错题数；
   - **提分建议与直达突破**：行动建议清单，每条附带「立即突破 →」按钮；
2. 交互与设计规范：
   - 移动端单手操作优化，居中 600px 视口，纯色淡雅纸质色调；
   - 支持 Escape 键关闭，`role="dialog"`，`aria-modal="true"`，键盘 Tab 焦点环锁定。

### C. 状态层与首页集成 (`src/stores/paperStore.ts` & `src/components/DashboardView.vue` & `src/App.vue`)
1. `paperStore.ts`：
   - 增加 `showWeaknessAnalysisModal: boolean` 控制弹层；
   - 增加 Getter 或 Action 异步获取最新分析报告；
2. `DashboardView.vue`：
   - 在首页合适位置（建议位于主练习卡片下方或错题提醒区域附近）嵌入「学情与薄弱分析」卡片；
   - 点击触发 `store.showWeaknessAnalysisModal = true`；
3. `App.vue`：
   - 挂载 `WeaknessAnalysisModal.vue`。

---

## 3. 构建与交付规范
1. **编译构建**：
   - 执行 `npm run build`，必须 0 报错、0 警告完成单文件打包。
2. **测试回归**：
   - 执行 `npm run test:review`，确保既有 14 项单元测试 100% 保持通过。
3. **编写端到端自动化测试脚本**：
   - 编写 `tests/e2e/test_p3_step5_weakness_analysis.cjs`，通过 Playwright 验证：
     1. 首页「学情与薄弱分析」卡片正常渲染与点击打开弹层；
     2. 模拟或读取真实做题数据后，正确率与题型薄弱标签计算无误；
     3. 弹层内题型对比条目、提分建议与直达按钮交互正常；
     4. 关闭弹层能安全返回首页。
4. **发布分发**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site。
5. **汇报规范**：
   - 汇报只输出结论与关键指标两段，不要堆砌流水账。
