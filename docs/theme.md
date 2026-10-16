# 全站外观设置

入口：我的 → 学习偏好 → 界面外观。支持跟随系统、浅色和深色，即时生效。

`src/services/theme.ts` 负责响应式状态、系统外观监听和持久化。`initTheme()` 在 Vue 挂载前同步应用主题。`index.html` 提前设置根节点属性和开屏颜色；有效的 localStorage 缓存优先，缓存缺失时异步恢复 IndexedDB 并补齐缓存。延迟读取不会覆盖初始化期间的新选择，连续写入按顺序保存。

- localStorage：`cet6_theme_preference`
- IndexedDB settings：`app:theme-preference`
- DOM：`html[data-theme]` 和 `html.style.colorScheme`
- 外部设置更新通过已提交的 `getDB()` 写入事件同步到主题和缓存；跨标签页通过 storage 事件同步。
- 新组件使用 `src/style.css` 的语义变量；词汇学习组件通过 `src/styles/study.css` 的别名继承主题。组件不直接使用系统深色媒体查询。

验证：`npm test`（48/48），`npm run build`，`node tests/e2e/test_theme.cjs`。验证已发布版本：`TEST_URL=http://127.0.0.1:8080/files/cet6-app.html node tests/e2e/test_theme.cjs`。

发布、HTTP 哈希、浏览器报告和截图保存在 `verification/theme/`。
