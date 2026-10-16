# 用户认证与学习存档同步

邮箱验证码注册、密码登录和验证码登录均使用同源 `/api/auth/*`；云端存档使用 `/api/sync/*`。账号、30 天会话、验证码哈希和学习快照保存在宿主机 `data/cet6_user_storage.db`，SQLite WAL 开启，数据库文件权限为 0600。邮件凭据仅在服务端从现有 mail-watcher 配置动态读取。

## 本地优先与合并

游客保持 IndexedDB 离线读写，不调用认证或同步接口。登录与恢复会话后，后台按 pull → IndexedDB 事务合并 → push 执行。学习事件防抖 3 秒；切回前台、网络恢复触发重试；在线服务暂时失败按 5–60 秒退避重试。退出和跨标签切换 Token 会使旧的在途同步失效。

同步范围包括：生词本、答题记录、词书复习阶段与学习现场、每日清单、打卡、专注时长、错题复盘和重练标记、保存在 IndexedDB 的目标及仪表盘配置。翻译和 AI 缓存、认证信息不进入学习快照。设备上的浏览位置和 localStorage 中的界面偏好仍属于设备配置。

生词按 word 合并，stage/review_count 取最大，释义和例句使用最新记录；来源语境取并集。答题按 attempt_id 合并，同次答题内逐题保留最新作答。打卡日期取并集，逐日专注秒数取最大。词书进度保留较高阶段和较高复习次数，每日已学单词取并集。其他配置按与本地写入同一事务记录的更新时间合并；旧版本没有时间戳的配置按时间 0 处理。同样的规则在服务端事务中再次执行，防止并发设备和空快照覆盖历史。

云端历史采用并集保留，当前没有云端删除或账号删除界面，也没有同步删除墓碑。用户在本机删除的记录可能由云端再次恢复。后台同步错误显示在用户中心，不阻塞背词或答题。退出不会删除本机学习数据；在同一浏览器登录另一账号时，本机保留的学习记录会合并进该账号。

## 部署

1. `python3 scripts/install_auth_backend.py`：复制仓库内后端模块，并幂等接入宿主机 server.py 的 GET/POST 分发。首次修改会备份原 server.py。
2. `npm run build` 和 `python3 scripts/publish_ground_truth.py`：构建单文件并原子发布三个交付页面。
3. 按 `/home/ubuntu/docs/services-runbook.md` 执行 `sudo systemctl restart briefing-site`，检查 active、8080 监听以及 `/health`。
4. `./scripts/sync_release.sh "feat: add email authentication and local-first cloud sync"` 完成测试、构建、提交和推送。

当前宿主机公开入口使用 HTTP。公网传输密码、验证码与 Bearer Token 的保密性需要在入口配置 HTTPS；本次未变更既有域名、证书或网络入口。

## 验证

- `npm test`：原有 44 个测试文件加认证合并、同步引擎两组新测试；认证组同时执行 5 项 Python HTTP 测试。
- `node tests/e2e/test_auth_sync.cjs`：访问发布页面，真实 SMTP 发信并通过 IMAP 读取本次验证码；验证注册、静默 push、SQLite 内容、断网续学、删除 IndexedDB 后恢复、Token 恢复、第二设备合并、暗色界面及 Escape 关闭。
- 端到端测试使用受控的主邮箱临时账号，拒绝覆盖已存在的同名真实账号，结束后移除本次测试账号和云端学习数据。不会记录验证码、密码、授权码或 Token。
- `verification/auth-sync/` 保存结果和截图。Chromium 与 WebKit 均为移动端浏览器模拟，不能代替物理 iPhone / Safari Web Clip 的人工验收。
