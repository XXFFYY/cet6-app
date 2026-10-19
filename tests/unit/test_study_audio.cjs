const assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path'),{buildSync}=require('esbuild');
const root=path.resolve(__dirname,'../..'),code=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export {createStudyAudioPlayer,studyPreloadUrls} from './src/services/shanbayAudio';export {claimMediaFocus} from './src/services/mediaFocus';export {deriveShanbayProgress} from './src/services/storage';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const audios=[],spoken=[],timers=new Map();let count=0;
class Audio {constructor(url){this.url=url;audios.push(this);}play(){return Promise.resolve();}pause(){this.paused=true;}removeAttribute(){}load(){}}
const env={module:{exports:{}},exports:{},Audio,URL,Date,DOMException,Event,SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},window:{navigator:{onLine:true},speechSynthesis:{cancel(){},getVoices:()=>[{lang:'en-US'}],speak:u=>spoken.push(u)}},setTimeout:(f,ms)=>{timers.set(++count,{f,ms});return count;},clearTimeout:id=>timers.delete(id)};
vm.runInNewContext(code,env);const {createStudyAudioPlayer,studyPreloadUrls,claimMediaFocus,deriveShanbayProgress}=env.module.exports;
const states=[],secondStates=[],first=createStudyAudioPlayer(s=>states.push(s)),second=createStudyAudioPlayer(s=>secondStates.push(s));const source={url:'https://media-audio1.baydn.com/a.mp3',accent:'uk'};
first.play('word:a',[source],'us','species');audios.at(-1).onplaying();assert.equal(states.at(-1).actualAccent,'uk');assert.equal(states.at(-1).source,'recording');const old=audios.at(-1);second.play('word:b',[source],'uk','word');assert.equal(old.paused,true);assert.equal(states.at(-1).phase,'idle');audios.at(-1).onerror();const utterance=spoken.at(-1);assert.equal(secondStates.at(-1).phase,'loading');assert.equal(secondStates.at(-1).source,'speech');utterance.onstart();assert.equal(secondStates.at(-1).phase,'playing');utterance.onend();assert.equal(secondStates.at(-1).phase,'idle');assert.equal(timers.size,0);
second.play('word:b',[],'uk','word');const late=spoken.at(-1).onstart;claimMediaFocus('listening');late();assert.equal(secondStates.at(-1).phase,'idle');const length=spoken.length;first.play('example:1',[],'us');assert.equal(states.at(-1).phase,'error');assert.equal(spoken.length,length);first.dispose();second.dispose();assert.equal(timers.size,0);
const baseline={vocabularyId:'x',status:'learning',proficiency:4,reviewCount:7,lastStudiedAt:1,lastRating:'hard',nextReviewAt:1};const snapshot=JSON.stringify(baseline);for(const rating of ['good','hard','again','good']){const entry=deriveShanbayProgress('x',baseline,rating,100);assert.equal(entry.reviewCount,8);assert.equal(entry.proficiency,rating==='good'?4:rating==='hard'?4:0);}assert.equal(JSON.stringify(baseline),snapshot);
const urls=studyPreloadUrls([{vocabulary_id:'one',audio_us_urls:['one-us'],audio_uk_urls:['one-uk'],examples:[{type:'general',audio_us:'general',audio_uk:''},{type:'exam',audio_us:'exam',audio_uk:''}]},{vocabulary_id:'two',audio_us_urls:['two-us'],audio_uk_urls:[],examples:[]}]);assert.equal(JSON.stringify(urls),JSON.stringify(['one-us','two-us','general','exam']));
console.log(JSON.stringify({passed:5,checks:['Global recording ownership and actual alternate accent','Speech phase/source follow real start/end and clear timers','Late callbacks and listening ownership cannot revive speech; sentences never synthesize','Repeated correction derives from the immutable baseline and counts only once','Preload prioritizes all upcoming word recordings before standard/exam clips with stable deduplication']},null,2));
{
  // 离线（navigator.onLine === false）不再短路：候选录音仍应请求，全部失败后才回退系统发音
  env.window.navigator.onLine=false;
  const offline=createStudyAudioPlayer(()=>{}),before=audios.length,spokenBefore=spoken.length;
  offline.play('word:offline',[source],'us','offline');
  assert.equal(audios.length,before+1,'offline must still attempt the recording');
  assert.equal(audios.at(-1).url,source.url);assert.equal(spoken.length,spokenBefore);
  audios.at(-1).onerror();assert.ok(spoken.length>spokenBefore,'falls back to speech only after the source fails');
  offline.dispose();env.window.navigator.onLine=true;
}
