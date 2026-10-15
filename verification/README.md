划词多释义与当前句义高亮（2026-10-08）：

- `dictionary.ts` 返回结构化 `definitions`、当前索引和语境/默认义来源；本地词库按词性和分号解析全部义项。有原句时固定通过 `gemini-3.8-flash-high` 输出常见义项与当前索引，并保留全部本地义项。无语境的本地查询不请求网络；AI 判断失败保留本地义项，清晰标注“默认义”。
- 浮层与详情弹窗共用 `DefinitionList.vue`，当前义置顶、加粗并用浅黄色背景标记。浮层内部可滚动，小屏高度受限；扩选/缩选、收藏、详情与编辑功能保留。快捷收藏保存当前高亮义项，详情编辑框默认填入当前义项，手动编辑后保存编辑值。
- 查询结果按目标词、完整上下文及本地义项缓存并共用进行中的请求；详情复用浮层的结果。浮层与弹窗均阻止迟到回复覆盖新词或已关闭的查询。
- `node scripts/test_definitions.cjs`：6,662 条本地词典记录及结构化解析、索引校验、去重合并检查通过。
- `context-definitions-interactions.json`：8 项真实 Vue 浏览器回归通过（响应模拟），覆盖语境切换、扩缩选、编辑收藏、本地默认义、异常格式、失败重试、25 义项小屏滚动和异步竞态。原词池的 8 项回归也通过。
- `context-definitions-cpa-probe.json`：3 次真实 CPA 请求均返回 200，耗时约 5.4–5.9 秒，`bank` 分别匹配河岸和银行，杂志中的 `issue` 匹配期/号。请求/响应模型元数据分别记录；请求固定使用 high 标识及原有禁用思考参数。
- `npm run build` 通过，随后按要求执行 `python3 scripts/publish_ground_truth.py`；`github-ground-truth-deployment.json` 记录三处发布文件与备份。`context-definitions-published.json` 验证三处 URL 返回 200、字节与构建一致，并通过实际发布页真实划词 CPA 请求、5 个义项展示、当前“权利/权益”高亮、快捷收藏和详情编辑保存；详情不重复调用 CPA。
- 浏览器复现：设置 `PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright` 后运行 `scripts/verify_context_definitions.cjs`、`scripts/verify_published_context_definitions.cjs`；真实 API 探针为 `node scripts/probe_context_definitions.cjs`。

听力原文与逐句点播试点（2026-10-09）

- 试点 `cet6_2026-06_02`，原始音频时长 1,568,809.75ms；本地 faster-whisper 1.2.1 / base / CPU int8 / beam 5，使用词级时间戳。先按现有 7 个单元区间截取，再根据音频 RMS 把 2.5 秒以上的静音答题间隔分开识别，避免 ASR 把末句时间拉到后续提问。文本仍为机器识别结果，未标成官方逐字原文或人工校对稿。
- 共 216 条：Conversation 1/2 为 33/50，Passage 1/2 为 25/29，Recording 1/2/3 为 26/27/26。所有句子有全卷唯一序号、英文文本与严格有序的毫秒起止时间，处于对应单元和音频时长内；25 个提问标记齐全，原题/选项/答案/单元元数据保持不变。
- `scripts/transcribe_listening.py` 支持分单元缓存与断点继续，`--write` 更新公开 JSON 并仅同步该卷的内嵌 bundle。原始公开 JSON、此前 bundle 与首次 ASR 结果保存在 `verification/transcript-cache/`。其它 40 份内嵌听力数据与此前发布数据一致；无需全量重建或依赖运行时 JSON 请求。
- `ListeningUnit.transcript` 为可选字段。原文默认折叠；当前句按 `[start_ms, end_ms)` 高亮，暂停间隔没有错误高亮。点击句子复用 seek 路径并自动开始播放；内容列表独立平滑跟随，用户滚轮、触控、键盘或滚动条操作暂停跟随，点击“继续跟随”恢复。无原文的其它卷兼容现有答题工作台。顶部卷期显示当前听力卷。
- 构建零错误；`listening-transcript-browser.json` 保存 9 项真实原始 MP3 / 原生 HTMLAudioElement 验收，覆盖自然播放跨句高亮、点播、边界/空隙、自动滚动、手动滚动隔离、键盘/真实触控、折叠不断音与全部 7 个单元。进度条 9 项回归也通过。
- `listening-transcript-published.json` 确认三份实际发布 HTML SHA-256 与最终 `dist/index.html` 一致、公开 JSON 与源码一致、音频 HTTP Range 返回 206、发布页 9 项验收通过，页面异常为 0。两张截图位于 `/home/ubuntu/.hermes-personal/briefing-site/public/files/listening-transcript-mobile.png` 和同目录 `listening-transcript-desktop.png`。
- 复现：`/home/ubuntu/cet6-data/.venv-listening/bin/python scripts/transcribe_listening.py --write`；`python3 scripts/transcribe_listening.py --validate`；`npm run build`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_listening_transcript.cjs`。设置 `LISTENING_TRANSCRIPT_URL=http://127.0.0.1:8080/files/cet6-app.html` 验收发布页，`TRANSCRIPT_SCREENSHOT_DIR` 指定截图目录。

