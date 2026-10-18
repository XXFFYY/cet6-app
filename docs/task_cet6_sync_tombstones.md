# 任务书：Phase 0 第三步——双端墓碑机制（Tombstone）根除数据无限复活

## 1. 任务背景与目标

当前 CET-6 伴读的双端同步机制（`src/services/studyMerge.ts` 与 `backend/cet6_auth_sync.py`）采用纯并集和时间戳最大值合并（Last-Write-Wins）。
但这导致了一个顽疾：**无删除传播（Tombstone）**。
当用户在本地删除生词本单词（`removeWordFromNotebook`）、清除做题记录（`clearAttempt`）或重置记录时，下一次与云端合并或换设备同步时，云端旧记录会再次回流并“无限复活”。

**本次任务目标**：
在前端与后端同步层正式引入轻量高效的墓碑机制（Tombstones），实现：
1. 本地删除生成带毫秒时间戳的墓碑记录。
2. 双端合并时依据墓碑过滤已删除记录；若记录的更新时间晚于删除时间（用户删后重新加入/重新作答），则正常保留。
3. 云端与本地双向同步墓碑，本地通过 `tx.objectStore(store).delete(key)` 真正清理被远端删除的实体。
4. 全量契约测试与后端自动化测试覆盖，确保零回归。

---

## 2. 详细技术方案

### 2.1 墓碑契约与存储格式
- **Key 格式**：`${store}:${id}`，例如：
  - `vocabulary:abandon`
  - `attempts:ab_cet6_2026-06_01`
- **Value**：`deleted_at` 毫秒时间戳（`number`）。
- **数据结构**：
  ```typescript
  export interface StudyData {
    vocabulary: Record<string, any>[]
    attempts: Record<string, any>[]
    settings: Record<string, any>
    settings_updated_at: Record<string, number>
    tombstones?: Record<string, number> // 默认为空对象 {}
  }
  ```

### 2.2 前端存储层（`src/services/storage.ts` 与 `src/services/sync.ts`）
- **本地持久化**：
  - 在 `settings` objectStore 中存储 `_sync:tombstone:${store}:${id}` -> `deleted_at`，无需升级 IndexedDB 版本。
  - `readSnapshot(tx)`：读取所有 `_sync:tombstone:` 前缀的 key，存入 `data.tombstones`。
  - `importAndMergeStudyData`：
    - 将合并后的 `merged.tombstones` 写回 `tx.objectStore('settings')`（带 `_sync:tombstone:` 前缀）。
    - **关键补齐**：对比 `local[store]` 与 `merged[store]`，若某个 `value[key]` 存在于本地但不在 `merged[store]` 中（被墓碑消除），必须执行 `tx.objectStore(store).delete(value[key])`，彻底从本地 IndexedDB 移除！
- **删除入口埋点**（`src/services/storage.ts`）：
  - `removeWordFromNotebook(word)`：写入 `_sync:tombstone:vocabulary:${word}` -> `Date.now()`。
  - `clearAttempt(attemptId)`：写入 `_sync:tombstone:attempts:${attemptId}` -> `Date.now()`。
  - `clearAllVocabulary()`：遍历当前 vocabulary，批量写入对应的 tombstone。

### 2.3 双端合并逻辑（`src/services/studyMerge.ts` 与 `backend/cet6_auth_sync.py`）
- **合并墓碑**：
  - 双端 tombstones 取并集，同 key 取最大 `deleted_at`。
- **合并 records 时进行墓碑判定**：
  - 针对 `vocabulary` 和 `attempts` 中的每一条记录：
    - 计算 `r_time = recordTime(record)`。
    - 取 `t_time = tombstones.get(f"{store}:{record[key]}", 0)`。
    - 如果 `t_time > 0` 且 `r_time <= t_time`：**判定为已删除，丢弃该记录，不进入合并结果**。
    - 如果 `r_time > t_time`：**判定为删除后重新创建/更新，保留该记录**。

### 2.4 后端校验与存储（`backend/cet6_auth_sync.py`）
- `valid_data(data)`：
  - 允许 `tombstones` 字段：`set(data) - {'vocabulary', 'attempts', 'settings', 'settings_updated_at', 'tombstones'}`。
  - 校验 `tombstones` 为字典，key 长度合法字符串，value 为合法的正数时间戳（不超过当前时间 + 5分钟）。
- `merge_data(a, b)`：
  - 严格镜像 TypeScript 端的墓碑合并与记录过滤逻辑。
  - `result['tombstones'] = merged_tombstones`。
- 数据持久化：
  - `user_data` 表通过 `store_name='tombstones'` 自动持久化并与 `/api/sync/pull` 一同下发。

---

## 3. 测试与验收要求

1. **前端契约测试**：
   - 编写 `scripts/test_study_merge_tombstone.cjs`（或在现有单元测试中）：
     - 验证两端存在冲突时：一端删除单词（产生 tombstone），另一端同步后该单词被移除。
     - 验证用户在删除后重新加入生词（`recordTime > tombstone`），数据能正常保留。
2. **后端测试**（`backend/test_auth_sync.py`）：
   - 增加测试用例覆盖 `/api/sync/push` 与 `/api/sync/pull` 下的墓碑存储、合并、删除消除与重创建复活机制。
   - 运行 `python3 -m unittest backend/test_auth_sync.py` 100% 通过。
3. **前端编译构建**：
   - 运行 `npm run build`，确保 `vue-tsc -b` 0 错误。
