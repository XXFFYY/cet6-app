# 任务书：听力划题播放拉回防抖保护与原文译文切换视口锚定

## 1. 任务背景与核心痛点
用户反馈在听力训练体验中遇到两个影响沉浸感的痛点：
1. **听力答题卡快速划动闪烁拉回**：
   - 现象：在音频正在播放时，快速横划答题卡切到下一题，答题卡闪现到下一题后瞬间又闪回当前题（未播放状态下正常）。
   - 根因：
     - 在 `ListeningWorkspace.vue` 的 `timeupdate` / 播放时间检测中，后台定期根据 `currentMs` 强制执行 `store.setListeningQuestionNumber(q.number)`，将题号拉回当前音频播放所属的题目；
     - `useQuestionSwipe.ts` 在手指快速扫过屏幕离屏时缺乏手势冷却锁（cooldown），容易捕获手指微小反弹产生二次触发。
   - 目标：
     - 用户手动滑动切题或点击题号切换后，建立临时**题目浏览保护期**（例如用户切换题目后，直到音频真正自然跨入新题目时间区间，或用户主动点击新题的“音频播放/跳转”前，播放时间轮询不得强行覆盖用户的当前浏览题号）；
     - `useQuestionSwipe.ts` 增加手势冷却保护（单次触发后 350ms 内忽略残余抖动），彻底避免快速划动回弹闪烁。
2. **切换原文译文时正看的句子被推跑**：
   - 现象：点击“译文”展开后，用户正盯着看的句子被挤到视口下方，用户必须手动重新找句子。
   - 根因：
     - 点击“译文”时，列表中所有句子下方插入多行译文 DOM，容器上方句子高度大幅撑开，而列表 `scrollTop` 未变，导致下方内容被大幅挤出视口。
   - 目标：
     - 点击“译文/收起译文”时，实现**视口滚动锚定（Scroll Anchoring / 相对位置锁定）**：
     - 切换前记录基准句子（若音频在播放且有 `activeSentenceId` 则以高亮句为基准；若处于静止浏览则以视口中央最近的句子为基准）相对于 `transcriptList` 视口顶部的像素距离；
     - 待译文 DOM 展开/收起完成（`await nextTick()`）后，即时或平滑调整 `transcriptList.scrollTop`，确保该句子相对于可视区域的垂直位置保持不变，视觉上实现零跳动。

---

## 2. 具体需求与技术实现

### A. 划题播放拉回保护与防抖 (`src/components/ListeningWorkspace.vue` & `src/composables/useQuestionSwipe.ts`)
1. **`useQuestionSwipe.ts` 增加触发冷却**：
   - 维护 `lastTriggeredAt = 0`，当触发 `options.next()` 或 `options.previous()` 后，记录时间戳；在 350ms 内的后续 end 事件直接忽略。
2. **`ListeningWorkspace.vue` 题目浏览保护机制**：
   - 维护状态 `userBrowsingQuestionNumber: number | null = null`（或 `userQuestionOverrideTimer`）；
   - 在 `swipeQuestion` 或用户手动点击题号时，记录用户主动浏览的题目；
   - 在播放时间更新逻辑（`onAudioTimeUpdate`）中：
     - 若当前存在主动浏览保护，检查当前音频播放时间对应的题目是否发生了实质跨题变化（例如跨越了题目的起止时间边界）；
     - 若音频仍然在旧题目区间内，不得强行将 `store.currentListeningQuestionNumber` 覆盖回旧题；
     - 若用户点击了题卡上的“跳转至本题音频”或音频自然播放到了下一题的区间，解除浏览保护并恢复自动高亮当前题。

### B. 译文切换视口锚定锁定 (`src/components/ListeningWorkspace.vue`)
1. **寻找视口参考锚点**：
   - 切换前，若 `activeSentenceId` 存在且在可视区域内，以其为锚点；
   - 否则在 `transcriptList` 内部查找当前处于视口中心附近（例如 `top >= listBounds.top` 且 `top < listBounds.bottom`）的第一个句子元素。
2. **记录与补偿偏移**：
   - 记录锚点元素的 `beforeOffsetTop = anchorEl.getBoundingClientRect().top - listBounds.top`；
   - 执行 `showTranscriptTranslation.value = !showTranscriptTranslation.value`；
   - 在 `nextTick()` 后（且若加载异步翻译，在数据填入后）：
     - 重新获取 `anchorEl.getBoundingClientRect().top - listBounds.top`；
     - 计算差值 `delta = newOffsetTop - beforeOffsetTop`；
     - 将 `transcriptList.scrollTop += delta`，使锚点句子的屏幕相对位置纹丝不动。

---

## 3. 验收与交付标准
1. **单文件构建与回归测试**：
   - 执行 `npm run build`，确保 0 报错、0 警告；
   - 执行 `npm run test:review`，保证原有测试全部通过。
2. **端到端测试与真实验证**：
   - 编写或更新 Playwright 测试脚本：
     - 模拟音频播放状态下快速划动题目，断言题目稳定切到下一题，不会在下一帧闪回上一题；
     - 模拟在听力精听列表中展开译文，测量高亮句/视口居中句子展开前后的视口相对坐标差值，断言其位置变动小于 5px（零跳动锁定）；
     - 模拟收起译文，同样断言位置保持锁定。
3. **部署同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新静态文件至 briefing-site。
