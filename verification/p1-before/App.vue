<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { usePaperStore } from './stores/paperStore'
import rawPaperData from '../public/data/2023-12-set1-careful-reading.json'
import GlobalNav from './components/GlobalNav.vue'
import BottomTabBar from './components/BottomTabBar.vue'
import ContextRibbon from './components/ContextRibbon.vue'
import ReadingPane from './components/ReadingPane.vue'
import QuestionPanel from './components/QuestionPanel.vue'
import SectionABankedCloze from './components/SectionABankedCloze.vue'
import SectionBLongReading from './components/SectionBLongReading.vue'
import DashboardView from './components/DashboardView.vue'
import LibraryView from './components/LibraryView.vue'
import ListeningWorkspace from './components/ListeningWorkspace.vue'
import VocabularyView from './components/VocabularyView.vue'
import GlobalLookupModal from './components/GlobalLookupModal.vue'
import CustomSelectionPopover from './components/CustomSelectionPopover.vue'

const store = usePaperStore()
const isImmersive = computed(() => store.activeNav === 'reading' || store.activeNav === 'listening')

onMounted(async () => {
  const startTime = Date.now()
  try {
    const restored = await store.initSession()
    if (!restored || !store.currentPaper) {
      await store.setPaper(rawPaperData as any)
    }
  } catch (err) {
    console.error('加载真题 JSON 失败:', err)
    try {
      await store.setPaper(rawPaperData as any)
    } catch (e) {}
  } finally {
    store.sessionReady = true
    // 页面初始化完成，保证开屏画面展示充分并优雅散开
    const minSplashDuration = 800 // 保证至少停留 800ms，优雅平滑退出
    const elapsed = Date.now() - startTime
    const remaining = Math.max(0, minSplashDuration - elapsed)

    setTimeout(() => {
      const splash = document.getElementById('splash-screen')
      if (splash) {
        splash.classList.add('splash-leave')
        setTimeout(() => {
          splash.remove()
        }, 500)
      }
    }, remaining)
  }
})
</script>

<template>
  <div class="workspace-layout">
    <!-- Tier 1: 全局精简情境顶栏 (带返回键与当前页面状态) -->
    <GlobalNav />

    <!-- 主视口工作区容器 -->
    <div class="workspace-body">
      <!-- 0. 首页仪表盘模块 (Dashboard) -->
      <template v-if="store.activeNav === 'dashboard'">
        <DashboardView />
      </template>

      <!-- 1. 历年真题大厅模块 -->
      <template v-else-if="store.activeNav === 'library'">
        <LibraryView />
      </template>

      <!-- 2. 精读工作台模块 -->
      <template v-else-if="store.activeNav === 'reading'">
        <!-- Tier 2: 题目导航条 (选词A / 长篇B / 仔细C 切换与进度跳选) -->
        <ContextRibbon />

        <!-- Section A: 选词填空工作台 -->
        <template v-if="store.readingSectionMode === 'sectionA'">
          <main class="main-split-viewport single-col-viewport">
            <SectionABankedCloze />
          </main>
        </template>

        <!-- Section B: 长篇阅读工作台 -->
        <template v-else-if="store.readingSectionMode === 'sectionB'">
          <main class="main-split-viewport single-col-viewport">
            <SectionBLongReading />
          </main>
        </template>

        <!-- Section C: 仔细阅读工作台 (主文章 + 底部半屏联动题卡抽屉) -->
        <template v-else>
          <main class="main-split-viewport section-c-viewport">
            <div class="reading-column">
              <ReadingPane />
            </div>
            <!-- 底部半屏答题与解析联动抽屉 -->
            <QuestionPanel />
          </main>
        </template>
      </template>

      <!-- 3. 听力工作台模块 -->
      <template v-else-if="store.activeNav === 'listening'">
        <ListeningWorkspace />
      </template>

      <!-- 4. 生词本模块 -->
      <template v-else-if="store.activeNav === 'vocabulary'">
        <VocabularyView />
      </template>
    </div>

    <!-- Tier 3: 底部标准移动端主 Tab 栏 (首页/精读/听力/真题/生词) -->
    <Transition name="bottom-navigation">
      <div v-if="!isImmersive" class="bottom-navigation-slot">
        <BottomTabBar />
      </div>
    </Transition>

    <!-- 全局划词/选词即时翻译弹窗与气泡 -->
    <GlobalLookupModal />
    <CustomSelectionPopover />
  </div>
</template>

<style scoped>
.workspace-layout {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  width: 100vw;
  max-width: 600px; /* 纯手机端形态，居中展示 */
  margin: 0 auto;
  overflow: hidden;
  background-color: var(--canvas-bg);
  position: relative;
  padding-top: 11px; /* 最上方向下平移 11px */
  box-sizing: border-box;
  -webkit-transform: translateZ(0);
  transform: translateZ(0);
}

.workspace-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}

.bottom-navigation-slot {
  height: calc(71px + env(safe-area-inset-bottom, 0px));
  flex-shrink: 0;
  overflow: hidden;
}

.bottom-navigation-enter-active,
.bottom-navigation-leave-active {
  transition: height 180ms ease, opacity 180ms ease;
}

.bottom-navigation-enter-from,
.bottom-navigation-leave-to {
  height: 0;
  opacity: 0;
  pointer-events: none;
}

.bottom-navigation-leave-active {
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .bottom-navigation-enter-active,
  .bottom-navigation-leave-active {
    transition: none;
  }
}

.main-split-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}

.section-c-viewport {
  position: relative;
  width: 100%;
  height: 100%;
}

.reading-column {
  width: 100%;
  height: 100%;
  overflow: hidden;
  position: relative;
}

.single-col-viewport {
  width: 100%;
  height: 100%;
}
</style>

<style>
/* 全局题眼脉冲高亮动画 */
.clue-highlight-pulse {
  animation: cluePulse 1.8s ease-in-out !important;
  border-radius: 4px;
}

@keyframes cluePulse {
  0% {
    background-color: rgba(234, 179, 8, 0.45);
  }
  50% {
    background-color: rgba(234, 179, 8, 0.25);
  }
  100% {
    background-color: transparent;
  }
}
</style>
