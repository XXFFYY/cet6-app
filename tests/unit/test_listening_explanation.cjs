const assert=require('node:assert/strict'),path=require('node:path'),{buildSync}=require('esbuild');
const root=path.resolve(__dirname,'../..');
const compiled=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export {getOrGenerateListeningExplanation} from './src/services/aiExplanation';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const m={exports:{}};new Function('module','exports',compiled)(m,m.exports);
const get=m.exports.getOrGenerateListeningExplanation,checks=[];
const params={paperId:'fixture-paper',questionNumber:1,audioStem:'What was the reason?',options:['A','B','C','D'].map(label=>({label,text:`Option ${label}`})),correctLabel:'B',transcript:[{sentence_id:0,start_ms:0,end_ms:2000,text:'The project was cancelled because of heavy rain.'},{sentence_id:1,start_ms:2000,end_ms:5000,text:'They stayed indoors instead.'}]};
const valid={clue_sentence:params.transcript[0].text,clue_sentence_zh:'由于大雨，项目取消了。',clue_sentence_id:0,why_correct:'B 用恶劣天气转述了原文 heavy rain，是同义替换。',why_wrong:{A:'无中生有。',C:'偷换时间。',D:'原文相反。'}};
const key=p=>`cet6_ai_listening_exp_${p.paperId}_${p.questionNumber}`;
(async()=>{
  const original={fetch:global.fetch,localStorage:global.localStorage,error:console.error};
  const cache=new Map(),requests=[];let reply=JSON.stringify(valid),gate=null;
  try {
    global.localStorage={getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)};
    global.fetch=async(endpoint,init)=>{requests.push(JSON.parse(init.body));if(gate)await gate;return {ok:true,json:async()=>({choices:[{message:{content:reply}}]})};};
    cache.set(key(params),JSON.stringify(valid));
    const hit=get(params);assert.equal(hit instanceof Promise,false);assert.deepEqual(hit,valid);assert.equal(requests.length,0);
    checks.push('Complete cache hit returns synchronously without a request, including sentence ID zero');
    cache.delete(key(params));
    const generated=await get(params);assert.deepEqual(generated,valid);assert.equal(requests.length,1);
    assert.equal(requests[0].response_format.type,'json_object');assert.equal(requests[0].reasoning_effort,'none');
    assert.match(requests[0].messages[1].content,/heavy rain/);assert.match(requests[0].messages[1].content,/同义替换/);
    assert.equal(get(params) instanceof Promise,false);assert.ok(JSON.parse(cache.get(key(params))).sourceFingerprint);
    checks.push('Generated structured JSON includes real timestamped transcript and official answer, persists and reopens synchronously');
    for(const corrupt of ['{bad',JSON.stringify({...valid,clue_sentence_zh:''}),JSON.stringify({...valid,why_wrong:{A:'wrong'}}),JSON.stringify({...valid,clue_sentence:'An invented sentence.'})]) {
      cache.set(key(params),corrupt);const before=requests.length;assert.deepEqual(await get(params),valid);assert.equal(requests.length,before+1);
    }
    checks.push('Corrupt JSON, missing translation, missing distractors and invented cached evidence are regenerated');
    cache.delete(key(params));reply=JSON.stringify({...valid,clue_sentence_id:999});assert.equal((await get(params)).clue_sentence_id,0);
    cache.delete(key(params));reply=JSON.stringify({...valid,clue_sentence_id:undefined});assert.equal((await get(params)).clue_sentence_id,0);
    checks.push('Wrong or missing model sentence IDs are repaired only by exact original-text matching');
    cache.delete(key(params));reply=JSON.stringify({...valid,clue_sentence:'An invented sentence.'});
    await assert.rejects(get(params),/未匹配原文/);assert.equal(cache.has(key(params)),false);
    reply='{bad json';await assert.rejects(get(params),/格式不完整/);
    reply=JSON.stringify(valid);await get(params);
    checks.push('Invalid generated evidence or JSON is rejected, never cached, and can be retried');
    cache.delete(key(params));let release;gate=new Promise(r=>release=r);const before=requests.length;
    const first=get(params),second=get(params);assert.equal(first,second);assert.equal(requests.length,before+1);release();await first;gate=null;
    checks.push('Concurrent identical requests share one in-flight promise');
    const changed={...params,audioStem:'A different stem'};await get(changed);assert.equal(requests.length,before+2);
    const other={...params,paperId:'other-paper'};await get(other);assert.ok(cache.has(key(other)));assert.ok(cache.has(key(params)));
    const inferred={...params,questionNumber:2,audioStem:''};await get(inferred);assert.match(requests.at(-1).messages[1].content,/选项推断/);
    checks.push('Changed input invalidates source fingerprint, papers have separate caches, and missing stems use option inference');
    global.localStorage={getItem:()=>{throw Error('unavailable')},setItem:()=>{throw Error('quota')}};
    assert.deepEqual(await get(params),valid);
    await assert.rejects(get({...params,transcript:[]}),/暂无听力原文/);
    checks.push('Disabled/full localStorage permits generation; absent transcript has an explicit recoverable error');
    console.log(JSON.stringify({passed:checks.length,checks},null,2));
  } finally {global.fetch=original.fetch;global.localStorage=original.localStorage;console.error=original.error;}
})().catch(error=>{console.error(error);process.exitCode=1});
