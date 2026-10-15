import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { VocabularyHubState } from '../types/vocabularyHub'
import { DEFAULT_STUDY_RATIO, STUDY_RATIO_KEY, validStudyRatio, type ShanbayStudyRatio } from '../services/shanbay'
const key = 'cet6-vocabulary-hub-v1'
const defaults = (): VocabularyHubState => ({ version:1, activeTrack:'core', notebook:{ query:'', filter:'all', stage:null, batchSize:15, anchor:{offset:0,scrollTop:0} }, core:{query:'',filter:'all',batchSize:20,page:0,anchor:{offset:0,scrollTop:0}} })
export function normalizeVocabularyHub(value: unknown): VocabularyHubState {
  const next=defaults(), data=value as Partial<VocabularyHubState> | null
  if (!data || data.version !== 1) return next
  if (data.activeTrack === 'core' || data.activeTrack === 'notebook') next.activeTrack=data.activeTrack
  for (const track of ['notebook','core'] as const) {
    const entry=data[track]; if (!entry) continue
    next[track].query=typeof entry.query === 'string' ? entry.query.slice(0,500) : ''
    if (['all','learning','mastered',track==='core'?'unlearned':'due'].includes(entry.filter)) next[track].filter=entry.filter as never
    if ((track==='core'?[10,15,20,30,40]:[5,10,15,20,30,40]).includes(entry.batchSize)) next[track].batchSize=entry.batchSize
    const anchor=entry.anchor
    // Pixel offsets only make sense with a word in a contextual return snapshot.
    if (anchor && typeof anchor.id==='string' && anchor.id.trim() && Number.isFinite(anchor.offset) && Number.isFinite(anchor.scrollTop) && anchor.scrollTop>=0) next[track].anchor={id:anchor.id,offset:anchor.offset,scrollTop:anchor.scrollTop}
  }
  if (Number.isInteger(data.notebook?.stage) && data.notebook!.stage!>=0 && data.notebook!.stage!<=6) next.notebook.stage=data.notebook!.stage!
  if (Number.isInteger(data.core?.page) && data.core!.page>=0) next.core.page=data.core!.page
  return next
}
export const useVocabularyHubStore=defineStore('vocabularyHub',()=>{
  const state=ref(defaults())
  const studyRatio=ref<ShanbayStudyRatio>(DEFAULT_STUDY_RATIO)
  try { const saved=localStorage.getItem(STUDY_RATIO_KEY);if(validStudyRatio(saved))studyRatio.value=saved } catch {}
  watch(studyRatio,value=>{try{localStorage.setItem(STUDY_RATIO_KEY,value)}catch{}},{flush:'sync',immediate:true})
  function setStudyRatio(value:ShanbayStudyRatio){if(validStudyRatio(value))studyRatio.value=value}
  try {
    const saved=localStorage.getItem(key)
    if(saved) {
      state.value=normalizeVocabularyHub(JSON.parse(saved)); state.value.activeTrack='core'
      // Cold browsing keeps preferences; contextual return positions are in memory.
      state.value.core.anchor={offset:0,scrollTop:0};state.value.notebook.anchor={offset:0,scrollTop:0}
    }
    else for(const [track,preference] of [['notebook','cet6-vocabulary-batch-size'],['core','cet6-shanbay-batch-size']] as const) {
      const size=Number(localStorage.getItem(preference));if((track==='core'?[10,15,20,30,40]:[5,10,15,20,30,40]).includes(size))state.value[track].batchSize=size
    }
  }catch{}
  watch(state,value=>{try{localStorage.setItem(key,JSON.stringify(value));localStorage.setItem('cet6-vocabulary-batch-size',String(value.notebook.batchSize));localStorage.setItem('cet6-shanbay-batch-size',String(value.core.batchSize));}catch{}},{deep:true})
  function restore(value:VocabularyHubState){state.value=normalizeVocabularyHub(value)}
  function snapshot():VocabularyHubState{return JSON.parse(JSON.stringify(state.value))}
  return {state,restore,snapshot,studyRatio,setStudyRatio}
})
