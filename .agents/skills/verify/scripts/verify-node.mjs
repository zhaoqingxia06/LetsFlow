// Deterministic component checks on actual released JavaScript; never use a real key.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';
const root=process.argv[2];if(!root)throw new Error('Usage: node verify-node.mjs <unpacked extension dir> [--negative-control]');
const code=n=>fs.readFileSync(path.join(root,n),'utf8');
const manifest=JSON.parse(code('manifest.json'));console.log('Version',manifest.version);
let data={},listeners=[],commands=[],calls=[],mode='ok',tests=[],elements={};
const el=id=>elements[id]??={value:'',textContent:'',placeholder:'',classList:{toggle(){}},onclick:null,onchange:null};
const chrome={runtime:{onMessage:{addListener(f){listeners.push(f)}},getManifest:()=>manifest,getURL:p=>'ext://'+p},storage:{local:{get:async k=>typeof k==='string'?{[k]:data[k]}:Array.isArray(k)?Object.fromEntries(k.map(x=>[x,data[x]])):{...k,...data},set:async x=>Object.assign(data,x),remove:async k=>delete data[k]}},commands:{onCommand:{addListener(f){commands.push(f)}},getAll:async()=>[{name:'capture-translate',shortcut:'Ctrl+Shift+S'}]},tabs:{create:async()=>{}}};
const fetch=async (url,opts)=>{if(url.startsWith('ext://'))return new Response(code(url.slice(6)));calls.push(JSON.parse(opts.body));if(mode==='auth')return new Response('{}',{status:401});if(mode==='rate')return new Response('{}',{status:429});if(mode==='length')return new Response(JSON.stringify({choices:[{finish_reason:'length'}]}));return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'MOCK'}}]}))};
const ctx=vm.createContext({chrome,fetch,Response,AbortController,setTimeout,clearTimeout,console,document:{querySelector:el}});
let bg=code('background.js');if(process.argv.includes('--negative-control')){assert(bg.includes("? 'auth'"));bg=bg.replace("? 'auth'","? 'service'")}
vm.runInContext(bg,ctx);vm.runInContext(code('settings.js'),ctx);
const send=(message,sender={})=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No response')),2000);for(const f of listeners)f(message,sender,x=>{clearTimeout(timer);resolve(x)})});
async function test(name,fn){try{await fn();tests.push(true);console.log('PASS',name)}catch(e){tests.push(false);console.log('FAIL',name,e.message)}}
const explain=(text,kind='phrase',targetLanguage='zh')=>send({type:'explain',text,kind,context:'',targetLanguage});
await new Promise(r=>setTimeout(r,0));
await test('no key -> no API call',async()=>{const n=calls.length;assert.equal((await explain('test phrase')).error,'no_key');assert.equal(calls.length,n)});
await test('settings save fake key, target language and refresh',async()=>{el('#key').value='fake-no-network';await el('#save').onclick();assert.equal(data.apiKey,'fake-no-network');assert.equal(el('#key').value,'');assert.equal(el('#state').textContent,'已保存');el('#targetLanguage').value='en';await el('#targetLanguage').onchange();assert.equal(data.targetLanguage,'en');assert.equal(el('#status').textContent,'目标语言已保存')});
await test('dictionary actual bucket -> local entries',async()=>{const r=await send({type:'dictionary',bucket:0});assert.equal(r.ok,true);assert(Object.keys(r.data).length>0);assert.equal((await send({type:'dictionary',bucket:-1})).ok,false)});
await test('word prompt and JSON contract',async()=>{assert.equal((await explain('improve','word')).ok,true);const p=calls.at(-1).messages[0].content;assert(p.includes('简体中文'));assert(p.includes('pronunciation_text'));assert(p.includes('senses'))});
await test('phrase prompt propagates English target and format',async()=>{assert.equal((await explain('这是测试','phrase','en')).ok,true);let p=calls.at(-1).messages[0].content;assert(p.includes('英文'));assert(p.includes('Markdown'))});
await test('same-language contract',async()=>{await send({type:'explain',text:'test',context:'',kind:'phrase',targetLanguage:'en',checkTarget:true});assert(calls.at(-1).messages[0].content.includes('__SAME_LANGUAGE__'))});
await test('401 mapped to actionable auth error',async()=>{mode='auth';assert.equal((await explain('test phrase')).error,'auth');mode='ok'});
await test('429 mapped to rate error',async()=>{mode='rate';assert.equal((await explain('test phrase')).error,'rate');mode='ok'});
await test('truncated response rejected',async()=>{mode='length';assert.equal((await explain('test phrase')).error,'truncated');mode='ok'});
await test('oversized input rejected without request',async()=>{const n=calls.length;assert.equal((await explain('x'.repeat(2001))).error,'invalid');assert.equal(calls.length,n)});
await test('capture geometry validation',async()=>{const r=await send({type:'capture-explain',rect:{x:0,y:0,width:2,height:2,viewportWidth:100,viewportHeight:100}},{frameId:0,tab:{id:1}});assert.equal(r.error,'invalid')});
await test('settings delete and no API call afterward',async()=>{await el('#delete').onclick();assert.equal(data.apiKey,undefined);assert.equal(el('#state').textContent,'未保存');const n=calls.length;assert.equal((await explain('test phrase')).error,'no_key');assert.equal(calls.length,n)});
console.log('SUMMARY',tests.filter(Boolean).length+'/'+tests.length,'PASS');process.exitCode=tests.every(Boolean)?0:1;
