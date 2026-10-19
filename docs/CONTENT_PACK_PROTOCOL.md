# Content Pack 协议（cet-content-pack/1）

> 对应计划书 `CET6_OPENCORE_IMPLEMENTATION_PLAN.md` §四 Phase 1。目标：真题语料与应用首包解耦、按卷懒加载，并为 Core 版导入第三方 `.cetpack` 外挂包提供稳定契约。

## 1. 目录布局

```
public/data/packs/<packId>/
  pack.json                          清单 + 全局轻量索引（ContentPackManifest）
  papers/<paperId>/reading.json      仔细阅读（Section C）  PaperContentUnit
  papers/<paperId>/section_ab.json   选词填空 + 长篇匹配    SectionABContentUnit
  papers/<paperId>/listening.json    听力（逐句稿/译文/解析）ListeningContentUnit
```

类型契约见 `src/services/contentPack/types.ts`。`.cetpack` 即该目录的 zip；导入时解包为同构目录并通过 `registerPackSource({ manifest, baseUrl, integrity: 'strict' })` 挂载。

## 2. 清单（pack.json）

| 字段 | 说明 |
| --- | --- |
| `schema` | 固定 `cet-content-pack/1`，不识别的版本拒绝挂载 |
| `id` | 包 ID，同时是本地缓存命名空间 |
| `version` | 由全部分块 sha256 派生，任何内容改动都会变化 |
| `papers[]` | 每卷一项：`id/title/session/set` + 可选的 `reading` / `sectionAB` / `listening` |
| `papers[].<kind>.chunk` | `{ path, bytes, sha256 }`；`path` 相对包根，禁止绝对路径与 `..` |
| `reading.units[]`, `sectionAB.sectionA/B`, `listening.sections[].units[]` | 题组摘要：`numbers`（题号）、`answers`（每题一个字母的字符串）；听力单元另有 `startMs[]`、`sentenceIds:[min,max]`；`listening.audioUrl` 为整卷音频入口 |

索引只存「怎么找、怎么校验、怎么定位、怎么判分」所需的最小信息，题干/选项/译文/解析全部在分块内。内置包索引 ≈ 88 KB，随首包内联（`packIndex.ts`），因此看板任务规划、题目归类与判分、语境标签均不需要加载任何分块。

## 3. 运行时（`src/services/contentPack/`）

读取顺序：**内存 → IndexedDB（库 `cet6-content-packs`，按 sha256 校验）→ 网络**。

- `loadPaperUnit(kind, paperId, packId?)`：异步加载一个分块；清单里没有则返回 `null`；失败抛 `PackLoadError`。并发请求同一分块只发一次网络。
- `peekPaperUnit(...)`：同步读取已就绪分块，供同步代码（题目元数据、语境补全）使用，绝不触发网络。
- `ensurePaperUnits([...])`：批量预热，尽力而为，返回失败条数。
- `primePaperUnit(...)` / `registerPackSource(...)`：单测夹具与导入包挂载入口。
- 校验：下载后计算 sha256 并与清单比对，不符先 `cache: 'reload'` 重取一次。内置包仍不符时采用线上副本并告警、**不落缓存**（应用与内容分开部署时的旧客户端）；`strict` 来源直接拒绝。
- 缓存是可丢弃的派生数据：独立于用户库，失败一律降级为无缓存；首次加载后异步清理清单不再引用的旧分块。

消费端约定：进入试卷 / 模块的**异步入口**（`paperStore.loadPaperById / loadListeningPaperById / setPaper`、`saveWordToNotebook`、错题读取）负责先加载分块；同步函数只读 `peek` 或索引。未就绪时 `questionMetadata` 退化为只含答案的精简元数据（判分与归类依然正确）。

## 4. 构建与校验

```
npm run build:packs          由创作期单体语料（src/assets/all_*_bundle.json）重新生成内置包
npm run verify:packs         校验产物与语料一致（npm run build 已内置该检查）
npm run verify:content-pack  分块与语料逐字节等价、索引自洽、src/ 不再引用单体语料
npm run verify:content-pack:e2e  真实浏览器：首包瘦身 / 按需拉取 / IDB 直出 / 离线 / 慢网
```

创作期单体 JSON（翻译、转写脚本的写入目标）保持不变；改动它们之后必须执行 `npm run build:packs`，否则 `npm run build` 会失败并给出提示。

## 5. 部署

分块位于 `/data/packs/<packId>/`，与既有 `/data/*.json`（词书等）同一静态路径前缀，随 `public/` 一并发布；`dist/index.html` 仍是单文件应用壳。
