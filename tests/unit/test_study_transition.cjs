const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild');
const root=path.resolve(__dirname,'../..'),checks=[];
const fixture={exports:{}};
const mocks={getStorageGeneration:()=>0,ensureVocabularyDayTargets:async()=>{},};
const storageNames=['getStorageGeneration','finishShanbayStudySession','ensureVocabularyDayTargets','getShanbayStudyData','syncShanbayInitialProgress','saveShanbayStudySession','recordShanbayStudyRating','saveShanbayPresentation','commitShanbayAdvance','getShanbayDailyState','saveShanbayHint','getConfusingWords','saveConfusingWordsBatch'];
(async()=>{
const compiled=(await build({
  stdin:{resolveDir:root,loader:'ts',contents:"export {useShanbayStore} from './src/stores/shanbayStore';export {prepareShanbayAdvance,localStudyDate} from './src/services/shanbay';export {StaleStudyAction} from './src/services/storage';export {createPinia,setActivePinia} from 'pinia';"},
  bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'controlled-study-persistence',setup(build){
    build.onResolve({filter:/\/storage$|\/vocabularyBooks$/},args=>({path:args.path.endsWith('/storage')?'storage':'books',namespace:'study-mocks'}));
    build.onLoad({filter:/.*/,namespace:'study-mocks'},args=>({loader:'js',contents:args.path==='storage'
      ?`export class StaleStudyAction extends Error {}\n${storageNames.map(name=>`export const ${name}=(...args)=>globalThis.__studyMocks.${name}(...args);`).join('\n')}`
      :"export const getActiveBookId=()=> 'dxyqi';export const setActiveBookId=()=>{};export const getBuiltinBookMeta=()=>({id:'dxyqi',wordCount:1854});export const loadVocabularyBook=()=>Promise.resolve(globalThis.__studyBook);"}));
  }}]
})).outputFiles[0].text;
new Function('module','exports',compiled)(fixture,fixture.exports);const api=fixture.exports;
const savedGlobals={document:global.document,window:global.window,mocks:global.__studyMocks,book:global.__studyBook};
global.document={addEventListener(){},removeEventListener(){},hidden:false};global.window={addEventListener(){},removeEventListener(){}};global.__studyMocks=mocks;
const book=JSON.parse(fs.readFileSync(path.join(root,'public/data/shanbay_cet6_core_1854.json')));global.__studyBook=book;
const [a,b]=book.words.map(word=>word.vocabulary_id),now=Date.now();
const base={id:'transition-unit',bookId:'dxyqi',wordIds:[a,b],queueIds:[a,b],completedIds:[],repeatedIds:[],revealed:true,rating:'good',attempts:1,revision:7,wordKinds:{[a]:'new',[b]:'new'}};
const daily=()=>({date:api.localStudyDate(),reviewedIds:[],newLearnedIds:[],extraCompletedIds:[]});
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}};
let store;
try{
  api.setActivePinia(api.createPinia());store=api.useShanbayStore();store.book=book;
  const before=JSON.stringify(base),initialDaily=daily(),dailyBefore=JSON.stringify(initialDaily);
  const projected=api.prepareShanbayAdvance(base,initialDaily,now);
  assert.equal(projected.session.queueIds[0],b);assert.deepEqual(projected.daily.newLearnedIds,[a]);assert.equal(projected.session.completedAtById[a],now);
  assert.equal(JSON.stringify(base),before);assert.equal(JSON.stringify(initialDaily),dailyBefore);
  for(const rating of ['again','hard']){const result=api.prepareShanbayAdvance({...base,rating},initialDaily,now);assert.deepEqual(result.daily,initialDaily);assert.deepEqual(result.session.queueIds,[b,a]);}
  checks.push('One immutable projection updates queue, completion timestamp and daily counts; uncertain recalls do not complete a word');
  function setup(session=clone(base)){store.session=session;store.daily=daily();store.error='';return {session:store.session,daily:store.daily,context:{...store.actionContext}}}
  let write=deferred(),called=0,received;
  mocks.commitShanbayAdvance=(...args)=>{called++;received=args;return write.promise};
  const previous=setup(),pending=store.advance(previous.context);
  assert.equal(store.session.queueIds[0],b);assert.deepEqual(store.daily.newLearnedIds,[a]);assert.equal(store.saving,true);assert.equal(store.mutation,'advancing');assert.equal(called,1);assert.equal(received[0],previous.session);assert.deepEqual(received[1],previous.context);
  assert.equal((await store.advance(previous.context)).ok,false);assert.equal((await store.rate('good')).ok,false);assert.equal(called,1);
  write.resolve(api.prepareShanbayAdvance(previous.session,previous.daily,now));assert.equal((await pending).ok,true);assert.equal(store.saving,false);assert.equal(store.session.revealed,false);assert.equal(store.session.rating,null);
  checks.push('Advance projects synchronously before persistence, commits the previous revision and rejects duplicate advance/rating actions');
  write=deferred();const rollback=setup(),failed=store.advance();assert.equal(store.session.queueIds[0],b);write.reject(new Error('Injected save failure'));
  assert.equal((await failed).ok,false);assert.equal(store.session,rollback.session);assert.equal(store.daily,rollback.daily);assert.equal(store.saving,false);assert.match(store.error,/返回原词/);
  checks.push('Failed advancement rolls back the exact queue and daily snapshot and unlocks retry');
  for(const weak of [false,true]){
    const checkpoint={...clone(base),queueIds:[b,a],revealed:false,rating:null,repeatedIds:[a],checkpointReview:true,checkpointBatchIds:[a],checkpointBatchIndex:1,firstRounds:{[a]:{rating:'again'}}};
    const snapshot=setup(checkpoint);write=deferred();let calls=0;
    mocks.saveShanbayStudySession=(...args)=>{calls++;received=args;return write.promise};
    const action=weak?'checkpointReviewWeak':'checkpointContinue',request=store[action]();
    assert.equal(store.session.checkpointReview,false);assert.equal(store.session.queueIds[0],a);assert.equal(store.saving,true);assert.equal(calls,1);
    assert.deepEqual(received[2],{sessionId:checkpoint.id,vocabularyId:b,revision:7});assert.ok(received[3] instanceof AbortSignal);assert.equal((await store[action]()).ok,false);
    write.reject(new Error('Injected checkpoint save failure'));assert.equal((await request).ok,false);assert.equal(store.session,snapshot.session);assert.match(store.error,/返回本组回顾/);
    write=deferred();const retry=store[action]();write.resolve();assert.equal((await retry).ok,true);assert.equal(store.session.checkpointReview,false);assert.equal(store.saving,false);
    checks.push(`${action}: immediate next screen, synchronous reentrancy lock, revision-checked save, complete rollback and successful retry`);
  }
  write=deferred();const aborted=setup(),request=store.advance();store.abortPending();assert.equal(received[2].aborted,true);write.reject(new DOMException('Canceled','AbortError'));assert.equal((await request).kind,'aborted');assert.equal(store.session,aborted.session);assert.equal(store.daily,aborted.daily);
  checks.push('Aborting an in-flight optimistic advance restores the original state without a completion');
  write=deferred();const stale=setup(),staleRequest=store.advance();write.reject(new api.StaleStudyAction('Changed elsewhere'));assert.equal((await staleRequest).kind,'stale');assert.equal(store.session,stale.session);assert.equal(store.daily,stale.daily);
  checks.push('A stale revision cannot leave a projected word or daily completion in memory');
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
}finally{
  store?.$dispose();
  for(const [key,value]of [['document',savedGlobals.document],['window',savedGlobals.window],['__studyMocks',savedGlobals.mocks],['__studyBook',savedGlobals.book]]){if(value===undefined)delete global[key];else global[key]=value}
}
})().catch(error=>{console.error(error);process.exitCode=1});
