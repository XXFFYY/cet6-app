<script setup lang="ts">
import { activateEnteringModal, deactivateLeavingModal } from '../services/modalMotion'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Cloud, ShieldCheck, LoaderCircle, LogOut, UserRound, X } from 'lucide-vue-next'
import { authModalVisible, currentUser, isLoggedIn, login, logout, register, sendCode } from '../services/auth'
import { validatePasswordStrength, PASSWORD_RULE_MESSAGE } from '../services/passwordStrength'
import UserAvatar from './UserAvatar.vue'
const displayName = computed(() => currentUser.value?.nickname?.trim() || currentUser.value?.email.split('@')[0] || '学习者')
const mode = ref<'password' | 'code' | 'register'>('password'), email = ref(''), code = ref(''), password = ref('')
const closeWarning = ref(false)
const passwordStrength = computed(() => validatePasswordStrength(password.value))
const busy = ref(false), sending = ref(false), error = ref(''), notice = ref(''), deadline = ref(0), now = ref(Date.now()), sheet = ref<HTMLElement | null>(null)
const remaining = computed(() => Math.max(0, Math.ceil((deadline.value - now.value)/1000)))
const label = computed(() => mode.value === 'register' ? '创建账号' : '登录')
const countdowns = new Map<string, number>()
let timer: ReturnType<typeof setInterval> | undefined, previousFocus: HTMLElement | null = null, background: HTMLElement | null = null, previouslyInert = false
async function close() {
  if (isLoggedIn.value) { authModalVisible.value = false; return }
  closeWarning.value = true
  await nextTick()
  sheet.value?.querySelector<HTMLElement>('[data-continue-login]')?.focus()
}
async function continueLogin() {
  closeWarning.value = false
  await nextTick()
  sheet.value?.querySelector<HTMLElement>('.auth-close')?.focus()
}
function keyboard(event: KeyboardEvent) {
  if (!authModalVisible.value) return
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key !== 'Tab') return
  const elements = [...(sheet.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]') || [])].filter(el => el.getClientRects().length)
  const first = elements[0], last = elements[elements.length-1]
  if (event.shiftKey && (document.activeElement === first || !sheet.value?.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
function restoreBackground() { if (background) background.inert = previouslyInert; background = null; previousFocus?.focus() }
watch(authModalVisible, async visible => {
  clearInterval(timer)
  error.value = ''; notice.value = ''; password.value = ''; code.value = ''; closeWarning.value = false
  if (visible) {
    previousFocus = document.activeElement as HTMLElement
    background = document.getElementById('app'); previouslyInert = background?.inert || false
    if (background) background.inert = true
    now.value = Date.now(); timer = setInterval(() => { now.value = Date.now() }, 1000)
    document.addEventListener('keydown', keyboard)
    await nextTick(); sheet.value?.focus()
  } else { document.removeEventListener('keydown', keyboard); restoreBackground() }
})
watch(mode, () => { error.value = ''; notice.value = ''; code.value = ''; password.value = '' })
watch(email, value => { deadline.value = countdowns.get(value.trim().toLowerCase()) || 0 })
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('keydown', keyboard); restoreBackground() })
function validEmail() {
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.value.trim())) { error.value = '请输入正确的邮箱地址'; return false }
  return true
}
async function requestCode() {
  if (!validEmail() || sending.value || remaining.value) return
  sending.value = true; error.value = ''; notice.value = ''
  const target = email.value.trim().toLowerCase()
  try { await sendCode(target); countdowns.set(target, Date.now()+60000); deadline.value = countdowns.get(email.value.trim().toLowerCase()) || 0; now.value = Date.now(); notice.value = '验证码已发送，10 分钟内有效。请同时检查垃圾邮件。' }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '发送失败，请重试' }
  finally { sending.value = false }
}
async function submit() {
  if (busy.value || !validEmail()) return
  if (mode.value !== 'password' && !/^\d{6}$/.test(code.value)) { error.value = '请输入 6 位数字验证码'; return }
  if (mode.value === 'register' && !passwordStrength.value.valid) { error.value = PASSWORD_RULE_MESSAGE; return }
  if (mode.value === 'password' && (password.value.length < 8 || password.value.length > 128)) { error.value = '密码长度需为 8–128 位'; return }
  busy.value = true; error.value = ''
  try {
    if (mode.value === 'register') await register(email.value.trim(), code.value, password.value)
    else await login(email.value.trim(), password.value, mode.value === 'code' ? code.value : undefined)
    password.value = ''; code.value = ''; authModalVisible.value = false
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '登录失败，请重试' }
  finally { busy.value = false }
}
async function signOut() { busy.value = true; try { await logout(); authModalVisible.value = false } finally { busy.value = false; password.value = '' } }
</script>