听力进度条点击与拖动修复（2026-10-09）

- `ListeningWorkspace.vue` 使用 Pointer Events 与指针捕获，拖动时显示独立百分比并跳过 `timeupdate` 同步；松手或触控取消后同步真实音频和 Pinia 时间。忽略副按键与非活动指针，坐标限制在 0–100%；捕获丢失、换卷和组件卸载都会清理拖动状态。
- 进度交互热区为 20px、视觉轨道为 6px，禁用触控滚动和文字选择干扰，拖动期间手柄保持可见且填充不做过渡动画。播放槽增高 14px，并同步增加题目区底部留白，保留原播放控制空间。
- `npm run build` 类型检查与单文件打包通过。`listening-scrub.json` 记录 9 项 Chromium 验证，使用带 HTTP Range 支持的真实 120 秒 PCM 音频及原生 `HTMLAudioElement`，覆盖暂停点击、播放中拖动、实时更新时间隔离、移出容器捕获、两端限制、多指针隔离、捕获丢失、时长兜底、真实触控拖动/取消/点击及换卷清理；页面异常为 0，视口为 1280×850 和 390×844。
- 复现：`npm run build`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_listening_scrub.cjs`。

单词读音（2026-10-09）

- `src/services/speech.ts` 仅接受单个英文词，支持内部连字符及直/弯撇号。使用有道美音 `dictvoice?audio=<word>&type=2`，离线、播放失败或 5 秒未开始播放时尝试设备英语语音，优先本地 en-US voice。设备缺少语音能力或限制自动播放时保持复习流程正常。
- 新播放会暂停并卸载前一次音频、取消系统语音和旧定时器。晚到的错误/Promise 拒绝不会触发旧词发音。卡片首次进入、切词和同词组末重练自动朗读；仅从未揭晓切到揭晓时再朗读一次，翻回或重复点击已揭晓的挖空卡不会重复触发。结束或退出复习会停止发音。
- 划词与全屏查词只在单词时显示喇叭；词本短语同样不提供朗读。闪卡正背面支持按钮手动播放，鼠标和键盘操作均不翻卡；挖空未揭晓时不显示目标词与喇叭。发音内容仅为目标词，从不包含例句或释义。
- `npm run test:review`：5 组算法与 9 组语音服务自测通过（语音边界、加载失败、离线、播放拒绝、快速切词、旧响应隔离、超时及停止）。`npm run build` 零错误；原 `npm run verify:review` 13 项全部通过。
- `verify_word_speech.cjs`：发布页 7 项界面验收通过，覆盖真题划词/扩选、详情查词、词本、卡片自动/手动播放次数、单词重练、挖空隐藏、短语拒绝、关闭停音和离线兜底，页面异常为 0。Audio/SpeechSynthesis 在浏览器测试中模拟以验证调用次数；`word-speech-audio-probe.json` 另记录真实有道接口返回 HTTP 200、audio/mpeg、7533 字节，未声称在物理设备上听音。
- 五张实际渲染截图位于 `/home/ubuntu/.hermes-personal/briefing-site/public/files/`：`speech-popover-mobile.png`、`speech-lookup-mobile.png`、`speech-notebook-mobile.png`、`speech-review-front-mobile.png`、`speech-review-back-mobile.png`。
- `word-speech-published.json` 记录三个发布文件与构建产物 SHA-256 一致、三个 HTML 和五张截图实际 HTTP 200 及发布前备份目录。
- 复现：`npm run test:review`；`npm run build`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:review`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_word_speech.cjs`。指定 `SPEECH_TEST_URL=http://127.0.0.1:8080/files/cet6-app.html` 和 `SPEECH_SCREENSHOT_DIR` 可在发布页验收并保存截图；测试使用独立临时浏览器词本。

