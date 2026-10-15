# 阅读 A/B 状态持久化与核对交互

A/B 作答字典及 sectionAShowResult、sectionBShowResult 同时写入 localStorage 与 IndexedDB。核对和收起/展开解析都会持久化；收起解析只折叠内容，保留核对状态及作答锁定。恢复会话、重新进入和切卷均恢复各卷核对状态。旧答案记录默认未核对。保存采用答案快照，恢复比较写入时间，已清空的空记录也有效，避免旧记录复活。

长篇阅读正确/错误卡片使用浅绿/浅红背景和 2px 加粗边框；正确段落按钮为绿底白字，错选段落按钮为红底白字。核对后组件与 store 均拒绝修改。做题区清空和重复译文按钮已移除，移动 Tab 文案精简。桌面双栏保留独立核对操作入口。三点菜单“清空重做本题”需二次确认，清空仅影响对应模块；空作答时禁用。

上一项 10 词步长门禁一并收尾：重复词和收尾阶段满 10 次推进均立即小结，队列提前清空立即最终小结；继续下一组重置计数/批次词列表并保留复测预约，归一化和调整组量也维持门禁。旧的无小结/超过 10 次断言已更新。

验证：npm run build 无错误、无警告，产出单文件 HTML。npm test -- --run（新增统一运行入口）执行 29 个测试文件及 2 个现有复习脚本，全绿。Playwright 在 390px 手机与 1280px 桌面验证了刷新/退出/切卷恢复、实际卡片和按钮颜色、收起后仍锁定、确认/取消清空、空记录持久化与精简文案，截图保存于 verification/section-a-checked-*.png、section-b-checked-*.png 和 section-b-reset-menu-*.png。A/B 解析与译文响应使用测试夹具，状态恢复使用真实浏览器存储。复习/新词屏障及 10 次小结流转端到端回归通过。

验收记录：verification/section-ab-state-acceptance.json
测试记录：verification/unit-suite-results.json
门禁回归：verification/interleaved-acceptance.json
公网校验：verification/section-ab-state-public-check.json

```bash
npm run build
npm test -- --run
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_section_ab_state.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_shanbay_interleaved.cjs
python3 scripts/publish_ground_truth.py
```