<template>
  <Teleport to="body">
    <Transition name="auth-sheet" @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal">
      <div v-if="authModalVisible" class="auth-overlay" @click.self="close">
        <section ref="sheet" class="auth-sheet" :class="{ 'auth-profile': currentUser }" role="dialog" aria-modal="true" aria-labelledby="auth-title" :aria-describedby="currentUser ? undefined : 'auth-description'" tabindex="-1" data-testid="user-auth-modal">
          <template v-if="closeWarning && !isLoggedIn">
            <div class="auth-emblem auth-warning-emblem"><ShieldCheck :size="24" /></div>
            <h2 id="auth-title">确定暂不登录吗？</h2>
            <p id="auth-description" class="auth-description auth-warning-copy">未登录状态下，学习数据仅保存在当前设备/浏览器，清理缓存或误删将无法恢复，且无法在其他设备继续学习。建议登录以保障数据安全。</p>
            <button type="button" class="auth-primary" data-continue-login @click="continueLogin">继续登录</button>
            <button type="button" class="auth-secondary" @click="authModalVisible = false">暂不登录</button>
          </template>
          <template v-else-if="currentUser">
            <button class="auth-close" type="button" aria-label="关闭用户中心" @click="close"><X :size="19" /></button>
            <UserAvatar :avatar="currentUser.avatar" :name="displayName" :size="72" />
            <h2 id="auth-title">{{ displayName }}</h2>
            <p class="auth-account-email">{{ currentUser.email }}</p>
            <button type="button" class="auth-logout" :disabled="busy" @click="signOut"><LogOut :size="16" />退出登录</button>
          </template>
          <template v-else>
          <header class="auth-header"><div class="auth-emblem"><Cloud :size="24" :stroke-width="1.6" /></div><button class="auth-close" type="button" aria-label="关闭用户中心" @click="close"><X :size="19" /></button></header>
          <h2 id="auth-title">让每一份进步都有备份</h2>
          <p id="auth-description" class="auth-description">登录后自动备份，换设备也能继续学习。</p>
            <div class="auth-segments" role="tablist" aria-label="登录方式">
              <button v-for="item in ([['password','账号登录'],['code','免密登录'],['register','注册账号']] as const)" :id="`auth-tab-${item[0]}`" :key="item[0]" role="tab" type="button" :aria-selected="mode === item[0]" aria-controls="auth-panel" :disabled="busy" @click="mode = item[0]">{{ item[1] }}</button>
            </div>
            <form id="auth-panel" class="auth-form" novalidate role="tabpanel" :aria-labelledby="`auth-tab-${mode}`" @submit.prevent="submit">
              <label for="auth-email">邮箱地址</label><div class="auth-input"><UserRound :size="17" /><input id="auth-email" v-model="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="name@example.com" maxlength="254" :disabled="busy || sending" required /></div>
              <template v-if="mode !== 'password'"><label for="auth-code">邮箱验证码</label><div class="auth-input"><input id="auth-code" v-model="code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6 位数字验证码" maxlength="6" :disabled="busy" required /><button type="button" class="auth-send" :disabled="busy || sending || remaining > 0" @click="requestCode">{{ sending ? '发送中…' : remaining > 0 ? `${remaining}s 后重发` : '获取验证码' }}</button></div></template>
              <template v-if="mode !== 'code'"><label for="auth-password">密码</label><div class="auth-input"><input id="auth-password" v-model="password" type="password" :autocomplete="mode === 'register' ? 'new-password' : 'current-password'" :placeholder="mode === 'register' ? '8–24 位，至少包含 2 种字符' : '请输入密码'" minlength="8" maxlength="128" :aria-describedby="mode === 'register' ? 'auth-password-hint' : undefined" :aria-invalid="mode === 'register' && !!password && !passwordStrength.valid" :disabled="busy" required /></div></template>
              <p v-if="mode === 'register'" id="auth-password-hint" class="auth-password-hint" :class="{ valid: password && passwordStrength.valid }" role="status">{{ password ? passwordStrength.message : PASSWORD_RULE_MESSAGE }}</p>
              <Transition name="auth-message" mode="out-in"><p v-if="error" :key="error" class="auth-error" role="alert">{{ error }}</p><p v-else-if="notice" class="auth-notice" role="status">{{ notice }}</p></Transition>
              <button type="submit" class="auth-primary" :disabled="busy || sending"><LoaderCircle v-if="busy" class="auth-spin" :size="17" />{{ busy ? '请稍候…' : label }}</button>
            </form>
            <p class="auth-footnote"><ShieldCheck :size="15" /> 离线也能正常学习背词</p>
          </template>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.auth-sheet.auth-profile{position:relative;max-width:360px;text-align:center;padding:52px 28px 28px}.auth-profile>.auth-close{position:absolute;top:16px;right:16px}.auth-profile>.user-avatar{margin-bottom:20px}.auth-profile h2{font-size:24px;margin-bottom:8px;overflow-wrap:anywhere}.auth-account-email{margin:0;color:var(--auth-muted);font-size:14px;line-height:1.6;overflow-wrap:anywhere}.auth-profile .auth-logout{margin-top:28px;min-height:46px;background:var(--auth-field);border-radius:12px;color:var(--auth-ink);font-weight:600}
