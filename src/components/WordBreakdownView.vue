<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bookmark, Check } from 'lucide-vue-next'
import { groupStudySenses, defaultStudyExamples } from '../services/shanbayStudyPresentation'
import StudyAudioButton from './StudyAudioButton.vue'
import { normalizeConfusingResult } from '../services/confusingWordsValidation'
import type { ConfusingWordVM } from '../types/confusingWords'
import type { StudyActionContext, StudyAudioVM, WordBreakdownVM } from '../types/shanbay'
const props = defineProps<{ word:string;confusing:ConfusingWordVM;context: StudyActionContext; data: WordBreakdownVM; threePassCount?:number;repeated:boolean; correcting: boolean; examplesExpanded: boolean; audio: StudyAudioVM; notebookStatus: 'idle' | 'saving' | 'saved' | 'error'; notebookHasBookContext: boolean; notebookMessage: string | null }>()
const emit = defineEmits<{ 'update:examplesExpanded': [value: boolean]; 'request-confusing-audio':[context:StudyActionContext,word:string];'request-example-audio': [context: StudyActionContext, exampleId: string]; 'request-stop-audio': []; 'request-add-notebook': [context: StudyActionContext] }>()
const confusingResult=computed(()=>normalizeConfusingResult(props.confusing.result,props.word))
const kindLabels={spelling:'形近辨析',meaning:'近义辨析',usage:'用法辨析'}
const meaningGroups = computed(()=>groupStudySenses(props.data.senses))
const hasFrequentSense = computed(()=>props.data.senses.some(sense=>sense.isExamFrequent))
const moreButton = ref<HTMLButtonElement | null>(null)
const previewExamples=computed(()=>defaultStudyExamples(props.data.examples))
const examples=computed(()=>props.examplesExpanded?props.data.examples:previewExamples.value)
const hiddenExampleCount=computed(()=>props.data.examples.length-previewExamples.value.length)
async function toggleExamples() {
  if (props.examplesExpanded && document.activeElement?.closest('.shanbay-example')) moreButton.value?.focus({ preventScroll: true })
  emit('update:examplesExpanded', !props.examplesExpanded)
}
</script>
<template>
  <section class="word-breakdown" aria-labelledby="study-breakdown-title">
    <h3 id="study-breakdown-title" tabindex="-1">词义与例句</h3>
    <div class="shanbay-meanings selectable-text"><p v-for="group in meaningGroups" :key="group.pos" :data-pos="group.pos"><span class="sense-pos">{{ group.pos?`[${group.pos}]`:'' }}</span><span class="sense-group"><template v-for="(sense,index) in group.senses" :key="index"><span v-if="index" class="sense-separator">；</span><span class="sense-definition" :class="{'is-exam-frequent':sense.isExamFrequent}" :data-exam-frequency="sense.examFrequency" :aria-label="sense.isExamFrequent?`${sense.definition}，${sense.examFrequency>0?'真题常考词义':'重点词义'}`:undefined">{{ sense.definition }}</span></template></span></p><p v-if="!data.senses.length">暂无释义</p></div>
    <p v-if="hasFrequentSense" class="sense-frequency-note">{{ data.frequency!==null && data.frequency>0?'虚线标记为真题常考词义':'虚线标记为重点词义' }}</p>
    <p class="shanbay-frequency">{{ data.frequency === null ? '考频未标注' : `真题义项考频 ${data.frequency}` }}<small> · 对应真题义项频次的最大值</small></p>
    <article v-for="example in examples" :key="example.id" class="shanbay-example" :data-example-id="example.id" :data-example-kind="example.kind"><header><div><p class="example-kind">{{ example.kind === 'exam' ? '真题例句' : '例句' }}</p><p v-if="example.kind==='exam' && example.sourceLabel && example.sourceLabel!=='扇贝标准例句'" class="example-source">{{ example.sourceLabel }}</p></div><StudyAudioButton :audio="audio" :audio-key="example.id" :available="example.hasRecording" :label="example.kind==='exam'?`播放真题例句原声 · ${example.sourceLabel || '当前例句'}`:'播放例句原声'" @play="emit('request-example-audio', context, example.id)" @stop="emit('request-stop-audio')" /></header><p data-testid="study-example-english" class="example-english selectable-text" lang="en"><template v-for="(part, index) in example.englishParts" :key="index"><mark v-if="part.isTarget" class="shanbay-target-word">{{ part.text }}</mark><span v-else>{{ part.text }}</span></template></p><p v-if="example.chinese" class="example-chinese selectable-text" lang="zh-CN">{{ example.chinese }}</p></article>
    <p v-if="!data.examples.length" class="study-notice">暂无例句</p>
    <button v-if="hiddenExampleCount > 0" ref="moreButton" class="more-examples-btn study-plain" :aria-expanded="examplesExpanded" @click="toggleExamples">{{ examplesExpanded ? '收起更多例句' : `更多例句（${hiddenExampleCount}）` }}</button>
    <section class="confusing-words-card" data-testid="confusing-words" aria-labelledby="confusing-words-title" :aria-busy="confusing.phase==='loading'">
      <h4 id="confusing-words-title">易混辨析</h4>
      <div v-if="confusing.phase==='loading'" class="confusing-skeleton" role="status" aria-label="正在加载易混词辨析"><i></i><i></i></div>
      <template v-else-if="confusingResult?.items.length">
        <article v-for="item in confusingResult.items" :key="item.confusedWith" class="confusing-item" :data-confused-with="item.confusedWith">
          <header><div><span class="confusing-kind">{{kindLabels[item.kind]}}</span><p class="confusing-pair"><span class="selectable-text" lang="en">{{word}}</span><span class="confusing-versus" aria-hidden="true">vs</span><strong class="confusing-comparison selectable-text" lang="en">{{item.confusedWith}}</strong><span v-if="item.confusedDefinition" class="confusing-definition selectable-text">{{item.confusedDefinition}}</span></p></div><StudyAudioButton :audio="audio" :audio-key="`confusing:${context.vocabularyId}:${item.confusedWith}`" :label="`播放 ${item.confusedWith} 原声`" @play="emit('request-confusing-audio',context,item.confusedWith)" /></header>
          <p class="confusing-distinction selectable-text">{{item.distinction}}</p><p v-if="item.commonUsage" class="confusing-usage selectable-text"><span>常考搭配</span> {{item.commonUsage}}</p>
        </article>
      </template>
      <p v-else class="confusing-empty" role="status">{{confusingResult?'考纲内无明显易混词':'暂无辨析'}}</p>
    </section>
    <button class="add-shanbay-notebook study-button" :class="{ 'is-saved': notebookStatus === 'saved' }" :disabled="notebookStatus === 'saving' || notebookStatus === 'saved'" :aria-busy="notebookStatus === 'saving'" :aria-label="notebookStatus === 'saved' ? notebookHasBookContext ? '已加入生词本' : '已在生词本' : '加入生词本'" @click="emit('request-add-notebook', context)"><span class="study-button-visual"><Check v-if="notebookStatus === 'saved'" :size="18" aria-hidden="true" /><Bookmark v-else :size="18" aria-hidden="true" />{{ notebookStatus === 'saved' ? notebookHasBookContext ? '已加入生词本' : '已在生词本' : notebookStatus === 'saving' ? '正在加入…' : '加入生词本' }}</span></button>
    <button v-if="notebookStatus === 'saved' && !notebookHasBookContext" class="study-plain" :disabled="correcting" @click="emit('request-add-notebook', context)">补充词书语境</button>
    <p v-if="notebookMessage" :class="notebookStatus === 'error' ? 'study-error' : 'study-notice'" role="status">{{ notebookMessage }}</p>
  </section>
