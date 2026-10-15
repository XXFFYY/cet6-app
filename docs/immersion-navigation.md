# 沉浸工作台与历史返回栈

阅读 A/B/C 与听力隐藏底栏，工作区占满顶栏以下的视口。底栏高度与透明度过渡为 180ms；减少动态效果偏好下直接切换，退出中的底栏不接收点击。

导航由 `paperStore.pushNav(nav, meta)`、`goBack()` 和 `goHome()` 管理。页面入口统一调用 `pushNav`，重复进入当前页面不重复入栈；返回逐级恢复来源，空栈回到首页。点击品牌主动回首页并清空栈。试卷加载方法只加载数据，异步加载完成不改变当前页面。刷新保留练习试卷、题型和答案，并从首页与空历史栈启动。

题库元数据保存关键词、年份、听力筛选和滚动位置。返回时用 ResizeObserver 在底栏展开过程中恢复列表底部的滚动位置，组件离开后解除观察。

## 构建与验收

```bash
npm run build
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:immersion
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_listening_scrub.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_persistence.cjs
python3 scripts/publish_ground_truth.py
CET6_URL=http://127.0.0.1:8080/files/cet6-app.html PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:immersion
```

`PLAYWRIGHT_MODULE` 可指定任意已安装的 Playwright；如项目环境可以直接解析 `playwright`，可省略此变量。本地验收临时启动仅监听回环地址的静态服务器，结束后关闭。发布验收访问现有 briefing-site，核对 HTTP 200 与构建 SHA-256，然后运行同一组真实页面操作。导航验收对自动翻译接口使用固定译文，不验证翻译服务；音频使用实际资源，播放器拖动回归另使用可定位的 PCM 测试音频。

脚本覆盖 320×740、390×844、1280×850 三种视口：首页快捷入口、A/B/C、继续练习、听力、底栏入口、题库来源、生词本来源、逐级返回、题库过滤与列表底部还原、重复跳转、首页品牌、空栈、刷新、听力异步读取延迟和减少动态效果。结果保存在 `verification/immersion-local.json` 与 `verification/immersion-published.json`。

发布脚本先备份旧页面，再以原子替换方式同步 cet6-app.html 与两个既有别名。遵循 `/home/ubuntu/docs/services-runbook.md`，无需重启任何常驻服务。
