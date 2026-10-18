# Task: 个人中心顶栏净化与个人资料极简编辑 (昵称/头像)

## 1. 核心目标与用户需求
1. **删除用户名卡片上方的所有信息**：在“我的”页面（`ProfileView.vue`）中，彻底移除用户名卡片上方的标题与文字（`YOUR LEARNING SPACE`、`我的`、副标文案），将用户名卡片（`identity`）直接置于页面最顶端。
2. **点击用户名卡片进入编辑个人信息**：
   - 用户已登录状态下，点击该卡片唤起“编辑个人信息”弹窗/Sheet。
   - **严格约束**：编辑弹窗内**仅允许修改昵称（Nickname）与头像（Avatar）**，不得添加任何其他杂项字段。
   - 头像支持预设精美头像网格选择，昵称支持输入并限制合理长度（1-20字符）。
   - 点击保存后，通过后端接口更新并持久化，即时刷新界面。
3. **顶栏右上角个人信息简标改为只显示头像**：
   - 在全局顶栏（`GlobalNav.vue`）右上角的用户入口，登录态下**彻底移除任何文字与邮箱前缀**，改为纯净的圆形头像简标（显示用户选择的头像或首字母徽标）。
   - 未登录态下保持简明的登录入口。

---

## 2. 涉及文件与改动规范

### (1) 后端用户接口与数据表 (`/home/ubuntu/.hermes-personal/briefing-site/cet6_auth_sync.py`)
- 在 `database()` 初始化中安全添加表迁移（`ALTER TABLE users ADD COLUMN nickname TEXT` 与 `avatar TEXT`，忽略已存在的列错误）。
- 在 `/api/auth/me`、`/api/auth/login`、`/api/auth/register` 返回的 `user` 字典中，增加 `nickname` 与 `avatar` 字段输出。
- 新增 `POST /api/auth/profile` 路由：
  - 校验 session token，获取当前用户。
  - 接收 payload 中的 `nickname`（字符串，去除前后空白，最大 30 字符）与 `avatar`（字符串，合法标识或安全安全图片/icon key）。
  - 更新 `users` 表中的 `nickname`, `avatar`, `updated_at`。
  - 返回 `{ ok: true, user: { id, email, nickname, avatar, created_at } }`。

### (2) 前端认证服务 (`src/services/auth.ts`)
- 扩展 `AuthUser` 接口：`nickname?: string; avatar?: string;`。
- 新增 `export async function updateProfile(profile: { nickname?: string; avatar?: string })`:
  - 调用 `apiRequest('/api/auth/profile', profile)`。
  - 更新 `user.value` 并派发 `AUTH_CHANGED_EVENT`，返回更新后的 user。

### (3) 个人中心视图重构 (`src/components/ProfileView.vue`)
- 彻底移除 `<div class="profile-heading">` 及其样式。
- 用户名卡片（`.identity`）位于最顶端。
- 当已登录时，用户名卡片设为可交互按钮/卡片（带平滑点击态），点击打开 `EditProfileModal`（或内联弹窗）。
- 卡片上展示用户自定义头像与昵称（若未设昵称则 fallback 邮箱）。
- 创建或集成极简的个人资料编辑弹窗：
  - 仅包含头像选择（提供 6-8 款质感纯色/几何/HIG 风格预设头像）和昵称输入框。
  - 包含“取消”与“保存”按钮，保存时调用 `updateProfile`。
  - 遵循 Apple HIG 质感与既有设计系统变量（`--accent-terracotta`, `--surface-card` 等）。

### (4) 顶栏导航 (`src/components/GlobalNav.vue`)
- 修改右上角 `.user-center-pill`：
  - 登录态下：移除文字 `<span>{{ userLabel }}</span>`，只展示精致的圆形头像（`avatar`），尺寸规范与其他图标协调（如 28x28px），居中展示。
  - 未登录态下：保留纯净的“登录”操作。

### (5) 测试套件与回归验证
- 检查 `tests/` 目录下所有单元与集成测试。
- 若有测试断言 `.profile-heading` 或顶栏文字，适配新结构。
- 编写/补充针对个人信息修改（昵称与头像更新、数据持久化）的测试用例。
- 确保 `npm test` 49+ 个测试全部 PASS。

### (6) 构建与发布
- 运行 `npm run build`。
- 运行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "feat: profile page top cleanup and avatar-only nav pill"`。
- 确保最终 HTML 同步到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`。
