# 任务书：六级 Web App 划词翻译多释义展示与当前句义高亮优化

## 1. 目标
优化 `/home/ubuntu/cet6-app` 的划词翻译（`CustomSelectionPopover.vue` 与 `GlobalLookupModal.vue`），使其展示目标词汇的所有释义，并加粗或高亮标出当前句子语境中的具体释义。

## 2. 涉及文件与模块
1. `src/services/dictionary.ts`
   - 丰富返回类型 `WordLookupResult`，增加结构化义项列表：
     ```ts
     export interface DefinitionItem {
       pos?: string           // 词性，如 n. / vt. / adj.
       meaning: string        // 释义内容
       isCurrent?: boolean    // 是否为本句语境释义
     }
     ```
   - 优化 `lookupWithAI(text, contextSentence)`：
     - 若提供 `contextSentence`，Prompt 引导 Gemini 3.8 Flash 输出清晰结构（JSON 或规范分隔符），返回该词常见义项列表，并指定哪一项匹配当前语境。
     - 若解析成功，返回结构化的 `DefinitionItem[]` 以及当前项索引。
   - 优化本地词库解析 `findLocalWord` / `lookupWordOrPhrase`：
     - 本地词库（`src/assets/cet6_dict_compact.json`）文本格式类似 `"adj. 抽象的； n. 摘要"`，可解析为多条义项；若没有 AI 判定，可将首义作为默认项或结合简单启发规则。
2. `src/services/customSelection.ts`
   - 在 `customSelectionState` 中扩展 `definitions: DefinitionItem[]` 状态，传递给 UI。
3. `src/components/CustomSelectionPopover.vue`
   - 更新释义展示区域：
     - 当存在 `definitions` 时，列表渲染各条释义。
     - `isCurrent` 为 true 的条目：加粗、背景微高亮（如 `#fef3c7` / 强调边框或徽标），突出显示“当前语境义”。
     - 其余释义正常小字或次级样式显示在下方。
     - 保持原有快捷收藏到生词本、展开详情按钮等功能正常。
4. `src/components/GlobalLookupModal.vue`
   - 全屏/弹窗详情卡片中同步支持展示多释义条目与当前义高亮，同时支持编辑与保存至生词本。
5. `src/stores/paperStore.ts`
   - 兼容处理 `globalLookupSense` 及相关状态，确保收藏时正确保存当前高亮释义。

## 3. 构建与发布规范
1. 在 `/home/ubuntu/cet6-app` 下执行测试与构建：
   `npm run build`
   确保 TypeScript 类型检查和 Vite 构建无错误。
2. 发布单文件到 8080 线上静态路径：
   `python3 /home/ubuntu/cet6-app/scripts/publish_ground_truth.py`
3. 检查生成文件及发布结果。
