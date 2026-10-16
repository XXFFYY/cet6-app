# CET-6 工作台全站深色/浅色主题与外观设置规范

## 1. 任务背景与核心目标
当前 CET-6 工作台的深色模式仅在个人中心（`ProfileView.vue`）和登录弹窗（`UserAuthModal.vue`）通过局部媒体查询生效，其他主页面（首页、阅读、听力、词汇、答题工作台、底部 Dock 栏）未全局支持深色，且用户无法手动指定配色偏好。
本任务需构建**全局主题切换系统**，覆盖全站所有组件与视图，并在个人中心（我的）提供“深色 / 浅色 / 跟随系统”三段式外观设置，具备首屏 0 闪烁特性与持久化存储。

---

## 2. 核心架构与技术规范

### (1) 主题管理服务 (`src/services/theme.ts`)
1. **类型定义**：
   - `export type ThemePreference = 'system' | 'light' | 'dark'`
   - `export type EffectiveTheme = 'light' | 'dark'`
2. **状态与持久化**：
   - 存储键名：`localStorage` 键为 `'cet6_theme_preference'`；同时与 IndexedDB `settings` 表键 `'app:theme-preference'` 双向同步。
   - 响应式暴露：`currentPreference: Ref<ThemePreference>`，`effectiveTheme: Ref<EffectiveTheme>`。
3. **系统联动与 DOM 挂载**：
   - 初始化时读取持久化偏好，若未设置则默认为 `'system'`。
   - 监听 `window.matchMedia('(prefers-color-scheme: dark)')` 的 `change` 事件；当 preference 为 `'system'` 时，实时响应系统外观变化。
   - 变更时，更新 `document.documentElement.setAttribute('data-theme', effectiveTheme.value)`，同时在 `document.documentElement.style.colorScheme = effectiveTheme.value` 确保系统滚动条与默认输入控件一致。
   - 导出 `initTheme()`、`setThemePreference(pref: ThemePreference)`、`getThemePreference(): ThemePreference`。

### (2) 首屏防闪烁注入 (`index.html`)
在 `index.html` 的 `<head>` 尽量靠前位置注入内联脚本，在 DOM 尚未渲染时同步读取持久化值并设置属性，避免白屏或黑屏闪烁：
```html
<script>
  (function() {
    try {
      var p = localStorage.getItem('cet6_theme_preference') || 'system';
      var isDark = p === 'dark' || (p === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    } catch (e) {}
  })();
</script>
```

### (3) 全局样式与调色板扩展 (`src/style.css`)
1. **统一 Notion 暖黑调色板**：
   在 `:root[data-theme="dark"]` 下声明完整的暗色变量覆盖：
   ```css
   :root[data-theme="dark"] {
     --canvas-bg: #181715;
     --canvas-card: #201e1b;
     --surface-card: #201e1b;
     --surface-subtle: #1c1a17;
     --surface-muted: #282622;
     --surface-overlay: rgba(24, 23, 21, 0.85);
     --border-whisper: rgba(255, 255, 255, 0.08);
     --border-subtle: rgba(255, 255, 255, 0.12);
     --border-focus: rgba(217, 119, 87, 0.5);
     --border-card: rgba(255, 255, 255, 0.06);
     --ink-primary: #edebe6;
     --ink-secondary: #c5c2ba;
     --ink-muted: #8c887f;
     --ink-faint: #5a5750;
     --ink-inverse: #181715;
     --accent-terracotta: #d97757;
     --accent-terracotta-bg: rgba(217, 119, 87, 0.16);
     --accent-terracotta-border: rgba(217, 119, 87, 0.32);
     --shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.3);
     --shadow-elevated: 0 4px 16px rgba(0, 0, 0, 0.4);
     --shadow-floating: 0 8px 30px rgba(0, 0, 0, 0.5);
   }
   ```
2. **清理分散的媒体查询**：
   - 检查 `ProfileView.vue`、`UserAuthModal.vue` 等组件内部自带的 `@media (prefers-color-scheme: dark)`，将其重构或收拢为使用 CSS 变量，确保选择“浅色”时即使系统是深色也能正确显示浅色。

### (4) 关键组件硬编码色彩适配
排查以下视图及组件中直接写死 `#fff`、`#ffffff`、`background: white` 或生硬黑字 `#000` 的区域，统一替换为对应变量：
1. `src/components/ListeningWorkspace.vue` 与 `src/components/ReadingPane.vue`（阅读与听力工作台、音频栏、真题文章背景）；
2. `src/components/QuestionPanel.vue`（答题卡、选项按钮背景及边框）；
3. `src/components/VocabularyNotebookPane.vue` / 词汇卡片视图；
4. `src/components/BottomTabBar.vue`（底部 Dock 导航栏背景与图标/文字颜色）；
5. `src/components/ContextRibbon.vue` 等全局顶栏部件。

### (5) 个人中心外观设置交互 (`src/components/ProfileView.vue`)
1. 在“学习偏好”区域内增加一栏：
   - 标题：“界面外观”
   - 副标题：“支持深色、浅色或跟随系统”
   - 右侧交互：采用与发音偏好一致的分段选择器（Segmented Control）：
     - 选项：**跟随系统 (`'system'`) | 浅色 (`'light'`) | 深色 (`'dark'`)**
2. 联动 `theme.ts`，点击立即触发切换并保存。

---

## 3. 验收标准与流程

1. **单元测试**：
   - 新增 `tests/unit/test_theme.cjs`，测试用例包括：
     - 默认偏好为 `'system'`；
     - 系统媒体查询改变时动态更新 `effectiveTheme` 与 `data-theme`；
     - 手动切换为 `'dark'` 或 `'light'` 时立即写入 DOM 并持久化；
     - 初始持久化数据加载与防闪烁逻辑。
   - 运行 `npm test`（必须达到 48/48 测试全部通过）。
2. **构建打包**：
   - 运行 `npm run build`，确保 TypeScript 类型检查 0 报错，Vite 打包 0 错误。
3. **部署与上线验证**：
   - 执行 `python3 /home/ubuntu/cet6-app/scripts/publish_ground_truth.py` 同步生产产物并保持三份 HTML 哈希一致；
   - 重启 `briefing-site` 服务；
   - 编写简要测试脚本验证首页、阅读页、个人中心在 `data-theme="dark"` 属性下的渲染无硬编码亮白色大色块。
