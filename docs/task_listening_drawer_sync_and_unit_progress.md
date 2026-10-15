# 任务书：听力原文抽屉即时对齐与进度条短文单元独立化

## 1. 任务背景与核心痛点
用户在真机使用听力训练时提出两项明确的体验问题与改造需求：
1. **展开听力原文抽屉未立即定位到当前播放句**：
   - 现象：在音频播放过程中，点击展开听力原文抽屉（逐句精听），界面停留在初始位置，不会立即滚动高亮正在播放的句子，必须等到下一句音频播放开始时才会触发跳转。
   - 根因：抽屉展开时有 CSS transition 动画（`height .22s ease`），在展开初始触发的 `scrollToActiveSentence()` 获取到的视口尺寸与 offset 尚未完全稳定，或者被高度过渡中断；且之前依赖 `watch([activeSentenceId, showTranscript])` 时存在时序空隙。
   - 目标：一旦打开抽屉（点击展开或手势上滑释放），**立即精准滚动定位到当前正在播放的句子**（中间偏上 36% 黄金位），并在展开过渡平稳后（如 240ms）微调校准，彻底消除“必须等下一句才跳”的体感延迟。
2. **进度条范围收敛至当前短文单元（Listening Unit）**：
   - 现象：当前播放控制条范围是整套真题的全局 30 分钟音频。拉到最左边是片头试音，拉到底就跳到整卷末尾。若想重听当前对话/短文，无法通过进度条快速回拨，必须手动翻找原文第一句点击。
   - 目标：
     - 将底部音频进度条（Scrubber / Progress Bar）的作用域收敛为**当前短文单元（`currentListeningUnit`）**；
     - 进度条拉到最左侧（0%）即为本短文第一句起始（`unit.audio_start_ms`）；
     - 进度条拉到最右侧（100%）即为本短文结束（`unit.audio_end_ms`）；
     - 控制条显示的时间码改为**当前短文内相对时间**（例如 `00:35 / 02:40`，即短文已播时长 / 短文总时长），清晰直观；
     - 切换短文继续沿用已有的上/下一篇按钮与单元选择器。

---

## 2. 具体需求与技术实现

### A. 抽屉展开即时定位当前句 (`src/components/ListeningWorkspace.vue`)
1. **展开状态变更即时定位**：
   - 当 `showTranscript` 变为 `true` 时（无论是 `toggleTranscript` 触发，还是手势拖动释放判定为展开）：
     - 确保当前播放时间对应的高亮句（`activeSentenceId`）已解析就绪；
     - `await nextTick()` 后立即执行 `scrollToActiveSentence()`；
     - 在抽屉动画结束窗口（设置 240ms 的定时器，或在 `transitionend` 事件触发时），再次触发一次 `scrollToActiveSentence()` 确保在最终 DOM 高度下精准对齐到视口 36% 黄金位；
   - 即使音频处于暂停状态，只要有当前聚焦句，打开抽屉也同样立即对准。

### B. 进度条短文单元独立化 (`src/components/ListeningWorkspace.vue` & `src/stores/paperStore.ts`)
1. **短文单元起止时间与时长计算**：
   - 获取当前单元 `unit = store.currentListeningUnit`：
     - `unitStartMs = unit?.audio_start_ms ?? (unit?.transcript?.[0]?.start_ms ?? 0)`
     - `unitEndMs = unit?.audio_end_ms ?? (unit?.transcript?.[unit.transcript.length - 1]?.end_ms ?? store.audioDurationMs)`
     - `unitDurationMs = Math.max(1000, unitEndMs - unitStartMs)`
2. **单元内进度与拖拽换算**：
   - 单元相对当前时间：`unitCurrentTimeMs = Math.max(0, Math.min(unitDurationMs, store.audioCurrentTimeMs - unitStartMs))`
   - 单元进度百分比：`unitProgressPercent = (unitCurrentTimeMs / unitDurationMs) * 100`
   - 拖拽（Seek）时：
     - 拖拽比例 `p`（0% ~ 100%）；
     - 目标绝对时间：`targetAbsoluteMs = unitStartMs + (p * unitDurationMs)`；
     - 拖到 0% 立即跳到短文第一句起始；拖到 100% 跳到短文末尾。
3. **时间码显示**：
   - 将底栏 `time-current` 与 `time-total` 显示为单元相对时间：
     - `formatTime(unitCurrentTimeMs)` 与 `formatTime(unitDurationMs)`。

---

## 3. 验收与交付标准
1. **构建与已有测试**：
   - 执行 `npm run build`，确保 0 报错、0 警告；
   - 执行 `npm run test:review`，确保全部测试通过。
2. **端到端测试与真实场景验证**：
   - 编写或更新 Playwright 测试脚本：
     - 播放音频至短文中段（例如第 3 句），此时抽屉为收起状态；
     - 点击展开抽屉，在 250ms 内测量当前高亮句子元素在列表视口中的相对位置，断言其已居于 30%~45% 黄金位，无需等待音频跳至第 4 句；
     - 模拟将进度条拖动至最左侧（0%），断言播放时间跳转回当前短文的 `audio_start_ms`（误差在 500ms 内）；
     - 验证底栏显示的时间为当前短文时长（例如 2~3 分钟），而非整卷 30 分钟。
3. **部署同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新静态文件至 briefing-site。
