# CET-6 App Open-Core 双轨架构与全功能演进实施方案

> **归档日期**：2026-10-18  
> **状态**：已定稿实施  
> **参考源**：`docs/CET6_APP_AUDIT_FRAMEWORK_PROPOSAL.md`（Claude Opus 审查框架）、`docs/CET6_APP_OPENCORE_AND_REFACTOR_PLAN.md`（Claude Opus 双轨计划书）

---

## 一、 顶层战略与架构原则

1. **商业护城河在服务端，不在客户端**：
   - 商业 Pro 版保护三要素：**上游 AI 凭据、名师提示词/RAG 库、会员权益校验**。三者完全收拢在后端。
   - 客户端无论开源与否，不存在泄露模型凭证或被白嫖提示词的风险。
2. **AI 抽象面向「领域能力」，禁止暴露裸通用聊天**：
   - 严禁前端调用 `chat(messages)`，防止名师 Prompt 泄露与用户白嫖通用算力。
   - 统一通过 `invoke('explain.readingQuestion', { paperId, questionId })` 等结构化能力接口通信。
3. **能力缺席 ≠ 功能残缺（开源 Core 极致自洽）**：
   - 开源版注入 `NullAIProvider` 时，界面不出现灰色不可点击项、锁图标或诱导付费弹窗。
   - 查词走离线 ECDIC 词典；弱项诊断走本地规则引擎（`computeWeaknessAnalysis`）；做题判分和听力播放 100% 本地纯离线可用。
4. **翻译双轨破局：静态真题全量离线预翻译，动态划词分层兜底**：
   - 官方真题篇章与句子翻译完全静态化，打包进「内容包（Content Pack）」，阅读 2,700 句 + 听力 9,290 句 + Section A/B 885 句（共 12,875 句）实现 **0 延迟、0 流量、0 Token 消耗秒开**。
   - 开源版支持 BYOK（自带 API Key）翻译长尾生词与长难句；商业版走官方托管网关 + 服务端全局 Redis 缓存。

---

## 二、 翻译四级分层架构矩阵

```
┌────────────────────────────────────────────────────────┐
│                   用户交互场景                         │
└───────┬──────────────────────┬──────────────────┬──────┘
        │ 做题/看原文/看选项    │ 查生词/查短语    │ 自由划长句/追问
        ▼                      ▼                  ▼
┌──────────────────┐   ┌────────────────┐   ┌────────────────────┐
│ Level 0 静态译文 │   │ Level 1 词典库 │   │ Level 2/3 动态 AI  │
│ (Content Pack)   │   │ (本地离线 IDB) │   │ (AIProvider 抽象)  │
├──────────────────┤   ├────────────────┤   ├────────────────────┤
│ 12,875 句真题    │   │ 开源 ECDICT    │   │ 自由划词/段落翻译  │
│ 题干/选项/原文   │   │ 词根/词缀/变形 │   │ 语法树/追问点拨    │
├──────────────────┤   ├────────────────┤   ├────────────────────┤
│ · 0ms 纯离线瞬间 │   │ · 0ms 纯离线   │   │ · Core: BYOK 自填  │
│ · 零 Token/零网络│   │ · 零网络       │   │ · Pro: 官方网关    │
└──────────────────┘   └────────────────┘   └────────────────────┘
```

| 层级 | 覆盖范围 | 实现机制 | 延迟与成本 |
| :--- | :--- | :--- | :--- |
| **L0 本地静态译文** | 真题所有阅读篇章、听力原文（~95% 场景） | 内容包内嵌 `sentences[i].translation_zh` | **0ms 延迟，0 Token 成本，纯离线** |
| **L1 本地词典兜底** | 单词、固定短语查询 | 本地 ECDIC 词库 / SQLite 查表 | **<5ms 延迟，本地计算** |
| **L2 开源动态翻译** | 用户自导文本、长尾生词 | BYOK（用户自填 API Key）或浏览器原生 Translation API | 用户自理成本 |
| **L3 商业高级翻译** | 长难句语法树拆解、翻译思路溯源 | 商业托管网关 + 服务端题目指纹全局共享缓存 | 共享缓存命中率 >90%，边际成本趋 0 |

---

## 三、 工程拓扑与分层设计

### 1. 代码拓扑结构（公开上游 + 私有下游）

```
github.com/<org>/cet6-core            （公开，AGPL-3.0 + CLA）
├── apps/web                          Core 版 PWA 入口；仅注册 Null / BYOK
├── packages/app                      全部业务 UI、Store、Service（从现有 src/ 迁入）
├── packages/ai-contract              能力契约 + schema + NullAIProvider + CapabilityGate
├── packages/ai-byok                  BYOK Provider + 社区基础提示词
├── packages/content-pack             内容包格式定义、校验器、导入器
├── packs/demo                        自编演示包（原创文本 + TTS 音频）
└── tools/pack-builder                内容包生成与校验 CLI

github.com/<org>/cet6-pro             （私有商业）
├── packages/ai-pro                   ProGatewayProvider + T2 能力契约与渲染组件
├── apps/desktop-mobile               Tauri / 原生应用外壳
└── backend/                          鉴权、IAP 校验、配额结算与带缓存的 AI 网关
```

### 2. 语料离线翻译生产管线（覆盖 63 套真题）

- **阅读 Section C**：2,700 句
- **听力原文及时间轴**：9,290 句
- **选词填空与长篇阅读 Section A/B**：885 句
- **全库总句数**：**12,875 句**

---

## 四、 落地行动路线（Phase 0 ~ Phase 4）

### Phase 0：数据真相止血与静态翻译贯通（当前推进）
1. **第一步（当前）**：离线注水测试与前端通道打通（2026-06 Set 1 单卷验证，消除 `paperStore` 硬编码空串，验证 `ReadingPane` 0ms 瞬间直出）。
2. **第二步**：全量 63 套真题离线批量灌库（生成静态翻译数据并回填）。
3. **第三步**：双端数据一致性止血（墓碑机制 Tombstone 同步落地于 `studyMerge.ts` 与 `cet6_auth_sync.py`，防止错题与收藏词无限复活）。
4. **第四步**：敏感凭证轮换与代理头收口（清理 `cpa.ts` 硬编码 Key）。

### Phase 1：内容包协议（Content Pack）与分卷懒加载
1. 从前端代码中剥离当前打包进首包的 ~4.5MB 全量 JSON，建立动态按需加载机制。
2. 规范化内容包格式（`pack.json` + `papers/` + `audio/`），支持 `.cetpack` 导入与挂载。

### Phase 2：AIProvider 抽象与依赖注入
1. 抽取 `packages/ai-contract`，落地统一 `AIProvider` 接口与 `<CapabilityGate>`。
2. 改造翻译服务 `aiTranslate.ts`，确立优先级：`静态译文` ➔ `本地 IndexedDB 缓存` ➔ `AIProvider`。

### Phase 3：开源合规隔离与开源版（Core）首发
1. 全新孤立分支白名单导出（Orphan Import），剥离历史 Git 中的敏感凭据与冗余验证文件。
2. 发布 CET-6 Core v1.0（纯净离线，自带 Demo 包，支持导入外部内容包）。

### Phase 4：商业版（Pro）闭环与架构大重构
1. 商业服务端防白嫖鉴权上线（IAP 凭据校验、短期带配额 JWT、能力与题目指纹网关）。
2. 解耦 1,800+ 行巨石组件，重构期在开源仓库设代码冻结期。
