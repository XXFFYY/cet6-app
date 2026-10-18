# 任务书：CET-6 阅读分句算法健壮化（缩写防误断）与 2026-06 Set 1 译文重新对齐

## 1. 任务背景与核心目标

在之前的离线翻译注水任务中，发现 `src/stores/paperStore.ts` 现有的分句正则：
```typescript
normalizedPara.split(/(?<=[.?!][”\"]?)\s+/).filter(Boolean)
```
存在严重缺陷：当遇到 `U.S.`、`U.K.`、`e.g.`、`i.e.`、`etc.`、`Dr.`、`Mr.` 等常见英语缩写时，句中的点号加空格会被粗暴切断，导致完整的句子被切成碎片（例如 `cet6_2026-06_01` Passage 2 产生了 12 个碎片句）。

如果带着这个有缺陷的分句正则去跑全库 12,875 句的注水，一旦未来修正正则，所有句子 ID 和译文映射将全量偏移报废。

**本次任务目标**：
1. **重构分句算法**：在 `src/stores/paperStore.ts` 中实现高健壮性的英文分句函数，能正确避开常见英语缩写（`U.S.`、`U.K.`、`e.g.`、`i.e.`、`etc.`、`al.`、`Dr.`、`Prof.`、`Mr.`、`Mrs.`、`Ms.`、`vs.` 等）及数字小数点，只有真正的句末标点才断句。
2. **重新对齐 2026-06 Set 1 译文**：使用健壮分句后，Passage 2 将恢复为正常的整句（消除 12 个碎片句）。重新生成或整理对应的中文译文，并更新回填至 `src/assets/all_papers_bundle.json`。
3. **更新校验脚本**：更新 `scripts/verify_offline_translation_sample.cjs`，断言句子数正确且无任何单字/缩写碎片，抽查专有名词与数字，运行 `npm run build` 确保 0 错误。

---

## 2. 涉及文件

* `src/stores/paperStore.ts`：实现或抽取健壮的英语分句逻辑。
* `src/assets/all_papers_bundle.json`：更新 `cet6_2026-06_01` 的 `sentences_zh`。
* `scripts/verify_offline_translation_sample.cjs`：更新断言逻辑。
* `scripts/fill_sample_translation_2026_06.py`：同步更新分句逻辑与数据生成逻辑。

---

## 3. 具体实现要求

### 3.1 健壮英文分句逻辑
在 `paperStore.ts`（或抽入专门的 utility/helper）中实现分句函数：
- 能够识别句末标点 `.`、`?`、`!` 及后引号 `”`、`"`。
- **排除规则（不应切断）**：
  - 缩写词，如 `U.S.`、`U.K.`、`e.g.`、`i.e.`、`etc.`、`et al.`、`Dr.`、`Mr.`、`Mrs.`、`Ms.`、`Prof.`、`vs.` 等。
  - 数字中的点，如 `3.14`、`$969.5 billion` 等。
  - 单字母缩写后面跟着大写字母的情况。
- 确保分句后句子首尾空白被正确 trim，且不产生空句子。

### 3.2 重新对齐并注水 `cet6_2026-06_01`
- 运行新的分句逻辑，得到 Passage 1 和 Passage 2 的真实句子列表。
- 检查 Passage 2：原有的 12 个 U.S./U.K. 碎片应该被合并回完整主句。
- 保证每个完整主句对应一段地道、通顺的中文静态译文，写入 `bundle['cet6_2026-06_01'].sentences_zh`。

### 3.3 验证标准
1. 运行 `node scripts/verify_offline_translation_sample.cjs`：
   - 检查两篇阅读的所有句子，确保没有出现如 `"U."`、`"S."` 等小于 5 个字符且非完整句的异常碎片。
   - 所有句子 100% 具备非空静态译文 `translation_zh`。
   - 译文句数与英文原句严格 1:1 对齐。
2. 运行 `npm run build`（包含 `vue-tsc -b`），确保通过无报错。
