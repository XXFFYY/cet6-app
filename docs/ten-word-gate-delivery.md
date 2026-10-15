# 背单词硬性 10 次推进门禁

小组复习按成功推进次数计数，重复重测词也各计一次。advanceShanbaySession 在 checkpointAdvanceCount 达到 10 时立即触发小结，队列提前清空立即触发最终小结；预约重测词与收尾阶段均不能阻断这两条门禁。低于 10 次时，首轮完成与等待轮次的自然小结仍有效，相关判定不再依赖 dueInRound 或 !tail。收尾的逻辑轮次跳转按已排定的间隔推进，等待判定使用实际流转后的轮次。

continueShanbayBatch 重置推进计数为 0、批次词列表为 [] 并递增组次，保留全部复测词与预约间隔。normalizeShanbaySession 和 resizeShanbaySession 保留待确认的小结，并拦住达到/超过 10 次的旧记录；已正式确认完成的会话不会重新打开最终小结。

验证：npm run build 无错误、无警告，生成单文件 HTML；npm test -- --run 执行 29 个测试文件及 2 个既有复习脚本，全部通过。新增真实 UI 按钮的 Playwright 验收在 390×844 和 1280×900 覆盖繁忙收尾、两个词反复 10 次、重叠预约词、提前 3 词清空、刷新后的待确认小结、旧 14 次会话恢复以及第 11 次推进拦截。复习/新词阶段屏障、预约词保留和换日流程的原有端到端回归通过。音频与无关易混词请求使用夹具，调度与持久化通过真实应用和原生 IndexedDB 验证。

验收：verification/ten-word-gate-acceptance.json
截图：verification/ten-word-gate-tail-*.png 和 verification/ten-word-gate-repeated-*.png
关联回归：verification/interleaved-acceptance.json
测试：verification/unit-suite-results.json
公网校验：verification/ten-word-gate-public-check.json

```bash
npm run build
npm test -- --run
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_ten_word_gate.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright NODE_PATH=/tmp/hermes-center-browser/node_modules node tests/e2e/test_shanbay_interleaved.cjs
python3 scripts/publish_ground_truth.py
```
