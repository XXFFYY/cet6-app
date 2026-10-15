# Task Brief: CET-6 单词学习与释义页面深度体验优化 (P4-Step2)

## 1. 目标概述
优化 `cet6-app` 中扇贝核心词学习弹窗（`ShanbayStudyModal.vue`）的释义展示、音频连播、喇叭交互与进度信息。

## 2. 具体任务清单与技术要求

### 任务 1：彻底清理熟练度展示
- **目标组件**：
  - `src/components/WordBreakdownView.vue`
  - `src/components/WordFlashcard.vue`
- **实现细节**：
  - 释义组件（`WordBreakdownView.vue`）中删除 `<StudyProficiency :value="proficiency" />` 元素及其引用。
  - 在释义展开状态（`phase === 'revealed'`）下，词卡 Hero 区域（`WordFlashcard.vue`）也不再展示熟练度指示条（可通过 `v-if="phase === 'hidden'"` 控制，或在 revealed 时隐藏）。

### 任务 2：词义置顶、同词性合并与往年常考词义标记
- **目标组件**：
  - `src/components/WordBreakdownView.vue`
  - `src/components/ShanbayStudyModal.vue`
  - `src/types/shanbay.ts`
- **实现细节**：
  - 在 `WordBreakdownVM` 构造中，把每个义项（`sense`）关联的真题例句考频（`ext_example_ids.length`）暴露出来（例如 `isExamFrequent: boolean`，判断逻辑为：若该词拥有真题考频且当前义项的 `ext_example_ids.length > 0` 且达到最大考频或 >= 1）。
  - 在 `WordBreakdownView.vue` 中，将词义模块（`.shanbay-meanings`）移动到释义区域最顶层（放在标题 `词义与例句` 正下方或置顶第一视觉位）。
  - **同词性合并**：按 `pos`（词性，如 `n.`、`v.`、`adj.`）分组，将相同词性的义项合并到同一行展示。例如：
    `[n.] 物种；同类人`
  - **常考词义凸显**：对 `isExamFrequent` 为 true 的常考释义文本，应用专属高亮样式：
    - 下划虚线：`border-bottom: 1.5px dashed var(--study-label)` 或 `text-decoration: underline dashed`
    - 字号微增：字体稍微大 1px（如 `font-size: calc(100% + 1px)`）
    - 颜色更黑更醒目：`font-weight: 600`，`color: var(--study-label)`

### 任务 3：例句排版舒适化
- **目标组件**：`src/components/WordBreakdownView.vue`
- **实现细节**：
  - 调小例句字号，防止喧宾夺主：
    - 英文例句 `.example-english` 字号设为 `15px`（约 `0.9375rem`），行高 `1.55`，保持衬线体，阅读自然舒适；
    - 中文例句翻译 `.example-chinese` 字号设为 `13px`（约 `0.8125rem`），次级文本色。

### 任务 4：音频自动播放、连播管线与喇叭交互
- **目标组件**：
  - `src/components/StudyAudioButton.vue`
  - `src/components/ShanbayStudyModal.vue`
  - `src/services/shanbayAudio.ts`
- **实现细节**：
  - **初见新词自动播放**：初次进入自评阶段（`phase === 'hidden'` 且切换到新单词）时，自动调用 `playWord` 播放单词发音。
  - **查看例句自动播放**：用户点击空白查看例句提示（`requestHint`）后，自动播放 `examples[0]` 的例句音频。
  - **自评后连播**：点击「认识」或「不认识」后进入 `revealed` 阶段：
    - 先自动播放单词读音；
    - 单词读音播完后（通过 `player` 的 `onEnded` 回调或事件），自动接续播放当前第 1 条例句的原声。
  - **喇叭按钮交互重构**（`StudyAudioButton.vue`）：
    - 按钮**始终保持喇叭图标**（使用 `Volume2`，例句原声可使用对应喇叭或音频图标），**严禁**在播放时切换为方块 `Square` 暂停键；
    - 播放中时通过波纹/涟漪动效（`.study-audio-wave`）展示播放状态；
    - **重新播放逻辑**：在播放过程中再次点击按钮时，不再是暂停，而是**立即打断并从头重新播放**（即重新触发 play）。

### 任务 5：顶部导航与计时细化
- **目标组件**：
  - `src/components/StudyNavBar.vue`
  - `src/components/ShanbayStudyModal.vue`
- **实现细节**：
  - **释义页无进度**：当 `phase === 'revealed'` 时，顶栏隐藏进度胶囊，让释义阅读更纯粹无压。
  - **自评页细化指标**：当 `phase === 'hidden'` 时，顶部进度条不再仅显示 `0/160`，而是展示精细分类和学习计时：
    - `今日复习 ${reviewedCompleted}/${reviewedTotal} · 今日新词 ${newCompleted}/${newTotal} · ${formattedTime}`
    - 学习时间从弹窗打开起开始计时（每秒更新，格式 `mm:ss`，离开或关闭弹窗时销毁 timer）。
    - 样式保持简洁胶囊设计，适配移动端宽度。

## 3. 验收与交付要求
1. 运行 `npm run build` 确保零错误打包通过；
2. 运行相关单元测试与回归检查（`npm test` 或已有的 unit test 脚本）；
3. 将最终打包产物同步更新至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`，确保公网 `http://82.157.95.75:8080/files/cet6-app.html` 可实时访问体验。
