const assert=require('node:assert/strict'),path=require('node:path'),{buildSync}=require('esbuild');
const root=path.resolve(__dirname,'../..'),m={exports:{}};
new Function('module','exports',buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/services/shanbay';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text)(m,m.exports);
const f=m.exports,now=Date.now(),words=Array.from({length:40},(_,i)=>({vocabulary_id:`w${i}`,word:`word${i}`,senses:[],examples:[],category:'unlearned',audio_us_urls:[],audio_uk_urls:[]})),book={book_id:'gate',words};
const move=(s,rating='good')=>f.advanceShanbaySession({...s,revealed:true,rating,attempts:s.attempts+1});
let tail=f.createShanbaySession({...book,words:words.slice(0,20)},{},20,undefined,undefined,now);
tail={...tail,firstPassComplete:true,introducedIds:[...tail.wordIds],repeatedIds:[...tail.wordIds],threePassTracker:Object.fromEntries(tail.wordIds.map(id=>[id,{passCount:0,targetBatch:1}]))};
assert.equal(f.isTailShanbayRecall(tail),true);
for(let i=1;i<=10;i++){tail=move(tail);assert.equal(tail.checkpointAdvanceCount,i);assert.equal(tail.checkpointReview,i===10)}
const frozen=JSON.stringify(tail),tracker=structuredClone(tail.threePassTracker);assert.equal(f.advanceShanbaySession(tail),tail);assert.equal(JSON.stringify(tail),frozen);
let next=f.continueShanbayBatch(tail);assert.equal(next.checkpointAdvanceCount,0);assert.deepEqual(next.checkpointBatchIds,[]);assert.ok(next.checkpointBatchIndex>tail.checkpointBatchIndex);assert.deepEqual(next.threePassTracker,tracker);assert.deepEqual(new Set(next.queueIds),new Set(tail.queueIds));
// Two words can appear repeatedly; advance count, rather than unique IDs, gates the summary.
let tiny=f.createShanbaySession({...book,words:words.slice(0,2)},{},10,undefined,undefined,now),inBatch=0,boards=0;
for(let i=0;i<45;i++){
  if(tiny.checkpointReview){tiny=f.continueShanbayBatch(tiny);inBatch=0;boards++}
  tiny=move(tiny,'again');inBatch++;assert.equal(tiny.checkpointAdvanceCount,inBatch);assert.ok(inBatch<=10);if(inBatch===10)assert.equal(tiny.checkpointReview,true);
  assert.equal(tiny.completedIds.length,0);assert.deepEqual(new Set(tiny.queueIds),new Set(['w0','w1']));assert.ok(tiny.checkpointBatchIds.length<=2);
}
assert.ok(boards>=4);
for(const count of [10,14]){
  const old={...tail,checkpointReview:false,checkpointAdvanceCount:count};const restored=f.normalizeShanbaySession(old,{});assert.equal(restored.checkpointReview,true);assert.equal(f.normalizeShanbaySession(restored,{}),restored);
  for(const size of [20,30]){const resized=f.resizeShanbaySession(book,{},old,size,undefined,now);assert.equal(resized.checkpointReview,true);assert.deepEqual(resized.threePassTracker,old.threePassTracker)}
}
let short=f.createShanbaySession({...book,words:words.slice(0,3)},{},10,undefined,undefined,now);for(let i=0;i<3;i++)short=move(short);assert.equal(short.queueIds.length,0);assert.equal(short.checkpointReview,true);assert.equal(short.checkpointAdvanceCount,3);
const finished={...short,finishedAt:now,checkpointReview:false};assert.equal(f.normalizeShanbaySession(finished,{}).checkpointReview,false);
// First introductions and booked-round gaps cannot interrupt a short stage.
let phase=f.createShanbaySession({...book,words:words.slice(0,3)},{},10,undefined,undefined,now);
const last=phase.queueIds[0];phase={...phase,introducedIds:phase.wordIds.filter(id=>id!==last),repeatedIds:phase.wordIds.filter(id=>id!==last),threePassTracker:Object.fromEntries(phase.wordIds.filter(id=>id!==last).map(id=>[id,{passCount:0,targetBatch:1}]))};
phase=move(phase,'again');assert.equal(phase.firstPassComplete,true);assert.equal(phase.checkpointAdvanceCount,1);assert.equal(phase.checkpointReview,false);assert.equal(f.isTailShanbayRecall(phase),true);
let gap=f.createShanbaySession({...book,words:words.slice(0,3)},{},10,undefined,undefined,now);
gap={...gap,wordKinds:{w0:'review',w1:'review',w2:'new'},queueIds:['w0','w1','w2'],threePassTracker:{w1:{passCount:0,targetBatch:3}}};
gap=move(gap);assert.equal(gap.checkpointAdvanceCount,1);assert.equal(gap.checkpointReview,false);assert.equal(gap.queueIds[0],'w1');
console.log(JSON.stringify({passed:6,checks:['A busy tail stops exactly at ten even with current-round reservations','Continue resets count and IDs without losing booked retries','Repeated two-word failures count every advance and stop at ten','Hydration and both no-op/changed resize enforce overdue gates','Early queue exhaustion shows the final checkpoint; acknowledged completion stays closed','Below-ten first-pass completion and waiting rounds keep the tail group open']},null,2));
