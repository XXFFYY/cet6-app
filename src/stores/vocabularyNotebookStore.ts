import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { getVocabularyList, normalizeVocabularyKey, VOCABULARY_CHANGED_EVENT, type WordEntry } from '../services/storage'
import { summarizeVocabulary } from '../services/ebbinghaus'
import type { ShanbayWord } from '../types/shanbay'
export const normalizeExactWord=normalizeVocabularyKey
export const useVocabularyNotebookStore=defineStore('vocabularyNotebook',()=>{
  const words=shallowRef<WordEntry[]>([]),loading=ref(true),error=ref(''),now=ref(Date.now())
  let requestId=0,consumers=0,timer:ReturnType<typeof setInterval>|undefined
  const stats=computed(()=>summarizeVocabulary(words.value,now.value))
  const byWord=computed(()=>new Map(words.value.map(entry=>[normalizeExactWord(entry.word),entry])))
  function hasWord(text:string){return byWord.value.has(normalizeExactWord(text))}
  const byBook=computed(()=>{
    const map=new Map<string,WordEntry>()
    for(const entry of words.value)for(const context of entry.bookContexts || (entry.bookContext?[entry.bookContext]:[]))map.set(`${context.bookId}:${context.vocabularyId}`,entry)
    return map
  })
  function membership(word:ShanbayWord,bookId='dxyqi'){
    const associated=byBook.value.get(`${bookId}:${word.vocabulary_id}`)
    const entry=associated || byWord.value.get(normalizeExactWord(word.word))
    return {entry,saved:!!entry,associated:!!associated}
  }
  async function refresh(){const version=++requestId;try{const entries=await getVocabularyList();if(version!==requestId)return;words.value=entries;now.value=Date.now();error.value='';}catch{if(version===requestId)error.value='生词本读取失败，请重试。已有记录保留。';}finally{if(version===requestId)loading.value=false;}}
  function apply(entry:WordEntry){requestId++;words.value=words.value.map(word=>word.word===entry.word?entry:word);now.value=Date.now();}
  function visible(){if(!document.hidden)void refresh()}
  function notify(){void refresh()}
  function connect(){
    if(++consumers===1){void refresh();window.addEventListener(VOCABULARY_CHANGED_EVENT,notify);window.addEventListener('focus',notify);document.addEventListener('visibilitychange',visible);timer=setInterval(()=>{now.value=Date.now()},60000);}
    return ()=>{if(--consumers===0){window.removeEventListener(VOCABULARY_CHANGED_EVENT,notify);window.removeEventListener('focus',notify);document.removeEventListener('visibilitychange',visible);clearInterval(timer);}}
  }
  return {words,loading,error,now,stats,hasWord,membership,refresh,apply,connect}
})
