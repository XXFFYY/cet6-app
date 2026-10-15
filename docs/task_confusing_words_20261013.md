# 六级易混辨析与全天静默预缓存

任务：`cet6-vocab-confusing-words-analysis-20261013`。

## 数据与白名单

`generate_cet6_word_whitelist.py` 从四个已发布的内置六级词书生成 8,884 个去重词条，嵌入单文件 SPA。来源为内置词书词表的并集，不会因为自定义导入而扩大。更新内置数据后重新运行生成脚本，单元测试校验生成集与词书的一致性。

请求、解析、缓存读写与最终组件显示均使用同一白名单。比较词必须精确匹配规范化后的词表成员；自己比较自己、重复项、错目标与无效类型被丢弃。说明正文中的额外英文词也必须在词表中，或是已允许的目标/比较词；搭配中有未列入词表的英文时隐藏该搭配。界面以纯文本插值呈现，禁止 HTML 标记。

每词最多三项，说明最多 40 个 Unicode 字符。超长说明先将重复英文词替换为“前者/后者”，再保留完整短句；必要时以省略号标明节选。JSON 字典、标准结果数组及代码围栏可解析；缺失目标或畸形结构不会被当作永久的空结果。合法空列表会保存，避免反复生成。

## 请求与队列

统一通过 `requestCPA`，固定 `gemini-3.8-flash-high`、`reasoning_effort: none`、`response_format: json_object`，保留现有 disabled thinking 设置。新增 silent 选项只抑制后台 CPA 错误日志，不进入请求载荷，也不影响其他 AI 功能。

进入学习时收集当前会话和今日排程中的词，批量查询 IndexedDB 后剔除已缓存目标。默认每批八词，尾批允许不足八词；当前词可作为单词优先任务。前台与后台共享两个工作器，同一词的并发请求合并；已经发送的请求不重复生成，尚在队列的当前词会插队。

单批失败/缺失结果重试一次，部分成功先保存并只重试缺失目标。最终失败不缓存为“没有易混词”，短期抑制重复请求。联网恢复时继续缺失任务。关闭学习弹窗后当天队列继续，不锁住评分、推进、关闭或听力控制；跨天沿用已有今日排程刷新流程。网页关闭、系统冻结后台页面时不能保证继续执行，下一次进入学习会从持久缓存补齐。

## 缓存与显示

IndexedDB settings 使用 `confusing:<规范词>` 键，不设 TTL，可跨词书复用。批次写入原子提交；读取时重新过滤旧/被修改的数据。内存 LRU 保留最多 2,048 个结果，用于热卡同步显示；冷读取仍为异步的本地 IndexedDB 读取，不调用模型。浏览器清理站点数据或拒绝/清理存储时无法保证缓存永久存在；缓存写失败仍允许安全的内存结果显示。

`WordBreakdownView` 在释义与例句之间显示暖纸卡片，包含形近/近义/用法标签、对比词、核心差异、可选搭配和发音。只在揭示词义后显示，遮挡回忆阶段不泄漏辨析。加载骨架支持减少动态效果；空结果显示“考纲内无明显易混词”，失败或离线缺失显示“暂无辨析”。说明可复制，按钮保持禁止长按选中。对比词声音沿用受控 Web Audio 播放器及其降级机制，不更改评分。

## 验证

```bash
python3 scripts/generate_cet6_word_whitelist.py
export PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright
export NODE_PATH=/tmp/hermes-center-browser/node_modules
node tests/unit/test_confusing_words.cjs
npm run build
node tests/e2e/test_confusing_words.cjs
node tests/e2e/test_confusing_words_live.cjs
python3 scripts/publish_ground_truth.py
TEST_URL=http://82.157.95.75:8080/files/cet6-app.html node tests/e2e/test_confusing_words.cjs
```

单元测试覆盖白名单精确性、模型载荷、JSON 容错、去重/并发/插队、失败重试、离线读取与原生 IndexedDB 原子性。界面测试用受控 CPA 返回，覆盖全量当天缓存、旧响应隔离、恶意候选过滤、发音、离线冷读取、缺失/失败、320px/AX5 和只读行为。真实 CPA 烟测只生成单个目标词，另测缓存与离线重读，避免验收时重复消耗整天模型额度。
