# 任务书：阅读题眼上半屏锚定与听力跟读中间偏上黄金位自动吸附恢复

## 1. 任务背景与核心痛点
用户提出两个高频移动端做题交互体验痛点：
1. **阅读题眼定位被遮挡**：
   - 在 Section C 仔细阅读中，点击“定位到题眼”后，之前使用 `el.scrollIntoView({ block: 'center' })` 将句子滚到屏幕垂直绝对中心；
   - 移动端底部常驻半屏答题/解析抽屉（高度占 50vh 左右），导致题眼正好被抽屉把手和卡片截断或掩盖在抽屉下方，学生看不到原文证据。
   - **目标**：点击题眼后，目标句子必须精准展示在文章可视区域的**上半部分（距顶部约 20%~25% 黄金视线区）**，彻底避免被底部抽屉遮挡；若当前抽屉为全屏展开（`full`），自动收缩为半屏（`half`）以便看文章。
2. **听力跟读播放位置偏低 & 自由翻动后无法自动恢复跟随**：
   - 当前听力播放滚动算法死板居中，且一旦触发 `wheel`/`touchmove` 就会关闭 `followTranscript`，用户看完上下文翻回当前句后，必须手动去点小按钮“继续跟随”；
   - **目标**：
     - 跟随播放时，当前句始终定位在精听列表容器的**中间偏上一点（约 35%~38% 高度处）**；
     - 用户自由翻动字幕查看上下文时临时解脱跟随；当用户滑回、将正在播放的句子带入屏幕中间区域（如视口 25%~75% 范围内）并停顿约 200~300ms 时，系统自动感知并丝滑平滑吸附到 36% 黄金位，**无感自动恢复为自动跟随播放**。

---

## 2. 具体需求与技术实现

### A. 阅读题眼上半屏精准定位 (`src/components/QuestionPanel.vue` & `src/components/ReadingPane.vue`)
1. **抽屉状态自适应**：
   - 在 `jumpToClue()` 中，若 `sheetMode.value === 'full'`，主动降级为 `setSheetMode('half')`，确保文章视口可见。
2. **计算上半屏偏移量**：
   - 获取文章滚动容器（例如 `.reading-pane`）与目标句子元素 `el`（`#sent-${sentenceId}` 或 `.paragraph-block`）：
     ```ts
     const container = document.querySelector('.reading-pane') as HTMLElement | null
     if (container && el) {
       const containerRect = container.getBoundingClientRect()
       const elRect = el.getBoundingClientRect()
       // 计算相对于容器视口的偏移，目标位置为容器高度的 22% 处
       const relativeOffset = elRect.top - containerRect.top
       const targetScrollTop = container.scrollTop + relativeOffset - (container.clientHeight * 0.22)
       container.scrollTo({
         top: Math.max(0, targetScrollTop),
         behavior: 'smooth'
       })
     } else if (el) {
       el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
     }
     ```
   - 保持现有的 `clue-highlight-pulse` 闪烁动效。

### B. 听力跟随播放黄金位与翻回自动恢复 (`src/components/ListeningWorkspace.vue`)
1. **中间偏上定位算法**：
   - 优化 `scrollToActiveSentence()`：
     ```ts
     const targetOffset = list.scrollTop + (sentenceBounds.top - listBounds.top) - Math.max(8, list.clientHeight * 0.36)
     list.scrollTo({
       top: Math.max(0, targetOffset),
       behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
     })
     ```
2. **自由翻动检测与自动吸附恢复跟随**：
   - 监听 `transcriptList` 容器的滚动事件（`@scroll="handleTranscriptScroll"`）；
   - 设置防抖定时器（例如 250ms）；
   - 在用户自由滚动期间保持 `followTranscript.value = false`（避免手势冲突）；
   - 滚动停止时（防抖结束），若 `store.audioPlaying` 且存在有效的 `activeSentenceId`：
     - 获取当前正在播放句的 DOM 元素矩形；
     - 判定其是否已经出现在视口中心活跃区（例如 `sentenceBounds.top >= listBounds.top + list.clientHeight * 0.2` 且 `sentenceBounds.bottom <= listBounds.bottom - list.clientHeight * 0.2`）；
     - 若满足条件，自动设置 `followTranscript.value = true`，并平滑触发 `scrollToActiveSentence()` 吸附到 36% 黄金位，界面状态即刻同步恢复为“跟随播放”。

---

## 3. 验收与交付标准
1. **单文件构建与回归测试**：
   - 执行 `npm run build`，确保 0 报错、0 警告；
   - 执行 `npm run test:review`，保证原有测试全部通过。
2. **端到端测试与几何测量**：
   - 编写 Playwright 测试脚本（或更新现有 review 脚本），在 390x844 移动端视口下：
     - 点击“定位题眼句子”，测量题眼元素的 `top` 相对于视口顶部的比例，断言位于 15%~35% 之间，且底部未被抽屉遮盖；
     - 播放音频时，断言高亮句位于听力列表视口的 30%~45% 范围（中间偏上）；
     - 模拟向上/向下滚动字幕脱离跟随，再滚动回当前句位置，断言 `followTranscript` 自动恢复为 `true` 且平滑吸附。
3. **部署同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新静态文件至 briefing-site。
