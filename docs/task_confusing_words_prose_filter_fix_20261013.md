# 易混词正文校验与 v2 缓存

任务：`cet6-confusing-words-prose-filter-fix-20261013`。

`safeProse` 仅判断非空文本与ASCII尖括号，不再逐个要求正文英文片段命中词典。拼写中的t/l、ai/ia、un-/-able，以及普通英文表达和词形变化都可保留。客户端继续规范化文本和约束长度，Vue以纯文本呈现。`confusedWith` 的六级白名单、禁止自身比较、目标匹配、去重和合法类型校验保持独立。主辨析含尖括号时丢弃整项；可选搭配含尖括号时丢弃该字段。中文释义保留现有规范化与本地兜底。

Prompt补充允许拼写片段、词缀与常规词形说明。模型/JSON接口与原有并发、重试流程继续复用CPA服务。

IndexedDB settings 读取与保存统一使用 `confusing:v2:<规范化单词>`。旧 `confusing:<word>` 永远不作为v2命中，即使其为空或包含部分拼写项，也由既有前台/全天预缓存流水线重新生成。旧数据不复制到新键；其他学习记录使用其原有命名。已经重新生成的v2结果（包括真正的空答案）无TTL，可冷恢复和离线读取。首次升级尚未生成v2时需要联网获取新结果。

新增 `tests/unit/test_confusing_words_prose.cjs` 验证 trait的trail/feature/characteristic三项、trail的trial/trait两项、英文片段/词缀/词形、白名单与HTML边界；使用原生IndexedDB验证旧缓存失效、服务重新生成、新键写入及冷恢复离线读取。既有回归脚本的直接缓存写入、缓存键扫描及注入用例同步调整。

`verification/verify_confusing_prose_v2.cjs` 在 Chromium 390px 与 WebKit 320px 验证真实卡片、旧残缺/空缓存再生成、v2持久化和离线重开。使用受控CPA返回，不产生批量真实模型调用。支持 `APP_URL` 对公网发布产物重复验收。