.auth-overlay{--auth-bg:var(--surface-subtle);--auth-ink:var(--ink-primary,#1c1917);--auth-muted:var(--ink-muted,#78716c);--auth-line:var(--border-subtle);--auth-field:var(--surface-muted);--auth-accent:var(--accent-terracotta,#c25e40);--auth-segment:var(--surface-muted);position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:rgba(44,38,30,.32);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-sizing:border-box;color:var(--auth-ink);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}
.auth-sheet{width:100%;max-width:424px;max-height:calc(100dvh - 48px);overflow:auto;background:var(--auth-bg);border:1px solid var(--border-subtle);border-radius:28px;padding:28px;box-sizing:border-box;box-shadow:0 20px 60px rgba(44,38,30,.12);outline:none;text-align:left;-webkit-user-select:text;user-select:text}
.auth-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:18px}.auth-emblem{display:grid;place-items:center;width:48px;height:48px;border-radius:15px;background:var(--accent-terracotta-bg);color:var(--auth-accent)}.auth-close{display:grid;place-items:center;border:0;background:var(--auth-field);color:var(--auth-muted);border-radius:50%;width:36px;height:36px;cursor:pointer}
.auth-sheet h2{margin:0 0 9px;font-size:23px;letter-spacing:-.6px;font-weight:700;line-height:1.35}.auth-description{font-size:13px;line-height:1.7;color:var(--auth-muted);margin:0 0 24px}.auth-segments{display:flex;background:var(--auth-segment);padding:3px;border-radius:11px;margin-bottom:23px;gap:2px}.auth-segments button{flex:1;min-height:34px;font-size:12px;font-weight:600;color:var(--auth-muted);border:0;background:none;border-radius:8px;cursor:pointer;white-space:nowrap}.auth-segments button[aria-selected=true]{background:var(--surface-card);color:var(--auth-ink);box-shadow:0 1px 5px #0002}
.auth-form{display:flex;flex-direction:column;gap:9px}.auth-form label{font-size:12px;font-weight:600;margin-top:4px}.auth-input{display:flex;align-items:center;gap:9px;min-height:48px;background:var(--auth-field);border:1px solid var(--auth-line);border-radius:12px;padding:0 13px;color:var(--auth-muted);margin-bottom:5px}.auth-input:focus-within{border-color:var(--auth-accent);box-shadow:0 0 0 3px rgba(194,94,64,.15)}.auth-input input{width:100%;min-width:0;height:46px;border:0;outline:0;background:transparent;color:var(--auth-ink);font:inherit;font-size:16px;user-select:text;-webkit-user-select:text}.auth-input input::placeholder{font-size:13px;color:var(--auth-muted)}.auth-send{flex-shrink:0;min-height:42px;border:0;background:none;color:var(--auth-accent);font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}.auth-sheet button:disabled{opacity:.5;cursor:default}.auth-sheet button:focus-visible{outline:3px solid var(--accent-terracotta);outline-offset:3px}
.auth-primary{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:48px;background:var(--auth-accent);border:0;border-radius:12px;color: var(--ink-inverse);font-size:14px;font-weight:600;cursor:pointer;margin-top:12px}.auth-error,.auth-notice{font-size:12px;line-height:1.6;padding:10px 12px;border-radius:9px;margin:2px 0 0;overflow-wrap:anywhere}.auth-error{background:var(--status-danger-bg);color:var(--status-danger)}.auth-notice{background:var(--accent-olive-bg);color:var(--accent-olive)}.auth-footnote{display:flex;align-items:center;justify-content:center;gap:6px;font-size:11px;color:var(--auth-muted);margin:20px 0 0;line-height:1.7}.auth-logout{display:flex;gap:7px;align-items:center;justify-content:center;width:100%;min-height:44px;background:transparent;color:var(--auth-muted);border:0;cursor:pointer;font-size:13px;margin-top:8px}.auth-spin{animation:auth-spin 1s linear infinite}@keyframes auth-spin{to{transform:rotate(360deg)}}
.auth-sheet-enter-active,.auth-sheet-leave-active{transition:opacity 200ms ease;will-change:opacity}.auth-sheet-enter-active .auth-sheet,.auth-sheet-leave-active .auth-sheet{transition:opacity 200ms ease,transform 200ms cubic-bezier(.32,.72,0,1);will-change:opacity,transform}.auth-sheet-enter-from,.auth-sheet-leave-to{opacity:0}.auth-sheet-enter-from .auth-sheet,.auth-sheet-leave-to .auth-sheet{opacity:0;transform:scale(.96) translateY(8px)}.auth-sheet-leave-active{pointer-events:none}.auth-message-enter-active,.auth-message-leave-active{transition:opacity 150ms ease}
@media(max-width:600px){.auth-sheet-enter-from .auth-sheet,.auth-sheet-leave-to .auth-sheet{transform:translateY(24px)}}.auth-message-enter-from,.auth-message-leave-to{opacity:0}
.auth-primary:hover:not(:disabled),.auth-primary:active:not(:disabled){background:var(--accent-hover)}.auth-secondary{width:100%;min-height:48px;margin-top:10px;border:1px solid var(--auth-line);border-radius:12px;background:var(--auth-field);color:var(--auth-muted);cursor:pointer;font:inherit;font-size:14px}.auth-password-hint{font-size:12px;color:var(--auth-muted);line-height:1.7}.auth-password-hint.valid{color:var(--accent-olive)}.auth-warning-emblem{margin-bottom:22px}.auth-warning-copy{margin-top:16px;font-size:14px;line-height:1.9}
@media(max-width:480px){.auth-overlay{align-items:flex-end;padding:16px 10px max(10px,env(safe-area-inset-bottom))}.auth-sheet{padding:25px 23px;border-radius:25px;max-height:calc(100dvh - 32px)}}

@media(prefers-reduced-motion:reduce){.auth-sheet-enter-active,.auth-sheet-leave-active,.auth-sheet-enter-active .auth-sheet,.auth-sheet-leave-active .auth-sheet,.auth-message-enter-active,.auth-message-leave-active{transition:none;will-change:auto}.auth-sheet-enter-from .auth-sheet,.auth-sheet-leave-to .auth-sheet{transform:none}.auth-spin{animation-duration:2s}}
</style>
