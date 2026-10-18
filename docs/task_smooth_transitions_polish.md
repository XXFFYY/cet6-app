# Task: 页面与弹窗过渡动效丝滑化打磨 (Smooth Transitions Polish)

## 1. 任务背景与核心目标
用户反馈：“现在页面、弹窗切换有些还是不够丝滑，感觉有种突然闪出来的感觉，再优化一下”。
经过审查排查发现：
1. `src/App.vue` 中主内容区域虽然声明了 `<Transition name="page-fade" mode="out-in">`，但 `<style scoped>` 中完全遗漏了 `.page-fade-*` 相关过渡类定义，导致切 Tab（首页、阅读、听力、词书、我的）时纯瞬间硬切闪屏。
2. `src/components/EditProfileModal.vue`、`src/components/AvatarCropperModal.vue` 等弹窗缺少 Vue `<Transition>` 封装，挂载和卸载时缺少遮罩平滑淡入淡出与弹窗弹簧缩放，导致突然突兀弹出与瞬间消失。
3. `src/components/ShanbayStudyModal.vue`、`src/components/CheckInModal.vue` 等核心交互面板动效略显生硬或单向。

本次任务目标：
全面补齐并优化全站页面与弹窗的过渡动效（Transitions & Animations），消除突兀闪出与生硬跳变，符合 Apple HIG 物理缓动与 60fps/120fps 硬件加速标准。

---

## 2. 详细改造范围

### (1) `src/App.vue`：补齐主视口页面平滑过渡
- 补齐 `.page-fade-enter-active`、`.page-fade-leave-active`、`.page-fade-enter-from`、`.page-fade-leave-to`。
- 动效规范：
  - 采用高速轻巧的缓动：时长 160ms~200ms，缓动函数 `cubic-bezier(0.2, 0, 0, 1)`。
  - 微量平移结合透明度：进场时 `opacity: 0; transform: translateY(4px);` 到 `opacity: 1; transform: translateY(0);`，出场时平滑淡出。
  - 开启 GPU 加速：`will-change: opacity, transform;`。
  - 遵守 `@media (prefers-reduced-motion: reduce)` 规则。

### (2) `src/components/EditProfileModal.vue`：全量补齐双向平滑动效
- 将 `.edit-profile-overlay` 用 `<Transition name="profile-modal">` 包裹。
- 遮罩淡入淡出：`.profile-modal-enter-active, .profile-modal-leave-active { transition: opacity 200ms ease; }`。
- 弹窗微缩放与位移：`.profile-modal-enter-from .edit-profile-sheet, .profile-modal-leave-to .edit-profile-sheet { opacity: 0; transform: scale(0.96) translateY(8px); }`。
- 移动端适配：底部抽屉形态下平滑从底部升起与落下。

### (3) `src/components/AvatarCropperModal.vue`：补齐退场动画与平滑进场
- 使用 `<Transition name="crop-modal">` 包装遮罩与取景弹窗，实现进出双向平滑过渡，替代生硬的直接卸载。
- 遮罩采用 `backdrop-filter: blur(16px)` 平滑过渡。

### (4) `src/components/UserAuthModal.vue` 与其他弹窗微调
- 优化 `.auth-sheet-enter-active` 与 `.auth-sheet-leave-active` 的缓动曲线，采用 iOS 经典弹性缓动 `cubic-bezier(0.32, 0.72, 0, 1)`。
- 检查 `CheckInModal.vue` 或其他提示气泡的进出平滑度。

---

## 3. 验收门禁
1. **测试全过**：运行 `npm test`，所有现存 52+ 测试必须全部 PASS。如测试中对弹窗 DOM 结构或挂载有精确断言，必须保持 Teleport 与原有 class / testid 完好。
2. **构建成功**：`npm run build` 零错误、零警告。
3. **线上发布**：运行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "<commit message>"`，并验证 SHA 一致。
4. **体验质感**：无掉帧、无布局抖动、无闪烁，所有弹窗与页面切换如同原生系统般自然流畅。
