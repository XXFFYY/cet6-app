# 任务书：移除题目滑动冷却与清理听力原文首尾空白

## 1. 任务背景与核心痛点
用户在真机实测听力模块时提出两项明确的手势与视觉优化需求：
1. **题目横划切换冷却（350ms）非必须且影响连划手感**：
   - 现况：`useQuestionSwipe.ts` 引入了 `if (now - lastTriggeredAt < 350) return` 冷却限制。
   - 痛点：用户想快速连划跳题时，第二次划动会被吃掉，导致界面显得迟钝不跟手。解决“音频拉回上一题”的根因已在 `ListeningWorkspace.vue` 的 `userBrowsingQuestionNumber` 保护机制中彻底解决，手势层已无需人工 350ms 冷却拦截。
   - 目标：移除 350ms 冷却时间戳拦截，恢复连续快速划题随划随翻、干脆利落的响应。
2. **听力原文第一句上方与最后一句下方存在过大空白**：
   - 现况：`ListeningWorkspace.vue` 的 `updateTranscriptLayout()` 中强行注入了 `--transcript-head-space: clientHeight * 0.36`（顶部 36% 视口留白）以及 `--transcript-tail-space: clientHeight * 0.64`（底部 64% 视口留白）。
   - 痛点：刚打开抽屉时，第一句上面悬着一大片巨大的空白，视觉效果极度突兀难看。
   - 目标：清理夸张的动态占位垫高。顶部内边距恢复为正常的舒适间距（8px），第一句贴近顶部自然展示；底部内边距收敛为合理缓冲区（24px），彻底消除空旷感。

---

## 2. 具体需求与代码改动

### A. 移除滑动冷却锁 (`src/composables/useQuestionSwipe.ts`)
1. 清理 `lastTriggeredAt` 变量及其相关的 350ms 节流拦截：
   - 删除 `let lastTriggeredAt = Number.NEGATIVE_INFINITY`；
   - 删除 `if (now - lastTriggeredAt < 350) return`；
   - 保留手势位移（`|dx| >= 45` 且 `|dx| > 1.3 * |dy|`）与手势持续时间（`< 600ms`）的基础防误触判定；
   - 保留 `suppressClickUntil = now + 400`（防手势滑完触发底下选项点击）。

### B. 清理原文抽屉首尾留白 (`src/components/ListeningWorkspace.vue`)
1. 修改 `updateTranscriptLayout()`：
   - 移除原先 `list.clientHeight * 0.36` 的顶部夸张垫高，将 `--transcript-head-space` 设置为固定的舒适间距 `8px`（或直接使用 CSS 默认 padding）；
   - 将 `--transcript-tail-space` 从原先的 `list.clientHeight * 0.64` 压减为合理的阅读缓冲区 `24px`；
2. 检查 `scrollToActiveSentence` 的滚动逻辑：
   - 当播放第一句时，计算出的目标滚动位置会被 `Math.max(0, ...)` 自然截断为 0，第一句整齐靠顶展示，无需任何人工垫高；
   - 后续句子滚动至视口约 36% 黄金位仍然保持平滑跟随。

---

## 3. 验收与交付标准
1. **构建与测试**：
   - 执行 `npm run build`，确保 0 报错、0 警告；
   - 执行 `npm run test:review`，确保全部 14 项单元测试通过。
2. **端到端与交互验证**：
   - 验证连续快速向左/右横划答题卡，两次划动之间间隔在 150ms~300ms 时，两次均能成功切题（题号正常连续变更）；
   - 验证打开原文抽屉后，第一句距离列表顶部的空白在合理范围内（8px~16px 之间），不再有占屏幕 1/3 的大面积空白；最后一句底部留白在 24px 左右；
   - 验证从第一句播放至后序句子时，原文列表平滑跟随，无跳变或布局错乱。
3. **部署同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site。
