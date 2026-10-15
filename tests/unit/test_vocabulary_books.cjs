const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const compiled = buildSync({ stdin: { resolveDir:root, loader:'ts', contents:"export * from './src/services/vocabularyBooks';export { generateDailyPlan,isTaskExecutable,taskEvidence,extractResume } from './src/services/dashboardPlanner';" }, bundle:true, write:false, platform:'node', format:'cjs' }).outputFiles[0].text;
const fixture = { exports:{} };new Function('module','exports',compiled)(fixture,fixture.exports);
const api = fixture.exports, checks = [];
function check(name, work) { work();checks.push(name) }

(async () => {
  check('Four registered books have matching IDs, counts, full schemas, unique entry IDs and published filenames', () => {
    assert.deepEqual(api.BUILTIN_BOOKS.map(book=>book.wordCount),[1854,6731,4264,5422]);
    for(const meta of api.BUILTIN_BOOKS){
      const book=JSON.parse(fs.readFileSync(path.join(root,'public',meta.dataFile)));
      assert.equal(api.validateVocabularyBook(book,meta.id,meta.wordCount),book);
      assert.equal(new Set(book.words.map(word=>word.vocabulary_id)).size,meta.wordCount);
      if(meta.id!=='dxyqi')assert.ok(book.words.every(word=>word.category==='unlearned'&&word.examples.length===0&&word.audio_us_urls[0].includes('type=2')&&word.audio_uk_urls[0].includes('type=1')));
      assert.throws(()=>api.validateVocabularyBook({...book,total_count:1},meta.id),/词书数据不完整/);
    }
  });
  check('Plain words use local definitions, preserve English accents in audio URLs and have no fabricated progress',()=>{
    const book=api.parseCustomBookInput('自定义词书','economy\nabandon\nzzunlistedword');
    assert.equal(book.total_count,3);assert.match(book.book_id,/^custom_/);
    assert.ok(book.words[0].senses.some(sense=>sense.definition_cn.includes('经济')));
    assert.match(book.words[2].senses[0].definition_cn,/暂无释义/);
    assert.ok(book.words.every(word=>word.category==='unlearned'&&word.examples.length===0));
    assert.equal(book.examples_stats.total_exam_examples,0);
  });
  check('Space and tab definitions, comments, BOM and CRLF normalize correctly',()=>{
    const text=api.parseCustomBookInput('TXT','\ufeff# 我的词汇\r\nabandon v. 放弃\r\n  economy n. 经济  \r\n');
    assert.equal(text.total_count,2);assert.equal(text.words[0].senses[0].pos,'v.');assert.equal(text.words[1].senses[0].definition_cn,'经济');
    const tab=api.parseCustomBookInput('TSV','abandon\tv. 放弃\neconomy\tn. 经济');
    assert.equal(tab.words[0].senses[0].definition_cn,'放弃');
  });
  check('CSV handles headers, quoted commas, embedded newlines and doubled quotes',()=>{
    const book=api.parseCustomBookInput('CSV','word,pos,definition_cn,ipa_us\r\nrun,v.,"奔跑, 运作",rʌn\r\nquote,n.,"引号\n又称 ""quotation""",\r\n');
    assert.equal(book.total_count,2);assert.equal(book.words[0].ipa_us,'rʌn');assert.equal(book.words[0].senses[0].pos,'v.');
    assert.match(book.words[0].senses[0].definition_cn,/奔跑, 运作/);assert.match(book.words[1].senses[0].definition_cn,/quotation/);
    assert.equal(api.parseCustomBookInput('CSV without header','run,v. 跑\nbook,n. 书').words.length,2);
  });
  check('JSON arrays and standard book schemas preserve senses, phonetics and actual examples but discard incoming history',()=>{
    const words=[{word:'take off',category:'simple',ipa_uk:'test',senses:[{pos:'v.',definition_cn:'起飞'}],examples:[{type:'general',content_en:'We take off.',content_cn:'我们起飞。',audio_us:'https://example.com/voice.mp3'}]}];
    const book=api.parseCustomBookInput('JSON',JSON.stringify({book_id:'dxyqi',words}));
    assert.notEqual(book.book_id,'dxyqi');assert.equal(book.words[0].category,'unlearned');assert.equal(book.words[0].ipa_uk,'test');assert.equal(book.words[0].senses[0].definition_cn,'起飞');
    assert.equal(book.examples_stats.words_with_examples,1);assert.equal(book.examples_stats.total_examples_with_audio,1);
    assert.equal(api.parseCustomBookInput('array',JSON.stringify(words)).total_count,1);
  });
  check('Duplicate words merge senses case-insensitively; contractions and HTML are handled as plain data',()=>{
    const book=api.parseCustomBookInput('Duplicates','Economy 经济\neconomy 节约');
    assert.equal(book.total_count,1);assert.deepEqual(book.words[0].senses.map(sense=>sense.definition_cn),['经济','节约']);
    const contractions=api.parseCustomBookInput('Contractions',"I've 我已经\nI’ve 我已经");assert.equal(contractions.total_count,1);
    const literal=api.parseCustomBookInput('Literal','run <img src=x onerror=alert(1)>');assert.match(literal.words[0].senses[0].definition_cn,/<img/);
    const unsafe=api.parseCustomBookInput('URL',JSON.stringify([{word:'run',audio_us_urls:['javascript:alert(1)']} ]));assert.match(unsafe.words[0].audio_us_urls[0],/^https:\/\/dict.youdao/);
  });
  check('Malformed, empty, oversized and invalid imports fail explicitly without accepting a partial book',()=>{
    for(const [name,content,pattern] of [['','run',/名称/],['x','',/上传/],['x','[]',/词条/],['x','[invalid]',/JSON/],['x','{}',/words/],['x','good 词义\n中文 单词',/第 2 条/],['x','word,meaning\nrun,"bad',/引号/],['x',JSON.stringify([null]),/格式/]])assert.throws(()=>api.parseCustomBookInput(name,content),pattern);
    assert.throws(()=>api.parseCustomBookInput('x','a'.repeat(5_000_001)),/5 MB/);
    assert.throws(()=>api.parseCustomBookInput('x',Array(20_001).fill('word').join('\n')),/20,000/);
  });
  const oldFetch=global.fetch,oldStorage=global.localStorage;
  try{
    const saved=new Map();global.localStorage={getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)};
    check('The selected book persists while malformed preferences fall back to Shanbay',()=>{
      assert.equal(api.getActiveBookId(),'dxyqi');api.setActiveBookId('cet6_lianlian');assert.equal(api.getActiveBookId(),'cet6_lianlian');
      assert.throws(()=>api.setActiveBookId('bogus'),/找不到/);saved.set('cet6-active-book-id','bogus');assert.equal(api.getActiveBookId(),'dxyqi');
    });
    let requests=0;
    global.fetch=async url=>{requests++;return {ok:true,json:async()=>JSON.parse(fs.readFileSync(path.join(root,'public',String(url))))}};
    await api.loadVocabularyBook('dxyqi');await api.loadVocabularyBook('dxyqi');assert.equal(requests,1);
    const word=JSON.parse(fs.readFileSync(path.join(root,'public/data/shanbay_cet6_core_1854.json'))).words.find(word=>word.ipa_us);
    assert.equal(api.parseCustomBookInput('IPA',word.word).words[0].ipa_us,word.ipa_us);
    checks.push('Unified built-in loads cache per book and imported known words receive existing phonetics');
    const main=await api.loadVocabularyBook('cet6_lianlian');assert.equal(main.total_count,6731);assert.equal(requests,2);
    global.fetch=async()=>({ok:false});await assert.rejects(()=>api.loadVocabularyBook('cet6_shanguo'),/词书/);
    global.fetch=async url=>({ok:true,json:async()=>JSON.parse(fs.readFileSync(path.join(root,'public',String(url))))});
    assert.equal((await api.loadVocabularyBook('cet6_shanguo')).words.length,5422);
    checks.push('A failed book fetch can be retried without poisoning other cached books');
  }finally{global.fetch=oldFetch;if(oldStorage===undefined)delete global.localStorage;else global.localStorage=oldStorage;}
  check('Dashboard tasks with overlapping custom vocabulary IDs cannot count another book’s progress',()=>{
    const one=api.parseCustomBookInput('One','economy'),two=api.parseCustomBookInput('Two','economy');
    const sources={attempts:[],notebook:[],wrongQuestions:[],retests:{},book:one,progress:{}};
    const task=api.generateDailyPlan('10min',sources,0,Date.now()).tasks[0];assert.equal(task.bookId,one.book_id);
    const other={...sources,book:two,daily:{reviewedIds:task.wordIds,newLearnedIds:[],extraCompletedIds:[]}};
    assert.equal(api.isTaskExecutable(task,other),false);assert.equal(api.taskEvidence({...task,startedAt:1},other).complete,false);
  });
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
})().catch(error=>{console.error(error);process.exitCode=1});
