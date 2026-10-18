# 任务书：CET-6 App 开源基础版与商业 AI 版双轨架构拆分及演进计划书 (Claude Opus)

## 0. 任务元数据
- **任务标识**：`cet6-opencore-evolution-plan`
- **执行角色**：Claude Opus (`claude-opus-5-5`, `effort=high`)
- **工作目录**：`/home/ubuntu/cet6-app`
- **输入参考**：
  - 前序审查框架：`docs/CET6_APP_AUDIT_FRAMEWORK_PROPOSAL.md`
  - 前序任务书与设计规范：`cet6-frontend-design-spec`、`package.json`、`src/` 结构
- **核心规约与产出文档**：`/home/ubuntu/cet6-app/docs/CET6_APP_OPENCORE_AND_REFACTOR_PLAN.md`

---

## 1. 业务战略与目标演进

用户确定了本项目的商业化与开源演进路线：**Open-Core 双轨模式**
1. **GitHub 开源基础版（Community / Core）**：
   - 定位：极致、纯粹、高口碑的离线真题备考利器；
   - 包含范围：4 层工作区 UI、做题与判分引擎、听力播放器、扇贝词库、错题本、打卡、本地 IndexedDB 存储；
   - 核心原则：**彻底剔除官方 AI 接口与商业鉴权代码**。无残缺感，不破坏沉浸，界面上不出现灰度不可用的“诱导付费”牛皮癣；可预留用户自填 API Key 选项（或纯零 AI 模式）。
2. **商业付费版（Pro / App Store / Commercial）**：
   - 定位：面向移动端/桌面端应用商店（如 App Store、macOS、Windows）的开箱即用高级版；
   - 付费壁垒：长难句智能语法树、题目思路点拨、考前个性化弱项诊断、名师提示词 RAG 知识库以及由官方后端托管的算力配额；
   - 商业机制：应用商店内购（IAP）订阅，后端校验凭证并签发带配额的 JWT，严防前端白嫖。

---

## 2. 本次任务目标

请 Opus 将上述 Open-Core 商业化构想，与上一阶段推演出的《CET-6 App 深度审查维度与评估体系框架提案》（涵盖 10 维评估、先止血再立护栏后重构路线、数据真相防复活、大组件治理等）深度交织整合，编制一份完整、详尽、具备战略指导性与工程落地实操性的**系统演进计划书**。

**注意**：本次任务**只读规划，不修改任何业务代码**，产出高质量的 Markdown 架构演进与落地计划书。

---

## 3. 规划编制要求与思考指引

请 Opus 在 `docs/CET6_APP_OPENCORE_AND_REFACTOR_PLAN.md` 中深入规划并展开以下模块：

### 1. 双轨架构设计（Open-Core Architecture）
- **核心解耦契约（Provider 模式）**：
  - 如何定义统一的 `AIProvider` 抽象接口与依赖注入（DI）机制？
  - 开源基础版如何优雅注入 `NullAIProvider` 或 `UserCustomKeyProvider`，使 UI 组件（题眼解析、句子翻译、弱项分析）在无 AI 状态下完全自洽？
- **代码物理隔离与工程拓扑**：
  - 评估并推荐代码组织形态（Monorepo vs Git Submodule vs 构建期环境变量 Feature Flags 分流打包）；
  - 如何确保开源仓库构建产物中绝对不存在商业闭源代码或提示词。

### 2. 开源合规与供应链/密钥安全防线
- **Git 历史密钥净化方案**：
  - 针对 `src/services/cpa.ts` 已提交过网关 Key 的现实，规划安全开源前的净化操作（`git filter-repo` 或全新孤立分支 `orphan` 导入）。
- **真题语料与音频的版权防隔离方案**：
  - 40~60 套真题听力音频（数百 MB）与官方题库 JSON 如何合规隔离？
  - 如何做到“开源应用引擎代码，语料与数据包按需分离/用户自挂载”以规避法律与版权风险？

### 3. 商业付费版后端防白嫖与鉴权架构
- **零信任前端哲学**：
  - 明确指出为什么客户端打包（Tauri/Electron/Capacitor/Web）无法防逆向；
  - 设计轻量代理后端模型：Store IAP 凭据验证 -> 会员状态存储 -> 签发短期 JWT -> 带配额代理请求上游大模型；
  - 配额消耗控制（Rate Limit、Token 预算、防并发刷接口）。

### 4. 融合前序审查发现的整改落地排期（Roadmap）
将前序审查发现的重大缺陷与治理目标分流并入阶段路线图中：
- **Phase 0：止血与隔离准备**
  - 拔除客户端暴露的硬编码 Key；修复 `studyMerge.ts` 的“删除复活”Bug（墓碑机制）；修复 `GlobalLookupModal` 的 `alert()`。
- **Phase 1：护栏与 Provider 抽象**
  - 数据一致性单测台架；定义 `AIProvider` 契约；将现有硬编码 AI 提取为独立插件。
- **Phase 2：语料外置与开源基础版首发（GitHub Release）**
  - 试卷 JSON 懒加载与存储模型重构；Git 干净历史切割；开源版本发布（零 AI 纯粹专注版）。
- **Phase 3：超大组件重构与体验工程**
  - 重构 `ListeningWorkspace.vue`、`paperStore.ts`、`QuestionPanel.vue`；统一 CSS 变量设计令牌。
- **Phase 4：商业版后端构建与应用商店打包上架**
  - 搭建后端代理鉴权服务；集成 IAP；封装桌面/移动端原生壳，正式上线商业版。

---

## 4. 交付清单
- **输出文件**：`/home/ubuntu/cet6-app/docs/CET6_APP_OPENCORE_AND_REFACTOR_PLAN.md`
- **语言**：简体中文，专业、务实、结构严密、直接指向工程落地。
