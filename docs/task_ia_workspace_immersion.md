# 任务书：CET-6 工作台信息架构改造（沉浸模式与栈式返回）

## 1. 目标与背景
当前 CET-6 备考工作台处于扁平 5-Tab 展厅模式。在用户进行仔细阅读、长篇阅读或听力精听磨耳朵时，底部常驻 Tab 栏始终占位，容易引起误触且挤占做题与播放器视口；同时顶栏返回键只支持暴力清空回首页，缺乏原路回退能力。

本次任务目标：
1. **工作台沉浸模式（专注做题）**：当用户进入做题（`reading`）或听力（`listening`）状态时，彻底收起底部 `BottomTabBar`，视口高度释放给题目与控制条。
2. **栈式原路返回（历史路由栈）**：在状态树中维护导航历史栈，顶栏返回键根据来源动态显示（如“‹ 真题库”或“‹ 首页”），并原路回退。
3. **完成构建与部署验证**。

---

## 2. 具体修改要求

### A. 沉浸工作台与底栏控制
- **目标文件**：`/home/ubuntu/cet6-app/src/App.vue`
- **要求**：
  - 判断当前状态：当 `store.activeNav === 'reading' || store.activeNav === 'listening'` 时，隐藏 `<BottomTabBar />`。
  - 当处于 `dashboard`、`library`、`vocabulary` 等浏览层时，正常显示 `<BottomTabBar />`。
  - 调整 `.workspace-body` 样式，确保隐藏底栏时工作台区域平滑撑满视口，无白边或跳动。

### B. 导航历史栈与动态返回
- **目标文件**：
  - `/home/ubuntu/cet6-app/src/stores/paperStore.ts`
  - `/home/ubuntu/cet6-app/src/components/GlobalNav.vue`
  - `/home/ubuntu/cet6-app/src/components/LibraryView.vue`
  - `/home/ubuntu/cet6-app/src/components/DashboardView.vue`
- **要求**：
  - 在 `paperStore` 中增加导航历史追踪（例如 `navHistory: Array<{ nav: string; meta?: any }>` 或记录 `previousNav`）。
  - 提供通用的跳转方法 `pushNav(nav, meta)` 与回退方法 `popNav()` / `goBack()`。
  - 在 `LibraryView` 中点击某套试卷进入阅读或听力时，记录来源为 `library`；在 `DashboardView` 中快速开始时，记录来源为 `dashboard`。
  - 在 `GlobalNav.vue` 中：
    - 当处于非首页且历史栈中有来源时，返回按钮文字显示对应的上一级名称（如“‹ 题库”或“‹ 首页”）。
    - 点击返回按钮调用 `goBack()`，恢复上一级视图，底栏随之平滑恢复。

### C. 构建与自动化验收
- **目标文件**：`/home/ubuntu/cet6-app/scripts/verify_immersion_flow.py`（或类似验收脚本）
- **要求**：
  - 运行 `npm run build`，确保 TypeScript 编译通过，无类型报错，单文件打包成功。
  - 运行发布脚本同步至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
  - 编写端到端自动化检查脚本（通过 Playwright 或 headless 浏览器）：
    1. 打开页面，默认在 `dashboard`，验证底栏 `BottomTabBar` 存在。
    2. 点击进入 `reading` 或 `listening`，验证 `BottomTabBar` 已隐藏，且顶栏出现返回键。
    3. 点击顶栏返回键，验证成功回退并恢复底栏。

---

## 3. 运维与代码规范
- 严格遵循 Runbook，不要重启 `hermes-gateway`。
- 保持 Notion 暖灰与极简设计质感，过渡动画平滑自然。
- 完成所有测试后输出验收结果与具体指标。
