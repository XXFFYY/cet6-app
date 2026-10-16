<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { currentUser, updateProfile } from '../services/auth'
import { ImagePlus } from 'lucide-vue-next'
import { AVATAR_PRESETS } from '../services/avatars'
import { readAvatarSource } from '../services/avatarUpload'
import UserAvatar from './UserAvatar.vue'
import AvatarCropperModal from './AvatarCropperModal.vue'

const emit = defineEmits<{ close: []; saved: [] }>()
const nickname = ref(currentUser.value?.nickname || '')
const avatar = ref(currentUser.value?.avatar || '')
const customAvatar = ref(avatar.value.startsWith('data:image/') ? avatar.value : '')
const rawImageForCrop = ref('')
const uploading = ref(false), fileInput = ref<HTMLInputElement | null>(null)
const saving = ref(false), error = ref(''), sheet = ref<HTMLElement | null>(null)
const nicknameLength = computed(() => Array.from(nickname.value.trim()).length)
const valid = computed(() => nicknameLength.value >= 1 && nicknameLength.value <= 20)
let previousFocus: HTMLElement | null = null, background: HTMLElement | null = null
let previouslyInert = false, previousOverflow = ''
let disposed = false

async function uploadAvatar(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''
  if (!file || uploading.value || saving.value || rawImageForCrop.value) return
  uploading.value = true; error.value = ''
  try {
    const source = await readAvatarSource(file)
    if (!disposed) rawImageForCrop.value = source
  } catch (reason) {
    if (!disposed) error.value = reason instanceof Error ? reason.message : '图片处理失败，请重试'
  } finally { uploading.value = false }
}

