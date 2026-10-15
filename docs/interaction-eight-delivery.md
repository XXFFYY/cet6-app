# CET-6 工作台 8 项交互优化交付

- 首页删除“换个任务”，根据练习锚点与持久化答题时间选择最近题目；已完成题目保留复习入口。
- 选词填空统一陶土红主题变量，主按钮显示白字实心背景。
- 听力原文交互后停跟随，播放中停手且滚动停止 3 秒后平滑恢复；暂停清除倒计时并停止自动滚动。
- 原文悬停效果限鼠标设备，触摸位移超过 8px 拦截点击，禁用原生点击高亮。
- 原文单词、标点与句子行点击接入切句播放。
- 连播进入新 Unit 材料区间自动切换并聚焦首题，保留单元内手动浏览保护。
- 三种阅读抽屉在独立译文未命中时立即显示段落参考译文，异步精翻返回后替换。
- 听力题干与 A/B/C/D 选项随全局译文开关显示中文，复用内存和 IndexedDB 缓存。

验证：最终单文件构建无错误、无警告；25 个单元测试文件及 npm run test:review 全绿。新增 Playwright 验收覆盖 390×844 和 1280×900，两种尺寸共 12 组检查通过；已有听力稳定性、手势与单元进度条回归通过。浏览器验收使用可 seek 的原生 PCM 音频和延迟返回的确定性翻译响应，验证交互与缓存；未将其视作真实 AI 服务质量测试。

可复现命令：

```bash
npm run build
npm run test:review
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_interaction_eight.cjs
python3 scripts/publish_ground_truth.py
```

验收记录位于 verification/interaction-eight-acceptance.json，构建记录位于 verification/interaction-eight-build.log，测试记录位于 verification/interaction-eight-unit-results.json，公网校验位于 verification/interaction-eight-public-check.json。
