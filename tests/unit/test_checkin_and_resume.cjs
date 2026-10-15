const assert=require('node:assert/strict'),{buildSync}=require('esbuild'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'),checks=[];
const code=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/services/checkIn';export * from './src/services/studyDuration';export * from './src/services/dashboardPlanner';export {localStudyDate,createShanbaySession} from './src/services/shanbay';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const timers=new Map();let timerId=0;const env={module:{exports:{}},exports:{},setInterval:(fn,ms)=>{assert.equal(ms,1000);timers.set(++timerId,fn);return timerId},clearInterval:id=>timers.delete(id),Date,console};vm.runInNewContext(code,env);const api=env.module.exports;
(async()=>{
 const now=new Date(2026,9,13,12).getTime(),date=api.localStudyDate(now);
 assert.equal(api.eligibleForCheckIn(false,1199),false);assert.equal(api.eligibleForCheckIn(false,1200),true);assert.equal(api.eligibleForCheckIn(true,0),true);
 const stats=api.checkInStats(['2026-10-10','2026-10-12','2026-10-12','garbage','2026-02-30','2026-10-14'],now);assert.equal(stats.totalCheckInDays,2);assert.equal(stats.streakDays,1);assert.equal(stats.todayCheckedIn,false);
 const signed=api.checkInStats([...stats.dates,date],now);assert.equal(signed.totalCheckInDays,3);assert.equal(signed.streakDays,2);assert.equal(signed.todayCheckedIn,true);
 checks.push('20-minute or vocabulary qualification, valid unique dates, total and yesterday/today streaks; future dates cannot invent attendance');
 let time=now,active=true,display=0;const stored=new Map([[`vocabulary:${date}`,37]]),writes=[];
 const options={kind:'vocabulary',active:()=>active,now:()=>time,display:n=>display=n,read:async(k,d)=>stored.get(`${k}:${d}`)||0,add:async(k,d,n)=>{const key=`${k}:${d}`,total=(stored.get(key)||0)+n;writes.push({d,n});stored.set(key,total);return total}};
 let tracker=api.createStudyDurationTracker(options);tracker.start();await tracker.flush();assert.equal(display,37);
 time+=2000;tracker.sync();await tracker.stop();assert.equal(display,39);assert.equal(timers.size,0);
 tracker=api.createStudyDurationTracker(options);tracker.start();await tracker.flush();assert.equal(display,39);
 time+=1000;active=false;tracker.sync();await tracker.flush();assert.equal(display,40);assert.equal(timers.size,0);
 time+=600000;tracker.sync();assert.equal(display,40);active=true;tracker.sync();time+=1000;tracker.sync();await tracker.stop();assert.equal(display,41);
 checks.push('Re-entering loads the saved daily base; close/hide flush additive seconds and remove timers; background time is excluded');
 // Two controllers loading the same base cannot overwrite one another.
 active=true;const a=api.createStudyDurationTracker(options),b=api.createStudyDurationTracker(options);a.start();b.start();await Promise.all([a.flush(),b.flush()]);time+=1000;a.sync();b.sync();await Promise.all([a.stop(),b.stop()]);assert.equal(stored.get(`vocabulary:${date}`),43);
 checks.push('Concurrent tab flushes add deltas rather than saving competing absolute totals');
 time=new Date(2026,9,13,23,59,59).getTime();tracker=api.createStudyDurationTracker(options);tracker.start();time+=2000;tracker.sync();await tracker.flush();assert.equal(stored.get('vocabulary:2026-10-13'),44);assert.equal(stored.get('vocabulary:2026-10-14'),1);assert.equal(display,1);
 time+=3600000;tracker.sync();await tracker.stop();assert.ok(stored.get('vocabulary:2026-10-14')<=3);
 checks.push('Midnight splits credited time between days; today resets; delayed device-sleep callbacks cannot award an hour');
 const book={book_id:'test',book_name:'test',words:JSON.parse(require('node:fs').readFileSync(path.join(root,'public/data/shanbay_cet6_core_1854.json'))).words.slice(0,2),total_count:2,description:'',examples_stats:{}},session=api.createShanbaySession(book,{},2,undefined,undefined,now),source={attempts:[],notebook:[],wrongQuestions:[],retests:{},book,progress:{},session};
 const ru=api.readingUnits[0],lu=api.listeningUnits[0];const reading={paperId:ru.paperId,sectionMode:'sectionC',unitIndex:ru.unitIndex,questionNumber:ru.numbers[1],updatedAt:now+100},listening={paperId:lu.paperId,sectionIndex:lu.sectionIndex,unitIndex:lu.unitIndex,timeMs:123000,updatedAt:now+200};
 const resumes=api.extractResumeCandidates(source,[reading],[listening],now),modules=api.moduleTasks(source,resumes,null,now);
 assert.equal(resumes[0].task.kind,'listening');for(const kind of ['vocabulary','reading','listening']){assert.equal(modules[kind].task.kind,kind);assert.ok(modules[kind].resume);assert.ok(api.isTaskExecutable(modules[kind].task,source))}
 assert.equal(api.extractResume({...source,session:{...session,lastOpenedAt:now+300}},[reading],[listening],now).task.kind,'vocabulary');
 assert.match(modules.listening.resume.summary,/2:03/);assert.equal(modules.reading.resume.readingAnchor.questionNumber,reading.questionNumber);
 const nextDay=now+86400000;assert.equal(api.extractResumeCandidates(source,[],[],nextDay).length,0);
 for(const kind of ['vocabulary','reading','listening'])assert.equal(api.moduleTasks({...source,session:null},[],null,now)[kind].task.kind,kind);
 checks.push('All three modules independently retain executable breakpoints/recommendations; latest listening is default; yesterday core sessions cannot resume');
 assert.equal(timers.size,0);console.log(JSON.stringify({passed:checks.length,checks},null,2));
})().catch(e=>{console.error(e);process.exitCode=1});
