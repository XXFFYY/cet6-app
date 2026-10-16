<script setup lang="ts">
import { activateEnteringModal, deactivateLeavingModal } from '../services/modalMotion'
import type { WordEntry } from '../services/storage'
import type { ReviewResumeState } from '../stores/paperStore'
import VocabularyReviewModal from './VocabularyReviewModal.vue'
import ShanbayStudyModal from './ShanbayStudyModal.vue'
import BookContextPreview from './BookContextPreview.vue'
defineProps<{ reviewWords:WordEntry[]|null; early:boolean; resume:ReviewResumeState|null; coreOpen:boolean; preview:WordEntry|null }>()
const emit=defineEmits<{ 'close-review':[]; reviewed:[entry:WordEntry]; context:[]; notebook:[]; 'close-preview':[] }>()
</script>
<template>
  <VocabularyReviewModal v-if="reviewWords" :words="reviewWords" :is-early="early" :resume-state="resume" @close="emit('close-review')" @reviewed="emit('reviewed',$event)" @context="emit('context')" />
  <Teleport to="body">
    <Transition name="study-workspace" appear @before-enter="activateEnteringModal" @before-leave="deactivateLeavingModal">
      <ShanbayStudyModal v-if="!reviewWords && coreOpen" @notebook="emit('notebook')" />
    </Transition>
  </Teleport>
  <BookContextPreview v-if="!reviewWords && !coreOpen && preview?.bookContext" :word="preview.word" :context="preview.bookContext" @close="emit('close-preview')" />
</template>
