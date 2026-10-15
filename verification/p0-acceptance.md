# P0 验收记录

已依据 `docs/ia_design_specification.md` P0 数量与状态一致性要求完成任务书 A—D。

- `paperStore` 从清单派生题库总量与含音频套数，首页、顶栏、题库统一使用；当前为 63 / 41，纯阅读为 22。
- 首页生词使用 IndexedDB `getVocabularyList`；挂载、focus、visibilitychange 及成功新增/删除/清空后的通知均刷新。读取失败显示失败提示，避免伪造零词数。
- 默认预加载、仅打开试卷、空练习记录均不会显示续做。真实答案支持恢复 A/B/C，以及只有听力历史的用户；选中新卷未作答后返回首页也能恢复既有记录。
- A 为 10 空，B 为 10 题，C 明确两篇共 10 题；C 正确率明确以已答题为分母。
- 试卷加载等待答案恢复，并清除上一试卷答案、防止迟到的读取覆盖当前试卷；删除重复的 A/B 状态初始化。
- 题库文案区分含官方原声听力与纯阅读卷；音频、年份及搜索条件共同筛选，结果数量动态显示。

## 验证

- `npm run build`：`vue-tsc -b` 与 `vite build` 成功，产出 `dist/index.html`。
- `dist/index.html` 已复制到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`，逐字节相同。
- 直接访问部署 URL `http://127.0.0.1:8080/files/cet6-app.html`：P0 移动端 390px、桌面 1280px 验证共 17 项通过，JS 异常及控制台 warning/error 均为零。
- 导航回归：28 项检查、33 条动线通过，覆盖 320px/390px/1280px，报告记录的部署文件 SHA256 与 P0 一致。
- 听力历史补充检查：仅有听力答案且无 LocalStorage 会话时，首页正确显示已答 1/25 题，按钮进入听力；无 JS 异常及控制台警告。

验证文件：`p0-consistency-report.json`、`p0-listening-history-report.json`、`p0-navigation-regression.log`；首页截图 `p0-home-390.png`、`p0-home-1280.png`。

Playwright 的 A/B 后台翻译请求使用固定响应，P0 状态、IndexedDB、导航均使用实际应用代码。验证不评估外部翻译服务可用性。浏览器使用隔离测试上下文。

复跑：

```bash
CET6_URL=http://127.0.0.1:8080/files/cet6-app.html \
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright \
npm run verify:p0
```

未重启 hermes-gateway。
