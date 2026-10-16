const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const code = buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/services/passwordStrength'; export * from './src/services/profile'; export {emptyStudyData} from './src/services/studyMerge'; export {usePaperStore} from './src/stores/paperStore'; export {createPinia,setActivePinia} from 'pinia';"},bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const fixture={exports:{}};new Function('module','exports',code)(fixture,fixture.exports);const api=fixture.exports;
for(const password of ['abcdefg1','ABCDEFG1','abcdefgA','abcdefg!','1234567!','ABCDEFG!','a'.repeat(23)+'1','😀'.repeat(7)+'a']) assert.equal(api.validatePasswordStrength(password).valid,true,password);
for(const password of ['', 'abcde1!', 'a'.repeat(25),'a'.repeat(24)+'1','12345678','abcdefgh','ABCDEFGH','!!!!!!!!']) assert.deepEqual(api.validatePasswordStrength(password),{valid:false,message:api.PASSWORD_RULE_MESSAGE},password);
const now=new Date(2026,9,16,12).getTime(), data=api.emptyStudyData();
data.settings={'shanbay:a:daily':{date:'2026-10-16',reviewedIds:['1','1'],newLearnedIds:['2'],extraCompletedIds:[]},'dashboard:checkedInDates':['2026-10-15','2026-10-16','2026-10-16','2099-01-01'],
 'shanbay:a:progress:1':{vocabularyId:'1',status:'mastered',proficiency:4,reviewCount:5,lastStudiedAt:now,nextReviewAt:now+1000},
 'shanbay:b:progress:1':{vocabularyId:'1',status:'learning',proficiency:1,reviewCount:1,lastStudiedAt:now,nextReviewAt:now+1000},
 'shanbay:a:progress:2':{vocabularyId:'2',status:'mastered',proficiency:4,relearningStep:3,reviewCount:5,lastStudiedAt:now,nextReviewAt:now+1000},
 'shanbay:a:progress:3':{vocabularyId:'3',status:'unlearned',reviewCount:0}};
data.vocabulary=[{word:'test',stage:6,review_count:5,last_reviewed_at:now},{word:'new',stage:0,review_count:0}];
data.attempts=[{paper_id:'cet6_2025-12_01',answers:{a:{question_id:'secA_26',selected_option_id:'A',timestamp:now}}},{paper_id:'cet6_2025-12_01',answers:{a:{question_id:'secA_26',selected_option_id:'B',timestamp:now},invalid:{question_id:'unknown',selected_option_id:'A',timestamp:now}}}];
assert.deepEqual(api.summarizeProfileData(data,now),{totalDays:2,streak:2,mastered:2,learning:1,reading:1,listening:0,exercises:1,todayWords:3});
assert.equal(api.normalizeDailyWordGoal(60),60);for(const value of [null,-1,0,99,'20'])assert.equal(api.normalizeDailyWordGoal(value),40);
api.setActivePinia(api.createPinia());const store=api.usePaperStore();store.saveSessionState=()=>{};
for(const tab of ['reading','listening','vocabulary','profile','dashboard']){store.switchTab(tab);assert.equal(store.activeNav,tab);assert.equal(store.isWorkspaceActive,false);assert.equal(store.navHistory.length,0)}
store.switchTab('profile');store.pushNav('library');assert.equal(store.activeNav,'library');assert.equal(store.backNavLabel,'个人中心');store.goBack();assert.equal(store.activeNav,'profile');
console.log('PASS: password category/length/Unicode boundaries, real progress/deduplication, goals, profile navigation and retained library');
