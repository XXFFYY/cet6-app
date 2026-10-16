# CET-6 本地多账号数据物理分库隔离（无感多账号架构）技术任务书

## 1. 目标与背景
解决离线学习与多账号切换时的数据交叉污染问题。
当用户在离线/未登录状态下学习了若干单词（例如 400 词），若随后登录了另一个人的账号（例如云端已有 800 词），两份数据绝不能无脑取并集合并，也不能污染该账号的云端数据。
必须实现**按身份物理分库（Namespace by Identity）**：
- 未登录（游客模式）：使用专属游客库 `cet6_master_db_guest`；
- 登录用户：使用用户专属库 `cet6_master_db_user_${user.id}`；
- 切换账号或登出时，瞬间切换底层 IndexedDB 连接并重载前台数据，全程 0 弹窗、0 确认、100% 无感隔离。

---

## 2. 详细改造要点

### (1) 动态数据库路由与连接管理 (`src/services/storage.ts`)
1. **数据库命名规则**：
   - 导出当前活动用户 ID 获取/设置接口：`setActiveStorageUser(userId: string | null)` 或直接读取 `currentUser.value?.id`。
   - 目标库名：
     - 若未登录（`userId === null`）：使用 `cet6_master_db_guest`；
     - 若已登录：使用 `cet6_master_db_user_${userId}`；
   - **历史数据兼容**：若用户设备上存在最早单库时期的 `cet6_master_db` 且 `cet6_master_db_guest` 尚未创建，游客态优先兼容/平滑复用旧库数据，防止老用户本地打卡与生词丢失。
2. **安全连接切换与重载（`switchStorageUser(userId: string | null)`）**：
   - 关闭现有的 `dbPromise` 连接，释放 `trackedDB` 实例；
   - 切换当前活动的库名指针；
   - 重新连接目标库后，集中派发前端数据变更广播：
     - `STUDY_ACTIVITY_CHANGED_EVENT`
     - `VOCABULARY_CHANGED_EVENT`
     - `ATTEMPTS_CHANGED_EVENT`
     - `STUDY_DATA_IMPORTED_EVENT`
   - 确保前台 UI（打卡天数、单词列表、错题本、做题进度）瞬间无缝更新为目标账号的本地真实数据。

### (2) 鉴权生命周期绑定 (`src/services/auth.ts`)
1. **登录成功时 (`acceptSession`)**：
   - 记录新 Token 和 User；
   - **优先切换存储**：调用 `await switchStorageUser(result.user.id)` 切换至该用户专属库；
   - **启动静默同步**：调用 `syncNow()` 从云端拉取该账号的最新数据填充到该用户库中，绝不碰游客库。
2. **退出登录时 (`logout` / `clearLocalAuth`)**：
   - 清除 Token 和 User；
   - **切回游客库**：调用 `await switchStorageUser(null)` 切换回 `cet6_master_db_guest`；
   - 触发全局重载，恢复游客之前本地学过的记录。
3. **初始化加载时 (`initializeAuth`)**：
   - 若通过本地 Token 成功恢复登录态 `fetchMe()`，自动切到 `user_${user.id}` 库；若未登录，保持 `guest` 库。

### (3) 云同步严格受限 (`src/services/sync.ts`)
1. 云同步只操作当前已登录用户的专属库；
2. 严禁把 `guest` 库的内容推上任何用户的云端；
3. 单账号多设备同步时，在各自的 `user_${id}` 库内执行并集与无损合并。

---

## 3. 测试与发布要求

1. **新增单元测试 (`tests/unit/test_storage_isolation.cjs`)**：
   - 验证游客模式下写入生词（如 400 词）；
   - 验证切换/登录至 `user_A` 后，本地库隔离，拉取云端数据不含游客词；
   - 验证登出后切回游客模式，原有 400 词原样保留；
   - 验证登录 `user_B`，与 `user_A` 库完全隔离互不串台；
   - 确保 `npm test` 全量通过（保持 100% PASS）。
2. **构建与部署**：
   - 执行 `npm run build`，确保 0 警告 0 报错；
   - 运行 `python3 /home/ubuntu/cet6-app/scripts/publish_ground_truth.py` 同步到站点；
   - 重启 `briefing-site`。
3. **自动化静默入库**：
   - 验收通过后，直接执行 `git add -A && git commit -m "feat: user-isolated indexeddb storage namespaces" && git push origin main`。
