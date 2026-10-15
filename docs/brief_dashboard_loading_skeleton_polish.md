# 任务书：CET-6 仪表盘加载态与首屏骨架屏优雅重构

## 1. 任务背景与核心问题
用户反馈**当前加载页面太丑**，并提供了真机截图（`img_f92782720fda.jpg`）。
经排查，核心问题在于：
1. **暴露生硬的内部中间文本（未完工感强烈）**：
   - 核心任务卡片（`DashboardHero.vue`）在 `!ready` 状态下，直接展示硬编码的生硬占位文案：
     - 标题：`正在准备你的小任务`
     - 描述：`正在读取本机学习记录，稍等片刻。`
     - 元数据：`从一个小行动开始。`
     - 主按钮：灰扑扑的禁用态 `准备中 →`，次按钮禁用态 `换个任务`。
   - 用户打开页面时有 1~2 秒必须盯着这些如同系统报错/调试信息的文本，极具侵入感且显得十分业余。
2. **行动流区域（`TodayActionList.vue`）空白坍塌**：
   - 在加载期间展示 `0/0 项`，下方任务列表直接是空白，没有任何过渡占位。
3. **缺失现代微光骨架屏（Skeleton Shimmer）**：
   - 没有优雅的骨架屏占位，整个页面缺乏呼吸感与渐进加载的精致质感。
4. **全量大文件阻塞首屏初始化**：
   - `dashboardStore.ts` 的 `initialize()` 中直接 `await core.hydrate()`，强行同步阻塞等待 3MB 的词书全量 JSON（1854 词及例句）下载与解析，导致这个粗糙的未就绪状态被不必要地拉长到 1~2 秒。

---

## 2. 具体改造要求与技术实现

### A. 骨架屏组件与微光动效 (`src/styles/study.css`)
1. **添加暖纸风格骨架屏与 Shimmer 微光动效**：
   ```css
   @keyframes study-shimmer {
     0% { background-position: -200% 0; }
     100% { background-position: 200% 0; }
   }

   .study-skeleton {
     background: linear-gradient(90deg, #f1f0ea 25%, #faf8f4 50%, #f1f0ea 75%);
     background-size: 200% 100%;
     animation: study-shimmer 1.8s infinite ease-in-out;
     border-radius: 8px;
     display: block;
   }
   ```
2. **适配无障碍与 Reduced Motion**：
   在 `@media (prefers-reduced-motion: reduce)` 下将动画改为静态淡柔底色。

### B. 核心卡片骨架屏改造 (`src/components/dashboard/DashboardHero.vue`)
1. **移除粗糙文案，引入平滑骨架占位**：
   - 当 `!ready` 时：
     - 彻底隐藏“正在准备你的小任务”、“正在读取本机学习记录”等生硬文本；
     - 渲染优雅的骨架结构：
       - 标题骨架条（宽度约 55%，高度 28px，圆角 8px）；
       - 两行说明骨架条（宽度 80% 与 45%，高度 16px，圆角 6px）；
       - 按钮骨架条（主按钮宽度约 140px，高 48px，圆角 14px；次按钮宽度约 70px）；
   - 保留右上角的轻微图标占位（或柔和底色占位），整体维持与加载后完全一致的高宽（`min-height: 286px`），避免加载完成后的布局跳变（CLS, Cumulative Layout Shift）；
   - 当 `ready` 切换为 true 时，使用 200ms 的平滑淡入（Fade In）呈现真实任务卡片。

### C. 行动流列表骨架屏改造 (`src/components/dashboard/TodayActionList.vue`)
1. **加载期间优雅过渡**：
   - 当 `busy || !tasks.length` 且处于加载状态时：
     - 右侧计数标签显示紧凑的骨架胶囊（如宽度 38px、高度 16px 的微光胶囊），而不是刺眼的 `0/0 项`；
     - 列表区域渲染 2~3 行骨架占位行（左侧 24px 圆形骨架、中间两行文本骨架、右侧药丸按钮骨架）；
   - 当任务加载完成后无缝替换为真实任务列表。

### D. 首屏毫秒级加载解耦 (`src/stores/dashboardStore.ts`)
1. **异步并行/优先出首屏**：
   - `initialize()` 中：
     优先直接调用 `serial(() => reconcile())`（直接读取 IndexedDB 本地断点和最近练习，通常仅耗时 20~30ms，即可迅速将 `ready.value` 置为 true，首屏瞬间出真实任务）；
     同时在后台发起 `core.hydrate()`：
     ```ts
     async function initialize() {
       if (!paper.sessionReady) return
       // 1. 优先从本地已缓存 IndexedDB 记录即刻恢复首屏
       await serial(() => reconcile())
       // 2. 词书全量大 JSON 转为后台静默加载，加载完成后若有更新则平滑刷新
       void core.hydrate().then(() => {
         if (paper.sessionReady) void serial(() => reconcile())
       })
     }
     ```
   - 这样首屏等待时间从 1500ms 降至 30ms，同时即便网络较慢，用户看到的也是流光骨架屏，而非卡死的文字。

### E. 验收与交付标准
1. **单测与 E2E 验证**：
   - 运行 `node verification/verify_dashboard_v2.cjs`，确保 390px 与 1280px 双端验收全部通过，保证原有 `data-testid`（如 `dashboard-hero`、`dashboard-primary-action`、`dashboard-v2`）及核心逻辑 100% 兼容通过；
   - 运行 `npm run build`，确保 0 报错、0 警告。
2. **截图书签存盘**：
   - 使用 Playwright 截取加载中（Skeleton）与加载完成后的 390px 移动端及 1280px 桌面端截图，存入 `verification/dashboard-loading-skeleton-390.png` 等文件。
3. **部署同步**：
   - 运行 `python3 scripts/publish_ground_truth.py` 同步最新产物至 briefing-site（8080 端口），核验 SHA-256。
4. **交付纪律**：
   - **只给结论 + 下一步建议两段，过程日志不要写。**