复习弹窗固定评级栏：方案 A（2026-10-09）

- `VocabularyReviewModal.vue` 使用固定高度的 Flex 纵向弹窗，`.review-scroll-body` 独立滚动，`.review-controls` 保持贴底。揭晓答案后移除 `.reveal-button`，未揭晓时保留原选择器与点击操作。手机操作栏底部保留至少 14px 或设备安全区空间，完成卡片也可独立滚动。
- 构建和 5 组算法自测通过；`verify_vocabulary_review.cjs` 共 13 项通过，包含原 11 项及手机/桌面两项长释义验收。使用 55 次重复释义确保内容超出视口，检查揭晓前后、滚动末尾时全部评级按钮的完整边界、66px 触摸高度及中心命中，并用坐标直接点击评级，验证不依赖 Playwright 自动滚动；闪卡与挖空均通过。
- 手机 390×844：评级按钮纵向边界为 735–801px；桌面 1280×850：703–769px。展开长释义及滚动前后操作栏位置完全相同。截图来自发布页，保存到 `/home/ubuntu/.hermes-personal/briefing-site/public/files/review-dock-mobile.png` 和同目录的 `review-dock-desktop.png`。
- `review-dock-publish.json`：三个发布文件及三个实际 HTTP 200 响应的 SHA-256 与 `dist/index.html` 相同，发布前备份路径已记录。`review-dock-published.json` 保存发布页的 13 项浏览器结果与详细边界，截图 URL 返回 200 且与本地 PNG 字节一致。
- 复现：`npm run build`；`node scripts/test_ebbinghaus.cjs`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_vocabulary_review.cjs`。指定 `REVIEW_TEST_URL=http://127.0.0.1:8080/files/cet6-app.html` 可验证发布页；`REVIEW_DOCK_SCREENSHOT_DIR` 控制两张验收图的保存目录。

语境生词本：艾宾浩斯复习（2026-10-09）

- `src/services/ebbinghaus.ts` 按 0 / 1 / 2 / 4 / 7 / 15 / 30 天调度。掌握推进一个阶段，模糊保留阶段并使用一半间隔（新词为 12 小时），忘记回到 Stage 1 并增加遗忘次数。Stage 6 计入已掌握，不进入到期队列，仍可自由复习。
- 旧词本无需升级 IndexedDB schema，读取时补齐可选调度字段；新收藏即时到期。重复收藏同词保留添加日期和全部复习进度。自评在单个读写事务中更新计数与时间，保存失败时保持当前卡片并允许重试。
- 闪卡及挖空模式保留收藏的原句，使用文本节点匹配目标词与原形，支持重复词、短语及大小写。缺少原句或词性时显示明确占位。Space / Enter 揭晓，1 / 2 / 3 自评，Escape 返回；弹窗隔离背景焦点，关闭后还原入口焦点。
- 每组默认 15 词，可选择 5 / 10 / 15 / 20 / 30 词并记住偏好。忘记和模糊的词均放回组末，直到每个词选择掌握；每次自评即时保存，重复练习按同一调度规则计算。组末展示掌握词数、回忆次数、攻克难词及本组最早的下次复习时间。
- `npm run test:review`：5 组算法与文本匹配自测通过，覆盖六阶段推进、回退、半间隔、缺失字段、到期边界与词形/短语匹配。
- `vocabulary-review.json`：11 项真实 Chromium 验证通过，覆盖断网下 IndexedDB 读写、并发自评、旧词本兼容、重新收藏、存储失败重试、15 词循环、刷新持久化、提前复习、阶段掌握、缺少语境、320px 窄屏、键盘焦点及删除。复习页面异常与 AI 请求均为 0；测试记录了已有阅读模块在冷启动恢复时发出的后台翻译请求，并与复习请求分别统计。
- 截图：`vocabulary-review-home-mobile.png`、`vocabulary-review-cloze-mobile.png`、`vocabulary-review-flashcard-desktop.png`、`vocabulary-review-complete-mobile.png`。
- 复现：`npm run build`；`npm run test:review`；`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:review`。浏览器测试使用独立临时浏览器环境中的词本样例，不读写用户词本。

