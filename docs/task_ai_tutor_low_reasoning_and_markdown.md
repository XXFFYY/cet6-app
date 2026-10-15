# 任务书：AI 助教追问答疑开启轻量思考与 Markdown 排版格式化

## 1. 任务背景与核心问题
用户反馈在阅读模块中，AI 专属助教追问答疑存在两个核心问题：
1. **内容排版格式严重错乱**：
   - 模型输出的段落、加粗（`**...**`）、列表符号（`* ...` 或 `1. ...`）、行内代码（` `...` `）均作为纯文本原样暴露；
   - CSS 缺失换行保留（缺 `white-space: pre-wrap`），导致浏览器将模型输出的所有回车换行折叠为一个普通空格，所有段落和要点直接压缩在同一行，杂乱难以阅读。
2. **追问答疑未开启思考能力**：
   - `src/services/cpa.ts` 中写死了 `thinking: { type: 'disabled' }, thinking_budget: 0, reasoning_effort: 'none'`，即使模型名为 `gemini-3.8-flash-high`，中转网关也将其强制转为无思考的极速版；
   - 用户确认需要为【AI 助教个性化追问答疑】启用轻量思考（`reasoning_effort: 'low'`），使词汇辨析、长难句拆解和考点点拨具备严密推导和精准口诀（实测耗时约 5~7 秒）。

---

## 2. 具体需求与技术实现

### A. CPA 接口支持可配置 reasoning_effort (`src/services/cpa.ts`)
1. **接口类型扩展**：
   `CPARequestOptions` 增加可选字段：
   ```ts
   export interface CPARequestOptions {
     messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
     response_format?: { type: 'json_object' }
     reasoning_effort?: 'none' | 'low' | 'medium' | 'high'
     timeoutMs?: number
   }
   ```
2. **Payload 构造逻辑**：
   ```ts
   export function createCPAPayload(options: CPARequestOptions) {
     const effort = options.reasoning_effort || 'none'
     const payload: Record<string, any> = {
       model: CPA_MODEL,
       reasoning_effort: effort,
       messages: options.messages,
       ...(options.response_format ? { response_format: options.response_format } : {})
     }
     if (effort === 'none') {
       payload.thinking = { type: 'disabled' }
       payload.thinking_budget = 0
     }
     return payload
   }
   ```
3. **超时保护**：
   默认 `CPA_TIMEOUT_MS = 25_000`（或根据传入的 `options.timeoutMs` 动态处理，给轻量思考留出充足时间）。

### B. 追问答疑接入轻量思考 (`src/services/aiExplanation.ts`)
1. `askFollowUpQuestion` 在调用 `requestCPA` 时，显式传入：
   ```ts
   return requestCPA({
     messages,
     reasoning_effort: 'low',
     timeoutMs: 30_000
   })
   ```
2. 注意：基础结构化题目解析 `getOrGenerateExplanation` 继续保持 `reasoning_effort: 'none'` 与 `response_format: { type: 'json_object' }`，保证秒级提取和 JSON 格式稳定性。

### C. 助教答疑消息气泡 Markdown 格式化排版 (`src/components/QuestionPanel.vue`)
1. **轻量 Markdown 格式化工具**：
   在 `QuestionPanel.vue` 中（或抽取工具函数）实现轻量、安全的 Markdown 转换函数 `renderMarkdown(text: string): string`：
   - 支持段落与换行保留；
   - 支持加粗 `**text**` -> `<strong>text</strong>`；
   - 支持行内代码/高亮 `` `code` `` -> `<code class="md-code">code</code>`；
   - 支持有序列表 `1. ` 与无序列表 `* ` / `- `；
   - 支持引用块 `> text` -> `<blockquote class="md-quote">...</blockquote>`；
   - 对 HTML 标签做基础转义（防止 XSS）后再转译安全 Markdown 标签。
2. **模板与样式调整**：
   - AI 气泡将纯文本插值改为格式化渲染（例如 `<div class="msg-text md-rendered" v-html="renderMarkdown(msg.content)"></div>`），用户发送的气泡保持纯文本；
   - `.msg-bubble` 与 `.msg-text` 增加样式：
     ```css
     white-space: pre-wrap;
     word-break: break-word;
     line-height: 1.6;
     font-size: 13px;
     ```
   - 为 `.md-code`、`strong`、`ul`、`ol`、`blockquote` 配置舒适的间距、纸质色高亮背景和层级，让口诀、要点和辨析一目了然。

---

## 3. 验收与交付标准
1. **构建与单元测试**：
   - 运行 `npm run build`，确保 0 报错、0 警告输出单文件产物；
   - 运行 `npm run test:review`，保证 14 项测试全绿通过。
2. **端到端测试与格式验证**：
   - 编写/运行 Playwright 验证脚本：
     - 测试向 AI 助教发送追问（如用户给出的 state vs status 例子），验证返回的 HTML 气泡中包含了 `<strong>`、有序/无序列表等结构，没有未解析的裸 `**` 或挤压在一行的空格现象；
     - 验证请求携带了 `reasoning_effort: 'low'`；
     - 截取渲染结果图片。
3. **部署同步**：
   - 运行 `python3 scripts/publish_ground_truth.py` 同步最新成果至 briefing-site。
