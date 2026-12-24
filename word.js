(()=>{
let host=null, generation=0, dragStart=null, dragEnabled=true, captureMode=false, capturePending=null, targetLanguage='zh';
chrome.storage.local.get({dragEnabled:true,targetLanguage:'zh'}).then(v=>{dragEnabled=v.dragEnabled;targetLanguage=v.targetLanguage==='en'?'en':'zh';}).catch(()=>{});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.dragEnabled)dragEnabled=changes.dragEnabled.newValue!==false;if(area==='local'&&changes.targetLanguage)targetLanguage=changes.targetLanguage.newValue==='en'?'en':'zh';});
const cache=new Map();
function close(){generation++;host?.remove();host=null;}
addEventListener('pointerdown',e=>{if(!host||!e.composedPath().includes(host)){close();dragStart={x:e.clientX,y:e.clientY};}},true);
addEventListener('keydown',e=>{if(e.key==='Escape')close();},true);
addEventListener('scroll',e=>{if(host&&!e.composedPath().includes(host))close();},true);
addEventListener('resize',close);
async function lookup(w){
 let h=0;for(const c of w)h=(31*h+c.charCodeAt(0))%512;
 if(!cache.has(h)){const r=await chrome.runtime.sendMessage({type:'dictionary',bucket:h});if(!r?.ok)throw Error('dictionary');if(cache.size>=8)cache.delete(cache.keys().next().value);cache.set(h,r.data);}
 const d=cache.get(h);return Object.hasOwn(d,w)?d[w]:null;
}
function contextFor(sel){
 const anchor=sel.anchorNode;const parent=anchor?.parentElement?.closest('p,li,blockquote,article,[data-testid="tweetText"],h1,h2,h3') || anchor?.parentElement;
 let content=parent?.innerText || parent?.textContent || sel.toString();
 content=content.trim().replace(/\s+/g,' ');
 const text=sel.toString().trim(),i=content.indexOf(text);
 if(i<0)return text.slice(0,600);
 return content.slice(Math.max(0,i-200),Math.min(content.length,i+text.length+200));
}
// Interpret only the model's limited Markdown output. Never parse HTML or load URLs.
function renderTranslation(main,value){
 const make=tag=>document.createElement(tag);
 function inline(parent,line){
   let offset=0;
   for(const match of line.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)){
     parent.append(line.slice(offset,match.index));
     const node=make(match[1]?'code':'strong');
     node.textContent=match[1]||match[2];
     parent.append(node);
     offset=match.index+match[0].length;
   }
   parent.append(line.slice(offset));
 }
 let pre=null;
 const stack=[];
 const lines=value.split(/\r?\n/);
 function cells(raw=''){
   const row=raw.trim();
   if(!row.startsWith('|')||!row.endsWith('|'))return [];
   return row.slice(1,-1).split(/(?<!\\)\|/).map(c=>c.trim().replaceAll('\\|','|'));
 }
 for(let i=0;i<lines.length;i++){
   const line=lines[i];
   const headers=!pre?cells(line):[];
   if(headers.length>=2){
     const rule=cells(lines[i+1]);
     if(rule.length===headers.length && rule.every(c=>/^:?-{3,}:?$/.test(c))){
       const rows=[];
       let j=i+2;
       for(;j<lines.length && lines[j].trim().startsWith('|');j++)rows.push(cells(lines[j]));
       if(rows.length && rows.every(row=>row.length===headers.length)){
         stack.length=0;
         const wrap=make('div'),table=make('table');
         wrap.className='gridScroll';wrap.tabIndex=0;
         for(const [tag,group] of [['thead',[headers]],['tbody',rows]]){
           const part=make(tag);
           for(const row of group){
             const tr=make('tr');
             for(const cell of row){
               const td=make(tag==='thead'?'th':'td');
               if(tag==='thead')td.scope='col';
               inline(td,cell);tr.append(td);
             }
             part.append(tr);
           }
           table.append(part);
         }
         wrap.append(table);main.append(wrap);i=j-1;continue;
       }
     }
   }
   if(/^\s*```/.test(line)){
     stack.length=0;
     if(pre)pre=null;
     else {pre=make('pre');main.append(pre);}
     continue;
   }
   if(pre){pre.append(line+'\n');continue;}
   if(!line.trim())continue;
   const item=line.match(/^( *)(?:[-*+]|(\d{1,9})[.)])\s+(.+)$/);
   if(item){
     const level=item[1].length,tag=item[2]?'ol':'ul';
     while(stack.length && stack.at(-1).level>level)stack.pop();
     if(stack.at(-1)?.level===level && stack.at(-1).tag!==tag)stack.pop();
     if(stack.at(-1)?.level!==level){
       const list=make(tag);
       (stack.at(-1)?.list.lastElementChild||main).append(list);
       stack.push({level,tag,list});
     }
     const li=make('li');
     if(item[2])li.value=Number(item[2]);
     inline(li,item[3]);stack.at(-1).list.append(li);
     continue;
   }
   stack.length=0;
   const h=line.match(/^(#{1,3})\s+(.+)$/);
   const block=make(h?'h'+h[1].length:'p');
   inline(block,h?h[2]:line);main.append(block);
 }
 if(!main.textContent.trim())main.textContent=value;
}
function parseWordResult(value){
 try {
  const v=JSON.parse(value.replace(/^```(?:json)?\s*|\s*```$/g,''));
  if(!v||!Array.isArray(v.senses))return null;
  const senses=v.senses.filter(x=>x&&typeof x.meaning==='string'&&x.meaning.trim()).slice(0,6).map(x=>({pos:typeof x.pos==='string'?x.pos.slice(0,15):'',meaning:x.meaning.trim().slice(0,120)}));
  if(!senses.length)return null;
  return {ipa:typeof v.ipa==='string'?v.ipa.replace(/^\/+|\/+$/g,'').trim().slice(0,60):'',senses,explanation:typeof v.explanation==='string'?v.explanation.trim().slice(0,300):'',pronunciation_text:typeof v.pronunciation_text==='string'?v.pronunciation_text.trim().slice(0,100):''};
 }catch{return null;}
}
function offlineWord(value){
 const senses=[];for(const line of String(value||'').split('\n')){const m=line.match(/^(n|v|vt|vi|a|adj|adv|prep|pron|conj|int|num|art)\.\s*(.+)$/i);if(m)senses.push({pos:({a:'adj.',vt:'v.',vi:'v.'})[m[1].toLowerCase()]||m[1].toLowerCase()+'.',meaning:m[2].split(/[,，;；]/).slice(0,2).join('；')});}
 return senses.length?{ipa:'',senses}:null;
}
function popup(text,ipa,meaning,rect,kind,offline=false,context='',retryAction=null,note=''){
 host=document.createElement('div');host.style.cssText='all:initial!important;position:fixed!important;z-index:2147483647!important;left:0!important;top:0!important;display:block!important';
 const root=host.attachShadow({mode:'closed'});
 root.innerHTML=`<style>
 section{box-sizing:border-box;width:max-content;min-width:124px;max-width:min(340px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;background:rgba(250,250,252,.90);-webkit-backdrop-filter:blur(18px) saturate(130%);backdrop-filter:blur(18px) saturate(130%);color:#1f2022;font:15px/1.7 'Segoe UI','Microsoft YaHei UI','PingFang SC',sans-serif;padding:11px 14px;border-radius:13px;border:1px solid rgba(255,255,255,.72);box-shadow:0 8px 28px rgba(0,0,0,.16),inset 0 1px 0 rgba(255,255,255,.5);overflow-wrap:anywhere;overscroll-behavior:contain}
 @supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){section{background:rgba(250,250,252,.97)}}
section.error main{color:#4c4c50;font-size:14px;line-height:1.6}section.error .retry{background:rgba(0,0,0,.055)}section.word{display:flex;flex-direction:column;gap:0;align-items:stretch}section.word .content{width:100%}.pronunciation{display:flex;align-items:center;gap:5px;color:#666;font-size:13px;margin-bottom:8px}.pronunciation .voice{width:25px;height:25px}.word-row{display:grid;grid-template-columns:3em 1fr;gap:5px;line-height:1.65}.word-pos{font-weight:600;color:#454545}main{white-space:pre-wrap;color:#272727;min-width:0}section.word main{flex:1}.detail{font-size:13px;line-height:1.65;color:#62656a;margin-top:5px;white-space:pre-wrap}.detail:empty{display:none}.actions{display:flex;gap:2px;flex:none}button{border:0;background:transparent;border-radius:50%;height:27px;width:27px;display:grid;place-items:center;cursor:pointer;color:#555;padding:0;flex:none}button:hover{background:#0000000c;color:#111}button:disabled{opacity:.5;cursor:wait}button.text-action{width:auto;height:auto;border-radius:6px;padding:4px 8px;background:#0000000a;font:500 12px/1.4 'Segoe UI','Microsoft YaHei UI',sans-serif;white-space:nowrap}.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}small{display:block;color:#777;margin-top:4px;font-size:12px}small:empty{display:none}.assist{width:auto;height:auto;border-radius:6px;padding:4px 7px;margin-top:5px;background:#0000000a;font:500 12px/1.4 'Segoe UI','Microsoft YaHei UI',sans-serif}.assist:hover{background:#00000012}[hidden]{display:none!important}

 section.translation{max-height:min(75vh,calc(100vh - 24px));scrollbar-width:thin;user-select:text}
 section.translation.long{max-width:min(480px,100vw - 24px);padding:16px 20px}
 .translation main{white-space:normal}
 .translation :is(h1,h2,h3,p,ul,ol,pre){margin:0}
 .translation main>*+*{margin-top:10px}
 .translation :is(h1,h2,h3){font-weight:600;line-height:1.45;font-size:15px}
 .translation h1{font-size:18px}.translation h2{font-size:16px}
 .translation main>*+:is(h1,h2,h3){margin-top:17px}
 .translation main>:is(h1,h2,h3)+*{margin-top:6px}
 .translation :is(ul,ol){padding-left:1.6em}
 .translation li+li,.translation li>ul,.translation li>ol{margin-top:3px}
 .translation code,.translation pre{font:14px/1.6 monospace;background:#0000000a;border-radius:4px;padding:2px 4px}
 .translation pre{white-space:pre-wrap;padding:10px}

 .translation .gridScroll{overflow-x:auto;scrollbar-width:thin;overscroll-behavior-x:contain}
 .translation table{width:100%;border-collapse:collapse;font:inherit;text-align:left}
 .translation :is(th,td){padding:7px 9px;min-width:4em;vertical-align:top;border-bottom:1px solid #0002}
 .translation th{font-weight:600;background:#00000007}
 .translation tbody tr:last-child td{border:0}
 </style><section><div class="content"><div class="pronunciation" hidden><span class="phonetic"></span></div><main></main><div class="detail"></div><small></small><button class="assist" hidden></button></div><div class="actions"><button class="retry" title="获取在线解释" aria-label="获取在线解释" hidden><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.25 10A8.25 8.25 0 1 0 19.6 15.25M20.25 4.6V10h-5.4" stroke-width="1.95"/></svg></button><button class="voice" title="朗读" aria-label="朗读"><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14"/></svg></button></div></section>`;
 const el=q=>root.querySelector(q);
 const formatted=kind==='phrase'||kind==='image';
 let spokenText='';
 function setContent(value){if(kind==='word'){
  const main=el('main');main.replaceChildren();
  const data=typeof value==='object'&&value?value:parseWordResult(String(value));
  if(!data){main.textContent=typeof value==='string'?value:'暂无释义';el('.phonetic').textContent='';el('.detail').textContent='';spokenText='';el('.voice').disabled=true;return;}
  el('.phonetic').textContent=data.ipa?'/'+data.ipa+'/':'';
  el('.detail').textContent=data.explanation||'';
  // Source English is spoken directly. For Chinese-to-English, use the returned translated word.
  spokenText=data.pronunciation_text||((targetLanguage==='zh'&&/^[a-z0-9'-]+$/i.test(text))?text:'');
  el('.voice').disabled=!spokenText;el('.voice').title=spokenText?'朗读':'没有可朗读的词';
  for(const sense of data.senses){const row=document.createElement('div'),pos=document.createElement('span'),meaning=document.createElement('span');row.className='word-row';pos.className='word-pos';pos.textContent=sense.pos;meaning.textContent=sense.meaning;if(!sense.pos)row.style.gridTemplateColumns='1fr';if(sense.pos)row.append(pos);row.append(meaning);main.append(row);}return;
 }if(formatted){el('section').classList.add('translation');el('section').classList.toggle('long',value.length>70||value.includes('\n'));renderTranslation(el('main'),value);return;}const match=String(value).match(/^([\s\S]+?)\n(?:\s*\n)?(?:解释|说明)[：:]\s*([\s\S]+)$/);el('main').textContent=match?match[1].trim():value;el('.detail').textContent=match?match[2].trim():'';}el('section').className=kind;setContent(meaning);el('.retry').hidden=!(kind==='word'&&offline);const isError=Boolean(retryAction)||(typeof meaning==='string'&&Object.values(errors).includes(meaning));if(isError)el('section').classList.add('error');if(note)el('small').textContent=note;
 const messageText=(typeof meaning==='string'?meaning:'')+' '+note;const assist=el('.assist');
 if(messageText.includes('API Key')){assist.hidden=false;assist.textContent='打开设置';assist.onclick=()=>chrome.runtime.sendMessage({type:'open-settings'}).catch(()=>{});}else if(messageText.includes('额度不足')){assist.hidden=false;assist.textContent='检查账户';assist.onclick=()=>chrome.runtime.sendMessage({type:'open-billing'}).catch(()=>{});}
 if(kind!=='word'){el('.actions').hidden=!retryAction;el('.voice').hidden=true;if(retryAction){el('.retry').hidden=false;el('.retry').title=kind==='image'?'重新框选':'重试';el('.retry').setAttribute('aria-label',kind==='image'?'重新框选':'重试');el('.retry').classList.add('text-action');el('.retry').textContent=kind==='image'?'重新框选':'重试';}}else{el('.pronunciation').hidden=isError;el('.pronunciation').append(el('.voice'));} 
 el('.voice').onclick=()=>{const voice=window.speechSynthesis?.getVoices().filter(v=>v.localService&&/^en[-_]US$/i.test(v.lang)).sort((a,b)=>Number(b.lang==='en-US')-Number(a.lang==='en-US'))[0];if(!voice){el('small').textContent='请在系统中安装美式英语语音包';return;}if(!spokenText)return;const u=new SpeechSynthesisUtterance(spokenText);u.voice=voice;u.lang=voice.lang;u.onerror=()=>el('small').textContent='无法朗读，请检查系统语音设置';speechSynthesis.speak(u);};
 el('.retry').onclick=async()=>{if(retryAction){retryAction();return;}const button=el('.retry'),myGeneration=generation;button.disabled=true;button.querySelector('svg').classList.add('spin');el('small').textContent='';const result=await chrome.runtime.sendMessage({type:'explain',kind:'word',manual:true,text,context,targetLanguage}).catch(()=>({ok:false,error:'network'}));if(myGeneration!==generation)return;button.disabled=false;button.querySelector('svg').classList.remove('spin');if(result?.ok&&parseWordResult(result.text)){setContent(result.text);el('.pronunciation').hidden=false;el('.assist').hidden=true;el('section').classList.remove('error');button.hidden=true;positionCard();}else{el('small').textContent=errors[result?.error]||'在线解释失败，请重试。';}};
 document.documentElement.append(host);
 const card=el('section'), gap=12, margin=12;
 function positionCard(){
   const anchor={left:rect.left,top:rect.top,right:rect.right??rect.left+rect.width,bottom:rect.bottom};
   if(!formatted)card.style.maxHeight=(innerHeight-2*margin)+'px';

   let r=card.getBoundingClientRect();
   const sides=[{side:'right',space:innerWidth-anchor.right-gap-margin},{side:'left',space:anchor.left-gap-margin}].filter(p=>p.space>=Math.min(r.width,220)).sort((a,b)=>b.space-a.space);
   const below=innerHeight-anchor.bottom-gap-margin,above=anchor.top-gap-margin;
   let x,y;
   if(below>=r.height){x=Math.max(margin,Math.min(innerWidth-r.width-margin,anchor.left));y=anchor.bottom+gap;}
   else if(above>=r.height){x=Math.max(margin,Math.min(innerWidth-r.width-margin,anchor.left));y=anchor.top-gap-r.height;}
   else if(sides.length){const p=sides[0];card.style.maxWidth=Math.min(r.width,p.space)+'px';r=card.getBoundingClientRect();x=p.side==='right'?anchor.right+gap:anchor.left-gap-r.width;y=Math.max(margin,Math.min(innerHeight-r.height-margin,anchor.top));}
   else {const useBelow=below>=above,available=Math.max(below,above);if(available>=100){card.style.maxHeight=available+'px';r=card.getBoundingClientRect();y=useBelow?anchor.bottom+gap:anchor.top-gap-r.height;}else{y=Math.max(margin,Math.min(innerHeight-r.height-margin,anchor.top));}x=Math.max(margin,Math.min(innerWidth-r.width-margin,anchor.left));}
   host.style.setProperty('left',x+'px','important');host.style.setProperty('top',y+'px','important');
 }
 positionCard();
 window.speechSynthesis?.getVoices();
}
const errors={quota:'API 额度不足，请检查账户余额。',truncated:'译文未完整返回，请缩短选区后重试。',no_key:'请在 Letsflow 设置中填写 DeepSeek API Key。',auth:'API Key 无效，请检查设置。',rate:'请求过于频繁或额度受限，请稍后重试。',timeout:'在线解释超时，请重试。',network:'网络连接失败，请检查网络。',service:'在线服务暂不可用，请检查账户额度或稍后重试。',empty:'未收到解释，请重试。'};
function allowed(e){return !captureMode&&e.button===0&&!e.composedPath().includes(host)&&!e.target.closest('input,textarea,select,[contenteditable="true"]')&&!e.target.isContentEditable;}
// Script checks are conservative. Ambiguous Latin text is confirmed by the online model.
async function classify(text,target){
 const han=/[\p{Script=Han}]/u.test(text), latin=/[a-z]/i.test(text);
 const other=/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}]/u.test(text);
 if(han&&latin)return {translate:true,mixed:true};
 if(other)return {translate:true};
 if(target==='zh'&&han&&!latin)return {translate:false};
 if(target==='en'&&han)return {translate:true};
 if(!/[\p{L}]/u.test(text))return {translate:false};
 let detected;
 try{const result=await chrome.i18n.detectLanguage(text);detected=result?.isReliable&&result.languages?.[0]?.percentage>=80?result.languages[0].language:null;}catch{}
 if(target==='en'&&detected==='en')return {translate:false};
 if(target==='en'&&!detected&&!other&&/^[a-z]+(?:[-'][a-z]+)*$/i.test(text)){const known=await lookup(text.toLowerCase()).catch(()=>null);if(known)return {translate:false};}
 if(target==='zh'&&(detected==='zh'||detected==='zh-CN'||detected==='zh-TW'))return {translate:false};
 return {translate:true,checkTarget:target==='en'&&latin&&!detected,english:detected==='en'||(!detected&&latin&&/^[a-z0-9' -]+$/i.test(text))};
}
async function run(sel,kind){
 const text=kind==='phrase'?sel.toString().trim():sel.toString().trim().replaceAll('’',"'");if(!text||!sel.rangeCount)return;
 const rect=sel.getRangeAt(0).getBoundingClientRect(),context=kind==='word'?contextFor(sel):'',target=targetLanguage;
 close();const id=generation;
 const decision=await classify(text,target);if(id!==generation||!decision.translate)return;
 async function execute(){
  if(id!==generation)return;
  host?.remove();host=null;
  const dictionaryWord=kind==='word';
  if(dictionaryWord){
   const entry=target==='zh'&&decision.english?await lookup(text.toLowerCase()).catch(()=>null):null;if(id!==generation)return;
   const fallback=offlineWord(entry?.[1]);
   if(!fallback)popup(text,'','正在查询…',rect,'word',false,context);
   const request=chrome.runtime.sendMessage({type:'explain',kind:'word',text,context,manual:!fallback,targetLanguage:target,checkTarget:!!decision.checkTarget}).catch(()=>({ok:false,error:'network'}));
   const online=fallback?await Promise.race([request,new Promise(r=>setTimeout(()=>r({ok:false,error:'timeout'}),500))]):await request;
   if(id!==generation)return;host?.remove();host=null;if(online?.ok&&online.text.trim()==='__SAME_LANGUAGE__')return;const data=online?.ok&&parseWordResult(online.text);
   const note=fallback&&!data?(online?.error==='timeout'?'在线超时，已显示离线释义':(errors[online?.error]||'在线解释不可用')+' 已显示离线释义。'):'';
   popup(text,'',data||fallback||(errors[online?.error]||'在线释义不可用，请重试。'),rect,'word',!data,context,null,note);
  }else{
   // When the source is uncertain, do not flash a card for text already in the target language.
   if(!decision.checkTarget)popup(text,'','正在翻译…',rect,'phrase');
   const online=await chrome.runtime.sendMessage({type:'explain',kind:'phrase',text,context,targetLanguage:target,checkTarget:!!decision.checkTarget}).catch(()=>({ok:false,error:'network'}));
   if(id!==generation)return;host?.remove();host=null;
   if(online?.ok&&online.text.trim()==='__SAME_LANGUAGE__')return;
   popup(text,'',online.ok?online.text:(errors[online.error]||'翻译失败，请重试。'),rect,kind==='word'?'word':'phrase',!online.ok,context,online.ok?null:execute);
  }
 }
 await execute();
}
addEventListener('dblclick',e=>{if(!allowed(e))return;const sel=getSelection(),text=sel.toString().trim().replaceAll('’',"'");if(text.length<=60&&/[\p{L}]/u.test(text)&&/^[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*$/u.test(text))run(sel,'word');},true);
addEventListener('mouseup',e=>{if(!dragEnabled||!allowed(e)||!dragStart)return;const distance=Math.hypot(e.clientX-dragStart.x,e.clientY-dragStart.y);dragStart=null;if(distance<8)return;const sel=getSelection(),text=sel.toString().trim();if(text.length>2000){close();const rect=sel.getRangeAt(0).getBoundingClientRect();popup('选中内容','','内容过长，请选择 2000 字符以内的文字。',rect,'phrase');return;}if(text&&/[\p{L}]/u.test(text)&&( /\s/.test(text)||/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)))run(sel,'phrase');},true);
if(window===window.top){
 chrome.runtime.onMessage.addListener((message)=>{
  if(message?.type==='capture-taken'){if(capturePending?.id===message.requestId && capturePending.id===generation){popup('','','正在识别图片中的文字…',capturePending.rect,'image');}return;}
  if(message?.type==='capture-start')beginCapture();
 });
 function beginCapture(){
 if(captureMode)return;
 close();captureMode=true;
 const overlay=document.createElement('div');overlay.style.cssText='position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(0,0,0,.32);touch-action:none;';
 const root=overlay.attachShadow({mode:'closed'});root.innerHTML=`<style>:host{all:initial} .tip{position:fixed;top:18px;left:50%;transform:translateX(-50%);color:white;background:#222e;padding:9px 14px;border-radius:9px;font:13px/1.5 system-ui,'Microsoft YaHei',sans-serif;white-space:nowrap;pointer-events:none}.box{position:fixed;border:2px solid white;box-shadow:0 0 0 9999px #0000;box-sizing:border-box;background:#ffffff24;display:none;pointer-events:none}</style><div class="tip">拖动框选文字区域 · Esc 取消<br>框选截图将发送给 DeepSeek</div><div class="box"></div>`;
 const box=root.querySelector('.box');let start=null;
 const cleanup=()=>{document.removeEventListener('keydown',key,true);overlay.remove();captureMode=false;};
 const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cleanup();}};
 document.addEventListener('keydown',key,true);
 overlay.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();start={x:e.clientX,y:e.clientY};overlay.setPointerCapture(e.pointerId);box.style.display='block';});
 overlay.addEventListener('pointermove',e=>{if(!start)return;const x=Math.min(start.x,e.clientX),y=Math.min(start.y,e.clientY);Object.assign(box.style,{left:x+'px',top:y+'px',width:Math.abs(e.clientX-start.x)+'px',height:Math.abs(e.clientY-start.y)+'px'});});
 overlay.addEventListener('pointerup',async e=>{
  if(!start)return;e.preventDefault();e.stopPropagation();
  const rect={x:Math.max(0,Math.min(start.x,e.clientX)),y:Math.max(0,Math.min(start.y,e.clientY)),width:Math.min(innerWidth,Math.abs(e.clientX-start.x)),height:Math.min(innerHeight,Math.abs(e.clientY-start.y)),viewportWidth:innerWidth,viewportHeight:innerHeight};
  const viewRect={left:rect.x,top:rect.y,bottom:rect.y+rect.height,width:rect.width};cleanup();
  if(rect.width<8||rect.height<8)return;
  const id=++generation;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(id!==generation)return;
  capturePending={id,rect:viewRect};
  const response=await chrome.runtime.sendMessage({type:'capture-explain',rect,requestId:id}).catch(()=>({ok:false,error:'capture_failed'}));
  if(id!==generation)return;capturePending=null;host?.remove();host=null;
  if(response?.ok&&response.text.trim()==='__SAME_LANGUAGE__')return;
  const imageErrors={...errors,truncated:'译文未完整返回，请分区框选。',timeout:'截图翻译超时，请重试或缩小选区。',tab_changed:'页面已切换，请返回后重新框选。',capture_failed:'截图或连接失败，请确认页面权限和网络后重试。',invalid:'框选区域无效，请重新框选。'};
  const noText=response?.ok&&/未识别到文字/.test(response.text);
  popup('','',response?.ok?response.text:(imageErrors[response?.error]||'识别失败，请重试。'),viewRect,'image',false,'',(!response?.ok||noText)?beginCapture:null);
 });
 document.documentElement.append(overlay);
 }
}
})();
