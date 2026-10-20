# 业务需求任务书：CET-6 Content Pack 契约规范与纯离线零-AI 模式闭环

## 1. 业务背景与核心目标
本项目为 CET-6 备考工作台（Vue 3 + TypeScript）。上一阶段已完成底层 `AIProvider` 抽象契约与依赖注入解耦（55/55 单测通过，三阶段构建全绿）。
本阶段核心目标是推进 Phase 2 中的两大核心支柱：
1. **纯离线零-AI 模式（Zero-AI Offline Mode）与门禁验证**：
   - 在纯离线（网络断开或 Provider 设置为 Null/离线）且无 API Key 时，应用必须完全可用且行为受控。
   - 严禁任何组件在离线状态下向外部网络发起未授权的静默 fetch/HTTP 请求。
   - 纯离线做题、判分、本地词典查词、生词本、易混词本地缓存读取等基础功能必须 100% 正常工作，控制台 0 报错。
2. **内容包（Content Pack）协议契约与轻量加载器**：
   - 将试卷题目、听力、阅读、选词填空等分散的资产解耦，定义标准内容包契约 `ContentPack` 接口与校验规范（Schema & Validator）。
   - 内容包协议规范应具备：版本号、packId、试卷清单元数据、哈希校验、题目索引映射。
   - 提供内容包轻量加载与校验器，确保无效包或损坏包能被安全拦截并报出确定性错误，有效包能够被安全解析。

## 2. 交付与契约规范（供架构师 Claude Sonnet 5.5 出题参考）
- **契约与规范文件**：在 staging 目录下输出 `spec.md` 与合法的 `contract.json`。
- **单元测试**：
  - 测试文件建议命名为 `tests/unit/test_cet6_phase2_content_pack_and_offline.cjs`（Node.js CommonJS，零 Playwright 等重量级外部依赖，保证可在极速纯 Node 环境下执行）。
  - 测试应覆盖：
    1. 纯离线零-AI 模式下的网络隔离阻断断言（无外部网络泄露、静默降级、错误分类为 unavailable/offline）。
    2. ContentPack 契约 schema 校验（合规包、缺字段非法包、版本号不兼容、数据类型错误等）。
    3. 内容包的加载、索引构建与回退行为。
- **构建与回归兼容**：
  - 实现不得破坏现有 `npm run test:ai:abstraction` 的 55 项门禁。
  - 实现必须保证 `npm run build`（`vue-tsc -b && vite build`）通过。

## 3. 纪律与约束
- 严禁引入外部重型依赖。
- 测试需包含 `new-behavior`（新特性待跑绿）与 `regression`（既有回归保持）用例。
- 架构师负责输出架构规范与只读门禁单测；后续由 Pi Agent 跑绿实现。
