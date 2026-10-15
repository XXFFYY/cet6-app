import { requestCPA, type CPARequestOptions } from './cpa'
import { getConfusingWords, saveConfusingWordsBatch } from './storage'
import { isCET6Word, normalizeConfusingWord, normalizeConfusingResult, parseConfusingWordsJSON } from './confusingWordsValidation'
import type { ConfusingWordResult } from '../types/confusingWords'
export type { ConfusingWordItem, ConfusingWordResult, ConfusingWordVM } from '../types/confusingWords'
export { isCET6Word, parseConfusingWordsJSON } from './confusingWordsValidation'

export function confusingWordsRequest(words:readonly string[]):CPARequestOptions{
  const targets=[...new Set(words.map(normalizeConfusingWord))].filter(isCET6Word).slice(0,8)
  return {response_format:{type:'json_object'},reasoning_effort:'none',silent:true,messages:[
    {role:'system',content:'你是一名大学英语六级（CET-6）命题专家。请为下列单词提供易混词辨析。严格规则：1. 混淆词必须且只能是大学英语六级大纲内的高频词，严禁出现专八/GRE/托福生僻超纲词；2. 若该词在六级范围内没有易混词，返回空列表 []，严禁为了凑数胡编；3. 每条辨析用30～40个字符讲清核心差异或记忆口诀，中文、英文字母、标点均计入40字符；用“前者/后者”指代两词，避免重复英文单词，必须完整成句；4. 每词最多3项，只选确有辨析价值的形近、近义或用法对比，不能与自己比较；5. distinction以中文写，英文只引用目标词、对比词或确定属于六级的常用词，commonUsage可用中文说明搭配差异，不得夹带其他生僻词；拼写比较可使用单字母、字母组合、词缀及常规词形变化；6. 所有返回的目标词必须与请求一致；7. 每个对比词必须提供confusedDefinition，用15字以内的中文核心释义，可带词性（如“n. 影响；效果”）。返回纯JSON：{"results":{"目标词":[{"word":"目标词","confusedWith":"对比词","confusedDefinition":"15字内中文释义","kind":"spelling或meaning或usage","distinction":"核心差异","commonUsage":"可选常考搭配差异"}]}}。每个请求词都必须有键，空列表也要返回。客户端将用内置六级词库再次硬过滤。'},
    {role:'user',content:`请辨析这些词：${JSON.stringify(targets)}`}
  ]}
}
interface Dependencies {
  read:(words:readonly string[])=>Promise<ConfusingWordResult[]>
  save:(results:ConfusingWordResult[])=>Promise<void>
  request:(options:CPARequestOptions)=>Promise<string>
  online:()=>boolean
  wait:(ms:number)=>Promise<void>
  now:()=>number
}
interface Job {word:string;priority:boolean;promise:Promise<ConfusingWordResult|null>;resolve:(result:ConfusingWordResult|null)=>void}
/** One shared queue per app: foreground promotions obey the same two-request limit as bulk work. */
export function createConfusingWordsService(overrides:Partial<Dependencies>={}){
  const deps:Dependencies={read:getConfusingWords,save:saveConfusingWordsBatch,request:requestCPA,
    online:()=>typeof window!=='undefined'&&!!window.navigator&&window.navigator.onLine!==false,
    wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),now:()=>Date.now(),...overrides}
  const memory=new Map<string,ConfusingWordResult>(),jobs=new Map<string,Job>(),queue:Job[]=[]
  const reads=new Map<string,Promise<ConfusingWordResult|null>>(),failedUntil=new Map<string,number>()
  let active=0,scheduled=false
  function remember(value:ConfusingWordResult){
    const safe=normalizeConfusingResult(value,value.word)
    if(!safe)return
    memory.delete(safe.word);memory.set(safe.word,safe);failedUntil.delete(safe.word)
    if(memory.size>2048)memory.delete(memory.keys().next().value!)
  }
  function peek(word:string):ConfusingWordResult|null{
    const key=normalizeConfusingWord(word),value=memory.get(key)
    if(!value)return null
    memory.delete(key);memory.set(key,value)
    return normalizeConfusingResult(value,key)
  }
  async function read(word:string):Promise<ConfusingWordResult|null>{
    const cached=peek(word)
    if(cached)return cached
    const pending=reads.get(word)
    if(pending)return pending
    const operation=(async()=>{try{for(const value of await deps.read([word]))remember(value);return peek(word)}catch{return null}})().finally(()=>reads.delete(word))
    reads.set(word,operation);return operation
  }
  function finish(job:Job,value:ConfusingWordResult|null){
    if(value)remember(value);else failedUntil.set(job.word,deps.now()+30_000)
    jobs.delete(job.word);job.resolve(value?peek(job.word):null)
  }
  async function execute(batch:Job[]){
    let remaining=batch
    // A partial/malformed response retries only missing words; valid empty answers are permanent.
    for(let attempt=0;attempt<2&&remaining.length;attempt++){
      if(!deps.online())break
      try{
        const raw=await deps.request(confusingWordsRequest(remaining.map(job=>job.word)))
        const values=parseConfusingWordsJSON(raw,remaining.map(job=>job.word),deps.now())
        if(values.length){
          // A cache write failure must not trigger a second model generation for the same answer.
          try{await deps.save(values)}catch{try{await deps.save(values)}catch{/* In-memory data remains usable when storage is full/unavailable. */}}
          for(const value of values)remember(value)
          const resolved=new Set(values.map(value=>value.word))
          for(const job of remaining)if(resolved.has(job.word))finish(job,peek(job.word))
          remaining=remaining.filter(job=>!resolved.has(job.word))
        }
      }catch{/* Background failures never surface in the study mutation/error channel. */}
      if(remaining.length&&attempt===0&&deps.online())await deps.wait(300)
    }
    for(const job of remaining)finish(job,null)
  }
  function schedule(){
    if(scheduled)return
    scheduled=true
    void Promise.resolve().then(()=>{
      scheduled=false
      while(active<2&&queue.length){
        const size=queue[0]!.priority?1:Math.min(8,queue.findIndex(job=>job.priority)>0?queue.findIndex(job=>job.priority):8)
        const batch=queue.splice(0,size)
        active++
        void execute(batch).catch(()=>{for(const job of batch)if(jobs.has(job.word))finish(job,null)}).finally(()=>{active--;schedule()})
      }
    })
  }
  function enqueue(word:string,priority:boolean):Promise<ConfusingWordResult|null>{
    const cached=peek(word)
    if(cached)return Promise.resolve(cached)
    const existing=jobs.get(word)
    if(existing){
      if(priority){const index=queue.indexOf(existing);if(index>=0){queue.splice(index,1);existing.priority=true;queue.unshift(existing)}}
      return existing.promise
    }
    if(!deps.online()||(failedUntil.get(word)||0)>deps.now())return Promise.resolve(null)
    let resolve!:(value:ConfusingWordResult|null)=>void
    const promise=new Promise<ConfusingWordResult|null>(yes=>{resolve=yes}),job={word,priority,promise,resolve}
    jobs.set(word,job);priority?queue.unshift(job):queue.push(job);schedule()
    return promise
  }
  async function get(word:string,priority=true):Promise<ConfusingWordResult|null>{
    const key=normalizeConfusingWord(word)
    if(!isCET6Word(key))return null
    const cached=await read(key)
    return cached || enqueue(key,priority)
  }
  async function preload(words:readonly string[]):Promise<void>{
    const targets=[...new Set(words.map(normalizeConfusingWord))].filter(isCET6Word)
    if(!targets.length)return
    // Read all cached words in a single IndexedDB transaction; allow a foreground read to lead.
    await Promise.all(targets.flatMap(word=>reads.has(word)?[reads.get(word)!]:[]))
    const missing=targets.filter(word=>!peek(word))
    if(missing.length){try{for(const value of await deps.read(missing))remember(value)}catch{}}
    await Promise.all(targets.map(word=>enqueue(word,false)))
  }
  return {get,preload,peek,retryUnavailable:()=>failedUntil.clear(),status:()=>({active,queued:queue.length,pending:jobs.size,cached:memory.size})}
}
export const confusingWords=createConfusingWordsService()
export const preloadConfusingWords=(words:readonly string[])=>confusingWords.preload(words)
