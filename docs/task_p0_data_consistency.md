# 任务书：CET-6 备考 APP - P0 阶段：统一信息与基础状态一致性

## 1. 目标与背景
严格按照 Astra IA 规范（`docs/ia_design_specification.md`）中的 P0 阶段要求，消除应用中的硬编码套数、首页与生词本数据源不同步、首次使用展示虚假做题进度等底层数据一致性问题，为后续 P1 任务大厅重构打牢数据基础。

---

## 2. 涉及文件与具体修改要求

### A. 顶栏消除硬编码 (`src/components/GlobalNav.vue`)
- **现状**：代码中第 54 行写死了 `59 套真题`。
- **修改**：导入题库清单 `library_manifest.json`（或从 store getter 获取），动态展示真实套数（当前实际为 63 套）：`{{ totalPapersCount }} 套真题`。

### B. 首页生词数据源统一与首次状态区分 (`src/components/DashboardView.vue`)
- **生词统计统一数据源**：
  - 废弃当前读取 LocalStorage (`localStorage.getItem('cet6_user_vocab')`) 的逻辑。
  - 改为从 `../services/storage` 导入 `getVocabularyList`，组件挂载和页面激活（focus/visibilitychange）时异步获取真实生词总数，与生词本 (`VocabularyView.vue`) 的 IndexedDB 完全保持同一数据源。
  - 在加入生词或删除生词后，数据能正确响应。
- **明确首次开始与断点续做**：
  - 检查用户是否有真实答题记录或练习历史（例如通过 `hasActiveAttempt` 或用户回答记录）。
  - 若为全新用户（无任何做题记录），不要展示虚假的“当前练习试卷：2023年12月 (已做 0/10 题)”，而是展示亲和明确的“开启首套真题冲刺”引导卡片，引导点击开启第一套练习；
  - 若用户已有答题进度，才展示“继续练习”断点续做卡片，并准确标注试卷名、题型与已答进度。
- **题目进度与统计分母清晰**：
  - 保持各题型进度文字分母与状态明确（选词填空 A 10 空、长篇匹配 B 10 题、仔细阅读 C 10 题）。

### C. 全局状态扩展 (`src/stores/paperStore.ts`)
- 增加题库资产总量的统一 getter：
  - `totalPapersCount`: 题库总套数（从 `library_manifest.json` 派生，当前为 63）。
  - `audioPapersCount`: 含官方听力音频的套数（当前为 41）。
- 确保相关组件均可通过 store 访问统一派生数据，消除各组件自行写死数字的隐患。

### D. 题库大厅状态与提示优化 (`src/components/LibraryView.vue`)
- 确认试卷统计和筛选标签使用动态计算派生值。
- 在音频筛选和试卷卡片中，明确区分“含官方原声听力（41套）”与“纯阅读真题卷（22套）”，避免用户产生试卷资源缺失的误解。

---

## 3. 构建与验证要求
1. **类型与构建检查**：
   - 在 `/home/ubuntu/cet6-app` 目录下执行 `npm run build`（包含 `vue-tsc -b` 与 `vite build`），确保无 TypeScript 报错，成功产出 `dist/index.html`。
2. **部署产物同步**：
   - 将 `dist/index.html` 单文件复制同步至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
3. **Playwright 验证**：
   - 编写或运行轻量验证脚本，检查：
     - 顶栏和首页显示的套数是否均为 63 套（无 59 遗留）。
     - 首页生词数字与 IndexedDB 真实词数是否一致。
     - 页面在控制台无任何 JS 异常或警告。

---

## 4. 规范与纪律
- 严格遵循 Vue 3 `<script setup lang="ts">` 规范。
- 严禁重启 `hermes-gateway`。
