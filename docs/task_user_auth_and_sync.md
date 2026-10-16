# 任务书：CET-6 App 用户注册登录与 Local-First 数据云端同步系统

## 1. 任务背景与核心目标
为了解决用户在移动端（如 Safari Web Clip / PWA）、不同浏览器或跨设备使用时，因清理缓存或误删图标导致的本地 IndexedDB 学习数据丢失隐患，需要为 CET-6 备考应用构建一套完整的**轻量用户认证与数据持久化同步系统**。

### 核心架构原则
1. **Local-First（离线优先）**：
   - 本地仍优先读写 IndexedDB，未登录状态下不产生任何侵入，完全保持原有的离线秒开与顺畅使用。
   - 登录后在后台静默防抖同步，即使断网或弱网，用户背词与做题依然毫秒级响应，网络恢复后自动补登。
2. **模式 A：邮箱验证码安全收发**：
   - 用户注册与免密登录走**邮箱 6 位验证码**通道。
   - 直接复用宿主机已配置的 QQ 邮箱 SMTP 链路（`32096231@qq.com`，授权码从 `/home/ubuntu/.hermes-personal/mail-watcher/config.json` 获取，连接 `smtp.qq.com:465` SSL），零成本、秒级送达。
3. **无损双向合并（Merge Consistency）**：
   - 首次登录账号时，本地已有学习进度（词汇复习阶段、历年做题记录、每日打卡）与云端存档安全合并（取并集、高阶段胜出、打卡日期并集），严禁空账号覆盖本地历史。

---

## 2. 具体需求与技术实现

### A. 后端改造（`/home/ubuntu/.hermes-personal/briefing-site/server.py`）
1. **数据库设计**：
   - 数据库文件路径：`/home/ubuntu/.hermes-personal/briefing-site/data/cet6_user_storage.db`（确保父目录自动建立）。
   - 采用标准 SQLite3 并启用 WAL 模式。
   - 表结构：
     - `users` (id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, salt TEXT, created_at REAL, updated_at REAL)
     - `sessions` (token TEXT PRIMARY KEY, user_id TEXT, device TEXT, created_at REAL, expires_at REAL)
     - `verification_codes` (email TEXT PRIMARY KEY, code TEXT, expire_at REAL, attempts INTEGER, created_at REAL)
     - `user_data` (user_id TEXT, store_name TEXT, data_json TEXT, updated_at REAL, PRIMARY KEY (user_id, store_name))
2. **发信链路（SMTP）**：
   - 实现 `_send_verification_email(to_email: str, code: str) -> tuple[bool, str]`：
   - 从 `/home/ubuntu/.hermes-personal/mail-watcher/config.json` 动态加载主号凭据（`32096231@qq.com` / `<从宿主机配置动态读取>`），通过 `smtplib.SMTP_SSL("smtp.qq.com", 465)` 发信；
   - 邮件标题：`【CET-6 真题伴读】您的注册验证码`；
   - 邮件主体：简洁明了的 HTML 邮件卡片，突出显示 6 位数字验证码（有效期 10 分钟）。
3. **API 端点路由**：
   - `POST /api/auth/send-code`：
     - 校验邮箱格式；
     - 频控：同邮箱 60s 内限发 1 次，同 IP 60s 内限发 3 次；
     - 生成 6 位随机数字验证码并入库，调用发信；成功返回 `{"ok": true}`，发信失败返回 500 与具体原因。
   - `POST /api/auth/register`：
     - 接收 `email`, `code`, `password`；
     - 校验验证码，输错 5 次失效；
     - 密码使用 `hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 100000)` 安全哈希；
     - 自动创建 session，签发 32 字节 hex Token（30天有效）；
     - 返回 `{"ok": true, "token": "...", "user": {"id": "...", "email": "..."}}`。
   - `POST /api/auth/login`：
     - 支持两种方式：
       1. 密码登录：`{"email": "...", "password": "..."}`；
       2. 验证码免密登录：`{"email": "...", "code": "..."}`；
     - 验证成功后下发 Token，返回 `{"ok": true, "token": "...", "user": {"id": "...", "email": "..."}}`。
   - `GET /api/auth/me`：
     - 检查 `Authorization: Bearer <token>`；
     - 返回当前用户信息 `{"ok": true, "user": {"id": "...", "email": "..."}}`。
   - `POST /api/auth/logout`：
     - 销毁当前 session。
   - `GET /api/sync/pull`：
     - 验证 Bearer Token；
     - 返回该用户的云端数据：`{"ok": true, "server_time": 179..., "data": {"vocabulary": [...], "attempts": [...], "settings": {...}}}`。
   - `POST /api/sync/push`：
     - 验证 Bearer Token；
     - 接收客户端 payload：`{"data": {"vocabulary": [...], "attempts": [...], "settings": {...}}, "client_time": ...}`；
     - 将数据安全 upsert 入库，并返回 `{"ok": true, "server_time": ...}`。
