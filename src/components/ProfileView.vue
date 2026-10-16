<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronRight, Download, Headphones, LogOut, ShieldCheck, UserRound } from 'lucide-vue-next'
import { authModalVisible, currentUser, isLoggedIn, logout } from '../services/auth'
import { exportLocalStudyData, STUDY_DATA_IMPORTED_EVENT } from '../services/sync'
import { ATTEMPTS_CHANGED_EVENT, getDB, STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT } from '../services/storage'
import { DAILY_WORD_GOAL_KEY, DAILY_WORD_GOALS, normalizeDailyWordGoal, summarizeProfileData } from '../services/profile'
import { currentPreference, setThemePreference, type ThemePreference } from '../services/theme'
import { useStudyPresentation } from '../composables/useStudyPresentation'
import { emptyStudyData } from '../services/studyMerge'
import { version } from '../../package.json'

const { accent } = useStudyPresentation()
const themeOptions: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' }, { value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }
]
const stats = ref(summarizeProfileData(emptyStudyData())), goal = ref(40), loading = ref(true)
const error = ref(''), notice = ref(''), exporting = ref(false), savingGoal = ref(false), signingOut = ref(false)
const online = ref(navigator.onLine), offlineReady = ref(false), logoutDialog = ref<HTMLDialogElement | null>(null)
const joined = computed(() => currentUser.value ? new Date(currentUser.value.created_at * 1000).toLocaleDateString('zh-CN') : '')
const metrics = computed(() => [
  { label: '连续打卡', value: stats.value.streak, unit: '天' }, { label: '累计打卡', value: stats.value.totalDays, unit: '天' },
  { label: '已掌握词汇', value: stats.value.mastered, unit: '词' }, { label: '学习中词汇', value: stats.value.learning, unit: '词' },
  { label: '阅读已做题', value: stats.value.reading, unit: '题' }, { label: '听力已做题', value: stats.value.listening, unit: '题' }
])
let revision = 0, disposed = false, refreshTimer: ReturnType<typeof setTimeout> | undefined
async function refresh() {
  const id = ++revision
  try {
    const data = await exportLocalStudyData()
    if (disposed || id !== revision) return
    stats.value = summarizeProfileData(data)
    goal.value = normalizeDailyWordGoal(data.settings[DAILY_WORD_GOAL_KEY])
    error.value = ''
  } catch { if (!disposed) error.value = '学习记录暂时无法读取，请稍后重试。' }
  finally { if (!disposed) loading.value = false }
}
function scheduleRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { void refresh() }, 100) }
function networkChanged() { online.value = navigator.onLine; scheduleRefresh() }
async function saveGoal(event: Event) {
  const value = Number((event.target as HTMLSelectElement).value)
  savingGoal.value = true; notice.value = ''; error.value = ''
  try { await (await getDB()).put('settings', normalizeDailyWordGoal(value), DAILY_WORD_GOAL_KEY); goal.value = value; notice.value = '每日目标已保存，按自己的节奏继续。' }
  catch { error.value = '目标暂未保存，请重试。' }
  finally { savingGoal.value = false }
}
async function downloadBackup() {
  if (exporting.value) return
  exporting.value = true; error.value = ''; notice.value = ''
  let url: string | undefined
  try {
    const data = await exportLocalStudyData()
    url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, exported_at: new Date().toISOString(), data }, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = `cet6-study-backup-${new Date().toISOString().slice(0, 10)}.json`
    document.body.append(link); link.click(); link.remove(); notice.value = '学习数据备份已导出。'
  } catch { error.value = '备份暂未导出，请重试。' }
  finally { if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000); exporting.value = false }
}
async function confirmLogout() {
  if (signingOut.value) return
  signingOut.value = true
  try { await logout(); logoutDialog.value?.close(); notice.value = '已退出登录，学习记录仍保存在本机。' }
  finally { signingOut.value = false }
}
const events = [STUDY_ACTIVITY_CHANGED_EVENT, VOCABULARY_CHANGED_EVENT, ATTEMPTS_CHANGED_EVENT, STUDY_DATA_IMPORTED_EVENT]
watch(isLoggedIn, () => { logoutDialog.value?.close(); void refresh() })
onMounted(() => {
  void refresh()
  events.forEach(event => window.addEventListener(event, scheduleRefresh))
  window.addEventListener('online', networkChanged); window.addEventListener('offline', networkChanged)
  if ('serviceWorker' in navigator) void navigator.serviceWorker.getRegistration().then(registration => { if (!disposed) offlineReady.value = !!registration?.active }).catch(() => {})
})
onBeforeUnmount(() => {
  disposed = true; clearTimeout(refreshTimer); logoutDialog.value?.close()
  events.forEach(event => window.removeEventListener(event, scheduleRefresh))
  window.removeEventListener('online', networkChanged); window.removeEventListener('offline', networkChanged)
})
</script>

