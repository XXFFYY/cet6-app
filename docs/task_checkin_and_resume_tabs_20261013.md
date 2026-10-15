# 今日累计时长、打卡确认与首页模块断点

任务：`cet6-checkin-and-resume-tabs-20261013`。

词汇学习和生词复习共用按自然日的累计秒数；阅读、听力共用另一份专注秒数。只统计弹窗/工作台打开且页面可见的时间，打卡弹窗期间暂停计时；每5秒及隐藏、退出时以增量事务保存。跨午夜拆分当次计时并读新一天的基准。延迟过久的回调只计最近2.5秒，避免休眠/系统时间跃迁带来虚增。

IndexedDB settings：

- `shanbay:daily-duration:YYYY-MM-DD`
- `study-duration:practice:YYYY-MM-DD`
- `shanbay:<bookId>:day-targets:YYYY-MM-DD`：固定完整今日词池，而非单个预览或10词小任务。
- `dashboard:vocabulary-qualified:YYYY-MM-DD`：全词池完成事务内写入资格。
- `dashboard:notebook-good:YYYY-MM-DD`：当天生词复习真正通过的词。
- `dashboard:checkedInDates`：仅明确点击“完成今日打卡”时写入，资格与学习历史不会自动迁移为打卡。
- `dashboard:notebook-resume`：生词复习剩余队列、已通过词和展示状态。

达到词汇完整计划或阅读/听力1200秒后展示原生dialog确认。关闭后本次访问不重复弹出，首页提供“今日已达标 · 立即打卡”。再次访问时尚未确认的达标日期可重新提醒。累计天数去重，连续天数按本地自然日计算，未打今天时可从昨天延续；首页圆环与本周对勾只依赖真实打卡日期。

首页单词/阅读/听力各保留最新有效断点，无断点时各提供可执行推荐。默认选最近练习的模块；重新打开旧词汇会话也刷新最近访问时间。阅读恢复篇目/题号，听力恢复单元/题号/时间且不自动播放，词汇恢复原队列，生词复习支持关闭后冷恢复。今日小任务完成不会隐藏其他模块的未完成断点。跨天核心/生词旧断点不作为今日恢复入口。

释义页改判与撤销跳过停止播放器。单词结束的例句连播校验会话和单词身份，使用最新评分上下文，不因评分版本变化而取消。换词、手动重播、退出仍遵守原音频取消规则。

验证：`tests/unit/test_checkin_and_resume.cjs` 为时钟/累计、日期统计和模块规划测试；`test_checkin_storage.cjs` 使用原生IndexedDB验证事务、阈值、显式确认和资格回滚。`verification/verify_checkin_and_resume.cjs` 使用 Chromium 390px 和 WebKit 320px 检查真实UI恢复、计时、门禁、键盘焦点和音频链；20分钟边界由1198秒持久化基准加实际前台时间验证。可用 `APP_URL` 对公网产物重复运行；音频采用受控播放事件，另外保留原生HTMLAudio发音回归。

数据为本机记录。正常退出和隐藏会回写；浏览器突然被结束可能丢失尚未回写的几秒。桌面WebKit验证不等同于iPhone硬件验收。
