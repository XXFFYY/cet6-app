# 任务书：CET-6 App 划词翻译、生词本与背单词加入单词读音

## 1. 任务背景与核心目标
在 CET-6 App（`/home/ubuntu/cet6-app`）中，为划词翻译、全屏查词、生词本列表以及背单词（艾宾浩斯复习）功能加入纯单词发音能力。

**核心约束与规则**：
1. **仅单词发音**：不实现句子或长文本发音。
2. **划词翻译限制**：划选中仅有单个英文单词时显示发音小喇叭；划选了多词短语或长句时自动隐藏发音按钮。
3. **背单词（VocabularyReviewModal）自动化与手动发音**：
   - 切换到新单词卡片时，自动朗读一次该单词；
   - 点击查看答案/揭晓释义时，再次自动朗读一次该单词；
   - 卡片正反面均保留小喇叭按钮，支持随时手动点击重播（点击需阻止事件冒泡，不得误触发卡片翻转）。
4. **生词本与查词弹窗**：生词卡片标题和全屏查词标题旁均增加手动发音小喇叭。
5. **构建、测试与发布**：确保全部自动化测试通过，完成 TypeScript 编译打包，并调用 `python3 scripts/publish_ground_truth.py` 发布到生产目录。

---

## 2. 关键文件与涉及范围
- 新增：`src/services/speech.ts`
- 修改：
  - `src/components/CustomSelectionPopover.vue`
  - `src/components/VocabularyReviewModal.vue`
  - `src/components/VocabularyView.vue`
  - `src/components/GlobalLookupModal.vue`
- 测试与发布脚本：
  - `scripts/test_ebbinghaus.cjs`
  - `scripts/verify_vocabulary_review.cjs`
  - `scripts/publish_ground_truth.py`

---

## 3. 具体实现要求

### 3.1 语音播放服务封装 (`src/services/speech.ts`)
1. **单词校验**：
   ```ts
   export function isSingleWord(text: string | null | undefined): boolean {
     if (!text) return false
     const trimmed = text.trim()
     // 不含空格，且为纯英文单词（支持常见连字符与撇号，如 state-of-the-art, don't）
     if (/\s/.test(trimmed)) return false
     return /^[a-zA-Z]+(?:['’-][a-zA-Z]+)*$/.test(trimmed)
   }
   ```
2. **音频播放**：
   - 清洗目标词，保留有效发音原词；
   - 优先在线真人发音音频：`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(cleanWord)}&type=2`（美音）；
   - 异常兜底：若加载失败或离线，自动使用 `window.speechSynthesis`（`lang = 'en-US'`）进行本地合成发音；
   - 音频实例管理：维护全局单例 Audio 实例或在播放新词前终止上一段正在播放的音频，防止连续切卡或狂点时音频重叠；
   - 自动播放异常安全：所有 `.play()` 调用必须携带 `.catch(() => {})`，避免被浏览器 Autoplay Policy 或无音频设备环境抛出未捕获错误。

### 3.2 划词浮窗 (`src/components/CustomSelectionPopover.vue`)
- 在头部 `header-text-group` 选中文本右侧：
  - 当 `isSingleWord(customSelectionState.text)` 为 true 时渲染小喇叭发音按钮（使用 `lucide-vue-next` 的 `Volume2` 图标）；
  - 点击按钮调用 `playWordAudio(customSelectionState.text)`；
  - 多词短语时不显示按钮。
- 样式小巧优雅，hover 和 active 有微反馈。

### 3.3 全屏查词弹窗 (`src/components/GlobalLookupModal.vue`)
- 在大标题 `word-heading` 右侧：
  - 当 `isSingleWord(store.globalLookupWord)` 为 true 时渲染小喇叭发音按钮；
  - 点击调用 `playWordAudio(store.globalLookupWord)`。

### 3.4 生词本列表 (`src/components/VocabularyView.vue`)
- 在生词卡片标题栏 `word-title` 内的 `word-text` 旁边：
  - 增加发音小喇叭按钮，点击播放 `item.word`；
  - 避免影响删除等已有按钮的布局。

### 3.5 背单词/艾宾浩斯复习 (`src/components/VocabularyReviewModal.vue`)
- **自动播放**：
  - 切入新卡片时（即 `current.value?.word` 变更为新词时）：自动触发一次 `playWordAudio(current.value.word)`；
  - 揭晓答案时（`reveal()` 触发且 `revealed.value === true`）：再次自动触发一次 `playWordAudio(current.value.word)`；
- **手动发音**：
  - 在卡片正面 `recall-word` 旁边、以及卡片背面释义区域的单词旁边，均提供显式的小喇叭按钮；
  - 必须加上 `@click.stop="playCurrentWord"`，确保点击发音不会误触发卡片的 `reveal()` 翻转行为；
  - 在原句挖空召回模式（`mode === 'cloze'`）下，未揭晓时卡片正面上不显示单词，此时亦不应显示明文小喇叭以防剧透，但在揭晓后显示并可发音。

---

## 4. 验证与交付标准
1. **自动化测试**：
   - 运行 `npm run test:review`（通过）
   - 运行 `npm run verify:review`（通过）
   - 若有需要，更新或添加针对发音功能的单元测试或 headless 浏览器测试。
2. **类型检查与构建**：
   - 运行 `npm run build`，确保 `vue-tsc` 零类型错误，`vite build` 成功输出 singlefile 单文件 `dist/index.html`。
3. **发布与产物确认**：
   - 运行 `python3 scripts/publish_ground_truth.py`；
   - 验证三处发布文件（`cet6-app.html`, `cet6-master-workspace.html`, `cet6-master-demo.html`）SHA-256 一致性。
4. **真机/无头浏览器截图与功能验收**：
   - 使用 Playwright 或 Puppeteer 截取划词浮窗单词小喇叭、生词本小喇叭、背单词卡片小喇叭的真实渲染截图，并保存至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/` 供验收查看。
