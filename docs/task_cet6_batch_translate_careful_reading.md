# 任务书：CET-6 仔细阅读 63 套全量静态中文译文离线批量注水流水线

## 1. 任务目标与背景

在前期任务中，我们已经成功打通了仔细阅读（Section C）的静态译文直出通道，并完成了分句算法健壮化（缩写保护）及 `cet6_2026-06_01` 样卷注水。

**本次任务目标**：
为 `src/assets/all_papers_bundle.json` 中的全部 **63 套真题**（每套 2 篇 Passage，共 126 篇，约 2,700 句英文）全量生成高质量准确的句对句中文静态译文，完成离线注水，使仔细阅读在离线状态下 100% 达成 0ms 瞬间直出、零 API 请求消耗。

---

## 2. 核心架构与约束规范

1. **分句逻辑严格一致（铁律）**：
   - 必须使用与 `src/services/sentences.ts` 完全一致的 `splitIntoSentences`（缩写保护），分句结果与英文段落必须严格按索引 1:1 对齐。
   - `passage.sentences_zh[para_idx][sent_idx]` 必须严格对应 `splitIntoSentences(para)[sent_idx]`。
2. **Schema 结构**：
   - `passage.sentences_zh`: `List[List[str]]`，段落级列表，内嵌句子级中文译文列表。
   - `passage.paragraphs_zh`: `List[str]`（可选），整段中文译文列表。
3. **高韧性批量翻译流水线**：
   - 编写 `scripts/batch_translate_careful_reading.py`：
     - 支持**本地文件缓存**（如 `scripts/cache/careful_reading_translations_cache.json`），已翻译的段落/试卷直接跳过，支持随时中断和断点续跑。
     - 翻译数据源：可优先参考 `/home/ubuntu/cet6-data/ground_truth/` 中的现成参考译文；缺失部分调用本地代理接口（CPA 8080 反代 `http://127.0.0.1:8080/api/antigravity/v1` 或 `http://127.0.0.1:8317/v1`，模型使用 `gemini-3.8-flash-high` 或相关模型；或直接通过标准 HTTP 客户端调用）。
     - 支持并发或批量请求（每批一个段落或一篇短文，要求模型输出与原句严格对齐的 JSON 数组）。
     - 遇到限流或超时具备自动退避重试（Exponential Backoff）。
4. **全量断言与验证**：
   - 编写或扩充 `scripts/verify_all_offline_translations.cjs`：
     - 遍历 63 套试卷中所有的 Passage。
     - 断言：所有句子的 `translation_zh` 必须为非空字符串。
     - 断言：译文句子数与英文原句数 100% 匹配。
     - 断言：无残缺、无占位符、无空字符串。
   - 运行 `npm run build`（包含 `vue-tsc -b`），确保打包 0 错误。

---

## 3. 涉及文件

- `scripts/batch_translate_careful_reading.py`：批量流水线主脚本。
- `src/assets/all_papers_bundle.json`：目标回填文件（注水后体积会由约 1.5MB 增至约 2.8MB，完全在安全范围内）。
- `scripts/verify_all_offline_translations.cjs`：全量自动化断言脚本。
- `package.json`：可添加 `"verify:all-translations": "node scripts/verify_all_offline_translations.cjs"`。

---

## 4. 交付标准

1. 63 套真题、126 篇仔细阅读的所有句子 100% 填充中文译文。
2. 全量验证脚本通过率 100%（0 缺失、0 错位）。
3. `npm run build` 成功。
