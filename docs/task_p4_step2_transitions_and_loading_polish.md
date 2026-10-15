# 任务书：CET-6 工作台主页面切换平滑转场与加载过渡体验质感重构

## 1. 目标概述
解决当前页面切换硬切、启动准备态僵硬及首屏过渡粗糙的问题，全面提升体验质感：
1. **主页面与 Tab 切换平滑转场（告别硬切）**：
   - 在 `src/App.vue` 的主视口工作区容器（`workspace-body`）中，为首页（Dashboard）、阅读（Reading）、听力（Listening）、真题大厅（Library）、词汇（Vocabulary）各主频道及工作台切换接入 `<Transition name="page-fade" mode="out-in">`。
   - 转场动画规约：180ms~220ms 暖纸微光淡入淡出（`opacity: 0 -> 1` 配合 4px 垂直微浮 `transform: translateY(4px) -> translateY(0)`），手感轻快不拖泥带水，告别生硬闪跳。
   - 严格适配 `@media (prefers-reduced-motion: reduce)`，保证无障碍体验。
2. **首页启动练习“正在打开”动态反馈升级**：
   - 优化 `src/components/dashboard/DashboardHero.vue`：当处于 `busy` 状态（启动中/打开中）时，为主操作按钮增加轻盈的 Spinner 动画图标（使用 `lucide-vue-next` 的 `LoaderCircle`）及渐变微呼吸态，提供明确、优雅的操作响应反馈。
3. **开屏过渡（Splash Screen）质感优化**：
   - 优化 `index.html` 首屏加载层：提升 Logo 阴影与微光呼吸质感，三个加载圆点动效保持自然平滑的律动，退场时通过平滑曲线柔和淡出，消除生硬感。

## 2. 涉及文件
- `src/App.vue`：主视口工作区引入平滑转场 `<Transition>`。
- `src/components/dashboard/DashboardHero.vue`：完善 `busy` 态的 Spinner 指示与动态反馈。
- `index.html`：精致化首屏 Logo 呼吸、加载点与退场曲线。
- `src/styles/study.css` / `src/style.css`：转场动画类与加载反馈样式规范。

## 3. 验收要求
1. 执行 `npm run build`，确保 TypeScript 类型检查与 Vite 打包 0 错误。
2. 运行测试，确保页面切换、主任务启动、TabBar 联动无白屏或 DOM 异常。
3. 将最新构建的 `dist/index.html` 复制同步到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
4. 汇报格式规范：只给出「结论一句话」和「下一步建议」两段，不要输出冗长的过程流水账日志。
