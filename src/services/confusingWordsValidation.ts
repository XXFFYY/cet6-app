import dictionary from '../assets/cet6_dict_compact.json'
import fallbackDefinitions from '../assets/cet6_definition_fallback.json'
import { parseDictionaryDefinitions, definitionText } from './definitions'
import type { ShanbayWord } from '../types/shanbay'
import builtinWords from '../assets/cet6_word_whitelist.json'
import type { ConfusingWordItem, ConfusingWordResult } from '../types/confusingWords'

export const normalizeConfusingWord=(value:unknown):string=>typeof value==='string'?value.trim().toLowerCase().replace(/[’‘]/g,"'"):''
const cet6WordSet:ReadonlySet<string>=new Set(builtinWords)
export const isCET6Word=(word:unknown)=>cet6WordSet.has(normalizeConfusingWord(word))
export const CET6_WHITELIST_SIZE=cet6WordSet.size
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const clean=(value:unknown)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').trim():''
const truncate=(value:string,length:number)=>Array.from(value).slice(0,length).join('')
const loadedDefinitions=new Map<string,string>()
export function normalizeConfusedDefinition(value:unknown):string {
  const text=clean(value).replace(/\s+/g,' ')
  if(!/[\u3400-\u9fff]/.test(text)||/[<>]/.test(text))return ''
  const allowed=new Set(['n','v','vt','vi','adj','adv','pron','prep','conj','interj','aux','num','det','art','int','abbr','pl'])
  if([...text.matchAll(/[a-zA-Z]+/g)].some(match=>!allowed.has(match[0].toLowerCase())))return ''
  return truncate(text,15).replace(/[；;,，\s]+$/,'')
}
export function registerConfusingDefinitions(words:readonly ShanbayWord[]):void {
  loadedDefinitions.clear()
  for(const word of words){const sense=word.senses[0];if(sense)loadedDefinitions.set(normalizeConfusingWord(word.word),`${sense.pos} ${sense.definition_cn}`)}
}
export function lookupConfusingDefinition(word:string):string {
  const key=normalizeConfusingWord(word)
  for(const raw of [loadedDefinitions.get(key),(dictionary as Record<string,string>)[key],(fallbackDefinitions as Record<string,string>)[key]]){
    if(!raw)continue
    const first=parseDictionaryDefinitions(raw)[0],definition=normalizeConfusedDefinition(first?definitionText(first):raw)
    if(definition)return definition
  }
  return ''
}
function boundedProse(value:string,length:number):string{
  const chars=Array.from(value)
  if(chars.length<=length)return value
  let prefix=chars.slice(0,length-1).join('')
  if(/[a-zA-Z]/.test(chars[length-1]!)&&/[a-zA-Z]$/.test(prefix))prefix=prefix.replace(/[a-zA-Z]+(?:['’-][a-zA-Z]+)*$/,'')
  return `${prefix.trimEnd()}…`
}
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function compactDistinction(value:string,word:string,comparison:string):string{
  if(Array.from(value).length<=40)return value
  const short=[[word,'前者'],[comparison,'后者']].reduce((text,[term,label])=>text.replace(new RegExp(`\\b${escape(term!)}\\b`,'gi'),label!),value)
  if(Array.from(short).length<=40)return short
  const prefix=truncate(short,39),boundaries=[...prefix.matchAll(/[。；;，”）)]/g)],last=boundaries.at(-1)
  if(last&&last.index!>=16){const complete=prefix.slice(0,last.index!+1).replace(/[；;,，]$/,'');return complete.endsWith('。')?complete:`${complete}。`}
  return boundedProse(short,40)
}
function resultArray(value:unknown,word:string):value is unknown[]{
  return Array.isArray(value)&&(value.length===0||value.some(item=>object(item)&&(item.word===undefined||normalizeConfusingWord(item.word)===word)
    &&typeof item.confusedWith==='string'&&!!item.confusedWith.trim()&&typeof item.kind==='string'&&['spelling','meaning','usage'].includes(item.kind)&&!!clean(item.distinction)))
}
function safeProse(value:string):boolean {
  // Explanations may contain spelling fragments, affixes and inflected English.
  // The comparison itself is checked against the syllabus separately below.
  return !!value && !/[<>]/.test(value)
}
export function filterConfusingItems(value:unknown,target:string,whitelist:ReadonlySet<string>=cet6WordSet):ConfusingWordItem[]{
  const word=normalizeConfusingWord(target)
  if(!whitelist.has(word)||!Array.isArray(value))return []
  const items:ConfusingWordItem[]=[],seen=new Set<string>()
  for(const candidate of value.slice(0,30)){
    if(!object(candidate))continue
    const confusedWith=normalizeConfusingWord(candidate.confusedWith),kind=candidate.kind,distinction=clean(candidate.distinction)
    if((candidate.word!==undefined&&normalizeConfusingWord(candidate.word)!==word)||!whitelist.has(confusedWith)||confusedWith===word||seen.has(confusedWith)
      || typeof kind!=='string' || !['spelling','meaning','usage'].includes(kind) || !safeProse(distinction))continue
    const commonUsage=clean(candidate.commonUsage),confusedDefinition=normalizeConfusedDefinition(candidate.confusedDefinition)||lookupConfusingDefinition(confusedWith)
    items.push({word,confusedWith,...(confusedDefinition?{confusedDefinition}:{}),kind:kind as ConfusingWordItem['kind'],distinction:compactDistinction(distinction,word,confusedWith),
      ...(commonUsage&&safeProse(commonUsage)?{commonUsage:boundedProse(commonUsage,100)}:{})})
    seen.add(confusedWith)
    if(items.length===3)break
  }
  return items
}
/** Reading a cache is a safety boundary too, including old or manually edited IndexedDB rows. */
export function normalizeConfusingResult(value:unknown,target:string):ConfusingWordResult|null{
  const word=normalizeConfusingWord(target)
  if(!isCET6Word(word)||!object(value)||normalizeConfusingWord(value.word)!==word||!resultArray(value.items,word)||typeof value.updatedAt!=='number'||!Number.isFinite(value.updatedAt)||value.updatedAt<=0)return null
  return {word,items:filterConfusingItems(value.items,word),updatedAt:value.updatedAt}
}
/** Missing/malformed targets are omitted, not turned into permanently cached empty answers. */
export function parseConfusingWordsJSON(raw:string,requested:readonly string[],now=Date.now()):ConfusingWordResult[]{
  if(typeof raw!=='string'||raw.length>200_000)return []
  let parsed:unknown
  try{parsed=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{return []}
  const data=object(parsed)?parsed.results??parsed.words??parsed:parsed
  const rows=new Map<string,unknown>()
  if(Array.isArray(data))for(const row of data){if(object(row))rows.set(normalizeConfusingWord(row.word),row.items)}
  else if(object(data)){
    if(typeof data.word==='string'&&Array.isArray(data.items))rows.set(normalizeConfusingWord(data.word),data.items)
    else for(const [key,row]of Object.entries(data)){
      if(Array.isArray(row))rows.set(normalizeConfusingWord(key),row)
      else if(object(row)&&Array.isArray(row.items)&&(row.word===undefined||normalizeConfusingWord(row.word)===normalizeConfusingWord(key)))rows.set(normalizeConfusingWord(key),row.items)
    }
  }
  return [...new Set(requested.map(normalizeConfusingWord))].filter(isCET6Word).flatMap(word=>{
    const items=rows.get(word)
    return resultArray(items,word)?[{word,items:filterConfusingItems(items,word),updatedAt:now}]:[]
  })
}
