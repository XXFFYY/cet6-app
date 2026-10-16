const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {buildSync} = require('esbuild');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'src/services/theme.ts'), 'utf8').replace("import { getDB } from './storage'", 'const getDB = globalThis.themeDB');
const code = buildSync({stdin:{contents:source,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',external:['vue']}).outputFiles[0].text;
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture({local, saved, dark=false, denyLocal=false, denyDB=false, readGate}={}) {
  const values = new Map(local === undefined ? [] : [['cet6_theme_preference',local]]);
  const settings = new Map(saved === undefined ? [] : [['app:theme-preference',saved]]);
  const listeners = new Map(), changes = new Set(), writes = [];
  const dom = {attributes:{},style:{},setAttribute(k,v){this.attributes[k]=v}};
  const media = {matches:dark,addEventListener(event,fn){assert.equal(event,'change');changes.add(fn)}};
  const localStorage = {getItem(k){if(denyLocal)throw Error('blocked');return values.get(k)??null},setItem(k,v){if(denyLocal)throw Error('blocked');values.set(k,v)}};
  const window = {localStorage,matchMedia:()=>media,addEventListener(event,fn){if(!listeners.has(event))listeners.set(event,[]);listeners.get(event).push(fn)}};
  const context = {module:{exports:{}},require,window,document:{documentElement:dom,querySelector:()=>null},localStorage,
    themeDB:async()=>{if(denyDB)throw Error('blocked');return {get:async(store,k)=>{assert.equal(store,'settings');const value=settings.get(k);if(readGate)await readGate;return value},put:async(store,v,k)=>{assert.equal(store,'settings');writes.push(v);settings.set(k,v)}}},
    console,setTimeout,clearTimeout,process};
  vm.runInNewContext(code,context);
  return {api:context.module.exports,dom,media,values,settings,writes,context,listeners,
    change(dark){media.matches=dark;for(const fn of changes)fn({matches:dark})},
    event(name,event={}){for(const fn of listeners.get(name)||[])fn(event)}};
}
function expectTheme(f, preference, effective) {
  assert.equal(f.api.currentPreference.value,preference);
  assert.equal(f.api.getThemePreference(),preference);
  assert.equal(f.api.effectiveTheme.value,effective);
  assert.equal(f.dom.attributes['data-theme'],effective);
  assert.equal(f.dom.style.colorScheme,effective);
}
(async()=>{
  const f=fixture();const initialized=f.api.initTheme();expectTheme(f,'system','light');await initialized;
  f.change(true);expectTheme(f,'system','dark');f.change(false);expectTheme(f,'system','light');
  assert.equal(f.api.initTheme(),initialized);assert.equal(f.listeners.get('storage').length,1);
  let pending=f.api.setThemePreference('dark');expectTheme(f,'dark','dark');assert.equal(f.values.get('cet6_theme_preference'),'dark');await pending;assert.equal(f.settings.get('app:theme-preference'),'dark');
  f.change(true);f.change(false);expectTheme(f,'dark','dark');
  await f.api.setThemePreference('light');f.change(true);expectTheme(f,'light','light');assert.equal(f.settings.get('app:theme-preference'),'light');
  await f.api.setThemePreference('system');expectTheme(f,'system','dark');f.change(false);expectTheme(f,'system','light');
  await Promise.all(['dark','light','dark','system','light'].map(p=>f.api.setThemePreference(p)));assert.equal(f.settings.get('app:theme-preference'),'light');
  for(const local of ['dark','light','system','invalid']){
    const a=fixture({local,dark:true});const init=a.api.initTheme();expectTheme(a,local==='invalid'?'system':local,local==='light'?'light':'dark');await init;
  }
  const fast=fixture({local:'light',saved:'dark',dark:true});await fast.api.initTheme();expectTheme(fast,'light','light');assert.equal(fast.settings.get('app:theme-preference'),'light');
  const db=fixture({saved:'dark'});await db.api.initTheme();expectTheme(db,'dark','dark');assert.equal(db.values.get('cet6_theme_preference'),'dark');
  db.settings.set('app:theme-preference','light');db.event('cet6:theme-setting-changed');await tick();expectTheme(db,'light','light');assert.equal(db.values.get('cet6_theme_preference'),'light');
  db.values.set('cet6_theme_preference','dark');db.event('storage',{key:'cet6_theme_preference'});expectTheme(db,'dark','dark');await tick();assert.equal(db.settings.get('app:theme-preference'),'dark');
  db.values.clear();db.event('storage',{key:null});expectTheme(db,'system','light');await tick();
  db.event('storage',{key:'unrelated'});expectTheme(db,'system','light');
  let unblock;const gate=new Promise(r=>unblock=r),race=fixture({saved:'dark',readGate:gate});const restore=race.api.initTheme();await tick();await race.api.setThemePreference('light');unblock();await restore;expectTheme(race,'light','light');assert.equal(race.settings.get('app:theme-preference'),'light');
  for(const denyLocal of [true,false])for(const denyDB of [true,false]){
    const a=fixture({denyLocal,denyDB,dark:true});await a.api.initTheme();expectTheme(a,'system','dark');await a.api.setThemePreference('light');expectTheme(a,'light','light');
  }
  const invalid=fixture({local:'garbage',saved:'also-garbage'});await invalid.api.initTheme();await invalid.api.setThemePreference('bad');expectTheme(invalid,'system','light');
  // Run the real head script without mounting Vue: it must establish the initial paint theme.
  assert.ok(html.indexOf(inline)<html.indexOf('<style>'));assert.ok(html.indexOf(inline)<html.indexOf('<body>'));
  for(const local of [undefined,'system','dark','light','invalid'])for(const dark of [false,true])for(const denyLocal of [false,true]){
    const a=fixture({local,dark,denyLocal});vm.runInNewContext(inline,a.context);
    const expected=(!denyLocal&&local==='dark')||((denyLocal||!['dark','light'].includes(local))&&dark)?'dark':'light';
    assert.equal(a.dom.attributes['data-theme'],expected);assert.equal(a.dom.style.colorScheme,expected);
  }
  const noMedia=fixture({local:'system'});delete noMedia.context.window.matchMedia;vm.runInNewContext(inline,noMedia.context);await noMedia.api.initTheme();expectTheme(noMedia,'system','light');
  console.log('PASS: default/system events, manual override, dual persistence, IndexedDB restore/change, storage events, rapid writes, stale-read race, blocked storage, head-script initial paint and invalid preference recovery');
})().catch(error=>{console.error(error);process.exitCode=1});
