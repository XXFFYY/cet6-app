# 任务书：CET-6 备考 APP - P3 阶段第二步：错题重练与复现流转

## 1. 目标与背景
在 P3 第一步（已完成错题归集、首页推荐卡片、原位复盘跳转与已攻克标记）的基础上，根据用户确认的规划，推进 P3 第二步：**错题独立重做（盲测重练）与攻克状态流转**。

**核心体验目标**：
1. **重做时不泄露历史答案**：进入「重新挑战」模式时，默认隐藏用户历史做错的选项和标答，让用户在空白状态下重新作答提交。
2. **答对自动移出待办**：重新提交后，若答对（`is_correct === true`），系统自动将该题标记为「已攻克（`reviewed = true`）」，待复盘错题计数即时扣减；若再次答错，则保留在待复盘中，并展开答案解析与线索比对。
3. **双轨重练入口**：
   - **大厅就地重练**：在错题大厅（`WrongQuestionsModal.vue`）的错题卡片上，支持展开选项快速重新作答并即时判定，方便批量扫除薄弱错题；
   - **原位沉浸重练**：在真题工作台中原位复盘时，亦提供「重新挑战本题」按钮，支持在完整文章/音频上下文中重新选答。
4. **历史数据与重练记录解耦**：
   - 保持原始 IndexedDB `attempts` 历史记录不变（用于记录历史真实答卷情况）；
   - 在错题状态或新增的 `retest` 状态中记录重练次数（`retestCount`）、最后重练结果（`lastRetestCorrect`）与重练时间戳（`lastRetestAt`）。

---

## 2. 涉及文件与具体修改要求

### A. 数据结构与存储接口 (`src/types/paper.ts` & `src/services/storage.ts`)
1. 在 `src/types/paper.ts` 扩展 `WrongQuestionItem`：
   ```ts
   export interface WrongQuestionRetestRecord {
     retestCount: number;
     lastRetestCorrect?: boolean;
     lastRetestOptionId?: string;
     lastRetestAt?: number;
   }
   // 在 WrongQuestionItem 中加入可选的 retest 字段，或扁平化字段：
   // retestCount?: number;
   // lastRetestCorrect?: boolean;
   // lastRetestOptionId?: string;
   // lastRetestAt?: number;
   ```
2. 在 `src/services/storage.ts` 中：
   - 扩展保存错题重练结果的接口：
     `recordWrongQuestionRetest(questionId: string, isCorrect: boolean, selectedOptionId: string): Promise<void>`
   - 当重练答对（`isCorrect === true`）时，自动触发或协同调用 `markQuestionReviewed(questionId, true)`，使该题进入已攻克状态。
   - 读取错题列表时，将重练状态（次数、是否通过、上次选择）一并组装到 `WrongQuestionItem` 返回。

### B. 全局状态与判定方法 (`src/stores/paperStore.ts`)
1. 增加/扩展状态与 Action：
   - `submitWrongQuestionRetest(item: WrongQuestionItem, selectedOptionId: string): Promise<{ isCorrect: boolean }>`
     - 判定所选选项是否与 `correctOptionId` 一致；
     - 调用 storage 持久化重测结果；
     - 若答对，更新本地内存中该题的 `reviewed = true`、`lastRetestCorrect = true`，扣减 `pendingReviewCount`；
     - 若答错，保留 `reviewed = false`、`lastRetestCorrect = false`，更新重测次数；
     - 重新同步首页待复盘数据。
2. 真题工作台原位重做支持：
   - 在复盘模式下，增加或支持“重答本题”交互状态，用户可在 QuestionPanel / 对应题目中重新选择并点击“核对”或“确认重做”。

### C. 界面与交互更新 (`src/components/WrongQuestionsModal.vue` & 相关工作台组件)
1. `src/components/WrongQuestionsModal.vue`：
   - 卡片上增加「重新挑战」状态切换：
     - 未进入重练时：展示题干摘要、正误对比、「原位复盘 ›」与「重新挑战」按钮；
     - 点击「重新挑战」时：卡片展开该题的选项列表（A/B/C/D），隐藏原有的正误对比，变为可点击的单选态；
     - 点击提交：即时显示对错反馈。若答对，弹出「攻克成功！」微动效并转为已攻克收起；若答错，高亮正确答案并提示再接再厉。
   - 增加按状态筛选或标签：支持筛选「待攻克」与「已攻克」。
2. `src/components/DashboardView.vue`：
   - 确保首页推荐卡片数字与 `pendingReviewCount` 保持联动，重做答对后返回首页数字即刻减少。

---

## 3. 构建与验证要求
1. **编译检查**：
   - 在 `/home/ubuntu/cet6-app` 下执行 `npm run build`，确保 TypeScript 检查通过无报错。
2. **部署同步**：
   - 将 `dist/index.html` 复制覆盖到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
3. **自动化端到端验收**：
   - 编写 Playwright 测试脚本（如 `verification/verify_p3_step2_retest.py` 或 `.cjs`）：
     - 注入错题数据；
     - 打开错题大厅，点击某错题的「重新挑战」；
     - 模拟选对正确答案提交，验证状态变为已攻克，待攻克总数减少；
     - 模拟选错答案提交，验证正确答案展开呈现，依然留在待攻克；
     - 验证刷新页面后 IndexedDB 持久化状态完好；
     - 截取桌面与移动端截图保存到 `verification/`。
4. **安全红线**：
   - 严禁重启 `hermes-gateway` 服务！
