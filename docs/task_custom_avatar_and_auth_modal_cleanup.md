# Task: 头像自定义上传与右上角个人信息弹窗极简重构

## 1. 核心需求与背景
用户提出两项明确的产品体验优化：
1. **头像可以自定义上传**：在编辑个人信息时，除了预设头像外，允许用户从本地选择图片上传自定义头像。
2. **右上角头像弹窗净化**：用户登录后点击顶栏右上角头像唤起的弹窗，彻底删除“你的学习档案”、“用户 ID”、“注册日期”、“说明提示”等所有冗余信息，**严格只显示：头像、昵称、账号（邮箱）、退出登录**。

---

## 2. 详细改造范围与技术规范

### (1) 后端支持自定义头像 Data URL (`cet6_auth_sync.py` & `backend/cet6_auth_sync.py`)
- 在前后两处 `cet6_auth_sync.py`（仓库 `backend/cet6_auth_sync.py` 与线上服务 `/home/ubuntu/.hermes-personal/briefing-site/cet6_auth_sync.py`）：
  - 修改 `is_valid_avatar(avatar: str) -> bool`：
    - 允许 `avatar == ''`
    - 允许 `avatar in AVATAR_KEYS`
    - 允许以 `data:image/` 开头（如 `data:image/png;base64,`、`data:image/jpeg;base64,`、`data:image/webp;base64,`）且总长度不超过 200,000 字符（约 150KB）的安全 Data URL 格式。
    - 拦截无效格式、超长数据或 `javascript:` / `<svg` 等恶意攻击载荷。
- 保证 `python3 -m unittest backend/test_auth_sync.py` 补充测试用例并全量通过。

### (2) 头像组件支持图片渲染 (`src/components/UserAvatar.vue`)
- 判断 `props.avatar`：
  - 若为 `data:image/` 开头或常规图片链接，直接渲染 `<img :src="props.avatar" alt="Avatar" class="custom-avatar-img" />`，图片填充样式 `object-fit: cover; width: 100%; height: 100%;`。
  - 若匹配预设 key，继续渲染既有的 SVG 图形。
  - 若为空，渲染昵称或邮箱的首字母。

### (3) 个人资料编辑弹窗增加上传头像 (`src/components/EditProfileModal.vue`)
- 在预设头像网格前或后，提供一个显眼的「自定义上传」选项或上传按钮（如带相机/图片图标的加号卡片，或“上传图片”按钮）。
- 包含隐藏的 `<input type="file" accept="image/png,image/jpeg,image/webp" />`。
- 用户选择图片后，前端通过 `FileReader` 读取，并在内存中通过 HTML5 `<canvas>` 自动进行居中正方形裁剪与尺寸压缩（推荐压缩至 128x128 或 160x160 像素，JPEG 质量 0.85，体积一般仅 10–30KB），生成轻量 Data URL。
- 即选即在界面当前选定头像中预览，点击“保存”调用 `updateProfile({ nickname, avatar })` 同步至后端并保存。

### (4) 右上角弹窗极简重构 (`src/components/UserAuthModal.vue`)
- 当 `currentUser` 存在（已登录状态）时，彻底重构内容区域：
  - 移除 `<h2>你的学习档案</h2>`、副标 `<p>`。
  - 移除 `<dl>` 结构、`用户 ID`（`user.id`）、`注册日期`、`已登录账号` 标签等繁冗排版。
  - 移除页脚提示 `<p class="auth-footnote">退出后，已有学习记录仍保存在本机。</p>`。
  - **结构收敛为纯粹居中卡片**：
    1. **头像**：居中展示大号圆形 `UserAvatar`（例如 64px 或 72px）。
    2. **昵称**：字号醒目加粗（未设置昵称时优雅展示邮箱前缀或“学习者”）。
    3. **账号**：次级文字显示用户的邮箱账号（如 `32096231@qq.com`）。
    4. **退出登录**：底部全宽或标准退出登录按钮（点击退出并关闭弹窗）。
  - 右上角保留极简的关闭按钮（或点击遮罩关闭）。
- 未登录状态的登录/注册表单保持完整可用。

---

## 3. 测试与回归验收
1. 运行 `python3 -m unittest backend/test_auth_sync.py`，确保后端接口与数据存储测试全部通过。
2. 运行 `npm test`，更新由于 DOM 结构简化变动的相关测试，确保所有测试用例（50+ 个）100% 通过。
3. 运行 `npm run build`，确保无报错、无告警。
4. 执行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "feat: custom avatar upload and minimalist auth modal"` 完成发布，验证 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html` SHA-256 同步。
