# P1 任务入口与恢复骨架验收

完成范围：本次任务书指定的阅读/听力大厅、沉浸工作台、Task Anchor、底栏显示与来源返回。对应 IA 规范 3.3、4.2、4.5、5.2、7.1–7.2、8.1–8.4；词汇批次、结果阶段与答案揭示记录属于 IA P1 中的其他工作，本次未扩展。

- `activeNav` 管理浏览目的地，`isWorkspaceActive` 单独管理阅读/听力沉浸态。
- Tab 切换不累积返回栈；显式开始/继续保存 `workspaceReturn`，退出恢复真实来源。题库来源保留筛选与滚动位置。
- 阅读恢复点按 `paperId:sectionMode` 保存篇章、题号、句子、段落与真实作答统计；A/B/C 切换保存各自位置。
- 听力恢复点保存试卷、毫秒时间、Section/Unit、题号、句子及倍速。原生音频 metadata 就绪后应用合法时间；恢复保持暂停。
- 音频位置每秒最多触发一次定时保存；聚焦句子或题号变化、暂停、退出、pagehide 与后台切换补存。
- 冷启动停留首页，旧答案与旧会话迁移为可恢复任务；无历史记录显示开始，不显示虚假续做。

验证结果：

1. `npm run build` 通过 TypeScript 与 Vite 构建，见 `p1-build.log`。
2. `dist/index.html` 已复制到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html`；SHA-256 一致。现有站点 `http://127.0.0.1:8080/files/cet6-app.html` 返回 200，响应正文与构建完全一致，见 `p1-deployment.json`。
3. `npm run verify:p1`：390×844、1280×850 两种视口共 10 组动线/恢复检查通过，零 console error / pageerror；见 `p1-acceptance.json`、`p1-browser.log` 和 `p1-*-home-*.png`。
4. `scripts/verify_persistence.cjs`：4 项既有答案持久化与首页续做检查通过，见 `p1-persistence-regression.log`。
5. `scripts/verify_listening_scrub.cjs`：9 项原生音频拖动、触摸与切卷检查通过，见 `p1-listening-scrub-regression.log`。测试入口已更新为先进入听力大厅，再明确开始。

复现：

```bash
npm run build
cp dist/index.html /home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-app.html
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p1
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_persistence.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_listening_scrub.cjs
```

浏览器检查使用独立临时浏览器存储。P1 音频恢复检查使用可 seek 的 1800 秒 WAV fixture 和真实 HTMLMediaElement，AI 翻译使用确定性响应；验证不访问用户学习记录或依赖外部 AI。真实部署 HTTP 内容一致性另行检查。未重启 hermes-gateway。
