# 任务规格书：CET-6 App Dock 改造、个人中心、登录拦截警告、密码强度与主题配色统一

## 任务背景与核心目标
为提升 CET-6 备考工作台的移动端成熟度、统一视觉调性并确保用户学习数据安全，需要完成以下 5 项联动改造：
1. **底部 Dock 栏调整**：删除“真题”Tab，最右侧新增“我的”（`profile`）Tab。
2. **新增「我的」个人中心（`ProfileView.vue`）**：参考成熟学习 App 设计，严格区分登录与未登录态，集成账号管理、云同步状态、学习数据看板、发音与数据设置、退出登录等。
3. **打开 App 登录拦截与未登录关闭警告**：App 启动时未登录自动弹出登录弹窗；未登录状态下点击关闭时弹出警告弹窗（引导用户了解数据丢失风险，提供“继续登录”与“暂不登录”）。
4. **注册密码强度正则校验**：前后端统一校验密码规则：8–24 位，且必须包含数字、小写字母、大写字母、特殊符号中的至少 2 种。
5. **登录弹窗主题配色统一**：彻底去除 `UserAuthModal.vue` 中的冷灰生硬调色，全面适配 App 温暖书卷/红陶极简质感（`--canvas-bg: #f5f4ed`, `--surface-card: #ffffff`, `--accent-terracotta: #c25e40`, `--ink-primary: #1c1917` 等）。

---

## 详细技术要求

### 1. 底部 Dock 栏改造 (`src/components/BottomTabBar.vue` & `src/stores/paperStore.ts`)
- **Dock 结构**：
  从左至右依次为：`首页` (dashboard) / `阅读` (reading) / `听力` (listening) / `词汇` (vocabulary) / `我的` (profile)。
  删除原 `真题` (`library`) 按钮。（注：原真题库保留在 `paperStore` 及首页卡片跳转中，供做题逻辑正常使用）。
- **Icon 与文案**：
  - 首页: `🏠` 或 Lucide `Home`
  - 阅读: `📖` 或 Lucide `BookOpen`
  - 听力: `🎧` 或 Lucide `Headphones`
  - 词汇: `📝` 或 Lucide `Languages`
  - 我的: `👤` 或 Lucide `UserRound` / `User`，文案为“我的”。
- **路由状态**：
  - 在 `src/stores/paperStore.ts` 的 `NavigationView` 类型中添加 `'profile'`；
  - 补充 `activeNav` 对应页面标题定义（如 `profile: '个人中心'`）。

### 2. 新建「我的」主页面组件 (`src/components/ProfileView.vue`)
- **设计风格**：严格遵循 Apple HIG 与 CET-6 Master Warm Notion 风格（温暖米色背景、卡片式布局、柔和阴影、清晰信息层级）。
- **未登录态 (Guest State)**：
  - **身份卡片**：展示默认头像占位符，醒目主标题“点击登录 / 注册”，副标题“登录后自动云端备份，换设备无缝继续学习”，点击卡片或按钮触发 `authModalVisible.value = true`；
  - **学习数据概览**：累计打卡、词汇掌握量、阅读/听力刷题数，数值展示占位符 `- -`，标注“登录后自动汇总统计”；
  - **偏好设置卡片**：
    - 发音偏好设置：美音 (US) / 英音 (UK) 切换，读取并持久化设置；
    - 每日背词目标查看；
  - **关于与支持**：展示版本号、离线支持状态、本地数据导出 JSON 备份功能。
- **已登录态 (Authenticated State)**：
  - **身份卡片**：展示专属头像标识、用户脱敏或完整邮箱、注册天数或加入日期；
  - **云同步卡片**：展示当前同步状态（正在同步 / 已安全留存 / 未同步）、上次同步时间，并提供“立即云同步”按钮（调用 `syncNow`）；
  - **真实学习数据看板**：
    - 连续打卡天数（对接本地/云端 checkin 数据）；
    - 已掌握/学习中词汇统计；
    - 已完成练习数；
  - **系统设置**：发音偏好（美音/英音）、背词目标调整、数据导出；
  - **退出登录**：卡片底部提供优雅的红字“退出登录”按钮，点击后弹出确认框，确认后调用 `logout()` 恢复未登录态。
- **视图挂载**：
  - 在 `src/App.vue` 中导入并挂载 `<ProfileView v-if="store.activeNav === 'profile'" />`。

### 3. 打开 App 登录拦截与未登录关闭警告 (`src/App.vue` & `src/components/UserAuthModal.vue`)
- **打开 App 拦截**：
  - 在 `src/App.vue` 的 `onMounted` 中，若 `!isLoggedIn.value`，自动打开登录弹窗：`authModalVisible.value = true`。
