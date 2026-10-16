#!/usr/bin/env bash
set -euo pipefail

# CET-6 App 自动化交付验收与版本同步脚本
# 用法: ./scripts/sync_release.sh "commit 提交信息"

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

COMMIT_MSG="${1:-}"
if [ -z "$COMMIT_MSG" ]; then
  echo "❌ 错误: 请提供 commit 信息，例如: ./scripts/sync_release.sh 'fix(selection): 彻底清理手柄残留'"
  exit 1
fi

echo "=================================================="
echo "🚀 开始 CET-6 自动化交付验收流程"
echo "工作目录: $PROJECT_ROOT"
echo "提交信息: $COMMIT_MSG"
echo "=================================================="

# 1. 运行自动化单元测试
echo "▶ 步骤 1/5: 执行单元测试 (npm test)..."
if ! npm test; then
  echo "❌ 单元测试未全部通过，流程中止，请先修复缺陷！"
  exit 1
fi
echo "✅ 单元测试全部通过！"

# 2. 运行类型检查与生产构建
echo "▶ 步骤 2/5: 执行生产构建与类型检查 (npm run build)..."
if ! npm run build; then
  echo "❌ 生产构建失败，流程中止！"
  exit 1
fi
echo "✅ 生产构建成功，dist 产物就绪！"

# 3. 发布单文件并校验所有目标的 SHA-256；失败时不固化或推送版本。
echo "▶ 步骤 3/5: 同步线上文件并校验 SHA-256..."
python3 scripts/publish_ground_truth.py

# 4. 检查并提交 Git 版本
echo "▶ 步骤 4/5: 本地 Git 版本固化..."
git add -A
if git diff-index --quiet HEAD -- 2>/dev/null; then
  echo "ℹ️ 没有检测到新的文件变动，跳过 commit。"
else
  git commit -m "$COMMIT_MSG"
  echo "✅ 本地 Git 提交成功: $(git rev-parse --short HEAD)"
fi

# 5. 同步至远程 GitHub 仓库（若已配置 remote origin）
echo "▶ 步骤 5/5: 检查远程仓库同步..."
if git remote get-url origin >/dev/null 2>&1; then
  REMOTE_URL=$(git remote get-url origin)
  CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
  echo "🌐 发现远程仓库: $REMOTE_URL (分支: $CURRENT_BRANCH)"
  echo "正在推送至远程..."
  if git push origin "$CURRENT_BRANCH"; then
    echo "✅ 远程 GitHub 同步推送成功！"
  else
    echo "⚠️ 远程推送遇到网络或权限问题，但本地提交已安全留存。"
  fi
else
  echo "ℹ️ 未配置远程仓库 (origin)，跳过云端推送。所有历史与改动已在本地 Git 树完整持久化。"
fi

echo "=================================================="
echo "🎉 交付验收与版本固化流程圆满完成！"
echo "=================================================="
