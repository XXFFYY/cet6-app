# 听力深度解析与题眼定位交付

核对听力答案后，面板自动显示英文题眼、中文对照、正确项同义替换/逻辑依据与三个干扰项错因，深度解析默认展开并支持折叠。点击“定位题眼”或依据卡片，会展开逐句精听抽屉，暂停播放跟随，平滑居中对应原文，并高亮 2.5 秒；点击该原句可切句复听。

服务位于 src/services/aiExplanation.ts，使用 cet6_ai_listening_exp_${paperId}_${questionNumber} 本地缓存键。完整且匹配原文的缓存同步返回，缺失时请求结构化解析；并发请求合并。服务检查证据是否为材料中的真实句子以及三个干扰项是否完整，可按原文修正缺失/错误句号 ID，拒绝无法匹配的证据。新缓存记录原始输入指纹，题干或选项变化后重新生成。存储不可用时仍允许当次解析。

交互位于 src/components/ListeningWorkspace.vue。题眼定位与抽屉展开对齐、ResizeObserver 和播放跟随互斥；用户继续跟随、滚动、点击复听、切题或关闭抽屉会清理定位状态；定位与高亮计时器在卸载时清理。请求结果按试卷/题号及输入隔离，迟到的上一题结果不会替换当前题。错误状态可重试。

验证：npm run build 无错误、无警告，正常输出单文件 HTML。26 个测试文件与 npm run test:review 全绿。Playwright 在 390×844 与 1280×900 验证了核对/解析、折叠、题眼平滑居中、2.5 秒高亮、点击复听、播放中的定位保护、缓存冷启动、生成失败重试和切题请求隔离。现有听力稳定性回归通过。浏览器验收采用可 seek 的原生 PCM 音频和延迟结构化翻译/解析测试响应，用于验证交互与缓存，并未验证真实 AI 服务的解析质量。

```bash
npm run build
node tests/unit/test_listening_explanation.cjs
npm run test:review
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_listening_explanation.cjs
python3 scripts/publish_ground_truth.py
```

验收：verification/listening-explanation-acceptance.json
构建：verification/listening-explanation-build.log
测试：verification/listening-explanation-unit-results.json
公网校验：verification/listening-explanation-public-check.json
