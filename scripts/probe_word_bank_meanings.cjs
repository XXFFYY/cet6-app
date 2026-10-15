// Uses the actual frontend local lookup, headers and request payload.
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const root=path.resolve(__dirname,'..');
const compiled=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export { getLocalWordMeanings, wordBankMeaningRequest } from './src/services/wordBankTranslations'; export { CPA_HEADERS, CPA_TIMEOUT_MS, createCPAPayload } from './src/services/cpa';"},bundle:true,write:false,platform:'node',format:'cjs'});
const moduleUnderTest=new Module(path.join(root,'word-bank-probe.cjs'));
moduleUnderTest._compile(compiled.outputFiles[0].text,moduleUnderTest.id);
const {getLocalWordMeanings,wordBankMeaningRequest,CPA_HEADERS,CPA_TIMEOUT_MS,createCPAPayload}=moduleUnderTest.exports;
(async()=>{
  const bundle=JSON.parse(fs.readFileSync(path.join(root,'src/assets/all_sections_ab_bundle.json')));
  const bank=bundle['cet6_2026-06_03'].sectionA.word_bank;
  const words=bank.map(item=>item.word);
  const local=getLocalWordMeanings(words);
  const missing=words.filter(word=>!local[word]);
  const payload=createCPAPayload(wordBankMeaningRequest(missing));
  const started=Date.now();
  const response=await fetch('http://127.0.0.1:8080/api/cpa/v1/chat/completions',{
    method:'POST',headers:CPA_HEADERS,body:JSON.stringify(payload),signal:AbortSignal.timeout(CPA_TIMEOUT_MS)
  });
  assert.equal(response.status,200);
  const json=await response.json();
  const content=json.choices[0].message.content;
  const ai=JSON.parse(content.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')).meanings;
  for(const word of missing) {
    assert.ok(typeof ai[word]==='string',word);
    assert.match(ai[word],/[\u3400-\u9fff]/);
    assert.match(ai[word],/(?:n|v|vt|vi|adj|adv)\./);
  }
  const meanings={...local,...ai};
  assert.equal(Object.keys(meanings).length,15);
  const report={status:response.status,elapsedMs:Date.now()-started,requestModel:payload.model,responseModel:json.model,
    localWords:Object.keys(local),queriedWords:missing,options:bank.map(item=>({...item,meaning:meanings[item.word]}))};
  fs.writeFileSync(path.join(root,'verification/word-bank-cpa-probe.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
