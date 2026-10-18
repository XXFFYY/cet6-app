# 任务：CET-6 敏感凭证轮换与前端代理收口 (cet6-cpa-token-hygiene)

## 变更
- `src/services/cpa.ts`：移除硬编码 `CPA_API_KEY`（默认空串）；仅在非空时附加 `Authorization`；端点仅保留 `/api/cpa/v1/chat/completions`。
- `tests/unit/test_ai_followup.cjs`：超时用例由「两端点」改为「单端点」断言。
- `briefing-site/server.py`（仓库外，位于 `~/.hermes-personal/briefing-site`）：`_cpa_send_request` 在前缀为 `/api/cpa`、`/api/antigravity` 且客户端未提供（或为空）`Authorization` 时注入 `Bearer <key>`；key 优先级：环境变量 `CPA_DEFAULT_API_KEY` → `/opt/cliproxyapi/config.yaml` 首个 api-key → `<REDACTED>`。客户端自带 `Authorization` 原样保留（BYOK）；`/api/claude` 不受影响。
- `briefing-site/tests/test_server.py`：新增 3 个用例（注入、BYOK 保留、key 解析顺序），共 33 项。

## 验证
- pytest 33 passed；`npm run build`（vue-tsc 0 报错）；`node scripts/test_unit.cjs` 53/53。
- `systemctl is-active briefing-site` = active；无 Authorization 的 curl 探针返回 200，content=`pong!`。
- 已发布的 cet6-app.html 不含 `sk-cpa-local` 或 `:8317`。

## 遗留
- 旧密钥 `<REDACTED>` 已存在于 git 历史、docs/verification 及若干脚本中，且仍有效；真正「轮换」需在 `/opt/cliproxyapi/config.yaml` 更换 key 并设置 `CPA_DEFAULT_API_KEY`。
- `scripts/verify_translation.cjs` 等仍断言浏览器请求带该 Authorization 头，需随后更新。