function cancelCrop() { rawImageForCrop.value = '' }
function confirmCrop(croppedDataUrl: string) {
  customAvatar.value = croppedDataUrl; avatar.value = croppedDataUrl
  rawImageForCrop.value = ''; error.value = ''
}
watch(rawImageForCrop, async (source, previous) => {
  if (!source && previous) { await nextTick(); if (!disposed) sheet.value?.querySelector<HTMLButtonElement>('.upload-avatar')?.focus() }
})
function close() { if (!saving.value && !rawImageForCrop.value) emit('close') }
function keyboard(event: KeyboardEvent) {
  if (rawImageForCrop.value) return
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key !== 'Tab') return
  const elements = [...(sheet.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') || [])].filter(el => el.getClientRects().length && (el.getAttribute('type') !== 'radio' || (el as HTMLInputElement).checked || !avatar.value))
  const first = elements[0], last = elements[elements.length - 1]
  if (event.shiftKey && (document.activeElement === first || !sheet.value?.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && (document.activeElement === last || !sheet.value?.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
}
async function save() {
  if (saving.value || uploading.value || rawImageForCrop.value) return
  if (!valid.value) { error.value = '请输入 1–20 个字符的昵称'; return }
  saving.value = true; error.value = ''
  try { await updateProfile({ nickname: nickname.value.trim(), avatar: avatar.value }); emit('saved') }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '保存失败，请重试' }
  finally { saving.value = false }
}
watch(() => currentUser.value?.id, () => emit('close'))
onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement
  background = document.getElementById('app'); previouslyInert = background?.inert || false
  if (background) background.inert = true
  previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'
  document.addEventListener('keydown', keyboard)
  await nextTick(); sheet.value?.focus()
})
onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('keydown', keyboard)
  if (background) background.inert = previouslyInert
  document.body.style.overflow = previousOverflow
  previousFocus?.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="edit-profile-overlay" :aria-hidden="rawImageForCrop ? true : undefined" @click.self="close">
      <section ref="sheet" class="edit-profile-sheet" :inert="!!rawImageForCrop" role="dialog" :aria-modal="!rawImageForCrop" aria-labelledby="edit-profile-title" tabindex="-1" data-testid="edit-profile-modal" :aria-busy="saving || uploading">
        <h2 id="edit-profile-title">编辑个人信息</h2>
        <form novalidate @submit.prevent="save">
          <fieldset :disabled="saving || uploading">
            <legend>头像</legend>
            <div class="avatar-upload">
              <UserAvatar :avatar="avatar" :name="nickname || currentUser?.email" :size="72" />
              <button type="button" class="upload-avatar" @click="fileInput?.click()"><ImagePlus :size="18" />{{ uploading ? '处理中…' : '自定义上传' }}</button>
              <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="上传头像图片" @change="uploadAvatar" />
            </div>
            <div class="avatar-grid">
              <label v-if="customAvatar" class="avatar-option">
                <input v-model="avatar" type="radio" name="profile-avatar" :value="customAvatar" aria-label="自定义头像" />
                <UserAvatar :avatar="customAvatar" :size="54" />
              </label>
              <label v-for="preset in AVATAR_PRESETS" :key="preset.key" class="avatar-option">
                <input v-model="avatar" type="radio" name="profile-avatar" :value="preset.key" :aria-label="preset.label" />
                <UserAvatar :avatar="preset.key" :size="54" />
              </label>
            </div>
          </fieldset>
          <div class="nickname-label"><label for="profile-nickname">昵称</label><span id="nickname-limit">{{ nicknameLength }} / 20</span></div>
          <input id="profile-nickname" v-model="nickname" type="text" autocomplete="nickname" placeholder="给自己起个昵称" maxlength="20" required :disabled="saving" aria-describedby="nickname-limit" :aria-invalid="!!error && !valid" />
          <p v-if="error" class="edit-error" role="alert">{{ error }}</p>
          <div class="edit-actions"><button type="button" :disabled="saving" @click="close">取消</button><button type="submit" class="save-profile" :disabled="saving || uploading || !valid">{{ saving ? '保存中…' : '保存' }}</button></div>
        </form>
      </section>
    </div>
  </Teleport>
  <AvatarCropperModal v-if="rawImageForCrop" :image-src="rawImageForCrop" @cancel="cancelCrop" @confirm="confirmCrop" />
</template>

<style scoped>
.avatar-upload{display:flex;align-items:center;gap:20px;margin-bottom:22px}.upload-avatar{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:10px 14px;border:1px solid var(--border-whisper);border-radius:12px;background:var(--surface-muted);color:var(--ink-primary);font:inherit;font-size:13px;font-weight:600;cursor:pointer}.upload-avatar:focus-visible{outline:2px solid var(--accent-terracotta);outline-offset:3px}
.edit-profile-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px 16px;background:#2c261e52;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);color:var(--ink-primary);box-sizing:border-box}
.edit-profile-sheet{width:100%;max-width:400px;max-height:calc(100dvh - 40px);overflow:auto;padding:28px;border-radius:28px;border:1px solid var(--border-whisper);background:var(--surface-card);box-shadow:0 24px 70px #0002;outline:none;box-sizing:border-box;animation:profile-appear .2s ease-out}
h2{margin:0 0 28px;font-size:21px;font-weight:650;letter-spacing:-.5px}fieldset{padding:0;margin:0 0 26px;border:0;min-width:0}legend,.nickname-label label{font-size:13px;font-weight:600}legend{margin-bottom:16px}.avatar-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 10px}.avatar-option{position:relative;display:grid;place-items:center;cursor:pointer;min-height:60px}.avatar-option input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;height:100%;margin:0}.avatar-option .user-avatar{pointer-events:none;transition:box-shadow .15s,transform .15s}.avatar-option input:checked+.user-avatar{box-shadow:0 0 0 3px var(--surface-card),0 0 0 5px var(--accent-terracotta)}.avatar-option input:focus-visible+.user-avatar{outline:2px solid var(--accent-terracotta);outline-offset:6px}.avatar-option:active .user-avatar{transform:scale(.94)}.nickname-label{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}.nickname-label span{font-size:11px;color:var(--ink-muted);font-variant-numeric:tabular-nums}
#profile-nickname{box-sizing:border-box;width:100%;min-height:48px;padding:12px 14px;border:1px solid var(--border-whisper);border-radius:12px;background:var(--surface-muted);color:var(--ink-primary);font:inherit;font-size:16px;user-select:text;-webkit-user-select:text}#profile-nickname:focus{outline:2px solid var(--accent-terracotta);outline-offset:2px}.edit-error{font-size:12px;line-height:1.6;color:var(--accent-terracotta);margin:12px 0 0}.edit-actions{display:flex;gap:12px;margin-top:28px}.edit-actions button{flex:1;min-height:46px;border:0;border-radius:12px;background:var(--surface-muted);color:var(--ink-secondary);font:inherit;font-size:14px;font-weight:600;cursor:pointer}.edit-actions .save-profile{background:var(--accent-terracotta);color:var(--ink-inverse,#fff)}.edit-actions button:disabled,fieldset:disabled{opacity:.5;cursor:default}.edit-actions button:focus-visible{outline:2px solid var(--accent-terracotta);outline-offset:3px}
@keyframes profile-appear{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@media(max-width:600px){.edit-profile-overlay{align-items:flex-end;padding:12px 12px max(12px,env(safe-area-inset-bottom))}.edit-profile-sheet{border-radius:26px;padding:26px 24px;max-height:calc(100dvh - 24px)}}
@media(prefers-reduced-motion:reduce){.edit-profile-sheet{animation:none}.avatar-option .user-avatar{pointer-events:none;transition:none}}
</style>
