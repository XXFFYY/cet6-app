# 阶段门禁、穿插复测、静默预加载与跨天归档

任务：`cet6-vocab-interleaved-and-audio-preload-20261013`。

## 会话流转

- `studyStage` 固定当前阶段，`wordKinds` 固定每个词在会话创建时的类别。复习队列排在新词队列之前；未通过复习词只在复习池内穿插，复习全部 `good` 后才进入新词。迁移旧记录时恢复遗失的未完成 ID、修复“新词→复测尾巴”的次序；被挪开的当前卡恢复遮挡，持久化评分保留。
- `checkpointAdvanceCount` 统计推进事件，而非已掌握词数或剩余首次学习词数。每十次推进、整批首次扫完或最终清空队列显示小结；重复队列不会每推进一词就弹小结。
- 小结只有“进入下一组”。展开释义、播放录音均不评级。待巩固提示由 `completedIds` 判断，重测已通过的词不会因为旧 `firstRounds` 仍为 again 而继续显示待巩固。
- 非 good 卡以 5–8 个其他卡为间隔插入当前阶段；点击小结继续后再次打散本小结未通过词。阶段剩余不足时使用可用的同阶段卡间隔，单词预览可以直接重试；不借新词垫位，不生成伪造的学习次数。
- 确认全部 ID 都通过且队列清空才结束。已存储评分的首轮基线与长期五轮复习规则保留，穿插成功只闭环当前会话，不凭短时记忆恢复熟练度。

## 预加载

- 进入词汇页、创建批次、打开弹窗、推进卡片或进入下一组时，异步刷新接下来十词的窗口。优先全部单词发音，然后缓存标准例句与第一个有录音的真题例句，支持当前口音偏好。
- `preloadBatchAudios` 在重叠窗口之间共用全局并发上限 3；过时窗口取消尚未开始的任务，共用的在途请求保持去重。预加载只获取和解码，不恢复 AudioContext、不改变 AudioSession 类型、不触碰 MediaSession、不播放音源。
- 每个 URL 最多三次尝试：每次 5 秒超时（包括获取与解码），失败后间隔 300/600 毫秒退避。失败不入缓存；LRU 仍为 48 个/16 MiB PCM，单响应上限 8 MiB。在途请求总上限 8，包含即时播放请求。
- 缓存命中复用解码缓冲，不卡 UI；首访、缓存淘汰与网络异常仍可能需要拉取。HTMLAudio/TTS 降级、旧播放取消和听力媒体焦点隔离继续保留。

## 跨自然日

- 会话存储 `date`；旧记录优先从 `shanbay_<创建时间戳>_...` 推导，没有时间戳的旧记录使用当时持久化的 daily 日期。
- 读取、hydrate/start、弹窗挂载、前台恢复和 30 秒日期检查负责刷新。评级、推进、提示、小结继续和关闭也设跨天门禁；存储事务在读取完相关记录后再次校验日期，避免午夜等待事务时向新一天计入旧评分。
- 同一事务将旧 session 与 suspended-session 存入 `shanbay:<bookId>:archive:<sessionId>`，昨日 daily 存入 `daily-archive:<date>`，移除活动会话并建立今日空 checklist。失败时全部回滚。
- 评分早已入库；归档不会重评。最后一张已评 good、尚未推进的卡只补入其原评分日期的归档 checklist。归档键防止冷启动重复结算。随后由 `shanbayDailyPlan` 按当前到期时间与本机进度重新排程。自动今日任务不使用尚未到期或今日已经完成的复习词补齐组大小；已完成今日任务后的明确加练仍支持提前巩固。

## 验证

```bash
export PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright
export NODE_PATH=/tmp/hermes-center-browser/node_modules
node tests/unit/test_shanbay_interleaved.cjs
node tests/unit/test_shanbay_rollover.cjs
node tests/unit/test_webaudio.cjs
node tests/e2e/test_shanbay_interleaved.cjs
node tests/e2e/test_transition_cooldown.cjs
node tests/e2e/test_audio_session.cjs
BROWSER=webkit node tests/e2e/test_audio_session.cjs
npm run build
python3 scripts/publish_ground_truth.py
TEST_URL=http://82.157.95.75:8080/files/cet6-app.html node tests/e2e/test_shanbay_interleaved.cjs
```

浏览器排程测试使用隔离的 IndexedDB 与受控录音响应，覆盖 390/1280/320 像素、49/53 门禁、只读小结、冷恢复、跨天重排和热缓存发声时延。真实代理 MP3 另由 `test_webaudio_live.cjs` 验证。Linux WebKit 不代表 iPhone 硬件，静音开关与灵动岛边界仍按音频任务文档标注。
