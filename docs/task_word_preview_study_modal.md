# Task: 单词书点击卡片直接复用背词释义界面 (preview 模式)

## 1. 核心目标
彻底废除此前额外单造的简易详情弹窗（`VocabularyWordDetailModal.vue`）。在单词书（`CoreVocabularyPane`）中点击任意单词卡片时，直接拉起背词模块（`ShanbayStudyModal`）的单词预览模式，**直接进入点击“认识”后的完整释义界面（`revealed` 状态）**，无需回忆自评；关闭或点击底部操作按钮时直接返回词书。

## 2. 涉及文件与具体要求

### (1) 交互链路与组件改造 (`src/components/VocabularyView.vue`, `src/components/VocabularyTaskHost.vue`)
- 在 `VocabularyView.vue` 中，点击单词列表项触发的预览不再设置 `definitionWord`，而是直接调用背词 store 的预览逻辑（例如 `core.startStudy(1, word.vocabulary_id)`）。
- 确保从词书点击预览进入后，关闭弹窗时能平滑恢复词书滚动锚点与焦点。
- 彻底清理对 `VocabularyWordDetailModal.vue` 的引用与多余代码，可以直接删除或废弃该文件。

### (2) 预览会话状态支持 (`src/services/shanbay.ts`, `src/stores/shanbayStore.ts`)
- 当 `createShanbaySession` 传入 `wordId`（即单词预览 `planMode: 'preview'`）或者在 `preview` 模式打开时，会话初始状态即为 `revealed: true`，`rating: 'good'`（或者跳过 `hidden` 阶段）。
- 确保在 `preview` 模式下：
  - 打开 `ShanbayStudyModal` 时，直接渲染 `phase === 'revealed'`（展示 `WordBreakdownView`：中文释义、考频虚线标记、例句及原声播放、易混词辨析、生词本收藏等全套成熟能力）。
  - 不会触发误打卡、不会污染每日已学/待学队列与连续打卡计数。

### (3) 动作栏与导航适配 (`src/components/ShanbayStudyModal.vue`, `src/components/StudyActionBar.vue`)
- 在 `isPreview` 为 true 时：
  - 底部操作栏不需要展示“下一个单词”或自评按钮，直接展示一个全宽 primary 按钮：“返回词书”（点击执行 `requestClose` / 关闭并返回词表）。
  - 顶栏关闭按钮或 ESC 键同样触发优雅退出并返回词表。

### (4) 测试与构建交付
- 运行 `npm test`，确保全部 49+ 个单元与集成测试完全通过，如有受影响的测试用例一并同步重构适配。
- 运行 `npm run build` 打包。
- 运行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "feat: direct reuse of study modal breakdown for vocabulary book preview"` 将代码构建、提交并推送到远端 `origin/main`。
- 确保产物同步至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
