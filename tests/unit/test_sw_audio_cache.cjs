const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const file=path.resolve(__dirname,'../../public/sw.js'),source=fs.readFileSync(file,'utf8');

// 1. 语法合法
new vm.Script(source,{filename:file});

// 模拟 Cache Storage / fetch / Response 的最小 Service Worker 沙箱
function sandbox(){
  const stores=new Map(),listeners={},fetched=[];
  const makeCache=()=>{const m=new Map();return{
    map:m,
    match:async r=>m.get(r.url||r),
    put:async(r,res)=>{m.delete(r.url);m.set(r.url,res)},
    delete:async r=>m.delete(r.url||r),
    keys:async()=>[...m.keys()].map(url=>({url})),
    addAll:async()=>{}
  }};
  const caches={open:async n=>{if(!stores.has(n))stores.set(n,makeCache());return stores.get(n)},keys:async()=>[...stores.keys()],delete:async n=>stores.delete(n)};
  const state={online:true};
  const res=(status=200,body='x')=>({status,body,clone(){return{...this}}});
  const ctx={
    self:{location:{origin:'https://app.test'},addEventListener:(t,f)=>{listeners[t]=f},skipWaiting(){},clients:{claim:async()=>{}}},
    caches,URL,Response:function(body,init){return{body,...init}},console,
    fetch:async req=>{fetched.push(req.url);if(!state.online)throw new TypeError('offline');return res()}
  };
  vm.createContext(ctx);vm.runInContext(source,ctx);
  const dispatch=(url,{method='GET',headers={},origin='https://app.test'}={})=>{
    const req={url:new URL(url,origin).href,method,mode:'cors',headers:{has:k=>k.toLowerCase() in headers}};
    let responded=null;const waits=[];
    listeners.fetch({request:req,respondWith:p=>{responded=Promise.resolve(p)},waitUntil:p=>waits.push(p)});
    return{req,responded,settle:()=>Promise.all(waits)};
  };
  return{stores,state,fetched,dispatch,caches,listeners};
}

(async()=>{
  const proxy='/api/audio-proxy?url='+encodeURIComponent('https://dict.youdao.com/dictvoice?audio=word');

  // 2. /api/audio-proxy 被 Cache-First 接管：首次走网络并落盘，二次命中缓存、断网仍可播放
  let sb=sandbox();
  let d=sb.dispatch(proxy);
  assert.ok(d.responded,'audio-proxy must be intercepted');
  assert.equal((await d.responded).status,200);await d.settle();
  assert.equal(sb.fetched.length,1);
  assert.equal(sb.stores.get('cet6-audio-cache-v1').map.size,1);
  sb.state.online=false;
  d=sb.dispatch(proxy);
  assert.equal((await d.responded).status,200,'cached audio must play offline');
  assert.equal(sb.fetched.length,1,'cache hit must not touch network');

  // 断网且无缓存：网络错误向前端传播
  await assert.rejects(sb.dispatch(proxy+'2').responded,/offline/);

  // 3. 其余 /api/ 与 /ask/ 直通网络，不触发 respondWith、不创建音频缓存
  sb=sandbox();
  for(const p of ['/api/cpa/v1/chat/completions','/api/claude/v1/messages','/api/antigravity/x','/api/pending','/api/auth/login','/ask/abc','/api/audio-proxy-evil']){
    assert.equal(sb.dispatch(p).responded,null,p+' must bypass SW');
  }
  assert.equal(sb.stores.size,0);
  // Range 与非 GET、跨域同名路径均不接管
  assert.equal(sb.dispatch(proxy,{headers:{range:'bytes=0-'}}).responded,null);
  assert.equal(sb.dispatch(proxy,{method:'POST'}).responded,null);
  assert.equal(sb.dispatch(proxy,{origin:'https://other.test'}).responded,null);

  // 4. 超过 1000 条时清理最旧 100 条
  sb=sandbox();
  const cache=await sb.caches.open('cet6-audio-cache-v1');
  for(let i=0;i<1000;i++)await cache.put({url:`https://app.test/api/audio-proxy?url=${i}`},{status:200});
  d=sb.dispatch('/api/audio-proxy?url=new');await d.responded;await d.settle();
  assert.equal(cache.map.size,901);
  assert.ok(!cache.map.has('https://app.test/api/audio-proxy?url=0'));
  assert.ok(!cache.map.has('https://app.test/api/audio-proxy?url=99'));
  assert.ok(cache.map.has('https://app.test/api/audio-proxy?url=100'));
  assert.ok(cache.map.has('https://app.test/api/audio-proxy?url=new'));

  // 5. activate 不得清除音频缓存
  sb=sandbox();await sb.caches.open('cet6-audio-cache-v1');await sb.caches.open('old-cache');
  let activation;sb.listeners.activate({waitUntil:p=>{activation=p}});await activation;
  assert.deepEqual([...sb.stores.keys()],['cet6-audio-cache-v1']);
  // 4. 前端业务层不得再用 navigator.onLine 短路音频请求，且预加载窗口覆盖整批词
  const read=f=>fs.readFileSync(path.resolve(__dirname,'../../src',f),'utf8');
  for(const f of ['services/speech.ts','services/shanbayAudio.ts'])assert.ok(!/navigator\.onLine/.test(read(f)),f+' must not short-circuit on navigator.onLine');
  assert.match(read('stores/shanbayStore.ts'),/queueIds\.slice\(0,30\)/,'audio preload window must cover up to 30 words');
  console.log('PASS sw audio cache');
})().catch(e=>{console.error(e);process.exit(1)});
