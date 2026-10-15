// PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_audio_session.cjs
// TEST_URL=http://82.157.95.75:8080/files/cet6-app.html verifies the published build.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..'),html=fs.readFileSync(path.join(root,'dist/index.html'));
const paper=`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper')`;
const core=`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay')`;
const rate=8000,wav=Buffer.alloc(44+1800*rate,128);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
const short=Buffer.from(wav.subarray(0,44+rate));short.writeUInt32LE(short.length-8,4);short.writeUInt32LE(short.length-44,40);
const checks=[],metrics=[],errors=[];
(async()=>{let browser,server,page;
try{
  if(!process.env.TEST_URL){server=http.createServer((request,response)=>{
    const url=new URL(request.url,'http://localhost'),file=path.resolve(root,'dist','.'+url.pathname);
    if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end()}
    if(file.startsWith(path.join(root,'dist')+'/')&&fs.existsSync(file)&&fs.statSync(file).isFile()){response.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':'image/png');return fs.createReadStream(file).pipe(response)}
    response.setHeader('Content-Type','text/html;charset=utf-8');response.end(html)
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))}
  const url=process.env.TEST_URL||`http://127.0.0.1:${server.address().port}/files/cet6-app.html`;
  browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch({headless:true,...(process.env.BROWSER==='webkit'?{}:{args:['--no-sandbox']})});
  for(const supported of [true,false]){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addInitScript(supported=>{
      window.audioSessionAudit={types:[],contexts:[],sources:[],gains:[],plays:[],bufferPlays:[],actions:{}};
      if(supported){let type='auto';Object.defineProperty(navigator,'audioSession',{configurable:true,value:{get type(){return type},set type(value){type=value;window.audioSessionAudit.types.push(value)}}})}
      else Object.defineProperty(navigator,'audioSession',{configurable:true,value:undefined});
      const Original=window.AudioContext;
      if(Original){window.AudioContext=function(...args){
        const context=new Original(...args);window.audioSessionAudit.contexts.push(context);
        const source=context.createBufferSource.bind(context),gain=context.createGain.bind(context);
        context.createBufferSource=()=>{const node=source();window.audioSessionAudit.sources.push(node);const start=node.start.bind(node);node.start=(...args)=>{if(!node.loop)window.audioSessionAudit.bufferPlays.push({type:navigator.audioSession?.type||null,state:navigator.mediaSession?.playbackState||null,title:navigator.mediaSession?.metadata?.title||null});return start(...args)};return node};
        context.createGain=()=>{const node=gain();window.audioSessionAudit.gains.push(node);return node};return context
      };window.AudioContext.prototype=Original.prototype}
      if(typeof MediaSession!=='undefined'){const set=MediaSession.prototype.setActionHandler;MediaSession.prototype.setActionHandler=function(action,handler){window.audioSessionAudit.actions[action]=handler;return set.call(this,action,handler)}}
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        const listening=!!this.closest('.listening-workbench');
        window.audioSessionAudit.plays.push({listening,url:this.currentSrc||this.src,type:navigator.audioSession?.type||null,state:navigator.mediaSession?.playbackState||null,title:navigator.mediaSession?.metadata?.title||null});
        if(listening&&window.denyListeningPlay)return Promise.reject(new DOMException('Synthetic policy rejection','NotAllowedError'));
        if(listening&&window.deferListeningPlay)return new Promise(resolve=>{window.releaseListeningPlay=resolve});
        return play.call(this)
      };
    },supported);
    await require('../helpers/confusing_words_fixture.cjs').mockConfusingWords(context);await context.route('**/audio/*.mp3',route=>{
      const range=/bytes=(\d+)-(\d*)/.exec(route.request().headers().range||''),start=range?Number(range[1]):0,end=range?.[2]?Math.min(Number(range[2]),wav.length-1):wav.length-1;
      return route.fulfill({status:range?206:200,contentType:'audio/wav',headers:{'Accept-Ranges':'bytes','Content-Length':String(end-start+1),...(range?{'Content-Range':`bytes ${start}-${end}/${wav.length}`}:{})},body:wav.subarray(start,end+1)})
    });
    await context.route('**/api/audio-proxy?**',route=>route.fulfill({contentType:'audio/wav',body:short}));
    await context.route('https://*.baydn.com/**',route=>route.fulfill({contentType:'audio/wav',body:short}));
    await context.route('https://dict.youdao.com/dictvoice**',route=>route.fulfill({contentType:'audio/wav',body:short}));
    page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});assert.ok((await response.body()).equals(html));await page.locator('#splash-screen').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.audioSessionAudit.contexts.length),0,'No audio device is created before user interaction');
    const state=()=>page.evaluate(()=>({type:navigator.audioSession?.type||null,playbackState:navigator.mediaSession?.playbackState||null,metadata:navigator.mediaSession?.metadata?.title||null,contexts:window.audioSessionAudit.contexts.length,contextState:window.audioSessionAudit.contexts[0]?.state,gains:window.audioSessionAudit.gains.map(node=>node.gain.value),silentBuffers:window.audioSessionAudit.sources.filter(node=>node.loop).every(node=>node.buffer.getChannelData(0).every(value=>value===0))}));
    const quiet=async(expected='playback')=>{const result=await state();if(supported)assert.equal(result.type,expected);assert.equal(result.playbackState,'none');assert.equal(result.metadata,null);assert.equal(result.contexts,1);assert.deepEqual(result.gains,[0]);assert.equal(result.silentBuffers,true);return result};
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/词汇/}).click();await page.waitForFunction(`${core}.book&&!${core}.loading && document.querySelector('.workspace-layout').dataset.transitionLocked==='false'`);await page.waitForFunction(()=>window.audioSessionAudit.contexts[0]?.state==='running');await quiet('ambient');
    await page.getByTestId('core-action-card').locator('.book-start').click();const study=page.getByTestId('study-dialog');await study.waitFor();await page.waitForFunction(()=>window.audioSessionAudit.bufferPlays.length>0);await quiet();
    for(let i=0;i<5;i++){await study.locator('.shanbay-word-audio button').click();await quiet()}
    await study.getByTestId('study-recall-space').click();await study.getByTestId('study-hint').waitFor();await study.getByTestId('study-hint').locator('.study-audio-button').click();await quiet();
    await page.keyboard.press('Escape');await study.waitFor({state:'detached'});await page.waitForTimeout(1100);assert.equal((await quiet()).contextState,'running','Static foreground pages retain the silent context after short audio ends');
    const shortPlays=await page.evaluate(()=>window.audioSessionAudit.bufferPlays);assert.ok(shortPlays.length>=7);assert.equal(await page.evaluate(()=>window.audioSessionAudit.plays.filter(p=>!p.listening).length),0,'Successful short recordings never construct/play a media element');if(supported)assert.ok(shortPlays.every(play=>play.type==='playback'));assert.ok(shortPlays.every(play=>play.state==='none'&&play.title===null));
    await page.locator('.bottom-tab-bar').getByRole('button',{name:/听力/}).click();await page.locator('.listening-home .task-primary:enabled').click();await page.waitForFunction(()=>document.querySelector('.listening-workbench audio')?.readyState>=1);
    const playButton=page.locator('.play-main-btn'),audio=page.locator('.listening-workbench audio');
    await playButton.click();await page.waitForFunction(`${paper}.audioPlaying && !document.querySelector('.listening-workbench audio').paused`);
    let playing=await state();if(supported)assert.equal(playing.type,'playback');assert.equal(playing.playbackState,'playing');assert.ok(playing.metadata);assert.equal(playing.contexts,1);
    assert.equal(await page.evaluate(()=>typeof window.audioSessionAudit.actions.seekforward),'function',JSON.stringify({supported,state:await state(),actionTypes:await page.evaluate(()=>Object.fromEntries(Object.entries(window.audioSessionAudit.actions).map(([a,h])=>[a,typeof h])))}));
    const seekBefore=await audio.evaluate(el=>el.currentTime);await page.evaluate(()=>window.audioSessionAudit.actions.seekforward({seekOffset:5}));assert.ok(await audio.evaluate(el=>el.currentTime)>seekBefore+4);
    await page.locator('.listening-workbench').click({position:{x:10,y:60}});playing=await state();if(supported)assert.equal(playing.type,'playback');assert.equal(playing.playbackState,'playing');
    // Visibility is simulated, but suspend/resume runs on the actual native AudioContext.
    await page.evaluate(()=>{window.testHidden=true;Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.testHidden});document.dispatchEvent(new Event('visibilitychange'))});await page.waitForFunction(()=>window.audioSessionAudit.contexts[0].state==='suspended');
    assert.equal(await audio.evaluate(el=>el.paused),false);if(supported)assert.equal((await state()).type,'playback');
    await page.evaluate(()=>{window.testHidden=false;document.dispatchEvent(new Event('visibilitychange'))});await page.waitForFunction(()=>window.audioSessionAudit.contexts[0].state==='running');
    await page.evaluate(()=>window.audioSessionAudit.actions.pause({}));await page.waitForFunction(`${paper}.audioPlaying===false`);await quiet('ambient');
    assert.equal(await page.evaluate(()=>window.audioSessionAudit.actions.pause),null);
    await playButton.click();await page.waitForFunction(`${paper}.audioPlaying`);await playButton.click();await page.waitForFunction(`${paper}.audioPlaying===false`);await quiet('ambient');
    await page.evaluate(()=>window.denyListeningPlay=true);await playButton.click();await page.waitForFunction(()=>navigator.mediaSession.playbackState==='none');await quiet('ambient');assert.equal(await page.evaluate(`${paper}.audioPlaying`),false);await page.evaluate(()=>window.denyListeningPlay=false);

    // A dictionary word takes ownership from listening; old play promises cannot reclaim it.
    await page.evaluate(()=>window.deferListeningPlay=true);await playButton.click();await page.waitForFunction(()=>typeof window.releaseListeningPlay==='function');
    await page.evaluate(async()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('paper');await s.openGlobalLookup('economy')});
    await page.getByRole('button',{name:'播放 economy 发音',exact:true}).click();await quiet();
    await page.evaluate(()=>{window.deferListeningPlay=false;window.releaseListeningPlay()});await page.waitForTimeout(80);await quiet();assert.equal(await page.evaluate(`${paper}.audioPlaying`),false);
    await page.locator('.global-lookup-card .close-x-btn').click();
    await playButton.click();await page.waitForFunction(`${paper}.audioPlaying`);
    await audio.evaluate(el=>el.dispatchEvent(new Event('ended')));await page.waitForFunction(`${paper}.audioPlaying===false`);await quiet('ambient');
    await playButton.click();await page.waitForFunction(`${paper}.audioPlaying`);await page.locator('.listening-workbench .back-action-btn').click();await page.waitForFunction(()=>!document.querySelector('.listening-workbench'));await quiet('ambient');
    const longPlays=await page.evaluate(()=>window.audioSessionAudit.plays.filter(play=>play.listening));if(supported)assert.ok(longPlays.every(play=>play.type==='playback'));assert.ok(longPlays.every(play=>play.title));
    const final=await state();checks.push(`${supported?'supported AudioSession shim':'no AudioSession API'}: real singleton zero graph, repeated word/example/dictionary audio, listening metadata/seek/play/pause/end/unmount, background suspend/foreground resume, rejected/stale play isolation`);
    metrics.push({supportedAudioSession:supported,shortPlaybackCount:shortPlays.length,longPlaybackCount:longPlays.length,shortRoutesPlayback:supported?shortPlays.every(play=>play.type==='playback'):null,longRoutesPlayback:supported?longPlays.every(play=>play.type==='playback'):null,final});await context.close();
  }
  assert.deepEqual(errors,[]);const report={passed:true,browser:process.env.BROWSER||'chromium',url,sha256:crypto.createHash('sha256').update(html).digest('hex'),checks,metrics,errors,deviceLimit:'The browser uses an AudioSession capability shim and real AudioContext/HTMLMediaElement/MediaSession; short recordings use native decodeAudioData and BufferSource through a fixture proxy; no iPhone hardware, Dynamic Island, volume-button routing, Silent switch or third-party music coexistence was tested'};
  fs.writeFileSync(path.join(root,`verification/webaudio-${process.env.BROWSER||'chromium'}-${process.env.TEST_URL?'public':'local'}-acceptance.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}catch(error){fs.writeFileSync(path.join(root,`verification/webaudio-${process.env.BROWSER||'chromium'}-failure.json`),JSON.stringify({passed:false,checks,metrics,errors,error:String(error)},null,2)+'\n');console.error(error);process.exitCode=1}
finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve))}
})();
