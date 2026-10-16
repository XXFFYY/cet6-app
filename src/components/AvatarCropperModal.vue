<script setup lang="ts">
import { activateEnteringModal, deactivateLeavingModal } from '../services/modalMotion'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Minus, Plus, RotateCcw } from 'lucide-vue-next'
import { cropImageSize, gestureCrop, INITIAL_CROP, renderCroppedAvatar, transformCrop, type CropPoint } from '../services/avatarCrop'

const props = defineProps<{ imageSrc: string }>()
const emit = defineEmits<{ cancel: []; confirm: [croppedDataUrl: string] }>()
const sheet = ref<HTMLElement | null>(null), stage = ref<HTMLElement | null>(null)
const image = ref<HTMLImageElement | null>(null), ready = ref(false), exporting = ref(false), error = ref('')
const dimensions = ref({ width: 1, height: 1 }), crop = ref({ ...INITIAL_CROP })
const pointers = new Map<number, CropPoint>(), dragging = ref(false)
const imageStyle = computed(() => {
  const size = cropImageSize(dimensions.value, crop.value.zoom)
  return { width: `${size.width * 100}%`, height: `${size.height * 100}%`,
    left: `${50 + crop.value.offsetX * 100}%`, top: `${50 + crop.value.offsetY * 100}%` }
})
let previousFocus: HTMLElement | null = null, disposed = false

watch(() => props.imageSrc, async source => {
  ready.value = false; error.value = ''; pointers.clear(); dragging.value = false
  crop.value = { ...INITIAL_CROP }
  if (!source) { releaseControls(); return }
  previousFocus = document.activeElement as HTMLElement
  document.addEventListener('keydown', keyboard)
  await nextTick()
  if (!disposed && props.imageSrc === source && image.value) {
    image.value.src = source
    stage.value?.addEventListener('wheel', wheel, { passive: false })
    sheet.value?.focus({ preventScroll: true })
  }
}, { immediate: true })

