# 任务书：CET-6 备考 APP - P3 阶段第一步：错题归集与原位复盘链路

## 1. 目标与背景
严格按照 Astra IA 规范（`docs/ia_design_specification.md` 第 4.7 节「结果与复盘」与第 11.3 节「P3 阶段规划」）要求：
1. **真实数据派生**：从用户本地 IndexedDB 的真实练习记录（`attempts`）中，派生提取所有做错的题目（`is_correct === false`），汇总为结构化的待复盘错题库；
2. **首页可解释推荐**：在首页工作台 `DashboardView.vue` 中，若存在待复盘错题，呈现清晰可解释的「复盘推荐卡片」（明确指出：“在《某试卷》中有 N 道错题待复盘”），提供直达复盘入口；
3. **原位复盘直达**：点击错题即可直达对应真题工作台（仔细阅读 C / 选词填空 A / 长篇匹配 B / 听力），精准定位到该题，自动高亮线索句并展开解析；
4. **闭环状态管理**：支持“标记为已复盘/已攻克”，复盘后可原路退回，不破坏原有做题上下文与已有生词数据。

---

## 2. 涉及文件与具体修改要求

### A. 数据结构与存储扩展 (`src/types/paper.ts` & `src/services/storage.ts`)
1. 在 `src/types/paper.ts` 中定义错题项数据契约：
   ```ts
   export interface WrongQuestionItem {
     id: string; // 题目唯一标识 (例如 question_id)
     paperId: string;
     paperTitle?: string;
     mode: 'reading' | 'listening';
     sectionMode?: 'sectionA' | 'sectionB' | 'sectionC';
     unitIndex?: number;
     questionIndex?: number;
     questionNumber?: number;
     questionText?: string;
     selectedOptionId: string;
     correctOptionId?: string;
     clueSentenceIds?: string[];
     timestamp: number;
     reviewed?: boolean;
   }
   ```
2. 在 `src/services/storage.ts` 中扩展纯读与更新接口：
   - `getWrongQuestionsList(): Promise<WrongQuestionItem[]>`：
     - 扫描 `attempts` 表，提取所有 `is_correct === false` 的答题记录；
     - 结合试卷元数据或缓存，丰富题号、试卷标题、题型；
     - 按答题时间 `timestamp` 倒序排列。
   - `markQuestionReviewed(questionId: string, reviewed: boolean): Promise<void>`：
     - 在用户作答记录或专门的 `reviewed_questions` 键值中保存已复盘标记，保证刷新页面后状态持久。

### B. 全局状态与原位复盘动作 (`src/stores/paperStore.ts`)
1. 状态管理：
   - 增加 `wrongQuestions: WrongQuestionItem[]`、`wrongQuestionsLoading: boolean`；
   - 增加 `loadWrongQuestions()` 方法，按需或在首页加载时获取；
   - 增加待复盘数量计算属性 `pendingReviewCount`（未标记 reviewed 的数量）。
2. 原位复盘跳转动作 `reviewWrongQuestion(item: WrongQuestionItem)`：
   - 记录跳出前位置（用于从复盘原路返回首页或错题列表）；
   - 若题型为仔细阅读 C：
     - 加载对应 `paperId` 试卷；
     - 切换到 `sectionC`，定位到对应 `unitIndex` 与 `questionIndex`；
     - 将线索句 `clueSentenceIds` 设为高亮，开启移动端解析抽屉或右侧题目面板；
   - 若题型为选词填空 A 或长篇匹配 B：
     - 切换到对应模块并定位题目；
   - 若题型为听力：
     - 切换到听力工作台并定位对应题号；
   - 切换 `activeNav` 进入沉浸工作台。

### C. 首页复盘推荐卡片与错题大厅 (`src/components/DashboardView.vue` & `src/components/WrongQuestionsModal.vue`)
1. `src/components/DashboardView.vue`：
   - 在欢迎区下方或备考专区上方，增加「待复盘错题」可解释推荐卡片：
     - 若有待复盘错题：展示推荐卡片（例如：“待复盘错题 · 3 道”，“最近在《2023年12月 第1套》中遗留 2 道错题待消化”）；
     - 卡片包含两级操作：主按钮「立即复盘最近错题 ›」，次级链接「查看全部错题列表」；
     - 若无错题或全部已复盘：卡片呈现通关或已复盘状态，不产生视觉负担。
2. 新增或完善错题弹窗/抽屉组件 `src/components/WrongQuestionsModal.vue`：
   - 提供按题型筛选（全部 / 仔细阅读 / 听力 / 选词 / 长篇）；
   - 列表展示：试卷年份名称、题号、题干摘要、用户所选错误选项、正误对比、做题时间；
   - 交互功能：
     - 点击卡片上的「原位复盘 ›」调用 `reviewWrongQuestion` 直接进入真题现场；
     - 提供「标为已攻克」切换勾选，支持撤销。

---

## 3. 构建与验证要求
1. **编译检查**：
   - 在 `/home/ubuntu/cet6-app` 下执行 `npm run build`，确保 TypeScript 检查通过，产物生成无报错。
2. **部署同步**：
   - 编译完成后将 `dist/index.html` 复制到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
3. **自动化端到端验收**：
   - 编写 Playwright 测试脚本（放入 `verification/` 目录下）：
     - 模拟/注入至少一条错题记录；
     - 验证首页卡片正确展示待复盘提示与推荐文案；
     - 验证打开错题弹窗，列表能够正确显示该错题；
     - 验证点击「原位复盘」能正确跳转并定位到对应真题工作台，高亮线索句；
     - 验证标记已复盘后，待复盘计数即时扣减并持久化；
     - 截取桌面端与移动端验收截图保存至 `verification/`。
4. **安全红线**：
   - 严禁重启 `hermes-gateway` 服务！
