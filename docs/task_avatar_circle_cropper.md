# Task: 头像自定义上传后的圆形遮罩自由裁剪

## 1. 核心需求与设计规范
用户明确指出：**上传头像后要能进行裁剪，且必须使用圆形遮罩（因为所有头像展示位均为圆形）**。

### 核心体验与交互要求：
1. **纯圆形遮罩取景框**：
   - 居中提供一个标准圆形裁剪视口（Circle Crop Window），视口周围为半透明暗色遮罩（Overlay），视口边缘带精致细腻的高亮圆环描边，所见即所得。
2. **手势与触控支持**：
   - **平移拖拽**：支持鼠标单指拖拽、手机端触控单指平移，图片在圆形取景框内自由移动。
   - **平滑缩放**：
     - 提供底部的缩放滑块（Zoom Slider，支持 1x 到 3x 无级调节）；
     - 桌面端支持鼠标滚轮缩放；
     - 移动端支持双指捏合缩放（Pinch-to-zoom）。
   - **边界保护**：缩放和移动时，确保图片最小尺寸能够完整覆盖圆形视口，避免留白。
3. **操作栏与动作**：
   - 顶部/底部包含：
     - “取消”按钮（关闭裁剪弹窗，保留原头像）
     - 缩放滑块及快速缩放按键
     - “确认裁剪”按钮（点击后导出 160×160 的纯净圆形图片 Data URL）
4. **视觉风格**：
   - 严格遵循 Apple HIG 设计质感，支持深色模式与浅色模式。

---

## 2. 涉及文件与改动说明

### (1) 新建裁剪组件 (`src/components/AvatarCropperModal.vue`)
- 接收 `imageSrc: string`（原始图片 Data URL / Blob URL）。
- `emit('cancel')` 与 `emit('confirm', croppedDataUrl: string)`。
- 内置 Canvas 离屏渲染计算：
  - 基于当前图片偏移 `(offsetX, offsetY)` 和缩放比 `scale`，提取当前圆形遮罩所框选的视口区域。
  - 在离屏 Canvas 上绘制成 160×160 的高质量 JPEG/PNG（支持透明或白色底），Data URL 尺寸保持在 30–80KB 之间。

### (2) 编辑资料组件适配 (`src/components/EditProfileModal.vue`)
- 用户从 `<input type="file">` 选中图片后：
  - 先用 FileReader 读取为原图 Data URL，存储到 `rawImageForCrop`。
  - 打开 `AvatarCropperModal`。
- 用户在裁剪弹窗点击“确认裁剪”：
  - 接收导出的 Data URL，赋值给 `customAvatar` 和 `avatar`。
  - 关闭裁剪弹窗，返回编辑资料弹窗中即时预览。
- 用户在裁剪弹窗点击“取消”：
  - 清理 `rawImageForCrop`，关闭裁剪弹窗，恢复原本选中的头像。

### (3) 测试套件更新与健全性保障
- 新增 `tests/unit/test_avatar_cropper.cjs`，测试裁剪逻辑、手势数学计算与边界约束。
- 确保 `npm test` 50+ 个测试用例全部绿色通过。

### (4) 自动化构建与发布
- 运行 `npm run build`。
- 执行 `/home/ubuntu/cet6-app/scripts/sync_release.sh "feat: circle crop for custom avatar upload"`。
- 确保线上文件 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html` SHA-256 吻合。