CET-6 单句翻译修复验证（2026-10-07）

Section A 备选词池释义（2026-10-07）：

- 词池的“中/英 词义”按钮一键展开或收起 A~O 全部 15 个词的中文释义和词性；查询中显示加载状态。本地词典命中立即显示，未完成的词有占位提示和统一重试入口，词卡仍可点击填空。
- `wordBankTranslations.ts` 优先使用 `dictionary.ts` 的同步本地查询，然后读取现有 IndexedDB `translations` 存储中的 `word-bank-meaning-v1:<word>` 缓存，只批量查询剩余缺词。缓存跨卷复用，按原文校验，并验证中文与词性后保存；并发查询按单词共用进行中的请求。副词不直接复用其形容词词根的词性。
- CPA 请求经 `requestCPA` / `createCPAPayload`，固定 `gemini-3.8-flash-high` 和禁用思考参数，保留每端点 20 秒超时。未增加其它模型或逐词网络查询。
- `word-bank-interactions.json`：8 项真实浏览器行为检查通过，覆盖 15 词显示、纯本地词池零网络、展开收起、IndexedDB 刷新缓存、释义点击填词、切卷迟到响应、部分失败重试及并发去重；响应在这些检查中模拟。原 A/B 精读交互的 7 项回归检查也通过。
- `word-bank-cpa-probe.json`：使用前端实际生成的请求，2026 年 6 月第三套 8 个词本地命中，7 个缺词一次查询返回 HTTP 200，耗时约 7.1 秒；完整记录 15 个词义和请求/响应模型元数据。
- `word-bank-publish.json`：三处发布文件 SHA-256 与 `dist/index.html` 一致，三处 URL 均返回 200，发布前备份路径已记录。`word-bank-published.json` 验证发布页的实际 CPA 词义响应、15 词展示、点击释义填空及刷新后不再请求；其它 AI 请求在该检查中模拟。
- 复现：`npm run build`；`node scripts/probe_word_bank_meanings.cjs`；设置 `PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright` 后运行 `scripts/verify_word_bank_translations.cjs` 和 `scripts/verify_published_word_bank.cjs`。

Section C 原题自然段修复（2026-10-07）：

- 原解析器先过滤空行，再按双换行分段，导致原备份和打包数据的 118 篇文章均只剩一个段落；加载器优先采用该数组，并把全部换行合成空格。现有公开 JSON 的其他分段也与原 PDF 不一致。
- 根据 `/home/ubuntu/cet6-data/papers/<paper_id>/exam.pdf` 的首行缩进恢复 59 套、118 篇、883 个自然段，保留跨页续段。同步修正打包数据和各套公开 JSON；补齐两篇被旧解析器截短的正文，去除题目和页脚混入的内容。全部 567 个原题对象保持不变。
- 2023 年 12 月第一套的专用入口曾使用更长的原文文章，改为考试 PDF 的实际正文和 13/8 个自然段。保留题目证据句 ID、20 条适用的原译文，并更新同义改写的原文引用和字符位置；变动的句子由现有翻译服务重新翻译。
- 加载时先拆分显式空行，再清理段内软换行；渲染段间留白 20px，并保留句间空格、单句点选和精读抽屉。
- `section-c-paragraph-sources.json` 记录每篇 PDF 的 SHA-256、段首页码和坐标。`section-c-browser.json` 和 `section-c-published-browser.json` 记录全部 118 篇的浏览器验收；交互测试使用模拟翻译响应，验证请求模型仍为 `gemini-3.8-flash-high`。
- 复现：`python3 scripts/restore_section_c_paragraphs.py` 只校验；加 `--write` 可恢复数据。运行 `node scripts/test_reading_paragraphs.cjs`、`npm run build`，再用下文的 Playwright 路径运行 `scripts/verify_section_c.cjs`。设置 `SECTION_C_URL` 可验收发布页面。