<template>
  <main class="profile-view" data-testid="profile-view" :aria-busy="loading">
    <div class="profile-heading"><p class="eyebrow">YOUR LEARNING SPACE</p><h1>我的</h1><p>认真积累的每一天，都值得好好收藏。</p></div>

    <button v-if="!isLoggedIn" type="button" class="profile-card identity guest" @click="authModalVisible = true">
      <span class="avatar"><UserRound :size="28" :stroke-width="1.5" /></span>
      <span class="identity-copy"><strong>点击登录 / 注册</strong><span>登录后自动云端备份，换设备无缝继续学习</span></span><ChevronRight :size="19" />
    </button>
    <section v-else-if="currentUser" class="profile-card identity" aria-label="我的账号">
      <span class="avatar personal">{{ currentUser.email[0]?.toUpperCase() }}</span>
      <div class="identity-copy"><strong>{{ currentUser.email }}</strong><span>{{ joined }} 加入 · 让进步慢慢发生</span></div><ShieldCheck class="safe-icon" :size="20" />
    </section>

    <section class="profile-card" aria-labelledby="profile-stats-title">
      <div class="section-heading"><h2 id="profile-stats-title">学习足迹</h2><span>{{ isLoggedIn ? '每一步都算数' : '登录后自动汇总统计' }}</span></div>
      <dl class="metrics"><div v-for="metric in metrics" :key="metric.label"><dd>{{ !isLoggedIn || loading ? '- -' : metric.value }}<small>{{ metric.unit }}</small></dd><dt>{{ metric.label }}</dt></div></dl>
      <p v-if="isLoggedIn" class="stats-note">累计完成 {{ stats.exercises }} 道练习，重复作答只记一次。</p>
    </section>

    <section class="profile-card preferences" aria-labelledby="profile-settings-title">
      <h2 id="profile-settings-title">学习偏好</h2>
      <fieldset class="setting-row appearance-row">
        <legend class="profile-sr-only">界面外观</legend>
        <div class="appearance-copy"><span>界面外观</span><small>支持深色、浅色或跟随系统</small></div>
        <div class="accent-options appearance-options">
          <label v-for="option in themeOptions" :key="option.value">
            <input type="radio" name="profile-theme" :value="option.value" :checked="currentPreference === option.value" @change="setThemePreference(option.value)" />
            <span>{{ option.label }}</span>
          </label>
        </div>
      </fieldset>
      <fieldset class="setting-row"><legend class="profile-sr-only">发音偏好</legend><span class="setting-label"><Headphones :size="18" />发音偏好</span><div class="accent-options"><label><input v-model="accent" type="radio" value="us" name="profile-accent" /><span>美音 US</span></label><label><input v-model="accent" type="radio" value="uk" name="profile-accent" /><span>英音 UK</span></label></div></fieldset>
      <div class="setting-row"><label for="profile-goal">每日背词目标</label><select id="profile-goal" :value="goal" :disabled="loading || savingGoal" @change="saveGoal"><option v-for="value in DAILY_WORD_GOALS" :key="value" :value="value">{{ value }} 词 / 天</option></select></div>
      <p class="setting-note">{{ isLoggedIn ? `今日已学习 ${stats.todayWords} / ${goal} 词。` : '目标保存在本机。' }}目标用于记录每日积累，可在词汇页按组学习。</p>
      <div v-if="isLoggedIn" class="goal-track" role="progressbar" aria-label="每日背词目标完成度" :aria-valuenow="Math.min(stats.todayWords, goal)" :aria-valuemax="goal" :aria-valuemin="0"><span :style="{ width: `${Math.min(100, stats.todayWords / goal * 100)}%` }" /></div>
    </section>

    <section class="profile-card support" aria-labelledby="profile-support-title"><h2 id="profile-support-title">关于与支持</h2>
      <div class="setting-row"><span>当前版本</span><span class="detail">CET-6 Master · {{ version }}</span></div>
      <div class="setting-row"><span>离线学习</span><span class="detail">{{ offlineReady ? '离线支持已就绪' : '学习记录已在本机保存' }} · {{ online ? '在线' : '离线' }}</span></div>
      <button type="button" class="export-button" :disabled="exporting" @click="downloadBackup"><span><Download :size="18" />{{ exporting ? '正在导出…' : '导出本地学习数据' }}</span><span class="detail">JSON 备份 <ChevronRight :size="15" /></span></button>
    </section>
    <p v-if="error" class="profile-error" role="alert">{{ error }}<button type="button" @click="refresh">重新读取</button></p><p v-if="notice" class="profile-notice" role="status">{{ notice }}</p>
    <button v-if="isLoggedIn" type="button" class="logout-button" @click="logoutDialog?.showModal()"><LogOut :size="17" />退出登录</button>
    <p class="profile-footer">CET-6 MASTER · 与进步同行</p>
    <dialog ref="logoutDialog" class="logout-dialog" aria-labelledby="logout-title" aria-describedby="logout-description" @click.self="logoutDialog?.close()"><h2 id="logout-title">确定退出登录吗？</h2><p id="logout-description">退出后，已有学习记录仍保存在本机。</p><button type="button" class="cancel-logout" autofocus @click="logoutDialog?.close()">继续学习</button><button type="button" class="confirm-logout" :disabled="signingOut" @click="confirmLogout">{{ signingOut ? '正在退出…' : '确认退出' }}</button></dialog>
  </main>
