const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const root = path.resolve(__dirname, '../..');

(async () => {
 const result = await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/services/auth';export * from './src/services/avatars'"},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{
  name:'isolate-study-storage',setup(build) {
   build.onResolve({filter:/^\.\/(storage|sync)$/},args=>({path:args.path,namespace:'study-stub'}));
   build.onLoad({filter:/.*/,namespace:'study-stub'},()=>({contents:'export async function switchStorageUser(){};export async function syncNow(){}'}));
  }
 }]});
 const events = new EventTarget(), values = new Map(), requests = [];
 let response = {status:200,body:{ok:true}}, pending;
 const original = {window:global.window,localStorage:global.localStorage,fetch:global.fetch};
 global.window = events;
 global.localStorage = {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 global.fetch = async (url, options) => {
  requests.push({url,options});
  const value = pending ? await pending : response;
  return {ok:value.status===200,status:value.status,json:async()=>value.body};
 };
 try {
  const fixture={exports:{}};
  new Function('module','exports',result.outputFiles[0].text)(fixture,fixture.exports);
  const api=fixture.exports;
  assert.equal(api.AVATAR_PRESETS.length,8);
  assert.equal(new Set(api.AVATAR_PRESETS.map(p=>p.key)).size,8);
  for(const preset of api.AVATAR_PRESETS)assert.equal(api.avatarPreset(preset.key),preset);
  assert.equal(api.avatarPreset('javascript:alert(1)'),undefined);
  const a={id:'a',email:'a@example.com',created_at:1};
  response={status:200,body:{ok:true,token:'token-a',user:a}};
  await api.login(a.email,'Password1');
  let changed=0;events.addEventListener(api.AUTH_CHANGED_EVENT,()=>changed++);
  const updated={...a,nickname:'积累每一天',avatar:'sage'};
  response={status:200,body:{ok:true,user:updated}};
  assert.deepEqual(await api.updateProfile({nickname:updated.nickname,avatar:updated.avatar}),updated);
  assert.deepEqual({...api.currentUser.value},updated);
  assert.equal(changed,1);
  assert.equal(requests.at(-1).url,'/api/auth/profile');
  assert.equal(requests.at(-1).options.method,'POST');
  assert.equal(requests.at(-1).options.headers.Authorization,'Bearer token-a');
  assert.deepEqual(JSON.parse(requests.at(-1).options.body),{nickname:updated.nickname,avatar:'sage'});
  response={status:503,body:{ok:false,error:'保存失败，请重试'}};
  await assert.rejects(api.updateProfile({nickname:'新昵称'}),/保存失败/);
  assert.deepEqual({...api.currentUser.value},updated);
  assert.equal(changed,1);
  let release;
  pending=new Promise(resolve=>release=resolve);
  const stale=api.updateProfile({nickname:'旧请求'});
  pending=null;
  const b={id:'b',email:'b@example.com',created_at:2};
  response={status:200,body:{ok:true,token:'token-b',user:b}};
  await api.login(b.email,'Password1');
  release({status:200,body:{ok:true,user:{...updated,nickname:'旧请求'}}});
  await assert.rejects(stale,/登录状态已变更/);
  assert.equal(api.currentUser.value.id,'b');
  response={status:401,body:{ok:false,error:'登录已失效'}};
  await assert.rejects(api.updateProfile({avatar:'ocean'}),/登录已失效/);
  assert.equal(api.currentUser.value,null);
  assert.equal(api.getAuthToken(),'');
  console.log('PASS: eight avatar presets, authenticated profile payload/state/events, failure preservation, account-switch race and session expiry');
 } finally {global.window=original.window;global.localStorage=original.localStorage;global.fetch=original.fetch}
})().catch(error=>{console.error(error);process.exitCode=1});