以下为此前单句翻译修复的验证记录：

所有前端 AI 请求通过 `src/services/cpa.ts`，固定发送 `gemini-3.8-flash-high` 与配置中的合法 key。每个端点独立设置 20 秒超时，覆盖响应正文读取；端点失败会记录状态与错误详情，后备端点使用新的取消信号及相同模型。

单句翻译共用进行中的请求，按句子 ID 和原文校验缓存。抽屉成功后立即显示译文并清除错误；切换句子或同一 ID 的原文变化时，旧请求不能覆盖新的显示状态。

验证结果：

- `npm run build` 通过。
- `translation-behavior.json`：9 项行为检查通过，包括抽屉打开、关闭重开、切句、失败重试、缓存、所有 AI 服务及 20 秒超时后备。
- `cpa-probe.json`：使用前端实际导出的 headers/payload，对 8080 同源代理和 8317 直连接口各请求 5 次，10/10 返回 200，中文译文通过关键含义检查。耗时约 3.1–15.7 秒。
- `publish.json`：三个发布文件与最终 `dist/index.html` 的 SHA-256 一致，发布前备份位于记录中的 `/tmp` 压缩包。
- `published-drawer.json`：三个发布 URL 均返回 200 且字节与构建产物一致；移动端真实页面完成单句翻译和切句展示，页面异常及网络失败均为 0。

模型元数据说明：CPA 的 `/v1/models` 在 Gemini 3.8 系列中只公布 `gemini-3.8-flash-high`。本次请求均发送该标识，CPA 响应的 `model` 字段为 `gemini-3.8-flash-n`；另一次移除 `thinking`、`thinking_budget`、`reasoning_effort` 的请求仍返回相同元数据（200，约 5.06 秒）。请求标识与响应标识分别保留在探针报告中；该响应字段的上游含义未在此次前端修复中确定。

复现命令：

```bash
npm run build
python3 scripts/probe_cpa_translation.py --rounds 5
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_translation.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node scripts/verify_published_translation.cjs
```
## 2026-06-02 listening transcript CPA refinement

The 216-sentence pilot transcript was refined one unit at a time with the
local CPA `gemini-3.8-flash-high` endpoint. `scripts/refine_listening_transcript.py`
locks every `sentence_id`, `start_ms`, `end_ms`, unit count and question object;
only sentence `text` is accepted from the model. It retries malformed batches,
removes cross-sentence quote artifacts, and checks the requested proper names,
academic terms and duplicated-word fixes before writing.

- `python3 scripts/refine_listening_transcript.py --validate`: 216/216 sentences, all seven unit counts and timestamps locked; all known-fix checks passed.
- `npm run build`: passed (`dist/index.html`, 3,057,722 bytes).
- `verification/listening-transcript-refinement.json`: CPA batches, hashes and correction checks.
- `verification/listening-transcript-refinement-published.json`: three published-file hashes, public JSON equality and audio Range validation.
- `verification/listening-transcript-refinement-browser.log`: actual published-page Chromium regression, 9/9 checks, no page errors.
- Published files: `cet6-app.html`, `cet6-master-workspace.html`, `cet6-master-demo.html`; backup: `/home/ubuntu/cet6-data/ground_truth/backups/20261009-124933-web`.

## 2026-10-10 P1 阅读/听力任务大厅与恢复

- 入口大厅和沉浸工作台分离；5 个 Tab 在浏览时常驻，明确开始/继续后隐藏。返回真实来源并恢复题库筛选位置。
- 阅读按试卷与 A/B/C 保存独立题号/篇章；听力保存毫秒时间、单元、句子与倍速，冷启动恢复保持暂停。
- `npm run build`、`npm run verify:p1`、既有答案持久化和音频拖动回归通过；验收详情见 [p1-acceptance.md](p1-acceptance.md)。
- 新动线复现：`PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright npm run verify:p1`。旧 immersion 验收脚本记录的是 P1 前“点击 Tab 直接进入工作台”的行为，新大厅动线以 P1 验收为准。
- 部署文件已同步；现有 HTTP 服务返回 200，正文 SHA-256 与构建相同。无需重启 hermes-gateway。
