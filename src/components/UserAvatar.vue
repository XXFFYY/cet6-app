<script setup lang="ts">
import { computed } from 'vue'
import { avatarPreset } from '../services/avatars'

const props = withDefaults(defineProps<{ avatar?: string; name?: string; size?: number }>(), { size: 28 })
const preset = computed(() => avatarPreset(props.avatar))
const imageSource = computed(() => /^(?:data:image\/|https?:\/\/|\/)/i.test(props.avatar || ''))
const initial = computed(() => Array.from(props.name?.trim() || '?')[0]?.toUpperCase())
</script>

<template>
  <span class="user-avatar" aria-hidden="true" :data-avatar="imageSource ? 'custom' : preset?.key || 'initial'" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * .42}px`, background: preset?.background, color: preset?.foreground }">
    <img v-if="imageSource" :src="props.avatar" alt="Avatar" class="custom-avatar-img" />
    <svg v-else-if="preset" viewBox="0 0 64 64" fill="none">
      <path v-if="avatar === 'clay'" d="M15 51V29a17 17 0 0 1 34 0v22H39V29a7 7 0 0 0-14 0v22Z" fill="currentColor" />
      <g v-else-if="avatar === 'sage'" fill="currentColor"><circle cx="43" cy="20" r="7" opacity=".5" /><path d="M5 48 25 20l17 28Z" /><path d="m26 48 15-19 18 19Z" opacity=".55" /></g>
      <g v-else-if="avatar === 'ocean'" stroke="currentColor" stroke-width="6" stroke-linecap="round"><path d="M12 22q10-10 20 0t20 0M12 34q10-10 20 0t20 0" /><path d="M12 46q10-10 20 0t20 0" opacity=".5" /></g>
      <g v-else-if="avatar === 'sand'" fill="currentColor"><circle cx="32" cy="29" r="15" /><path d="M10 43h44v5H10Z" opacity=".55" /><path d="M18 52h28v3H18Z" opacity=".3" /></g>
      <g v-else-if="avatar === 'iris'" fill="currentColor"><ellipse cx="32" cy="32" rx="11" ry="23" transform="rotate(45 32 32)" /><ellipse cx="32" cy="32" rx="11" ry="23" transform="rotate(-45 32 32)" opacity=".65" /><circle cx="32" cy="32" r="5" fill="var(--avatar-paper,#fff)" /></g>
      <path v-else-if="avatar === 'rose'" d="M43 12a23 23 0 1 0 9 35 23 23 0 0 1-9-35Z" fill="currentColor" />
      <g v-else-if="avatar === 'slate'" fill="currentColor"><rect x="13" y="13" width="27" height="27" rx="8" /><rect x="27" y="27" width="24" height="24" rx="7" opacity=".5" /></g>
      <path v-else d="m32 9 7 16 16 7-16 7-7 16-7-16-16-7 16-7Z" fill="currentColor" />
    </svg>
    <template v-else>{{ initial }}</template>
  </span>
</template>

<style scoped>
.custom-avatar-img{display:block;object-fit:cover;width:100%;height:100%}
.user-avatar{display:inline-grid;place-items:center;flex-shrink:0;border-radius:50%;overflow:hidden;background:var(--accent-terracotta-bg);color:var(--accent-terracotta);font-family:var(--font-serif);font-weight:650;line-height:1;box-shadow:inset 0 0 0 1px #00000006}.user-avatar svg{display:block;width:100%;height:100%}
</style>
