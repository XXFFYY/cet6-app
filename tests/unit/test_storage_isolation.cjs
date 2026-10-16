const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname, '../..');
const fixture = buildSync({stdin:{resolveDir:root,loader:'ts',contents:`
import * as storage from './src/services/storage';
import * as sync from './src/services/sync';
import * as auth from './src/services/auth';
import {usePaperStore} from './src/stores/paperStore';
import {createPinia,setActivePinia} from 'pinia';
setActivePinia(createPinia());
window.fixture={...storage,...sync,...auth,usePaperStore};
`},bundle:true,write:false,platform:'browser',format:'iife'}).outputFiles[0].text;
let browser, server;
const pushes = [], errors = [];
const snapshot = id => ({vocabulary:Array.from({length:id==='A'?800:3},(_,i)=>({word:`${id}-cloud-${i}`,stage:3,review_count:4,added_at:100})),attempts:[],settings:{'dashboard:checkedInDates':[id==='A'?'2026-10-14':'2026-10-15']},settings_updated_at:{}});
(async () => {
 try {
  server = http.createServer(async (req,res) => {
   res.setHeader('Content-Type',req.url.startsWith('/api/')?'application/json':'text/html');
   if(!req.url.startsWith('/api/'))return res.end('<!doctype html><title>Identity isolation fixture</title>');
   let raw='';for await(const chunk of req)raw+=chunk;
   const payload=raw?JSON.parse(raw):{},id=(req.headers.authorization||'').slice(7);
   if(req.url==='/api/auth/login')return res.end(JSON.stringify({ok:true,token:payload.email[0],user:{id:payload.email[0],email:payload.email,created_at:1}}));
   if(req.url==='/api/auth/me')return res.end(JSON.stringify({ok:true,user:{id,email:`${id}@example.com`,created_at:1}}));
   if(req.url==='/api/auth/logout')return res.end('{"ok":true}');
   if(req.url==='/api/sync/pull')return res.end(JSON.stringify({ok:true,data:snapshot(id)}));
   if(req.url==='/api/sync/push'){pushes.push({id,data:payload.data});return res.end('{"ok":true}')}
   res.statusCode=401;res.end('{"ok":false,"error":"expired"}');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  const url=`http://127.0.0.1:${server.address().port}`;
  await page.goto(url);
  // Seed a real old-version database, including non-vocabulary data and explicit keys.
  await page.evaluate(async()=>{
   await new Promise((resolve,reject)=>{
    const request=indexedDB.open('cet6_master_db',2);
    request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('attempts',{keyPath:'attempt_id'});db.createObjectStore('vocabulary',{keyPath:'word'});db.createObjectStore('translations',{keyPath:'sentence_id'});db.createObjectStore('settings')};
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{const db=request.result,tx=db.transaction(['vocabulary','settings','attempts','translations'],'readwrite');
     for(let i=0;i<400;i++)tx.objectStore('vocabulary').put({word:`guest-${i}`,stage:2,review_count:i});
     tx.objectStore('settings').put(['2026-10-13'],'dashboard:checkedInDates');
     tx.objectStore('settings').put({queueIds:['guest-0']},'shanbay:legacy:session');
     tx.objectStore('attempts').put({attempt_id:'guest-attempt',paper_id:'guest-paper',answers:{}});
     tx.objectStore('translations').put({sentence_id:'guest-translation',translation_zh:'旧译文'});
     tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);
    };
   });
   localStorage.setItem('cet6_sec_ab_cet6_2023-12_01',JSON.stringify({sectionA:{26:'A'},sectionB:{},sectionAShowResult:true,updatedAt:123}));
   localStorage.setItem('cet6_last_session','guest-recovery');
  });
  await page.addScriptTag({content:fixture});
  const rollback=await page.evaluate(async()=>{
   const original=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,key){if(this.name==='vocabulary'&&value.word==='guest-5')throw new DOMException('Injected migration failure','QuotaExceededError');return original.call(this,value,key)};
   let failed=false;try{await window.fixture.getDB()}catch{failed=true}finally{IDBObjectStore.prototype.put=original}
   const stored=await new Promise((resolve,reject)=>{const request=indexedDB.open('cet6_master_db_guest');request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result)});
   const count=await new Promise((resolve,reject)=>{const request=stored.transaction('vocabulary').objectStore('vocabulary').count();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});stored.close();
   return {failed,count};
  });
  assert.deepEqual(rollback,{failed:true,count:0},'Interrupted migration rolls back all copied stores and can be retried');
  const guest=await page.evaluate(async()=>{const f=window.fixture;f.initializeSync();await f.initializeAuth();const db=await f.getDB();return{name:db.name,data:await f.exportLocalStudyData(),translation:await db.get('translations','guest-translation')}});
  assert.equal(guest.name,'cet6_master_db_guest');assert.equal(guest.data.vocabulary.length,400);assert.equal(guest.data.attempts[0].attempt_id,'guest-attempt');assert.equal(guest.translation.translation_zh,'旧译文');
  assert.deepEqual(guest.data.settings['dashboard:checkedInDates'],['2026-10-13']);assert.equal(pushes.length,0);
  await page.evaluate(()=>{const f=window.fixture;window.broadcasts=[];for(const event of [f.STUDY_ACTIVITY_CHANGED_EVENT,f.VOCABULARY_CHANGED_EVENT,f.ATTEMPTS_CHANGED_EVENT,f.STUDY_DATA_IMPORTED_EVENT])window.addEventListener(event,()=>window.broadcasts.push(event));window.oldDB=f.getDB(false)});
  await page.evaluate(async()=>{await window.fixture.login('A@example.com','password');await window.fixture.syncNow()});
  const a=await page.evaluate(async()=>{const f=window.fixture;const store=f.usePaperStore();await store.setPaper({paper_id:'cet6_2023-12_01',units:[]});await store.loadSectionABAnswers('cet6_2023-12_01');let closed=false;try{(await window.oldDB).transaction('settings')}catch{closed=true}return{name:(await f.getDB()).name,data:await f.exportLocalStudyData(),closed,broadcasts:window.broadcasts,sectionA:store.sectionAAnswers,key:f.identityStorageKey('cet6_last_session')}});
  assert.equal(a.name,'cet6_master_db_user_A');assert.equal(a.data.vocabulary.length,800);assert.ok(a.data.vocabulary.every(v=>v.word.startsWith('A-')));assert.ok(a.closed);assert.deepEqual(a.sectionA,{});assert.notEqual(a.key,'cet6_last_session');assert.ok(new Set(a.broadcasts).size===4);assert.deepEqual(a.data.settings['dashboard:checkedInDates'],['2026-10-14']);assert.equal(a.data.attempts.length,0);
  assert.ok(pushes.filter(p=>p.id==='A').every(p=>p.data.vocabulary.length===800&&p.data.vocabulary.every(v=>v.word.startsWith('A-'))),'Guest words never reach A cloud');
  await page.evaluate(async()=>{const db=await window.fixture.getDB();await db.put('vocabulary',{word:'A-offline',stage:5});await db.put('settings',{queueIds:['A-only']},'shanbay:legacy:session')});
  await page.evaluate(()=>window.fixture.logout());
  assert.deepEqual(await page.evaluate(()=>window.fixture.exportLocalStudyData()),guest.data,'Logout restores the original guest snapshot exactly');
  await page.evaluate(async()=>{await window.fixture.login('B@example.com','password');await window.fixture.syncNow()});
  const b=await page.evaluate(()=>window.fixture.exportLocalStudyData());assert.equal(b.vocabulary.length,3);assert.ok(b.vocabulary.every(v=>v.word.startsWith('B-')));assert.equal(b.settings['shanbay:legacy:session'],undefined);assert.equal(b.attempts.length,0);
  assert.ok(pushes.filter(p=>p.id==='B').every(p=>p.data.vocabulary.every(v=>v.word.startsWith('B-'))));
  // Restore an authenticated cold start before exposing any application study data.
  await page.reload();await page.addScriptTag({content:fixture});
  assert.equal(await page.evaluate(async()=>{const f=window.fixture;f.initializeSync();await f.initializeAuth();await f.syncNow();return(await f.getDB()).name}),'cet6_master_db_user_B');
  await page.evaluate(async()=>{await window.fixture.login('A@example.com','password');await window.fixture.syncNow()});
  assert.equal((await page.evaluate(()=>window.fixture.exportLocalStudyData())).vocabulary.length,801,'A offline data survives B and cold starts');
  // Expired sessions must finish switching back to the preserved guest database.
  await page.evaluate(()=>window.fixture.apiRequest('/api/expired').catch(()=>{}));
  assert.equal(await page.evaluate(()=>window.fixture.getActiveStorageUser()),null);
  assert.deepEqual(await page.evaluate(()=>window.fixture.exportLocalStudyData()),guest.data);
  // Concurrent switches are serialized and final identity wins.
  await page.evaluate(async()=>{await Promise.all([window.fixture.switchStorageUser('A'),window.fixture.switchStorageUser('B'),window.fixture.switchStorageUser(null)])});
  assert.equal(await page.evaluate(async()=>(await window.fixture.getDB()).name),'cet6_master_db_guest');
  assert.deepEqual(await page.evaluate(()=>window.fixture.exportLocalStudyData()),guest.data);
  // An already-created guest database is authoritative; legacy data must not resurrect.
  await page.evaluate(async()=>{const db=await window.fixture.getDB(false);await db.delete('vocabulary','guest-0')});
  await page.reload();await page.addScriptTag({content:fixture});
  assert.equal((await page.evaluate(()=>window.fixture.exportLocalStudyData())).vocabulary.length,399);
  assert.deepEqual(errors,[]);
  console.log('PASS: legacy migration, 400 guest/800 A words, cloud payload isolation, A/B offline retention, logout/401/cold restore, stale connections, broadcasts, recovery caches and concurrent switches');
 } finally {await browser?.close();await new Promise(r=>server?server.close(r):r())}
})().catch(error=>{console.error(error);process.exitCode=1});