function loaded() {
  const img = image.value
  if (!img?.naturalWidth || !img.naturalHeight) { failed(); return }
  dimensions.value = { width: img.naturalWidth, height: img.naturalHeight }
  ready.value = true
}
function failed() { ready.value = false; error.value = '无法打开这张图片，请选择其他图片' }
function point(event: PointerEvent | WheelEvent): CropPoint {
  const bounds = stage.value!.getBoundingClientRect()
  return { x: (event.clientX - bounds.left) / bounds.width - 0.5, y: (event.clientY - bounds.top) / bounds.height - 0.5 }
}
function pointerDown(event: PointerEvent) {
  if (!ready.value || exporting.value || (event.pointerType === 'mouse' && event.button !== 0) || pointers.size >= 2) return
  stage.value?.focus({ preventScroll: true })
  stage.value?.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, point(event)); dragging.value = true
}
function pointerMove(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return
  const before = [...pointers.values()]
  pointers.set(event.pointerId, point(event))
  crop.value = gestureCrop(dimensions.value, crop.value, before, [...pointers.values()])
}
function pointerEnd(event: PointerEvent) {
  pointers.delete(event.pointerId); dragging.value = pointers.size > 0
  if (stage.value?.hasPointerCapture(event.pointerId)) stage.value.releasePointerCapture(event.pointerId)
}
function zoom(value: number, anchor?: CropPoint) {
  if (!ready.value || exporting.value) return
  crop.value = transformCrop(dimensions.value, crop.value, value, anchor)
}
function wheel(event: WheelEvent) {
  event.preventDefault()
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.value!.clientHeight : 1)
  zoom(crop.value.zoom * Math.exp(-delta * 0.002), point(event))
}
function reset() { crop.value = { ...INITIAL_CROP }; pointers.clear(); dragging.value = false }
function cancel() { if (!exporting.value) emit('cancel') }
async function confirm() {
  if (!ready.value || exporting.value || !image.value) return
  exporting.value = true; error.value = ''
  try { emit('confirm', renderCroppedAvatar(image.value, crop.value)) }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '裁剪失败，请重试' }
  finally { exporting.value = false }
}
function keyboard(event: KeyboardEvent) {
  if (!props.imageSrc) return
  if (event.key === 'Escape') { event.preventDefault(); cancel(); return }
  if (event.key === 'Tab') {
    const controls = [...(sheet.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]') || [])].filter(el => el.getClientRects().length)
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && (document.activeElement === first || !sheet.value?.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || !sheet.value?.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
  }
  if (document.activeElement !== stage.value || !ready.value) return
  const pan: Record<string, CropPoint> = { ArrowLeft: { x: -.025, y: 0 }, ArrowRight: { x: .025, y: 0 }, ArrowUp: { x: 0, y: -.025 }, ArrowDown: { x: 0, y: .025 } }
  if (pan[event.key]) { event.preventDefault(); crop.value = transformCrop(dimensions.value, crop.value, crop.value.zoom, { x: 0, y: 0 }, pan[event.key]) }
  else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(crop.value.zoom + .1) }
  else if (event.key === '-') { event.preventDefault(); zoom(crop.value.zoom - .1) }
  else if (event.key === 'Home') { event.preventDefault(); reset() }
}
function releaseControls() {
  stage.value?.removeEventListener('wheel', wheel)
  document.removeEventListener('keydown', keyboard)
  void nextTick(() => {
    const target = document.querySelector<HTMLElement>('.edit-profile-sheet .upload-avatar') || previousFocus
    if (target?.isConnected && !target.closest('[inert]')) target.focus({ preventScroll: true })
  })
}
onBeforeUnmount(() => { disposed = true; pointers.clear(); releaseControls() })

</script>

<template>
  <Teleport to="body">
    <Transition name="crop-modal" @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal" appear>
    <div v-if="imageSrc" :inert="!imageSrc" class="avatar-crop-overlay" @click.self="cancel">
      <section ref="sheet" class="avatar-crop-sheet" role="dialog" aria-modal="true" aria-labelledby="avatar-crop-title" aria-describedby="avatar-crop-help" tabindex="-1" data-testid="avatar-cropper-modal" :aria-busy="!ready && !error || exporting">
        <header><h2 id="avatar-crop-title">裁剪头像</h2><button type="button" class="crop-reset" aria-label="重置裁剪" :disabled="!ready || exporting" @click="reset"><RotateCcw :size="17" /></button></header>
        <p id="avatar-crop-help">拖动调整位置，缩放找到合适的画面</p>
        <div class="crop-stage-shell">
          <div ref="stage" class="crop-stage" :class="{ 'is-dragging': dragging }" role="group" aria-label="圆形头像取景框" aria-describedby="avatar-crop-keyboard" tabindex="0" data-testid="avatar-crop-stage"
            @pointerdown.prevent="pointerDown" @pointermove.prevent="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerEnd" @lostpointercapture="pointerEnd" @dragstart.prevent>
            <img ref="image" :style="imageStyle" :class="{ 'is-ready': ready }" alt="" draggable="false" @load="loaded" @error="failed" />
            <div class="crop-circle" aria-hidden="true"></div>
            <span v-if="!ready && !error" class="crop-loading" role="status">正在载入图片…</span>
          </div>
        </div>
        <p id="avatar-crop-keyboard" class="crop-sr-only">可拖动、滚轮或双指缩放；聚焦取景框后可用方向键移动，加减键缩放，Home 键重置。</p>
        <div class="crop-zoom-controls">
          <button type="button" aria-label="缩小头像" :disabled="!ready || exporting || crop.zoom <= 1" @click="zoom(crop.zoom - .1)"><Minus :size="19" /></button>
          <input aria-label="头像缩放" type="range" min="1" max="3" step="0.001" :value="crop.zoom" :aria-valuetext="`${crop.zoom.toFixed(2)} 倍`" :disabled="!ready || exporting" @input="zoom(Number(($event.target as HTMLInputElement).value))" />
          <button type="button" aria-label="放大头像" :disabled="!ready || exporting || crop.zoom >= 3" @click="zoom(crop.zoom + .1)"><Plus :size="19" /></button>
          <output>{{ crop.zoom.toFixed(2) }}×</output>
        </div>
        <p v-if="error" class="crop-error" role="alert">{{ error }}</p>
        <footer><button type="button" :disabled="exporting" @click="cancel">取消</button><button type="button" class="crop-confirm" :disabled="!ready || exporting" @click="confirm">{{ exporting ? '处理中…' : '确认裁剪' }}</button></footer>
      </section>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.avatar-crop-overlay{position:fixed;inset:0;z-index:10010;display:flex;align-items:center;justify-content:center;padding:20px 16px max(20px,env(safe-area-inset-bottom));background:#17181c80;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);color:var(--ink-primary);overscroll-behavior:contain}
.avatar-crop-sheet{width:100%;max-width:420px;max-height:calc(100dvh - 40px);overflow:auto;padding:24px;border:1px solid var(--border-whisper);border-radius:28px;background:var(--surface-card);box-shadow:0 24px 80px #0003;outline:none}
header{display:flex;align-items:center;justify-content:space-between;gap:12px}h2{margin:0;font-size:21px;font-weight:650;letter-spacing:-.5px}button{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;border:0;border-radius:12px;background:var(--surface-muted);color:var(--ink-secondary);font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}.crop-reset{background:transparent;color:var(--ink-muted)}#avatar-crop-help{margin:4px 0 22px;color:var(--ink-muted);font-size:13px;line-height:1.6}
.crop-stage-shell{overflow:hidden;border-radius:18px;background:#e6e6e8;padding:28px}.crop-stage{position:relative;width:100%;aspect-ratio:1;outline:none;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;isolation:isolate}.crop-stage.is-dragging{cursor:grabbing}.crop-stage img{position:absolute;max-width:none;max-height:none;transform:translate(-50%,-50%);object-fit:fill;pointer-events:none;opacity:0;background:#fff;will-change:left,top,width,height}.crop-stage img.is-ready{opacity:1}.crop-circle{position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 100vmax #0a0b106b,inset 0 0 0 1.5px #ffffffe6,0 0 0 1px #0000001a;pointer-events:none}.crop-stage:focus-visible .crop-circle{outline:3px solid var(--accent-blue);outline-offset:4px}.crop-loading{position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:13px;pointer-events:none}
.crop-zoom-controls{display:flex;align-items:center;gap:8px;margin:18px 0 4px}.crop-zoom-controls button{background:transparent}.crop-zoom-controls input{flex:1;min-width:0;height:44px;margin:0;accent-color:var(--accent-terracotta);cursor:pointer;touch-action:pan-y}.crop-zoom-controls output{min-width:44px;text-align:right;font-size:12px;color:var(--ink-muted);font-variant-numeric:tabular-nums}footer{display:flex;gap:12px;margin-top:20px}footer button{flex:1;min-height:48px;font-size:14px;font-weight:600}.crop-confirm{background:var(--accent-terracotta);color:var(--ink-inverse)}button:disabled{opacity:.4;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid var(--accent-terracotta);outline-offset:3px}.crop-error{margin-top:12px;color:var(--status-danger);font-size:13px;line-height:1.6}.crop-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:root[data-theme="dark"] .crop-stage-shell{background:#161618}
.crop-modal-enter-active,.crop-modal-leave-active{transition:opacity 200ms ease;will-change:opacity}
.crop-modal-enter-active .avatar-crop-sheet,.crop-modal-leave-active .avatar-crop-sheet{transition:opacity 200ms ease,transform 200ms cubic-bezier(.32,.72,0,1);will-change:opacity,transform}
.crop-modal-enter-from,.crop-modal-leave-to{opacity:0}
.crop-modal-enter-from .avatar-crop-sheet,.crop-modal-leave-to .avatar-crop-sheet{opacity:0;transform:scale(.96) translateY(8px)}
.crop-modal-leave-active{pointer-events:none}
@media(max-width:600px){.crop-modal-enter-from .avatar-crop-sheet,.crop-modal-leave-to .avatar-crop-sheet{transform:translateY(24px)}}
@media(max-width:600px){.avatar-crop-overlay{align-items:flex-end;padding:12px 12px max(12px,env(safe-area-inset-bottom))}.avatar-crop-sheet{padding:22px 20px;border-radius:26px;max-height:calc(100dvh - 24px)}.crop-stage-shell{padding:24px}}
@media(max-height:600px){.crop-stage-shell{max-width:240px;margin:0 auto;padding:18px}#avatar-crop-help{margin-bottom:12px}.crop-zoom-controls{margin-top:10px}footer{margin-top:12px}}
@media(prefers-reduced-motion:reduce){.crop-modal-enter-active,.crop-modal-leave-active,.crop-modal-enter-active .avatar-crop-sheet,.crop-modal-leave-active .avatar-crop-sheet{transition:none;will-change:auto}.crop-modal-enter-from .avatar-crop-sheet,.crop-modal-leave-to .avatar-crop-sheet{transform:none}}
</style>