4. **服务重启与守护规约**：
   - 后端修改完成后，严格按照 `/home/ubuntu/docs/services-runbook.md`，执行 `sudo systemctl restart briefing-site`，并核查 `systemctl is-active briefing-site` 与端口连通性。

---

### B. 前端服务与同步引擎（`/home/ubuntu/cet6-app/`）
1. **新建认证服务：`src/services/auth.ts`**：
   - 响应式暴露 `currentUser`、`isLoggedIn`、`authModalVisible`；
   - 本地持久化 Token 到 `localStorage.getItem('cet6_auth_token')`；
   - 封装 `sendCode(email)`、`register(email, code, password)`、`login(email, password, code?)`、`logout()`、`fetchMe()`；
   - 应用初始化时静默校验 Token，若有效则恢复登录状态并触发后台静默同步。
2. **新建同步服务：`src/services/sync.ts`**：
   - 实现本地 IndexedDB 全量提取与回写工具（对接 `src/services/storage.ts`）：
     - 导出 `exportLocalStudyData()`：读取 `vocabulary`、`attempts` 及核心 `settings`（打卡记录、做题错题重测标记、今日目标等）；
     - 导入 `importAndMergeStudyData(remoteData)`：
       - `vocabulary`：按 `word` 合并，阶段 `stage` 取较大值，`review_count` 取较大值，保留最新的例句与生词释义；
       - `attempts`：按 `attempt_id` 去重合并；
       - `settings`：`dashboard:checkedInDates` 取两端数组并集并去重排序；`studyDuration` 取同一天最大分钟数；其他配置项取最新时间戳。
   - 触发时机与机制：
     - **首次登录成功**：立即执行 `pull` ➔ `importAndMerge` ➔ `push`，完成本地与云端无损缝合。
     - **防抖静默同步**：监听前端广播的 `STUDY_ACTIVITY_CHANGED_EVENT`、`VOCABULARY_CHANGED_EVENT`、`ATTEMPTS_CHANGED_EVENT`，防抖 3 秒触发增量/全量 `syncPush()`。
     - **页面切回前台与联网自愈**：监听 `visibilitychange`（切回前台）与 `online` 事件，静默执行 `syncPull()`。
   - 暴露响应式状态：`syncState`（`'idle' | 'syncing' | 'synced' | 'error'`）与 `lastSyncedAt`。

---

### C. UI 组件与 Apple HIG 设计还原
1. **新建登录/注册/同步弹窗：`src/components/UserAuthModal.vue`**：
   - 遵循 Apple HIG Form Sheet 模态规范，支持自动暗黑模式（Dark Mode）；
   - **未登录视图**：
     - 顶部 Segmented Control 分段器：切换「账号登录」、「免密登录」、「注册账号」；
     - 注册表单：邮箱输入框、验证码输入框（右侧内嵌「获取验证码」按钮，支持 60s 禁用倒计时）、密码输入框、显式注册按钮；
     - 登录表单：密码登录或邮箱验证码免密登录；
     - 友好平滑的错误提示（如验证码错误、邮箱格式不正确、密码长度限制）。
   - **已登录视图**：
     - 用户卡片：展示用户邮箱、用户 ID、注册日期；
     - 同步状态卡片：展示当前同步状态（“全部数据已在云端安全留存” / “正在同步...” / “上次同步：xx分钟前”）；
     - 操作区：「立即云同步」按钮、「退出登录」按钮。
2. **改造全局顶栏：`src/components/GlobalNav.vue`**：
   - 在右侧情境区增加用户中心胶囊入口：
     - 未登录：展示「登录/同步」微胶囊按钮（带云朵或人物图标）；
     - 已登录：展示用户邮箱前缀（如 `user...`）与状态微指示点（已同步为柔和绿色，同步中为旋转动画，异常为橙色）；
     - 点击呼出 `UserAuthModal`。

---

## 3. 验收与交付标准
1. **自动化测试套件**：
   - 编写针对后端 auth / sync 接口以及前端合并逻辑的单元测试（如 `tests/unit/test_auth_sync.cjs`）；
   - 运行现有的所有 44 项测试（`npm test`），确保既有背词、做题、听力逻辑**无任何回归**。
2. **生产构建与发布**：
   - 执行 `npm run build`，确保 0 报错、0 警告构建出单文件 `dist/index.html`；
   - 运行 `python3 scripts/publish_ground_truth.py` 同步最新成果至 `/home/ubuntu/.hermes-personal/briefing-site/public/files/`（含 `cet6-app.html` 等三个目标文件）；
   - 根据 Runbook 重启 briefing-site 服务并核查。
3. **端到端真机验收**：
   - 使用 Playwright 运行自动化端到端测试，验证：
     1. 获取验证码与账号注册全流程；
     2. 数据生成后静默 push 到 SQLite；
     3. 模拟清空本地 IndexedDB 后重新登录，验证数据能够无损 pull 并完全恢复；
     4. 截取登录弹窗与 GlobalNav 同步状态截图至 `verification/` 留档。
4. **版本同步**：
   - 执行 `./scripts/sync_release.sh "<commit>"` 提交并推送至 GitHub 仓库。
