# 任务书：CET-6 备考 APP - P1 阶段：建立任务与恢复骨架（解耦入口与沉浸做题）

## 1. 目标与背景
严格按照 Astra IA 规范（`docs/ia_design_specification.md`）中的 P1 阶段要求，彻底消除“点击底栏直接锁进做题界面、底栏消失”的突兀体验。将**浏览大厅层**（L1 Browsing Hall）与**做题沉浸层**（L2 Immersive Workspace）从单一的 `activeNav` 状态中彻底解耦。

让阅读、听力都有清晰的**任务入口大厅**、**沉浸做题工作台**、**断点精确恢复**与**分层退回动线**。

---

## 2. 涉及文件与具体修改要求

### A. 全局状态扩展 (`src/stores/paperStore.ts`)
- **解耦大厅导航与沉浸工作台状态**：
  - 目前 `activeNav: 'dashboard' | 'reading' | 'listening' | 'library' | 'vocabulary'` 既管底栏又管做题。
  - 增加/规范工作台沉浸状态：
    - 例如 `isWorkspaceActive: boolean`（或者 `activeWorkspace: 'reading' | 'listening' | null`）。
    - 当 `activeNav === 'reading'` 且 `!isWorkspaceActive` 时，展示**阅读专区大厅**；当用户点击“开始练习”或“继续练习”后，设置 `isWorkspaceActive = true`，进入**阅读沉浸工作台**；
    - 当 `activeNav === 'listening'` 且 `!isWorkspaceActive` 时，展示**听力专区大厅**；点击“开始磨耳朵/精听”后，设置 `isWorkspaceActive = true`，进入**听力沉浸工作台**；
    - 从工作台返回时，若来源栈或默认退出，将 `isWorkspaceActive = false`，自然退回对应的阅读/听力大厅（或来源页面），底栏恢复显示。
- **任务断点与恢复模型（Task Anchor）**：
  - 阅读保存并能恢复：当前试卷 ID、题型模式（`sectionA` | `sectionB` | `sectionC`）、仔细阅读篇章（Passage 1/2）、最后聚焦题号。
  - 听力保存并能恢复：当前试卷 ID、音频播放时间戳（秒/毫秒）、当前 Section / Unit 索引、最后聚焦句子 ID。

### B. 新增阅读轻量入口大厅 (`src/components/ReadingHomeView.vue`)
- **界面与交互规范**：
  - 顶部：当前选定真题名称（如“2023年12月 第1套”），支持点击快速去题库换卷。
  - 核心卡片 1：**阅读断点续做卡片**。
    - 展示上次练习的题型（选词填空 A / 长篇匹配 B / 仔细阅读 C）、练习进度与正确率。
    - 明确的主行动按钮：“继续练习” → 点击直接打开沉浸阅读工作台，恢复到对应篇章与题号。
  - 核心卡片 2：**三大题型专项突破入口**（Section A / Section B / Section C）。
    - 清楚展示题型特征、题量与分值说明（如：选词填空 10 题、长篇阅读 10 题、仔细阅读 2 篇 10 题）。
    - 每个卡片均有“开始训练”按钮，点击进入对应题型的沉浸工作台。
  - 底部快速指引：去题库浏览全部 63 套试卷。

### C. 新增听力轻量入口大厅 (`src/components/ListeningHomeView.vue`)
- **界面与交互规范**：
  - 顶部：当前听力试卷名称，标注“官方原声听力（41套可选）”。
  - 核心卡片 1：**听力断点精听卡片**。
    - 显示上次播放时间点与 Section / 单元名称。
    - 明确的主行动按钮：“继续精听 / 磨耳朵” → 点击进入沉浸听力工作台，并从上次时间戳继续。
  - 核心卡片 2：**听力模块选择**。
    - Section A（长对话 / 短篇新闻）、Section B、Section C 等单元选择列表。
    - 支持直接点击某一单元进入听力工作台。
  - 底部指引：去题库筛选 41 套含音频真题。

### D. 视图分发与底栏控制 (`src/App.vue` & `src/components/BottomTabBar.vue`)
- 在 `App.vue` 中：
  - 当 `store.activeNav === 'reading'`：
    - 若 `!store.isWorkspaceActive`，渲染 `<ReadingHomeView />`；
    - 若 `store.isWorkspaceActive`，渲染现有的阅读工作台（`ReadingPane` / `SectionABankedCloze` / `SectionBLongReading`）。
  - 当 `store.activeNav === 'listening'`：
    - 若 `!store.isWorkspaceActive`，渲染 `<ListeningHomeView />`；
    - 若 `store.isWorkspaceActive`，渲染现有的 `<ListeningWorkspace />`。
- **底栏显示规则**：
  - 只有在 `store.isWorkspaceActive`（即用户正在沉浸做题/精听）时，才隐藏 `<BottomTabBar />`；
  - 在 5 个专区大厅（`dashboard`, `reading`, `listening`, `library`, `vocabulary`）浏览时，底栏始终常驻展示，用户点击任意 Tab 秒级切换，绝不突兀隐藏。

### E. 顶栏返回与上下文提示 (`src/components/GlobalNav.vue`)
- 维护栈式返回：
  - 当在阅读/听力大厅时，点击返回（若有历史栈）退回首页，若无历史栈不显示返回箭头；
  - 当在阅读/听力做题工作台时，左上角返回按钮明确指示返回上一级大厅（例如“‹ 阅读专区”或“‹ 听力专区”或“‹ 题库”），点击退出工作台沉浸态，恢复大厅与底栏。

---

## 3. 构建与验证要求
1. **类型与构建检查**：
   - 在 `/home/ubuntu/cet6-app` 下执行 `npm run build`，确保 TypeScript 检查通过无 error，成功生成 `dist/index.html`。
2. **部署产物同步**：
   - 将 `dist/index.html` 复制同步至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
3. **Playwright 动线与交互验收**：
   - 编写验收测试脚本执行以下检查：
     - 点击底栏「阅读」Tab，进入的是阅读大厅，底栏依然存在，页面展示断点卡与 3 种题型卡；
     - 点击任一题型“开始训练”，底栏隐藏，进入阅读做题工作台；
     - 在阅读工作台点击顶栏返回，成功退回阅读大厅，底栏重新出现；
     - 点击底栏「听力」Tab，进入听力大厅，底栏依然存在；点击“继续精听”，进入听力工作台且底栏隐藏；点击返回恢复大厅；
     - 控制台 0 JS 报错。

---

## 4. 规范与纪律
- 严格遵循 Vue 3 `<script setup lang="ts">` 规范与现有设计 Token。
- 严禁重启 `hermes-gateway`。