- **未登录关闭警告**：
  - 在 `UserAuthModal.vue` 中，当触发关闭逻辑（点击右上角 `×`、点击遮罩外部、或按 `Escape` 键）：
  - **如果未登录 (`!isLoggedIn.value`)**：
    - 拦截直接关闭动作，弹出警告确认弹窗或在弹窗内切换到警告确认层：
      - 标题：“确定暂不登录吗？”
      - 提示文案：“未登录状态下，学习数据仅保存在当前设备/浏览器，清理缓存或误删将无法恢复，且无法进行多端同步。建议登录以保障数据安全。”
      - 按钮 1（推荐高亮，陶土红）：**“继续登录”**（点击后留在登录弹窗）；
      - 按钮 2（次要灰色）：**“暂不登录”**（二次确认后才允许真正关闭弹窗）。
  - **如果已登录 (`isLoggedIn.value`)**：
    - 用户点击关闭时直接关闭，不触发警告。

### 4. 注册密码强度正则校验（前后端双向对齐）
- **密码规则**：
  - 长度限制：8 位至 24 位（`8 <= len <= 24`）；
  - 字符类型分类：
    1. 数字 (`[0-9]`)
    2. 小写字母 (`[a-z]`)
    3. 大写字母 (`[A-Z]`)
    4. 特殊符号 (`[^a-zA-Z0-9]` 或标点符号)
  - 必须包含上述 4 种类型中的至少 2 种。
- **前端实现**：
  - 在 `src/components/UserAuthModal.vue`（或抽离在 `src/services/auth.ts`）中增加 `validatePasswordStrength(password: string): { valid: boolean; message: string }`；
  - 在注册模式（`mode === 'register'`）下：
    - 输入框下方实时显示强度提示与规则要求；
    - 点击提交时若不符合规则，精准拦截并提示：“密码长度需为 8–24 位，且至少包含数字、大写字母、小写字母、特殊符号中的 2 种”；
- **后端实现与测试**：
  - 修改 `backend/cet6_auth_sync.py`：在 `/api/auth/register` 处理函数中对 `password` 进行同样正则/种类计数校验（长度 8–24 且种类 ≥ 2），若不符合直接返回 HTTP 400 及友好错误 JSON；
  - 运行 `python3 scripts/install_auth_backend.py` 同步到 `/home/ubuntu/.hermes-personal/briefing-site/cet6_auth_sync.py`；
  - 重启 briefing-site 服务：`sudo systemctl restart briefing-site`；
  - 在 `backend/test_auth_sync.py` 中增加针对 8–24 位强度规则的边界测试用例并验证通过。

### 5. 登录弹窗主题配色统一 (`src/components/UserAuthModal.vue`)
- **彻底统一配色变量**：
  - 弹窗背景：采用暖白/暖米色卡片（`#faf9f5` 或 `#ffffff`），阴影使用柔和层级阴影（`0 20px 60px rgba(44, 38, 30, 0.12)`）；
  - 文本颜色：主色 `--ink-primary: #1c1917`，次级色 `--ink-muted: #78716c`；
  - 边框与分割线：`var(--border-whisper: rgba(0,0,0,0.08))` 或 `#e8e5dc`；
  - 输入框与底槽：暖调 `#f1f0ea` 或 `#f7f6f0`，聚焦时边框高亮陶土红 `var(--accent-terracotta: #c25e40)`，微光晕 `rgba(194, 94, 64, 0.15)`；
  - 选项卡分段（Segment Controls）：底衬暖灰 `#ebe8df`，激活胶囊纯白卡片加微阴影；
  - 品牌徽标（Emblem）：背景暖陶底衬 `#f4ebe7`，图标颜色 `#c25e40`；
  - 主操作按钮：背景采用陶土红 `#c25e40`，Hover/Active 为加深陶土色 `#ab5135`，文字纯白；
  - 适配深色模式（Dark Mode）：背景 `#1f1e1c`，输入框 `#2a2825`，文字 `#e8e6e1`，避免生硬泛蓝。

---

## 验证与验收标准
1. **单元测试与类型检查**：
   - 在 `tests/unit/` 补充或更新相关测试（密码强度校验、ProfileView 导航切换）；
   - 执行 `python3 backend/test_auth_sync.py`，确保后端用例全部通过；
   - 执行 `npm test`，确保所有单元测试（46+ 项）100% PASS；
2. **生产构建验证**：
   - 执行 `npm run build`，确保 Vue 单文件打包成功且无 TypeScript 报错；
3. **真实部署与同步**：
   - 执行 `python3 scripts/publish_ground_truth.py` 同步最新构建产物至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/`；
   - 确保 `sudo systemctl restart briefing-site` 生效。
