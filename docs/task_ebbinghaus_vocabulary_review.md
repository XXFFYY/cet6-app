# 任务书：CET-6 语境生词本——艾宾浩斯遗忘曲线复习模块全量实现

## 1. 目标与背景
用户正在使用 CET-6 备考工作台（`/home/ubuntu/cet6-app`）。目前 `VocabularyView.vue` 只有纯静态生词列表展示和导出功能，缺乏沉浸式复习能力。
本次任务要求实现基于**艾宾浩斯遗忘曲线（Ebbinghaus Forgetting Curve）**与**真题原句语境**的完整单词复习闭环。

## 2. 核心架构与具体要求

### A. 存储与调度层扩展 (`src/services/storage.ts` & `src/services/ebbinghaus.ts`)
1. **扩展 `WordEntry` 接口**（`src/services/storage.ts`）：
   ```ts
   export interface WordEntry {
     word: string
     lemma: string
     sentence_context: string
     sense_zh: string
     added_at: number
     review_count: number
     // 艾宾浩斯字段
     stage?: number          // 0~6: 0=新词, 1=Day 1, 2=Day 2, 3=Day 4, 4=Day 7, 5=Day 15, 6=Day 30 (已掌握)
     last_reviewed_at?: number
     next_review_at?: number // 时间戳，默认加入时为 Date.now()
     lapse_count?: number    // 遗忘打回次数
   }
   ```
2. **新建艾宾浩斯算法调度服务** (`src/services/ebbinghaus.ts`)：
   - 定义 6 级时间间隔常量（毫秒）：
     - `STAGE_INTERVALS_DAYS = [0, 1, 2, 4, 7, 15, 30]`
   - 提供核心纯函数与异步存储交互函数：
     - `calcNextReview(currentStage: number, action: 'again' | 'hard' | 'good'): { nextStage: number, nextReviewAt: number, isMastered: boolean }`
       - `'good'`（掌握）：`nextStage = Math.min(6, currentStage + 1)`，`nextReviewAt = Date.now() + STAGE_INTERVALS_DAYS[nextStage] * 86400000`；
       - `'hard'`（模糊）：保持当前 stage 或推进一半间隔；
       - `'again'`（忘记）：`nextStage = 1`，`nextReviewAt = Date.now() + 1 * 86400000`，`lapse_count + 1`；
     - `saveReviewResult(word: string, action: 'again' | 'hard' | 'good'): Promise<WordEntry>`
     - `getDueVocabulary(): Promise<WordEntry[]>`：过滤出 `(item.next_review_at || 0) <= Date.now() && (item.stage || 0) < 6` 的单词。
     - `getStageStats(): Promise<{ total: number, due: number, learning: number, mastered: number, stageDistribution: number[] }>`

### B. 沉浸式复习组件 (`src/components/VocabularyReviewModal.vue` 或内置在 `VocabularyView.vue`)
1. **双复习模式自由切换**：
   - **模式 1：语境翻转闪卡 (Flashcard)**：
     - 正面：生词大字标题、真题真实例句（例句中目标词用陶土赭红 `#c25e40` 高亮加粗显示）；
     - 点击卡片或按空格翻转，展示背面：中文释义、原形、词性及复习阶段；
   - **模式 2：原句挖空主动召回 (Cloze Recall)**：
     - 原句中的目标生词被挖空（如 `t_____` 或 `[ 填空 ]`），显示中文释义提示；
     - 点击“查看答案”或按空格后揭晓原词；
2. **艾宾浩斯阶段可视化 (Stage Indicator)**：
   - 卡片顶部显示 6 颗精致药丸/节点（如 `● ● ● ○ ○ ○ 第 4 天 (Stage 3)`）；
   - 显示当前单词的累计复习次数及遗忘次数；
3. **交互与操作（防疲劳、低摩擦）**：
   - 底部三个操作按钮：
     - `[1] 忘记 (Again)`
     - `[2] 模糊 (Hard)`
     - `[3] 掌握 (Good)`
   - **键盘全快捷键支持**：
     - `Space` / `Enter`：翻转卡片 / 揭晓答案；
     - `1`：标记忘记；`2`：标记模糊；`3`：标记掌握；
   - **小单元死磕循环（防半途而废）**：
     - 一批次默认固定 15 个词（可配置）；
     - 如果某词点了“忘记”，暂存至当前 session 错题池，在本组末尾自动重新出现，直到本组全绿消灭；
4. **组末清算完成卡片**：
   - 恭喜完成！显示本组掌握词数、下次复习时间预告，点击返回词本。

### C. 词本首页整合 (`src/components/VocabularyView.vue`)
1. 顶部 Header 增加**艾宾浩斯复习总览卡片**：
   - 今日待复习数字徽章；
   - 一键点击进入「开始艾宾浩斯复习」大按钮（若今日待复习为 0，提供“自由复习 / 提前复习”选项）；
2. 词本列表中每张单词卡片显示当前的艾宾浩斯阶段徽标（如 `Stage 2: 2天`，`已掌握`）。

### D. 视觉规范（严格对齐 `cet6-frontend-design-spec`）
- 背景：纸质暖底 `#f5f4ed`，卡片浮层 `#faf9f5` / `#ffffff`；
- 文字：温暖近黑 `#2e2b27`，说明文字 `#78716c`；
- 重点色：陶土赭红 `#c25e40`（生词与强调），沉稳橄榄绿 `#5a7359`（掌握与听力感）；
- 英文排版采用 Editorial Serif 质感，行高 1.72。

---

## 3. 测试与验证标准
1. TypeScript 类型校验与打包构建：
   `cd /home/ubuntu/cet6-app && npm run build`（必须 zero error 成功生成 `dist/`）；
2. 逻辑验证：
   - 包含艾宾浩斯算法单元测试或自测脚本，验证 stage 从 0 到 6 的推进与 again 时的回退；
   - 离线 IndexedDB 读写平稳，无字段缺失崩溃。

## 4. 汇报规范
终端回复只给「一句话结论」+「下一步建议」，不要写流水账。