</template>

<style scoped>
.appearance-row{flex-wrap:wrap;padding:14px 0}.appearance-copy{display:grid;gap:5px}.appearance-copy small{font-size:11px;color:var(--ink-muted)}.appearance-options{margin-left:auto}.appearance-row .appearance-options span{min-height:44px}
.profile-view{--profile-bg:var(--canvas-bg,#f5f4ed);--profile-card:var(--surface-card,#fff);--profile-field:var(--surface-muted);--profile-line:var(--border-whisper,rgba(0,0,0,.08));--profile-ink:var(--ink-primary,#1c1917);--profile-muted:var(--ink-muted,#78716c);--profile-accent:var(--accent-terracotta,#c25e40);width:100%;height:100%;overflow-y:auto;overscroll-behavior:contain;padding:26px 18px 20px;background:var(--profile-bg);color:var(--profile-ink)}
.profile-sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.profile-heading{padding:0 4px 22px}.eyebrow{font-size:10px;letter-spacing:2px;color:var(--profile-accent);font-weight:600}.profile-heading h1{font-size:30px;letter-spacing:-1px;margin:6px 0}.profile-heading>p:last-child{font-size:12px;color:var(--profile-muted)}
.profile-card{background:var(--profile-card);border:1px solid var(--profile-line);border-radius:20px;padding:20px;margin-bottom:14px;box-shadow:0 3px 14px rgba(44,38,30,.035)}
.identity{width:100%;display:flex;align-items:center;gap:13px;text-align:left;font:inherit;color:inherit}.guest{cursor:pointer}.avatar{width:52px;height:52px;flex-shrink:0;display:grid;place-items:center;border-radius:18px;background:var(--accent-terracotta-bg);color:var(--profile-accent)}.avatar.personal{font-size:24px;font-family:var(--font-serif);font-weight:700}.identity-copy{flex:1;min-width:0}.identity-copy strong{display:block;font-size:16px;overflow-wrap:anywhere;font-weight:650}.identity-copy span{display:block;font-size:11px;line-height:1.8;margin-top:6px;color:var(--profile-muted)}.identity>svg{flex-shrink:0;color:var(--profile-muted)}.identity .safe-icon{color:var(--accent-olive)}
.profile-view h2{font-size:15px;font-weight:650}.section-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.section-heading>span{font-size:10px;color:var(--profile-muted)}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px 8px;margin-top:24px}.metrics dd{font-size:25px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.2;letter-spacing:-.5px}.metrics small{font-size:10px;font-weight:400;color:var(--profile-muted);margin-left:4px}.metrics dt{font-size:11px;color:var(--profile-muted);margin-top:8px}.stats-note,.setting-note{font-size:11px;line-height:1.8;color:var(--profile-muted);margin-top:18px}.stats-note{padding-top:14px;border-top:1px solid var(--profile-line)}
.setting-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:61px;border:0;border-bottom:1px solid var(--profile-line);font-size:13px;min-width:0}.setting-label{display:flex;gap:8px;align-items:center;flex-shrink:0}.accent-options{display:flex;background:var(--profile-field);border-radius:10px;padding:3px;gap:3px}.accent-options label{position:relative;cursor:pointer}.accent-options input{position:absolute;opacity:0;width:100%;height:100%;inset:0;cursor:pointer}.accent-options span{display:flex;align-items:center;justify-content:center;min-height:38px;padding:0 9px;font-size:11px;border-radius:8px;color:var(--profile-muted)}.accent-options input:checked+span{color:var(--profile-accent);background:var(--profile-card);box-shadow:0 1px 4px #0001}.accent-options input:focus-visible+span{outline:2px solid var(--profile-accent)}select{font:inherit;font-size:12px;border:1px solid var(--profile-line);border-radius:9px;padding:9px 6px;min-height:44px;background:var(--profile-field);color:var(--profile-ink)}.detail{font-size:11px;color:var(--profile-muted);text-align:right}.export-button{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:58px;border:0;background:none;color:var(--profile-ink);font:inherit;font-size:13px;text-align:left;cursor:pointer}.export-button>span{display:flex;align-items:center;gap:8px}.goal-track{height:5px;overflow:hidden;border-radius:4px;background:var(--profile-field);margin-top:12px}.goal-track span{display:block;height:100%;background:var(--profile-accent);border-radius:4px}.logout-button{display:flex;justify-content:center;align-items:center;gap:8px;width:100%;min-height:50px;border:1px solid var(--profile-line);border-radius:16px;background:var(--profile-card);color:var(--profile-accent);font:inherit;font-size:13px;cursor:pointer}.profile-footer{text-align:center;color:var(--profile-muted);font-size:9px;letter-spacing:1.5px;padding:24px 0 8px}.profile-error,.profile-notice{font-size:12px;line-height:1.8;margin:12px 0;color:var(--profile-accent)}.profile-error button{border:0;background:none;color:inherit;text-decoration:underline;padding:8px;cursor:pointer}.profile-notice{color:var(--accent-olive)}
.logout-dialog{margin:auto;width:calc(100% - 40px);max-width:360px;padding:26px;border:1px solid var(--profile-line);border-radius:22px;box-shadow:0 20px 60px rgba(44,38,30,.12);background:var(--profile-card);color:var(--profile-ink)}.logout-dialog::backdrop{background:rgba(44,38,30,.35);backdrop-filter:blur(6px)}.logout-dialog p{font-size:13px;color:var(--profile-muted);line-height:1.8;margin:15px 0 20px}.logout-dialog button{width:100%;min-height:46px;border:0;border-radius:11px;font:inherit;font-size:13px;cursor:pointer}.cancel-logout{background:var(--profile-field);color:var(--profile-ink)}.confirm-logout{margin-top:10px;background:var(--profile-accent);color: var(--ink-inverse)}.profile-view button:disabled{opacity:.5;cursor:default}.profile-view button:focus-visible,.profile-view select:focus-visible{outline:2px solid var(--profile-accent);outline-offset:3px}
@media(max-width:360px){.profile-view{padding:20px 12px}.profile-card{padding:17px}.setting-row{gap:7px}.accent-options span{padding:0 6px}}
</style>
