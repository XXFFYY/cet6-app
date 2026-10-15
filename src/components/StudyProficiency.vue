<script setup lang="ts">
import { computed } from 'vue'
const props=defineProps<{value:number}>()
const level=computed(()=>Math.min(4,Math.max(0,Math.floor(props.value))))
</script>
<template><div class="study-proficiency" data-testid="study-proficiency" role="img" :aria-label="`熟练度 ${level} / 4`"><span class="proficiency-label" aria-hidden="true">熟练度 {{ level }} / 4</span><span class="proficiency-cells" aria-hidden="true"><i v-for="index in 4" :key="index" :class="{'is-filled':index<=level}"></i></span></div></template>
<style scoped>
.study-proficiency{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 12px;color:var(--study-secondary-label);font-size:var(--study-caption-size);line-height:1.5;margin-top:16px;}.proficiency-cells{display:flex;gap:4px;}.proficiency-cells i{width:22px;height:5px;border-radius:4px;background:var(--study-surface-3);}.proficiency-cells .is-filled{background:var(--study-good);}
</style>
