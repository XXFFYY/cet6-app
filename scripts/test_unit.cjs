const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),env={...process.env};
const fallback='/tmp/hermes-center-browser/node_modules';
if(fs.existsSync(path.join(fallback,'playwright'))){
  env.PLAYWRIGHT_MODULE ||= path.join(fallback,'playwright');
  env.NODE_PATH=[env.NODE_PATH,fallback].filter(Boolean).join(path.delimiter);
}
const tests=fs.readdirSync(path.join(root,'tests/unit')).filter(name=>name.endsWith('.cjs')).sort().map(name=>`tests/unit/${name}`);
tests.push('scripts/test_ebbinghaus.cjs','scripts/test_speech.cjs');
const folder=path.join(root,'verification/unit-suite');fs.mkdirSync(folder,{recursive:true});
const results=tests.map(test=>{
  const result=spawnSync(process.execPath,[test],{cwd:root,env,encoding:'utf8',timeout:180000});
  const output=(result.stdout||'')+(result.stderr||'')+(result.error?String(result.error):'');
  fs.writeFileSync(path.join(folder,path.basename(test)+'.log'),output);
  const passed=result.status===0;
  console.log(`${passed?'PASS':'FAIL'} ${test}`);
  if(!passed)console.error(output);
  return {test,passed};
});
fs.writeFileSync(path.join(root,'verification/unit-suite-results.json'),JSON.stringify(results,null,2)+'\n');
console.log(`${results.filter(r=>r.passed).length}/${results.length} passed`);
if(results.some(r=>!r.passed))process.exitCode=1;
