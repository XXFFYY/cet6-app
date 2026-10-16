<script setup lang="ts">
import { computed } from 'vue'
import { groupDefinitionsByPos, type DefinitionItem, type MeaningSelectionSource } from '../services/dictionary'

const props = defineProps<{ definitions: DefinitionItem[]; selectionSource: MeaningSelectionSource }>()

const groupedList = computed(() => {
  const groups = groupDefinitionsByPos(props.definitions)
  // 如果某个词性组包含当前选中的语境义，将该词性组排在最前
  return [
    ...groups.filter(g => g.hasCurrent),
    ...groups.filter(g => !g.hasCurrent)
  ]
})
</script>

<template>
  <ul class="definition-list" aria-label="词汇义项">
    <li
      v-for="(group, groupIndex) in groupedList"
      :key="groupIndex"
      class="definition-item"
      :class="{ 'is-current': group.hasCurrent }"
    >
      <span v-if="group.hasCurrent" class="current-sense-badge">{{ selectionSource === 'context' ? '当前语境义' : '默认义' }}</span>
      <div class="definition-text selectable-text">
        <span v-if="group.pos" class="definition-pos">{{ group.pos }}</span>
        <span class="definition-senses">
          <template v-for="(sense, senseIndex) in group.senses" :key="senseIndex">
            <strong v-if="sense.isCurrent" class="definition-meaning current-meaning">{{ sense.meaning }}</strong>
            <span v-else class="definition-meaning">{{ sense.meaning }}</span>
            <span v-if="senseIndex < group.senses.length - 1" class="sense-sep">；</span>
          </template>
        </span>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.definition-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; width: 100%; }
.definition-item { padding: 6px 8px; border-left: 3px solid transparent; border-radius: 5px; font-size: 12px; line-height: 1.55; color: var(--ink-secondary, #57534e); overflow-wrap: anywhere; }
.definition-item.is-current { background: var(--accent-amber-bg); border-left-color: var(--accent-amber); color: var(--accent-amber); font-size: 13px; }
.definition-text { display: block; }
.definition-pos { margin-right: 5px; font-weight: 600; }
.is-current .definition-pos { font-weight: 700; }
.definition-senses { display: inline; }
.current-meaning { font-weight: 700; color: var(--accent-amber); text-decoration: underline; text-decoration-color: var(--accent-amber); }
.sense-sep { color: var(--ink-muted, #a8a29e); margin: 0 1px; }
.current-sense-badge { display: inline-block; margin-bottom: 3px; font-size: 10px; font-weight: 600; color: var(--accent-amber); }
</style>
