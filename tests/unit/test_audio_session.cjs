const assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path'),{buildSync}=require('esbuild');
const root=path.resolve(__dirname,'../..'),code=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/services/audioSession';export {playWordAudio,playWordSpeech,stopWordAudio} from './src/services/speech';export {createStudyAudioPlayer} from './src/services/shanbayAudio';export {claimMediaFocus} from './src/services/mediaFocus';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const checks=[];
function target(){const handlers=new Map();return {handlers,addEventListener(name,handler){if(!handlers.has(name))handlers.set(name,new Set());handlers.get(name).add(handler)},removeEventListener(name,handler){handlers.get(name)?.delete(handler)},fire(name){for(const handler of handlers.get(name)||[])handler({type:name})}}}
function environment(options={}){
  const contexts=[],audios=[],spoken=[],types=[],actions=new Map(),timers=new Map();let timerId=0;
  class Context{
    constructor(){if(options.constructorFails)throw new Error('Unavailable');this.state='suspended';this.sampleRate=8000;this.destination={};this.resumeCalls=0;this.suspendCalls=0;contexts.push(this)}
    createBuffer(){return {getChannelData:()=>new Float32Array(8000)}}
    createBufferSource(){this.source={connect:node=>{this.connectedTo=node},start:()=>{this.started=true},stop:()=>{this.stopped=true},disconnect:()=>{this.sourceDisconnected=true}};return this.source}
    createGain(){this.gain={gain:{value:1},connect:node=>{this.output=node},disconnect:()=>{this.gainDisconnected=true}};return this.gain}
    resume(){this.resumeCalls++;if(options.resumeBlocked)return Promise.reject(new Error('User gesture required'));if(options.deferredResume)return new Promise(resolve=>{this.releaseResume=()=>{this.state='running';resolve()}});this.state='running';return Promise.resolve()}
    suspend(){this.suspendCalls++;this.state='suspended';return Promise.resolve()}
    close(){this.state='closed';return Promise.resolve()}
  }
  const audioSession={get type(){return this.value||'auto'},set type(value){if(options.sessionRejects)throw new TypeError('Unsupported');this.value=value;types.push(value)}};
  const mediaSession={playbackState:'playing',metadata:{title:'Stale metadata'},setActionHandler:(action,handler)=>actions.set(action,handler)};
  const window={...target(),navigator:{onLine:true,...(options.noSession?{}:{audioSession,mediaSession})},speechSynthesis:{cancel(){},getVoices:()=>[],speak:utterance=>spoken.push(utterance)}};
  if(!options.noContext)window[options.webkit?'webkitAudioContext':'AudioContext']=Context;
  const document={...target(),hidden:false};
  class Audio{constructor(url){this.url=url;this.pauseCalls=0;audios.push(this)}play(){this.atPlay={type:audioSession.type,state:mediaSession.playbackState,metadata:mediaSession.metadata};return Promise.resolve()}pause(){this.pauseCalls++}removeAttribute(){}load(){}}
  const env={module:{exports:{}},exports:{},window,document,Audio,MediaMetadata:class{constructor(value){Object.assign(this,value)}},SpeechSynthesisUtterance:class{constructor(text){this.text=text}},URL,Date,Event,setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId},clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(code,env);
  return {api:env.module.exports,env,window,document,contexts,audios,spoken,types,actions,audioSession,mediaSession,timers}
}
const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve()};
(async()=>{
  const e=environment(),{api}=e,release=api.installAudioSession();
  assert.equal(e.contexts.length,0);assert.equal(e.audioSession.type,'ambient');assert.equal(e.mediaSession.playbackState,'none');assert.equal(e.mediaSession.metadata,null);
  e.window.fire('pointerdown');await flush();const context=e.contexts[0];assert.equal(e.contexts.length,1);assert.equal(context.state,'running');assert.equal(context.source.loop,true);assert.equal(context.gain.gain.value,0);assert.equal(context.started,true);assert.equal(context.connectedTo,context.gain);assert.equal(context.output,context.destination);assert.ok(context.source.buffer.getChannelData().every(value=>value===0));
  e.window.fire('touchstart');e.window.fire('click');api.ensureAudioSession();assert.equal(e.contexts.length,1);assert.equal(e.audios.length,0);
  checks.push('Root setup is gesture-lazy; touch/click/resume reuse one exactly silent Web Audio graph without a looping media element');
  api.setAudioSessionMode('playback');api.setListeningMediaMetadata({title:'听力试卷',artist:'对话 1',album:'CET-6'});api.setMediaSessionPlaybackState('playing');api.setMediaSessionAction('pause',()=>{});
  const metadata=e.mediaSession.metadata;e.window.fire('click');assert.equal(e.audioSession.type,'playback');assert.equal(e.mediaSession.metadata,metadata);assert.equal(e.mediaSession.playbackState,'playing');
  checks.push('An unrelated gesture preserves listening playback mode, metadata and media controls');
  api.prepareShortAudioSession();assert.equal(e.audioSession.type,'playback');assert.equal(e.mediaSession.playbackState,'none');assert.equal(e.mediaSession.metadata,null);assert.equal(e.actions.get('pause'),null);
  checks.push('Switching to short audio clears only this page’s Now Playing state, metadata and registered listening actions');
  api.setAudioSessionMode('ambient');const delayedCleanup=[...e.timers.values()].find(t=>t.ms===0).fn;e.mediaSession.playbackState='paused';delayedCleanup();assert.equal(e.mediaSession.playbackState,'none');api.prepareShortAudioSession();api.setMediaSessionPlaybackState('playing');delayedCleanup();assert.equal(e.mediaSession.playbackState,'playing');api.prepareShortAudioSession();
  api.playWordAudio('economy');assert.equal(e.audios.at(-1).atPlay.type,'playback');assert.equal(e.audios.at(-1).atPlay.state,'none');assert.equal(e.audios.at(-1).atPlay.metadata,null);
  e.mediaSession.playbackState='playing';e.audios.at(-1).onplaying();assert.equal(e.mediaSession.playbackState,'none');e.audios.at(-1).onended();assert.equal(context.state,'running');api.stopWordAudio();assert.equal(context.state,'running');
  assert.equal(api.playWordSpeech('economy'),true);assert.equal(e.audioSession.type,'playback');assert.equal(e.mediaSession.metadata,null);
  checks.push('Dictionary recordings and direct speech use playback/none before playback; ending a word retains the foreground silent context');
  const states=[],player=api.createStudyAudioPlayer(value=>states.push(value));api.setAudioSessionMode('playback');api.setMediaSessionPlaybackState('playing');
  player.play('word',[{url:'https://media-audio1.baydn.com/word.mp3',accent:'us'}],'us','word');const old=e.audios.at(-1);assert.equal(old.atPlay.type,'playback');assert.equal(old.atPlay.state,'none');const stale=old.onplaying;
  api.claimMediaFocus('listening');api.setAudioSessionMode('playback');api.setMediaSessionPlaybackState('playing');stale();assert.equal(e.audioSession.type,'playback');assert.equal(e.mediaSession.playbackState,'playing');
  player.play('speech',[],'us','word');assert.equal(e.audioSession.type,'playback');e.spoken.at(-1).onstart();assert.equal(e.mediaSession.playbackState,'none');player.dispose();
  checks.push('Study recordings, examples and TTS share playback routing; canceled callbacks cannot steal a newer listening session');
  api.setAudioSessionMode('playback');api.setMediaSessionPlaybackState('playing');e.document.hidden=true;e.document.fire('visibilitychange');await flush();assert.equal(context.state,'suspended');assert.equal(e.audioSession.type,'playback');assert.equal(e.mediaSession.playbackState,'playing');
  e.document.hidden=false;e.document.fire('visibilitychange');await flush();assert.equal(context.state,'running');assert.equal(e.contexts.length,1);
  e.window.fire('pagehide');await flush();assert.equal(context.state,'suspended');e.window.fire('pageshow');await flush();assert.equal(context.state,'running');
  checks.push('Background/BFCache events suspend only the silent graph; foreground resumes the same context without changing long-audio ownership');
  const extra=api.installAudioSession();extra();assert.equal(context.state,'running');release();assert.equal(context.state,'closed');assert.equal(context.stopped,true);assert.equal(context.sourceDisconnected,true);assert.equal(context.gainDisconnected,true);assert.ok([...e.window.handlers.values()].every(handlers=>handlers.size===0));assert.ok([...e.document.handlers.values()].every(handlers=>handlers.size===0));release();
  checks.push('Reference-counted teardown removes listeners, stops/disconnects the graph and closes the audio device once');
  for(const options of [{webkit:true},{noContext:true,noSession:true},{sessionRejects:true},{constructorFails:true}]){
    const fallback=environment(options),done=fallback.api.installAudioSession();assert.doesNotThrow(()=>fallback.window.fire('pointerdown'));assert.doesNotThrow(()=>fallback.api.playWordAudio('word'));await flush();assert.equal(fallback.audios.length,1);if(options.webkit)assert.equal(fallback.contexts.length,1);done();
  }
  checks.push('WebKit-prefixed contexts, unavailable APIs, rejected session types and device-construction failures preserve pronunciation');
  const blocked=environment({resumeBlocked:true}),disconnect=blocked.api.installAudioSession();blocked.window.fire('pointerdown');await flush();blocked.window.fire('click');await flush();assert.equal(blocked.contexts.length,1);assert.ok(blocked.contexts[0].resumeCalls>=2);assert.equal(blocked.contexts[0].state,'suspended');disconnect();
  checks.push('Autoplay rejection is handled quietly and later user gestures retry the same context');
  const race=environment({deferredResume:true}),end=race.api.installAudioSession();race.window.fire('pointerdown');race.document.hidden=true;race.document.fire('visibilitychange');race.contexts[0].releaseResume();await flush();assert.equal(race.contexts[0].state,'suspended');end();
  checks.push('A late resume cannot leave the silent keepalive running after the page becomes hidden');
  const server=environment({noContext:true,noSession:true});delete server.env.window;delete server.env.document;assert.doesNotThrow(()=>server.api.ensureAudioSession());assert.doesNotThrow(()=>server.api.setAudioSessionMode('ambient'));assert.doesNotThrow(()=>server.api.installAudioSession()());
  checks.push('Server/no-DOM environments remain safe without audio-session APIs');
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
})().catch(error=>{console.error(error);process.exitCode=1});
