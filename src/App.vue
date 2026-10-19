<script setup lang="ts">
import UserAuthModal from './components/UserAuthModal.vue'
import ProfileView from './components/ProfileView.vue'
import { authModalVisible, initializeAuth, isLoggedIn } from './services/auth'
import { computed, ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { usePaperStore } from './stores/paperStore'
import { useDashboardStore } from './stores/dashboardStore'
import rawPaperData from '../public/data/2023-12-set1-careful-reading.json'
import GlobalNav from './components/GlobalNav.vue'
import ContentLoadStatus from './components/ContentLoadStatus.vue'
import BottomTabBar from './components/BottomTabBar.vue'
import ContextRibbon from './components/ContextRibbon.vue'
import ReadingHomeView from './components/ReadingHomeView.vue'
import ListeningHomeView from './components/ListeningHomeView.vue'
import ReadingPane from './components/ReadingPane.vue'
import QuestionPanel from './components/QuestionPanel.vue'
import SectionABankedCloze from './components/SectionABankedCloze.vue'
import SectionBLongReading from './components/SectionBLongReading.vue'
import CheckInModal from './components/CheckInModal.vue'
import { createStudyDurationTracker } from './services/studyDuration'
import { localStudyDate } from './services/shanbay'
import DashboardView from './components/DashboardView.vue'
import LibraryView from './components/LibraryView.vue'
import ListeningWorkspace from './components/ListeningWorkspace.vue'
import VocabularyView from './components/VocabularyView.vue'
import GlobalLookupModal from './components/GlobalLookupModal.vue'
import CustomSelectionPopover from './components/CustomSelectionPopover.vue'
import WrongQuestionsModal from './components/WrongQuestionsModal.vue'
import WrongQuestionBatchModal from './components/WrongQuestionBatchModal.vue'
import WrongQuestionRetestControls from './components/WrongQuestionRetestControls.vue'
import WeaknessAnalysisModal from './components/WeaknessAnalysisModal.vue'
import { ATTEMPTS_CHANGED_EVENT } from './services/storage'
import { installAudioSession } from './services/audioSession'
import { activateEnteringModal, deactivateLeavingModal } from './services/modalMotion'

let disposed = false
onBeforeUnmount(() => { disposed = true })
const props = withDefaults(defineProps<{ promptOnStart?: boolean; initialNav?: string }>(), { promptOnStart: true, initialNav: 'dashboard' })
const store = usePaperStore()
// Safari gesture events represent multi-touch gestures; single-touch scrolling stays native.
const zoomGestureEvents = ['gesturestart', 'gesturechange', 'gestureend'] as const
function preventGestureZoom(event: Event) { event.preventDefault() }
onMounted(() => {
  for (const type of zoomGestureEvents) {
    document.addEventListener(type, preventGestureZoom, { passive: false })
  }
})
onBeforeUnmount(() => {
  for (const type of zoomGestureEvents) {
    document.removeEventListener(type, preventGestureZoom)
  }
})
const pageElement = ref<HTMLElement | null>(null)
const pageTransitioning = ref(false)
const pageClickCooldown=ref(false)
const pageInputLocked=computed(()=>pageTransitioning.value||pageClickCooldown.value||dashboardStore.vocabularyHandoffPending)
let pageClickTimer:ReturnType<typeof setTimeout>|undefined
function lockPageInput(){
  pageClickCooldown.value=true;clearTimeout(pageClickTimer)
  pageClickTimer=setTimeout(()=>{pageClickCooldown.value=false},320)
}
function guardPageInput(event:Event){if(pageInputLocked.value){event.preventDefault();event.stopImmediatePropagation()}}
const displayedPage = ref('dashboard:home')
const pageKey = computed(() => store.isWorkspaceActive && store.activeNav === 'reading'
  ? `reading:workspace:${store.readingSectionMode}`
  : `${store.activeNav}:${store.isWorkspaceActive ? 'workspace' : 'home'}`)
function pageIsMounted() { return pageElement.value?.dataset.pageKey === pageKey.value && !pageTransitioning.value }
watch(pageKey,lockPageInput,{flush:'sync'})
function beforePageLeave(element: Element) { pageTransitioning.value = true; (element as HTMLElement).inert = true }
function beforePageEnter(element: Element) { pageTransitioning.value = true; (element as HTMLElement).inert=true;lockPageInput();displayedPage.value = (element as HTMLElement).dataset.pageKey || pageKey.value }
function pageEntered(element: Element) {
  if((element as HTMLElement).dataset.pageKey!==pageKey.value)return
  (element as HTMLElement).inert = false
  displayedPage.value = (element as HTMLElement).dataset.pageKey || pageKey.value
  pageTransitioning.value = false
  void locateWrongReview()
  void locateContextSource()
}
let splashDelay: ReturnType<typeof setTimeout> | undefined
let splashFallback: ReturnType<typeof setTimeout> | undefined
let disconnectAudioSession: (()=>void)|undefined
const dashboardStore = useDashboardStore()
const disconnectDashboard = dashboardStore.connect()
onBeforeUnmount(disconnectDashboard)
const practiceDuration=createStudyDurationTracker({kind:'practice',active:()=>!document.hidden && !dashboardStore.checkInOpen && store.isWorkspaceActive && ['reading','listening'].includes(store.activeNav)})
function syncPracticeDuration(){practiceDuration.sync()}
function stopPracticeDuration(){void practiceDuration.stop()}
watch(()=>[store.isWorkspaceActive,store.activeNav,dashboardStore.checkInOpen],syncPracticeDuration)
onMounted(()=>{document.addEventListener('visibilitychange',syncPracticeDuration);window.addEventListener('pagehide',stopPracticeDuration);window.addEventListener('pageshow',syncPracticeDuration)})
onBeforeUnmount(()=>{stopPracticeDuration();document.removeEventListener('visibilitychange',syncPracticeDuration);window.removeEventListener('pagehide',stopPracticeDuration);window.removeEventListener('pageshow',syncPracticeDuration)})
function refreshWrongQuestions() { void store.loadWrongQuestions(); void store.loadWeaknessAnalysis() }
async function locateWrongReview() {
  if (!store.wrongReview || !store.isWorkspaceActive) return
  const request = store.wrongReview
  await nextTick()
  if (store.wrongReview !== request || store.workspaceWrongChallenge || !pageIsMounted()) return
  const item = request.item
  const target = item.mode === 'listening' ? document.getElementById(`q-card-${item.questionNumber}`)
    : item.sectionMode === 'sectionA' ? document.getElementById(`reading-blank-${item.questionNumber}`)
    : item.sectionMode === 'sectionB' ? document.getElementById(`matching-q-${item.questionNumber}`)
    : document.querySelector<HTMLElement>('.analysis-card')
  if (target) {
    target.classList.add('wrong-review-highlight')
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  for (const id of item.clueSentenceIds || []) {
    const sentence = [...document.querySelectorAll<HTMLElement>('.workspace-body [data-sentence-id]')].find(el => el.dataset.sentenceId === id)
    if (sentence) sentence.classList.add('wrong-review-clue', 'clue-highlight-pulse')
  }
  if (item.sectionMode === 'sectionC') {
    const clue = document.getElementById(`sent-${item.clueSentenceIds?.[0]}`)
    clue?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
}
watch(() => [store.wrongReview?.requestId, store.isWorkspaceActive], locateWrongReview, { flush: 'post' })
async function locateContextSource() {
  if (!store.contextView || !store.isWorkspaceActive) return
  const request = store.contextView
  await nextTick()
  if (store.contextView !== request || !pageIsMounted()) return
  const { source } = request
  const candidates = [...document.querySelectorAll<HTMLElement>('.workspace-body [data-sentence-id]')]
  let target = candidates.find(el => el.dataset.sentenceId === source.sentenceId)
  if (!target && source.snippet) {
    const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()
    const wrapper = [...document.querySelectorAll<HTMLElement>('.workspace-body .interactive-text-wrapper')]
      .find(el => normalize(el.textContent || '') === normalize(source.snippet!))
    target = wrapper?.closest<HTMLElement>('.sentence-span, .transcript-sentence') || wrapper
  }
  if (!target && source.questionId && !source.sentenceId) {
    target = document.getElementById(`reading-blank-${source.questionId}`)
      || document.getElementById(`matching-q-${source.questionId}`) || undefined
  }
  if (target) {
    target.classList.add('context-source-highlight', 'clue-highlight-pulse')
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  } else {
    store.contextLocationError = '原句定位已失效，请查看保存的原句快照。'
  }
}
watch(() => [store.contextView?.requestId, store.isWorkspaceActive], locateContextSource, { flush: 'post' })
// Save positions changed directly by existing workspace components as well as actions.
watch(() => [store.currentUnitIndex, store.currentQuestionIndex, store.selectedBlankId,
  store.focusedSectionBQuestion, store.selectedSentenceId, store.highlightParagraphLetter,
  store.currentListeningSectionIndex, store.currentListeningUnitIndex,
  store.currentListeningQuestionNumber, store.focusedListeningSentenceId, store.audioPlaybackRate], () => {
  if (store.isWorkspaceActive) store.saveSessionState()
}, { flush: 'post' })
let lastAudioSave = 0
watch(() => store.audioCurrentTimeMs, () => {
  if (store.isWorkspaceActive && Date.now() - lastAudioSave >= 1000) {
    lastAudioSave = Date.now()
    store.saveSessionState()
  }
})
watch(() => store.audioPlaying, playing => { if (!playing) store.saveSessionState() })
function saveCheckpoint() { store.saveSessionState() }
function saveWhenHidden() { if (document.visibilityState === 'hidden') saveCheckpoint() }
onBeforeUnmount(() => {
  saveCheckpoint()
  clearTimeout(splashDelay)
  clearTimeout(splashFallback)
  clearTimeout(pageClickTimer)
  disconnectAudioSession?.()
  window.removeEventListener('pagehide', saveCheckpoint)
  document.removeEventListener('visibilitychange', saveWhenHidden)
  window.removeEventListener(ATTEMPTS_CHANGED_EVENT, refreshWrongQuestions)
})

onMounted(async () => {
  void initializeAuth().then(() => { if (!disposed && props.promptOnStart && !isLoggedIn.value) authModalVisible.value = true })
  disconnectAudioSession=installAudioSession()
  window.addEventListener(ATTEMPTS_CHANGED_EVENT, refreshWrongQuestions)
  window.addEventListener('pagehide', saveCheckpoint)
  document.addEventListener('visibilitychange', saveWhenHidden)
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
    if (disposed) return
    store.migrateAnswerAnchors()
    store.activeNav = props.initialNav as typeof store.activeNav
    store.sessionReady = true
    store.saveSessionState()
    // 页面初始化完成，保证开屏画面展示充分并优雅散开
    const minSplashDuration = 800 // 保证至少停留 800ms，优雅平滑退出
    const elapsed = Date.now() - startTime
    const remaining = Math.max(0, minSplashDuration - elapsed)

    splashDelay = setTimeout(() => {
      const splash = document.getElementById('splash-screen')
      if (splash) {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { splash.remove(); return }
        splash.addEventListener('transitionend', event => {
          if (event.target === splash && event.propertyName === 'opacity') { clearTimeout(splashFallback); splash.remove() }
        })
        splash.classList.add('splash-leave')
        splashFallback = setTimeout(() => splash.remove(), 500)
      }
    }, remaining)
  }
})
</script>

<template>
  <ContentLoadStatus />
  <CheckInModal :open="dashboardStore.checkInOpen" :source="dashboardStore.checkInTriggerSource" :date="localStudyDate()" :words="dashboardStore.studiedWords" :practice-seconds="dashboardStore.practiceSeconds" :vocabulary-seconds="dashboardStore.vocabularySeconds" :total="dashboardStore.totalCheckInDays" :streak="dashboardStore.streak" :busy="dashboardStore.checkInBusy" :error="dashboardStore.checkInError" @confirm="dashboardStore.confirmCheckIn"/>
  <div class="workspace-layout" :class="{ 'is-blind-retest': store.isWrongChallengeAnswering, 'is-dashboard': displayedPage.startsWith('dashboard:') }" :data-transition-locked="pageInputLocked" @pointerdown.capture="guardPageInput" @click.capture="guardPageInput" @keydown.capture="guardPageInput">
    <!-- Tier 1: 全局精简情境顶栏 (带返回键与当前页面状态) -->
    <GlobalNav v-if="!(store.activeNav === 'listening' && store.isWorkspaceActive && store.currentListeningPaper)" />
    <aside v-if="store.activeWrongQuestion && store.isWorkspaceActive" class="wrong-review-toolbar" aria-label="错题复盘操作">
      <div><strong>{{ store.workspaceWrongChallenge ? '本题重练' : '错题复盘' }} · 第 {{ store.activeWrongQuestion.questionNumber }} 题</strong><p>{{ store.activeWrongQuestion.paperTitle }}</p></div>
      <template v-if="!store.workspaceWrongChallenge"><button class="start-workspace-retest" :disabled="store.wrongRetestSaving || !store.activeWrongQuestion.options?.length" @click="store.beginWorkspaceWrongChallenge()">重新挑战本题</button><button :disabled="store.wrongReviewSaving || store.wrongRetestSaving" :aria-pressed="!!store.activeWrongQuestion.reviewed" @click="store.setWrongQuestionReviewed(store.activeWrongQuestion, !store.activeWrongQuestion.reviewed)">{{ store.wrongReviewSaving ? '保存中…' : store.activeWrongQuestion.reviewed ? '✓ 已复盘 · 撤销' : '标记为已复盘' }}</button></template>
      <p v-if="store.wrongReviewError" role="alert">{{ store.wrongReviewError }}</p>
    </aside>
    <WrongQuestionRetestControls />
    <aside v-if="store.contextView" class="context-visit-note" aria-label="真题语境查看">
      <span>{{ store.contextView.source.paperTitle }} · 真题原句</span>
      <template v-if="store.contextLocationError"><p role="status">{{ store.contextLocationError }}</p><p lang="en">{{ store.contextView.source.snippet }}</p></template>
    </aside>

    <!-- 主视口工作区容器 -->
    <div class="workspace-body" :aria-busy="pageTransitioning" :inert="pageInputLocked">
      <Transition name="page-fade" mode="out-in" @before-leave="beforePageLeave" @before-enter="beforePageEnter" @after-enter="pageEntered" @enter-cancelled="pageEntered" @leave-cancelled="pageEntered">
      <div ref="pageElement" :key="pageKey" class="workspace-page" :data-page-key="pageKey">
      <!-- 0. 首页仪表盘模块 (Dashboard) -->
      <template v-if="store.activeNav === 'dashboard'">
        <DashboardView />
      </template>

      <!-- 1. 历年真题大厅模块 -->
      <template v-else-if="store.activeNav === 'library'">
        <LibraryView />
      </template>

      <!-- 2. 精读工作台模块 -->
      <ReadingHomeView v-else-if="store.activeNav === 'reading' && !store.isWorkspaceActive" />
      <template v-else-if="store.activeNav === 'reading' && store.isWorkspaceActive">
        <!-- Tier 2: 题目导航条 (选词A / 长篇B / 仔细C 切换与进度跳选) -->
        <ContextRibbon v-if="!store.workspaceWrongChallenge" />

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
        <ListeningHomeView v-if="!store.isWorkspaceActive" />
        <ListeningWorkspace v-else />
      </template>

      <ProfileView v-else-if="store.activeNav === 'profile'" />

      <!-- 4. 生词本模块 -->
      <template v-else-if="store.activeNav === 'vocabulary'">
        <VocabularyView />
      </template>
      </div>
      </Transition>
    </div>

    <!-- Tier 3: 底部标准移动端主 Tab 栏 (首页/阅读/听力/词汇/我的) -->
    <Transition name="bottom-navigation" :css="store.activeNav !== 'vocabulary'">
      <div v-if="!store.isWorkspaceActive" class="bottom-navigation-slot">
        <BottomTabBar />
      </div>
    </Transition>

    <!-- 全局划词/选词即时翻译弹窗与气泡 -->
    <GlobalLookupModal />
    <UserAuthModal />
    <CustomSelectionPopover />
    <Teleport to="body">
      <Transition name="panel-modal" mode="out-in" appear @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal">
        <WrongQuestionBatchModal v-if="store.showWrongBatchModal && !store.isWorkspaceActive" />
        <WrongQuestionsModal v-else-if="store.showWrongQuestions && !store.isWorkspaceActive" />
        <WeaknessAnalysisModal v-else-if="store.showWeaknessAnalysisModal && !store.isWorkspaceActive" />
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.page-fade-enter-active,
.page-fade-leave-active {
  transition: opacity 180ms cubic-bezier(0.2, 0, 0, 1), transform 180ms cubic-bezier(0.2, 0, 0, 1);
  will-change: opacity, transform;
  pointer-events: none;
}
.page-fade-enter-from { opacity: 0; transform: translateY(4px); }
.page-fade-leave-to { opacity: 0; transform: translateY(0); }
.page-fade-enter-to,
.page-fade-leave-from { opacity: 1; transform: translateY(0); }
@media (prefers-reduced-motion: reduce) {
  .page-fade-enter-active, .page-fade-leave-active { transition: none; will-change: auto; }
  .page-fade-enter-from, .page-fade-leave-to, .page-fade-enter-to, .page-fade-leave-from { opacity: 1; transform: none; }
}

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

.workspace-layout.is-dashboard {
  max-width: 1280px;
  --canvas-bg: var(--canvas-dashboard);
  --accent-terracotta: var(--accent-strong);
  --border-whisper: var(--border-subtle);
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
  transition: opacity 180ms ease, transform 180ms cubic-bezier(0.2, 0, 0, 1);
  will-change: opacity, transform;
}

.bottom-navigation-enter-from,
.bottom-navigation-leave-to {
  opacity: 0;
  transform: translateY(8px);
  pointer-events: none;
}

.bottom-navigation-leave-active {
  position: absolute;
  inset: auto 0 0;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .bottom-navigation-enter-active,
  .bottom-navigation-leave-active {
    transition: none;
    will-change: auto;
  }
  .bottom-navigation-enter-from, .bottom-navigation-leave-to { transform: none; }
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
/* Remove the previous review colors immediately when a blind challenge begins. */
.is-blind-retest .sentence-span, .is-blind-retest .option-item,
.is-blind-retest .letter-choice-btn, .is-blind-retest .blank-pill,
.is-blind-retest .option-row, .is-blind-retest .q-pill-btn,
.is-blind-retest .para-card, .is-blind-retest .word-pill-btn {
  transition: none !important;
  animation: none !important;
}
.wrong-review-toolbar { flex-shrink: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 14px; background: var(--accent-olive-bg); color: var(--accent-olive); font-size: 12px; }
.wrong-review-toolbar p { font-size: 10px; margin-top: 4px; }
.wrong-review-toolbar button { flex-shrink: 0; padding: 9px; min-height: 36px; border: 1px solid var(--accent-olive); border-radius: 7px; font-size: 11px; }
.wrong-review-highlight { outline: 2px solid var(--accent-terracotta); outline-offset: -2px; scroll-margin: 12px; }
.wrong-review-clue { background: rgba(234, 179, 8, .2); border-radius: 4px; }
.context-visit-note { flex-shrink: 0; padding: 7px 14px; background: var(--surface-muted); color: var(--accent-olive); font-size: 11px; max-height: 22vh; overflow-y: auto; }
.context-visit-note p { margin-top: 5px; line-height: 1.6; }
.context-source-highlight { background: rgba(234, 179, 8, .16); border-radius: 4px; scroll-margin: 20px; }
.context-target-word { background: var(--accent-amber-bg); color: var(--highlight-ink); border-radius: 3px; }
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
