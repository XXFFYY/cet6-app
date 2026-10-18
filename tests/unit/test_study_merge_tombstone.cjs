const assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process'),{buildSync}=require('esbuild');
const root=path.resolve(__dirname,'../..');
const bundle=buildSync({entryPoints:[path.join(root,'src/services/studyMerge.ts')],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const mod={exports:{}};new Function('module','exports',bundle)(mod,mod.exports);
const {mergeStudyData,emptyStudyData}=mod.exports;
const data=p=>({...emptyStudyData(),...p});
// Device A deleted "abandon" and an attempt at t=1000; device B still holds the older copies.
const a=data({tombstones:{'vocabulary:abandon':1000,'attempts:ab_x':1000}});
const b=data({vocabulary:[{word:'abandon',stage:3,updated_at:500},{word:'keep',stage:1,updated_at:1}],attempts:[{attempt_id:'ab_x',start_time:200,answers:{}}]});
for(const [l,r] of [[a,b],[b,a]]){
  const m=mergeStudyData(l,r);
  assert.deepEqual(m.vocabulary.map(v=>v.word),['keep']);assert.deepEqual(m.attempts,[]);
  assert.deepEqual(m.tombstones,{'vocabulary:abandon':1000,'attempts:ab_x':1000});
}
// Re-added after deletion (record newer than tombstone) survives; stale pre-delete fields do not leak in.
const readded=data({vocabulary:[{word:'abandon',stage:0,updated_at:2000}],tombstones:{'vocabulary:abandon':1000},attempts:[{attempt_id:'ab_x',start_time:3000,answers:{}}]});
const m=mergeStudyData(readded,b);
assert.equal(m.vocabulary.find(v=>v.word==='abandon').stage,0);assert.equal(m.attempts[0].start_time,3000);
// Equal timestamps count as deleted; tombstones merge by max; malformed tombstones are ignored.
assert.equal(mergeStudyData(data({vocabulary:[{word:'w',updated_at:10}]}),data({tombstones:{'vocabulary:w':10}})).vocabulary.length,0);
assert.deepEqual(mergeStudyData(data({tombstones:{'vocabulary:w':5,bad:-1}}),data({tombstones:{'vocabulary:w':9}})).tombstones,{'vocabulary:w':9});
assert.deepEqual(mergeStudyData({vocabulary:[]},{vocabulary:[]}).tombstones,{});
// Idempotent and symmetric.
assert.deepEqual(mergeStudyData(m,m),m);assert.deepEqual(mergeStudyData(m,emptyStudyData()),m);assert.deepEqual(mergeStudyData(emptyStudyData(),m),m);
// Python server mirror produces identical output.
for(const [l,r] of [[a,b],[readded,b]]){
  const py=spawnSync('python3',['-c',"import json,sys;sys.path.insert(0,'backend');from cet6_auth_sync import merge_data;a,b=json.load(sys.stdin);print(json.dumps(merge_data(a,b)))"],{cwd:root,input:JSON.stringify([l,r]),encoding:'utf8'});
  assert.equal(py.status,0,py.stderr);assert.deepEqual(JSON.parse(py.stdout),mergeStudyData(l,r),'Client and server tombstone merge agree');
}
console.log('PASS: tombstone deletion, re-creation survival, merge parity');
