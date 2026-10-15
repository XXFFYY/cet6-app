# 任务书：CET-6 备考 APP - P2 阶段：打通语境闭环（生词本 ⇄ 真题例句双向原路回跳）

## 1. 目标与背景
严格按照 Astra IA 规范（`docs/ia_design_specification.md`）中的 P2 阶段要求，彻底打通「做题查词收录」与「生词复习回溯」的双向链路。
实现：
1. 查词收藏时精准保存来源真题坐标（试卷 ID、题型模式、篇章 Passage、题号或听力时间戳/句子 ID）与原句快照；
2. 生词列表与艾宾浩斯复习卡片支持点击「查看真题语境」，直接跳转并定位到该真题段落与句子；
3. 查看完后点击顶栏返回，能够**原路安全返回**生词复习现场，保持复习卡片位置、队列与未完成评分状态；
4. 优雅兼容未记录精确坐标的历史老生词。

---

## 2. 涉及文件与具体修改要求

### A. 数据结构与存储扩展 (`src/types/paper.ts` & `src/services/storage.ts`)
- 在生词条目 `VocabularyItem` 中扩展来源上下文坐标字段 `contextSource?: VocabularySourceContext`:
  ```ts
  export interface VocabularySourceContext {
    paperId: string;
    paperTitle: string;
    mode: 'reading' | 'listening';
    readingSectionMode?: 'sectionA' | 'sectionB' | 'sectionC';
    passageIndex?: number;
    questionId?: string;
    sentenceId?: string;
    timestamp?: number; // 听力音频时间戳（秒）
    snippet?: string;   // 出现时的原句文本快照
  }
  ```
- 确保 `storage.ts` 中的 IndexedDB 升级/存储逻辑能够兼容新旧数据，不破坏现有生词库。

### B. 查词收藏端坐标写入 (`src/components/InteractiveText.vue` & `ListeningWorkspace.vue` & `CustomSelectionPopover.vue`)
- 在阅读中查词收藏或划词收录时：
  - 从 `paperStore` 获取当前试卷 ID、试卷标题、`readingSectionMode`（A/B/C）、当前篇章索引，以及被点击的句子文本；
  - 构造完整的 `contextSource` 并传入收藏方法。
- 在听力中查词收藏时：
  - 获取当前听力试卷 ID、标题、当前播放的音频秒数 `currentTime`、当前句子 ID 及句子英文文本，一并作为 `contextSource` 保存。

### C. 全局状态与原路回跳机制 (`src/stores/paperStore.ts`)
- 增加复习现场恢复栈/标记：
  - 例如 `reviewResumeState`: 记录从生词复习跳出时的现场（复习会话 ID、当前卡片索引、已评分列表、弹窗打开状态）。
- 增加统一跳转至真题语境的方法 `jumpToContextSource(source: VocabularySourceContext)`：
  - 记录“跳回来源为生词本/复习弹窗”；
  - 切换试卷（若与当前试卷不同则加载对应试卷）；
  - 切换模式与工作台：若为阅读，设置对应 `readingSectionMode`，打开沉浸工作台；若为听力，载入对应听力卷并跳转至对应时间戳；
  - 触发目标句子高亮闪烁或视口滚动定位。
- 增强返回动线 (`handleBack` / `goBack`)：
  - 当从真题语境返回且检测到存在 `reviewResumeState` 时，退出工作台，原路恢复生词大厅并重新打开复习弹窗，精确恢复卡片索引与队列状态！

### D. 生词列表与复习卡片交互 (`src/components/VocabularyView.vue` & `src/components/VocabularyReviewModal.vue`)
- `VocabularyView.vue`：
  - 生词列表卡片上，如果存在 `contextSource`，显示真题来源标签（如 `🏷️ 2023年12月 第1套 · 仔细阅读 P1` 或 `🏷️ 2022年06月 · 听力 Section A`）；
  - 点击来源标签，即可一键直达真题语境。
- `VocabularyReviewModal.vue`：
  - 艾宾浩斯复习翻卡到背面（释义页）时，若该词有 `contextSource`，显著展示「📖 查看真题语境」按钮；
  - 点击时保存当前复习现场到 store，并触发跳转；
  - 若为无坐标老词，仅展示原有本地例句快照。

---

## 3. 构建与验证要求
1. **类型与构建检查**：
   - 在 `/home/ubuntu/cet6-app` 下执行 `npm run build`，确保无 TypeScript 报错，成功产出 `dist/index.html`。
2. **部署产物同步**：
   - 将 `dist/index.html` 复制同步至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
3. **Playwright 语境回跳验收测试**：
   - 编写验收测试脚本验证：
     - 在生词本中查看带来源的词汇卡片；
     - 在复习模式翻到卡片背面，点击“查看真题语境”，成功跳转并进入对应真题工作台；
     - 在真题工作台点击顶栏返回，成功原路退回生词本复习弹窗，当前复习卡片索引与进度未丢失；
     - 浏览器控制台 0 JS 异常报错。

---

## 4. 规范与纪律
- 严格遵循 Vue 3 `<script setup lang="ts">` 规范。
- 严禁重启 `hermes-gateway`。
