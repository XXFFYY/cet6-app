<script setup lang="ts">
import { UserRound } from 'lucide-vue-next'
import { authModalVisible, currentUser } from '../services/auth'
import { usePaperStore } from '../stores/paperStore'
import UserAvatar from './UserAvatar.vue'

const store = usePaperStore()

</script>

<template>
  <header class="global-nav">
    <!-- 左侧：返回上一级或品牌徽标 -->
    <div class="nav-left">
      <button 
        v-if="store.isWorkspaceActive || store.navHistory.length > 0" 
        class="back-action-btn" 
        @click="store.goBack()"
        :title="`返回${store.backNavLabel}`"
        :aria-label="`返回${store.backNavLabel}`"
      >
        <span class="back-arrow">‹</span>
        <span class="back-text">{{ store.backNavLabel }}</span>
      </button>

      <div class="brand-group" @click="!store.isWorkspaceActive && store.goHome()">
        <span class="brand-badge">CET-6</span>
        <component :is="store.activeNav === 'vocabulary' ? 'span' : 'h1'" class="brand-title">真题伴读</component>
      </div>
    </div>

    <!-- 中间：当前模块情境提示胶囊 -->
    <div class="nav-center">
      <span class="module-title-pill" v-if="store.activeNav === 'dashboard'">
        今日备考
      </span>
      <span class="module-title-pill" v-else-if="store.activeNav === 'reading'">
        {{ !store.isWorkspaceActive ? '阅读专区' : store.readingSectionMode === 'sectionA' ? '选词填空 A' : store.readingSectionMode === 'sectionB' ? '长篇阅读 B' : '仔细阅读 C' }}
      </span>
      <span class="module-title-pill" v-else-if="store.activeNav === 'listening'">
        {{ store.isWorkspaceActive ? '听力精听' : '听力专区' }}
      </span>
      <span class="module-title-pill" v-else-if="store.activeNav === 'library'">
        历年真题库
      </span>
      <span class="module-title-pill" v-else-if="store.activeNav === 'vocabulary'">
        词汇中心
      </span>
      <span class="module-title-pill" v-else-if="store.activeNav === 'profile'">个人中心</span>
    </div>

    <!-- 右侧：轻量情境信息 -->
    <div class="nav-right">
      <button class="user-center-pill" :class="{ 'avatar-only': currentUser }" type="button" data-testid="user-center" :aria-label="currentUser ? '用户中心' : '登录'" @click="authModalVisible = true">
        <UserAvatar v-if="currentUser" :avatar="currentUser.avatar" :name="currentUser.nickname || currentUser.email" :size="28" />
        <template v-else><UserRound :size="14" :stroke-width="1.7" /><span>登录</span></template>
      </button>
      <span class="paper-session-tag" v-if="store.activeNav === 'reading' || store.activeNav === 'listening'">
        {{ store.activeNav === 'listening' ? store.currentListeningPaper?.meta.exam_session || '听力' : store.currentPaper?.meta?.exam_session || '阅读' }}
      </span>
      <span class="paper-session-tag" v-else-if="store.activeNav === 'library'">
        {{ store.totalPapersCount }} 套真题
      </span>
      <span class="paper-session-tag" v-else>
        冲刺版
      </span>
    </div>
  </header>
</template>

<style scoped>
.global-nav {
  height: 44px;
  padding-top: 0;
  box-sizing: border-box;
  background-color: var(--canvas-bg);
  border-bottom: 1px solid var(--border-whisper);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 12px;
  padding-right: 12px;
  user-select: none;
  flex-shrink: 0;
  gap: 8px;
  z-index: 30;
}

.nav-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.back-action-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-whisper);
  padding: 3px 8px 3px 4px;
  border-radius: 14px;
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}

.back-action-btn:hover {
  background: var(--surface-muted);
  color: var(--ink-primary);
}

.back-arrow {
  font-size: 16px;
  line-height: 1;
}

.back-text {
  font-size: 11px;
}

.brand-group {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  min-width: 0;
  overflow: hidden;
}

.brand-badge {
  flex-shrink: 0;
  background: var(--ink-primary);
  color: var(--ink-inverse);
  font-size: 9px;
  font-weight: 700;
  padding: 2px 4px;
  border-radius: 4px;
  letter-spacing: 0.5px;
}

.brand-title {
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-primary);
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-center {
  display: flex;
  align-items: center;
  justify-content: center;
}

.module-title-pill {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--ink-primary);
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  padding: 2px 8px;
  border-radius: 10px;
  white-space: nowrap;
}

.nav-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
}

.paper-session-tag {
  font-size: 11px;
  color: var(--ink-secondary);
  background: var(--surface-card);
  border: 1px solid var(--border-whisper);
  padding: 2px 7px;
  border-radius: 6px;
  font-weight: 600;
  white-space: nowrap;
}
</style>

<style scoped>
.nav-right{gap:6px}.user-center-pill{display:flex;align-items:center;gap:5px;justify-content:center;min-height:30px;padding:4px 9px;border:1px solid var(--border-whisper);border-radius:20px;background:var(--surface-card);color:var(--ink-secondary);font-size:10px;white-space:nowrap;cursor:pointer}.user-center-pill:focus-visible{outline:2px solid var(--accent-terracotta);outline-offset:2px}
.user-center-pill.avatar-only{width:36px;min-height:36px;padding:3px;border-radius:50%;color:var(--ink-primary)}
@media(max-width:600px){.nav-right .paper-session-tag{display:none}.brand-title{font-size:12px}.nav-center .module-title-pill{font-size:10px;padding:2px 6px}}

</style>
