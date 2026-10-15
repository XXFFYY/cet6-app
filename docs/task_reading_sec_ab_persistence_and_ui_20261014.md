# 任务书：CET-6 选词填空与长篇阅读状态持久化及交互正误强化

## 1. 任务背景与核心问题
用户在使用 CET-6 备考工作台的阅读模块时，反馈以下关键问题与交互优化需求：
1. **核对与解析状态退出后丢失**：
   - 选词填空（Section A）与长篇阅读（Section B）在点击「核对与解析」后，一旦切卷、刷新页面或退出重新进入，状态自动退回到初始未核对做题态，导致用户必须重新核对甚至不知道自己是否已做完；
   - 根因：`paperStore.ts` 的 `persistSectionAB` 仅保存了答案字典，未保存 `sectionAShowResult` 与 `sectionBShowResult` 布尔值，且进入试卷时直接重置为 `false`。
2. **长篇阅读核对后正误区分不够明显**：
   - 当前卡片仅有轻微浅色细边框，辨识度低；
   - 正确段落和错误选择缺乏强视觉对比。
3. **长篇阅读作答锁定与清空入口不统一**：
   - 核对后用户仍能直接点击选项改选答案；
   - 核对后在做题区有直接的「清空」按钮易误触；要求核对后不可直接清空，只能在顶栏右上角「3个点」更多菜单中选择「清空重做本题」（带确认弹窗），与选词填空统一。
4. **长篇阅读界面文案冗余**：
   - 移动端 Tab 标签包含多余括号与数量：`📑 文章各段 (15段)` 与 `🎯 匹配陈述句 (10题)`；
   - Tab 栏右侧存在多余的「整段译文」按钮。

---

## 2. 具体需求与改动范围

### A. 状态持久化与恢复 (`src/stores/paperStore.ts`, `src/services/storage.ts`, `src/components/SectionABankedCloze.vue`, `src/components/SectionBLongReading.vue`)
1. **数据模型扩展**：
   - `persistSectionAB()` 序列化对象中增加 `sectionAShowResult: boolean` 与 `sectionBShowResult: boolean`；
   - 存储层（LocalStorage `cet6_sec_ab_${paperId}` 与 IndexedDB `saveSectionABAnswers`）支持保存和读取这两个字段。
2. **状态还原与触发**：
   - `loadSectionABAnswers(paperId)` 读取数据后，若存在已保存的 `sectionAShowResult` / `sectionBShowResult`，恢复至 store；
   - `SectionABankedCloze.vue` 中点击「核对与解析」/「收起解析」时，同步调用 `store.persistSectionAB()`；
   - `SectionBLongReading.vue` 中点击「核对与解析」/「收起解析」时，同步调用 `store.persistSectionAB()`；
   - `resetSectionA()` 和 `resetSectionB()` 重置时，将对应的 showResult 置为 `false` 并落盘。

### B. 长篇阅读正误视觉大幅强化 (`src/components/SectionBLongReading.vue`)
1. **卡片视觉强化**：
   - 正确卡片 `.question-item-card.correct`：
     - 浅绿背景（例如 `background: rgba(90, 115, 89, 0.08);` 或对应浅色）；
     - 橄榄绿加粗边框（`border: 1.5px solid var(--olive);`）；
   - 错误卡片 `.question-item-card.wrong`：
     - 浅红背景（例如 `background: rgba(194, 94, 64, 0.08);` 或对应浅色）；
     - 陶土红加粗边框（`border: 1.5px solid var(--terracotta);`）。
2. **选项按钮反馈强化**：
   - 核对状态下（`store.sectionBShowResult === true`）：
     - 正确段落对应的字母按钮高亮绿底白字（`background: var(--olive); color: #ffffff; border-color: var(--olive);`）；
     - 若用户选了该题但选错，用户选错的段落字母按钮高亮红底白字（`background: var(--terracotta); color: #ffffff; border-color: var(--terracotta);`）；
     - 正确段落与错误选项一目了然。

### C. 核对后锁定与清空入口移至右上角三点菜单 (`src/components/SectionBLongReading.vue`, `src/components/ContextRibbon.vue`)
1. **核对后锁定**：
   - 当 `store.sectionBShowResult` 为 true 时，点击选项字母按钮不生效（禁止修改作答）。
2. **移除做题区清空按钮**：
   - 移除 `SectionBLongReading.vue` Tab 栏右侧原本的「清空」按钮（`.reset-btn`）。
3. **右上角三点菜单统一接入**：
   - 在 `ContextRibbon.vue` 更多菜单中：
     - 增加 Section B 的处理：当 `store.readingSectionMode === 'sectionB' && !store.wrongReview` 时，展示「清空重做本题」菜单项（disabled 状态为 `store.sectionBAnsweredCount === 0`）；
     - 点击后弹出二次确认弹窗：`确认清空长篇阅读的作答记录重新开始吗？`；
     - 确认后调用 `store.resetSectionB()`（清空答案并重置 `sectionBShowResult = false`，且持久化）。

### D. 标签文案精简与移除整段译文 (`src/components/SectionBLongReading.vue`)
1. **Tab 标签清洗**：
   - 将 `📑 文章各段 ({{ sectionB.paragraphs.length }}段)` 改为 `📑 文章各段`（删除括号及段数）；
   - 将 `🎯 匹配陈述句 (10题)` 改为 `🎯 匹配陈述句`（删除括号及题数）。
2. **移除整段译文按钮**：
   - 彻底删除 Tab 栏右侧的「整段译文/收起译文」按钮（`.action-pill-btn`）。

---

## 3. 验收与交付标准
1. **构建与现有测试全绿**：
   - 运行 `npm run build`，确保 0 报错、0 警告输出单文件产物；
   - 运行 `npm test -- --run`，原有测试全部保持通过。
2. **自动化与 Playwright 端到端验收**：
   - 编写或更新 Playwright 验证脚本（针对移动端 390px 与桌面端）：
     - 测试选词填空与长篇阅读作答后点击「核对与解析」，重新加载页面，验证状态依然为核对状态；
     - 测试长篇阅读核对后卡片正误样式与字母高亮颜色；
     - 测试核对后点击字母无法篡改答案，做题区无清空按钮；
     - 测试右上角三点菜单清空重做功能正常；
     - 验证 Tab 标签文案无括号，无整段译文按钮；
     - 保存验收截图到 `verification/`。
3. **部署同步**：
   - 运行 `python3 scripts/publish_ground_truth.py` 同步最新成果至 briefing-site。
