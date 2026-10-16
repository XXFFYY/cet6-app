# CET-6 数据同步彻底无感化（Zero-Perception）规范

## 1. 目标与定位
移除 CET-6 界面上所有关于“同步”的显式交互与视觉干扰（不再向用户展示同步状态卡片、转圈加载图标、手动立即同步按钮、状态圆点以及“同步”字样），实现 100% 后台静默无感运行。

底层数据流转（`src/services/sync.ts`）完全保留：背单词、做题、打卡、页面可见性变化时，继续执行 3 秒防抖自动无损合并上报与拉取。

---

## 2. 界面元素清理清单

### (1) 个人中心 (`src/components/ProfileView.vue`)
1. **移除同步卡片与按钮**：
   - 彻底删除模板中的 `.cloud-card` 结构（包含“云同步状态”、“上次同步时间”等）；
   - 彻底删除 `.sync-button`（“立即云同步”按钮）；
   - 清理相关的未引用图标组件与样式规则；
   - 不保留任何替代性的状态字样，让界面聚焦于个人身份、学习数据与系统偏好。

### (2) 顶栏导航 (`src/components/GlobalNav.vue`)
1. **未登录文案简化**：
   - 将 `'登录/同步'` 简化为 `'登录'`。
2. **移除状态指示器**：
   - 移除 `LoaderCircle` 旋转小图标（`.user-sync-spin`）；
   - 移除小圆点指示灯（`.user-sync-dot`）；
   - 登录状态下仅展示用户账号名称或图标胶囊，外观平稳干净。

### (3) 认证弹窗 (`src/components/UserAuthModal.vue`)
1. **移除同步卡片与手动触发按钮**：
   - 已登录模态中，彻底移除 `.auth-sync-card` 以及“立即云同步”主按钮；
   - 只保留已登录账号信息卡片、用户 ID、注册日期以及退出登录按钮。
2. **提示文案去同步化**：
   - 注册与登录表单底部的“离线也能学习，联网后自动同步”修改为“离线也能正常学习背词”。

---

## 3. 测试适配与发布要求

1. **测试用例调整**：
   - 检查 `tests/unit/` 和 `tests/e2e/`，若有断言 `立即云同步`、`登录/同步`、`.cloud-card`、`.auth-sync-card` 等文本或选择器的测试，更新断言以适配无感化设计；
   - 确保 `npm test` 全量单元测试 100% 通过（保持 48/48 通过）。
2. **构建与部署**：
   - 运行 `npm run build`，确保 0 报错；
   - 执行 `python3 /home/ubuntu/cet6-app/scripts/publish_ground_truth.py` 同步生产产物；
   - 重启 `briefing-site` 确保服务端就绪。
3. **自动化静默入库**：
   - 验收通过后，在工作区执行 `git add -A && git commit -m "feat: zero-perception silent background sync & clean UI" && git push origin main`，完成代码自动归档入库。
