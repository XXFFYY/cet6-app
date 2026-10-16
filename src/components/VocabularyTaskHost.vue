<script setup lang="ts">
import type { WordEntry } from '../services/storage'
import type { ReviewResumeState } from '../stores/paperStore'
import VocabularyReviewModal from './VocabularyReviewModal.vue'
import ShanbayStudyModal from './ShanbayStudyModal.vue'
import BookContextPreview from './BookContextPreview.vue'
import VocabularyWordDetailModal from './VocabularyWordDetailModal.vue'
import type { ShanbayWord } from '../types/shanbay'
defineProps<{ reviewWords:WordEntry[]|null; early:boolean; resume:ReviewResumeState|null; coreOpen:boolean; preview:WordEntry|null; definitionWord?:ShanbayWord|null }>()
const emit=defineEmits<{ 'close-review':[]; reviewed:[entry:WordEntry]; context:[]; notebook:[]; 'close-preview':[]; 'close-definition':[] }>()
</script>
<template>
  <VocabularyReviewModal v-if="reviewWords" :words="reviewWords" :is-early="early" :resume-state="resume" @close="emit('close-review')" @reviewed="emit('reviewed',$event)" @context="emit('context')" />
  <ShanbayStudyModal v-else-if="coreOpen" @notebook="emit('notebook')" />
  <VocabularyWordDetailModal v-else-if="definitionWord" :word="definitionWord" @close="emit('close-definition')" />
  <BookContextPreview v-else-if="preview?.bookContext" :word="preview.word" :context="preview.bookContext" @close="emit('close-preview')" />
</template>
