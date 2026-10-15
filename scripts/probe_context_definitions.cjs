// Real CPA probe using the exported frontend request and definition parser.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const {buildSync}=require('esbuild');
const root=path.resolve(__dirname,'..');
const compiled=buildSync({stdin:{resolveDir:root,loader:'ts',contents:"export {dictionaryLookupRequest,getLocalWordTranslation,parseDictionaryDefinitions} from './src/services/dictionary';export {parseAIDefinitions,currentDefinitionText,mergeDefinitions} from './src/services/definitions';export {createCPAPayload,CPA_HEADERS,CPA_TIMEOUT_MS} from './src/services/cpa';"},bundle:true,write:false,platform:'node',format:'cjs'});
const loaded=new Module(path.join(root,'context-probe.cjs'));loaded._compile(compiled.outputFiles[0].text,loaded.id);
const{dictionaryLookupRequest,getLocalWordTranslation,parseDictionaryDefinitions,parseAIDefinitions,currentDefinitionText,mergeDefinitions,createCPAPayload,CPA_HEADERS,CPA_TIMEOUT_MS}=loaded.exports;
(async()=>{
  const cases=[
    {word:'bank',context:'We sat on the bank of the river.',matches:/岸/},
    {word:'bank',context:'He deposited his savings in the bank.',matches:/银行/},
    {word:'issue',context:'The latest issue of the magazine arrived yesterday.',matches:/期|号|刊物/}
  ];
  const results=await Promise.allSettled(cases.map(async item=>{
    const local=parseDictionaryDefinitions(getLocalWordTranslation(item.word)||'');
    const payload=createCPAPayload(dictionaryLookupRequest(item.word,item.context,local));
    const started=Date.now();
    const response=await fetch('http://127.0.0.1:8080/api/cpa/v1/chat/completions',{method:'POST',headers:CPA_HEADERS,body:JSON.stringify(payload),signal:AbortSignal.timeout(CPA_TIMEOUT_MS)});
    assert.equal(response.status,200);
    const json=await response.json();
    const parsed=parseAIDefinitions(json.choices[0].message.content,true);
    assert.equal(parsed.selectionSource,'context');
    const definitions=mergeDefinitions(parsed.definitions,local);
    assert.equal(definitions.filter(d=>d.isCurrent).length,1);
    const current=currentDefinitionText(definitions);
    assert.match(current,item.matches);
    assert.ok(definitions.length>1);
    return {word:item.word,context:item.context,status:response.status,elapsedMs:Date.now()-started,requestModel:payload.model,responseModel:json.model,current,definitions};
  }));
  const report={passed:results.filter(r=>r.status==='fulfilled').length,cases:results.map(r=>r.status==='fulfilled'?r.value:{error:String(r.reason)})};
  fs.writeFileSync(path.join(root,'verification/context-definitions-cpa-probe.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  assert.equal(report.passed,cases.length);
})().catch(error=>{console.error(error);process.exitCode=1;});
