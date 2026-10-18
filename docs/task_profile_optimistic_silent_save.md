# Task: 头像与个人信息保存「本地秒级生效 + 后台静默上传」

## 1. 核心目标与用户反馈
**用户反馈**：“头像上传保存后，不要一直卡在保存界面，可以先本地变更，然后在后台静默上传”。
**核心体验目标**：
1. **零等待、零卡顿**：点击“保存”按钮后，本地立即生效，立即关闭编辑弹窗，用户立刻看到头像与昵称更新。
2. **后台静默同步**：真正的网络上传请求（`POST /api/auth/profile`）完全在后台异步静默执行，无论网络慢、跨国抖动还是暂时离线，都不阻断用户界面，更不得弹出等待 Loading 或让用户卡在弹窗中。

---

## 2. 详细改造范围与技术规范

### (1) 前端认证状态与乐观更新 (`src/services/auth.ts`)
1. **用户资料本地持久化缓存**：
   - 引入 `PROFILE_CACHE_KEY = 'cet6_auth_user_cache'`，保存最新 user 结构（含 id, email, nickname, avatar）。
   - `initializeAuth()` / `acceptSession()` 时，优先读取此缓存填入 `user.value`，做到刷新页面 0 毫秒首屏直出，不依赖首包网络返回。
2. **`updateProfile(profile: { nickname?: string; avatar?: string })` 改造**：
   - 校验格式（nickname 长度、avatar 安全性）。
   - **立即乐观更新**：
     - 若 `user.value` 存在，立即合并：`user.value = { ...user.value, ...profile }`。
     - 同步持久化写入 LocalStorage 缓存。
     - 立即触发 `window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))`，让整个界面的头像、昵称即刻刷新。
   - **后台静默上传队列**：
     - 将变更保存至待上传队列（例如 `localStorage.setItem('cet6_pending_profile', JSON.stringify({ token, profile, timestamp }))`）。
     - 启动后台异步上传 Promise（`void flushPendingProfile()`），静默向 `/api/auth/profile` 提交。
     - 若成功，清理 pending 标记并用后端返回的最终 user 更新状态。
     - 若失败（网络超时/断网），保持 pending 状态，监听 `window.addEventListener('online')` 以及在 `fetchMe` 时自动重试提交，不弹出任何网络报错打扰用户。
   - `updateProfile` 变为即时完成（或返回已更新的用户对象），不再向调用方抛出网络延迟异常。

### (2) 编辑资料弹窗交互简化 (`src/components/EditProfileModal.vue`)
- 当用户点击“保存”时：
  - 本地校验通过后，调用 `updateProfile({ nickname, avatar })`。
  - **立即关闭弹窗**（`emit('saved')` 或 `emit('close')`），不设置长期的 `saving.value = true` 阻塞状态，不阻断用户继续操作。
  - 界面平滑关闭，返回页面后看到已是最新头像和昵称。

### (3) 测试套件更新与健全性验证
- 更新 `tests/unit/test_profile_modal.cjs` 与相关单元测试：
  - 测试保存触发后弹窗立即关闭。
  - 测试本地 `user.value` 与 LocalStorage 立即反映最新 nickname 与 avatar。
  - 测试后台静默上传链路（mock API 延迟 3000ms 时，保存操作 10ms 内立即返回并关闭）。
- 确保 `npm test` 51+ 个测试全部 PASS。

### (4) 自动化构建与发布
- 运行 `npm run build`。
- 执行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "feat: optimistic instant profile update and silent background upload"`。
- 保证线上文件 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html` SHA-256 同步。
