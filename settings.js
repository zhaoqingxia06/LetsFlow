const field=document.querySelector('#key'),status=document.querySelector('#status'),state=document.querySelector('#state');
function showState(saved){state.textContent=saved?'已保存':'未保存';state.classList.toggle('saved',saved);field.placeholder=saved?'已保存，输入新 Key 可替换':'输入 API Key';}
chrome.storage.local.get('apiKey').then(({apiKey})=>showState(Boolean(apiKey))).catch(()=>{state.textContent='读取失败';});
document.querySelector('#save').onclick=async()=>{const key=field.value.trim();if(!key){status.textContent='请输入 API Key';return;}try{await chrome.storage.local.set({apiKey:key});field.value='';showState(true);status.textContent='保存成功';}catch{status.textContent='保存失败，请重试';}};
document.querySelector('#delete').onclick=async()=>{await chrome.storage.local.remove('apiKey');field.value='';showState(false);status.textContent='已删除';};
const drag=document.querySelector('#drag');chrome.storage.local.get({dragEnabled:true}).then(v=>{drag.checked=v.dragEnabled});drag.onchange=()=>chrome.storage.local.set({dragEnabled:drag.checked});
chrome.commands.getAll().then(commands=>{const command=commands.find(c=>c.name==='capture-translate');document.querySelector('#shortcut').textContent=command?.shortcut||'未设置快捷键';}).catch(()=>document.querySelector('#shortcut').textContent='查看快捷键');
document.querySelector('#shortcuts').onclick=e=>{e.preventDefault();chrome.tabs.create({url:'chrome://extensions/shortcuts'});};


const targetLanguage=document.querySelector('#targetLanguage');
chrome.storage.local.get({targetLanguage:'zh'}).then(v=>{targetLanguage.value=['zh','en'].includes(v.targetLanguage)?v.targetLanguage:'zh';});
targetLanguage.onchange=async()=>{try{await chrome.storage.local.set({targetLanguage:targetLanguage.value});status.textContent='目标语言已保存';}catch{status.textContent='保存失败，请重试';}};

document.querySelector('#version').textContent='v'+chrome.runtime.getManifest().version;