</template>
<style scoped>
.confusing-words-card{margin:20px 0;padding:16px;background:var(--study-surface-2);border:1px solid var(--study-border);border-radius:16px;min-width:0;overflow-wrap:anywhere;}
.confusing-words-card h4{margin:0 0 12px;font-size:var(--study-footnote-size);font-weight:600;line-height:1.4;}
.confusing-definition{font-family:var(--study-font-sans);font-size:var(--study-footnote-size);color:var(--study-secondary-label);line-height:1.5;}.confusing-item+.confusing-item{margin-top:16px;padding-top:16px;border-top:1px solid var(--study-border);}
.confusing-item header{display:flex;align-items:center;justify-content:space-between;gap:8px;}.confusing-item header>div:first-child{min-width:0;}
.confusing-kind{display:inline-block;padding:3px 7px;border-radius:6px;background:var(--study-fill);color:var(--study-secondary-label);font-size:var(--study-caption-size);line-height:1.3;}
.confusing-pair{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px;margin-top:8px;font-family:var(--study-font-serif);font-size:var(--study-body-size);line-height:1.5;}.confusing-versus{color:var(--study-tertiary-label);font:400 var(--study-caption-size)/1.5 var(--study-font-sans);}.confusing-comparison{color:var(--study-link);}
.confusing-distinction{margin-top:10px;font-size:var(--study-footnote-size);line-height:1.65;}.confusing-usage,.confusing-empty{font-size:var(--study-caption-size);line-height:1.6;color:var(--study-secondary-label);}.confusing-usage{margin-top:8px;}.confusing-usage>span{font-weight:600;}
.confusing-skeleton{display:grid;gap:10px;padding:4px 0;}.confusing-skeleton i{display:block;width:100%;height:12px;border-radius:6px;background:var(--study-fill);animation:confusing-pulse 1.3s ease-in-out infinite;}.confusing-skeleton i:last-child{width:72%;}
@keyframes confusing-pulse{50%{opacity:.4;}}@media(prefers-reduced-motion:reduce){.confusing-skeleton i{animation:none;}}
.word-breakdown h3 { font-size:calc(var(--study-body-size) * 20 / 17); line-height:1.25; font-weight:600; margin:8px 0 12px; outline:none; }
.shanbay-meanings { display:grid; gap:12px; font-size:var(--study-body-size); line-height:1.53; overflow-wrap:anywhere; }.shanbay-meanings p {display:flex;align-items:baseline;gap:10px;}.sense-pos {flex-shrink:0;color:var(--study-secondary-label);font-size:var(--study-footnote-size);}.sense-group {min-width:0;color:var(--study-secondary-label);}.sense-definition.is-exam-frequent {border-bottom:1.5px dashed var(--study-label);font-size:calc(100% + 1px);font-weight:600;color:var(--study-label);}.sense-frequency-note {font-size:var(--study-caption-size);color:var(--study-tertiary-label);line-height:1.5;margin:10px 0 16px;}.shanbay-frequency { margin:24px 0 16px; color:var(--study-secondary-label); font-size:var(--study-footnote-size); line-height:1.4; }.shanbay-frequency small { font-size:inherit; }
.shanbay-example { background:var(--study-surface-2); border:1px solid var(--study-border); border-radius:16px; padding:16px; margin-bottom:16px; }.shanbay-example header { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; margin-bottom:12px; }.shanbay-example header > div:first-child { min-width:0; }.example-kind { font-size:var(--study-caption-size); font-weight:600; margin-bottom:4px; }.example-source { color:var(--study-secondary-label); font-size:var(--study-footnote-size); line-height:1.4; overflow-wrap:anywhere; }.example-english { font-family:var(--study-font-serif);font-size:.9375rem; line-height:1.55; overflow-wrap:anywhere; }.example-chinese { font-size:.8125rem; line-height:1.5625; color:var(--study-secondary-label); margin-top:8px; overflow-wrap:anywhere; }.shanbay-target-word { color:var(--study-label); background:var(--study-highlight); font-weight:600; text-decoration:underline; text-decoration-thickness:1px; text-underline-offset:3px; }.shanbay-example:last-of-type {margin-bottom:0;}.more-examples-btn {display:block;margin:16px 0 0;}.add-shanbay-notebook { width:100%; min-height:50px; font-size:var(--study-body-size); }.word-breakdown > .study-notice { margin-top:12px; }.word-breakdown .is-saved { color:var(--study-label); background:var(--study-fill); }[data-large-text="true"] .example-english {font-size:var(--study-subhead-size);}[data-large-text="true"] .example-chinese {font-size:var(--study-footnote-size);}
</style>
