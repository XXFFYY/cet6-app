# 任务书：CET-6 仔细阅读静态翻译通道打通与 2026-06 Set 1 样本注水

## 1. 任务背景与核心目标

根据《CET-6 App Open-Core 双轨架构与全功能演进实施方案》（`docs/CET6_OPENCORE_IMPLEMENTATION_PLAN.md`），真题翻译采用**「Level 0 静态内容包预置」**策略。做题时原文与句子译文全部纯离线、0ms 瞬间直出，零 API 消耗。

当前前端 `ReadingPane.vue` 原生支持句子级 `translation_zh` 字段，但在 `src/stores/paperStore.ts` 的 `loadPaperById` 中，构建句子数据时将 `translation_zh` 硬编码置空（`translation_zh: ''`），且 `src/assets/all_papers_bundle.json` 中尚未回填译文，导致做题时反复请求动态模型。

**本次任务目标**：
1. 改造 `src/stores/paperStore.ts` 中的 `loadPaperById`，建立静态译文直出通道，优先读取 bundle 中的静态中文译文。
2. 编写离线批量注水脚本，对 `cet6_2026-06_01`（2026年6月第1套）两篇仔细阅读（Passage 1 & Passage 2，共约 40 句）生成高质量准确译文，并注入 `src/assets/all_papers_bundle.json`。
3. 编写自动化校验脚本，确保构建与加载验证 100% 通过。

---

## 2. 涉及文件与工作区

* 工作目录：`/home/ubuntu/cet6-app`
* 关键文件：
  - `src/stores/paperStore.ts`：改造 `loadPaperById`，支持读取静态译文。
  - `src/assets/all_papers_bundle.json`：回填 `cet6_2026-06_01` 的译文字段。
  - `scripts/fill_sample_translation_2026_06.py`（新建）：离线批量翻译注水脚本。
  - `scripts/verify_offline_translation_sample.cjs`（新建）：验证脚本，断言加载后的句子译文完整有效。
  - 参考资料：
    - 真题与解析文本：`/home/ubuntu/cet6-data/ground_truth/files/六级真题/2026.06/答案解析/cet6_2026_06_1_ans.txt`
    - 原生样例参考：`public/data/2023-12-set1-careful-reading.json`

---

## 3. 具体实现要求

### 3.1 改造 `src/stores/paperStore.ts`
- 在 `loadPaperById` 中，映射 `sentences` 时：
  - 检查 `p` 中是否有对应的句子译文（例如：`p.sentences_zh`、`p.paragraphs_zh` 或与原句按索引/ID 对应的结构，请设计既简洁又优雅的 schema，保持向后兼容）。
  - 若存在静态译文，则直接赋值给 `translation_zh`，否则留空兼容旧数据。
  - 同样支持段落级别的 `paragraph.translation_zh`（若有）。

### 3.2 离线注水脚本与数据填充
- 针对 `cet6_2026-06_01` 的两篇阅读（Passage 1：5 个段落；Passage 2：9 个段落）：
  - 提取所有英文句子（与 `paperStore.ts` 的分句逻辑严格一致：`normalizedPara.split(/(?<=[.?!][”\"]?)\s+/).filter(Boolean)`）。
  - 可以调用本地 8080 代理或本机可用 API，或者基于参考解析/LLM，生成信达雅的学术六级中文对齐译文。
  - 将生成的中文译文结构回填至 `src/assets/all_papers_bundle.json` 中的 `bundle['cet6_2026-06_01']`。

### 3.3 自动化验证与交付标准
1. 编写独立验证脚本 `scripts/verify_offline_translation_sample.cjs`：
   - 读取并模拟 `paperStore.loadPaperById('cet6_2026-06_01')` 的处理流程。
   - 断言：两篇 Passage 的所有句子均具有非空的 `translation_zh`。
   - 断言：每一句译文与英文原句语义高度对应，无截断、无格式乱码。
2. 运行项目构建验证：`npm run build`，确保无 TypeScript 或打包错误。
3. 确保不破坏既有做题、判分、收藏与词典查询功能。

---

## 4. 交付物与汇报
- 提交所有新增与修改的代码文件。
- 输出测试与构建通过日志。
