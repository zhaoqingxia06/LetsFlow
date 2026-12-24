"""Run in a disposable Chromium profile. No real API key or external requests."""
import argparse, json, pathlib, tempfile, threading, time, zipfile, shutil, os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

P=argparse.ArgumentParser()
P.add_argument("source", help="Unpacked extension root or ZIP")
P.add_argument("--negative-control", action="store_true", help="Disable dblclick in disposable copy only")
P.add_argument("--chromium", default=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium") or shutil.which("google-chrome"))
a=P.parse_args()
class Fixture(BaseHTTPRequestHandler):
 def do_GET(self):
  self.send_response(200);self.send_header("Content-Type","text/html; charset=utf-8");self.end_headers()
  self.wfile.write('''<!doctype html><meta charset="utf-8"><style>body{font:24px sans-serif;margin:60px}p{margin:45px 0}</style><p><span id="word">improve</span></p><p><span id="sentence">We need a better solution.</span></p><p><span id="target">这是中文测试。</span></p><p><span id="another">Please check the result.</span></p><p id="image">IMAGETEXT</p>'''.encode())
 def log_message(self,*args): pass
server=ThreadingHTTPServer(("127.0.0.1",0),Fixture)
threading.Thread(target=server.serve_forever,daemon=True).start()
results=[]
def test(name,fn):
 try: fn(); results.append((name,"PASS",""));print("PASS",name,flush=True)
 except Exception as ex: results.append((name,"FAIL",str(ex)));print("FAIL",name,str(ex),flush=True)
def require(value,msg):
 if not value: raise AssertionError(msg)
with tempfile.TemporaryDirectory() as tmp:
 root=pathlib.Path(tmp)/"source"
 src=pathlib.Path(a.source)
 if src.is_dir(): shutil.copytree(src,root,ignore=shutil.ignore_patterns(".git",".agents","node_modules"))
 else:
  root.mkdir()
  with zipfile.ZipFile(src) as z:
   for item in z.infolist():
    dest=(root/item.filename).resolve()
    require(dest.is_relative_to(root.resolve()),"unsafe ZIP entry")
   z.extractall(root)
 manifest=json.loads((root/"manifest.json").read_text(encoding="utf-8"))
 print("Version",manifest["version"],flush=True)
 if a.negative_control:
  script=root/"word.js";s=script.read_text(encoding="utf-8");require("addEventListener('dblclick'" in s,"mutation anchor missing")
  script.write_text(s.replace("addEventListener('dblclick'","addEventListener('verify-disabled-dblclick'",1),encoding="utf-8")
 with sync_playwright() as p:
  ctx=p.chromium.launch_persistent_context(str(pathlib.Path(tmp)/"profile"),executable_path=a.chromium,headless=True,args=["--no-sandbox","--disable-extensions-except="+str(root),"--load-extension="+str(root),"--disable-background-networking"])
  sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker",timeout=10000)
  extid=sw.url.split("/")[2]
  sw.evaluate("""()=>{const native=globalThis.fetch.bind(globalThis);globalThis.verifyCalls=[];globalThis.verifyMode='ok';globalThis.fetch=async (url,opts)=>{if(!String(url).startsWith('https://api.deepseek.com/'))return native(url,opts);const req=JSON.parse(opts.body); verifyCalls.push(req); if(verifyMode==='slow')await new Promise(r=>setTimeout(r,1600));if(verifyMode==='auth')return new Response('{}',{status:401}); const system=req.messages[0].content;let content=system.includes('只返回 JSON 对象')?JSON.stringify({ipa:'ɪmˈpruːv',senses:[{pos:'v.',meaning:'改善（MOCK）'}],explanation:'',pronunciation_text:'improve'}):Array.isArray(req.messages[1].content)?'截图译文 MOCK':'句子译文 MOCK';return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]}),{status:200,headers:{'Content-Type':'application/json'}});};}""")
  settings=ctx.new_page();settings.goto(f"chrome-extension://{extid}/settings.html")
  settings.locator("#key").fill("verify-placeholder-not-a-real-secret");settings.locator("#save").click()
  def key_saved():
   settings.reload();settings.wait_for_function("document.querySelector('#state').textContent==='已保存'")
   require(settings.locator("#key").input_value()=="","key exposed")
  test("fake key save and reload",key_saved)
  page=ctx.new_page();page.goto(f"http://127.0.0.1:{server.server_port}/");page.bring_to_front()
  cdp=ctx.new_cdp_session(page)
  def shadow_text():
   tree=cdp.send("DOM.getDocument",{"depth":-1,"pierce":True})["root"]
   out=[]
   def walk(n,shadow=False):
    if n.get("nodeName") in ("STYLE","SCRIPT"):return
    if shadow and n.get("nodeType")==3:out.append(n.get("nodeValue",""))
    for x in n.get("children",[]):walk(x,shadow)
    for x in n.get("shadowRoots",[]):walk(x,True)
   walk(tree);return " ".join(out)
  def expect(s,timeout=3500):
   end=time.monotonic()+timeout/1000
   while time.monotonic()<end:
    if s in shadow_text(): return
    page.wait_for_timeout(100)
   raise AssertionError(f"Expected popup {s!r}; got {shadow_text()[:300]!r}")
  def clear():
   page.keyboard.press("Escape");page.wait_for_timeout(100)
  def drag(selector):
   box=page.locator(selector).bounding_box();x,y=box["x"],box["y"]+box["height"]/2
   page.mouse.move(x+1,y);page.mouse.down();page.mouse.move(x+box["width"]-1,y,steps=15);page.mouse.up()
  def dbl():
   clear();page.locator("#word").dblclick();expect("改善（MOCK）")
  test("double-click word -> structured online meaning",dbl)
  def phrase():
   clear();drag("#sentence");expect("句子译文 MOCK")
  test("drag sentence -> translated popup",phrase)
  def no_target():
   clear();before=sw.evaluate("verifyCalls.length");drag("#target");page.wait_for_timeout(800)
   require(sw.evaluate("verifyCalls.length")==before,"target-language text called model")
   require(not shadow_text(),"target-language popup unexpectedly appeared")
  test("target language suppresses popup and API",no_target)
  def auth_error():
   clear();sw.evaluate("verifyMode='auth'");drag("#another");expect("API Key 无效");sw.evaluate("verifyMode='ok'")
  test("401 error returns actionable message",auth_error)
  def capture():
   clear()
   print("CAPTURE API",sw.evaluate("""async()=>{try{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const img=await chrome.tabs.captureVisibleTab(tab.windowId,{format:"png"});return img.startsWith("data:image/png")?"ok":"not-png";}catch(e){return String(e);}}"""),flush=True)
   # Call the same message sent by the shortcut handler; physical OS shortcut is a separate manual check.
   sw.evaluate("""async()=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});await chrome.tabs.sendMessage(tab.id,{type:'capture-start'},{frameId:0});}""")
   expect("拖动框选文字区域")
   page.mouse.move(55,400);page.mouse.down();page.mouse.move(310,480,steps=10);page.mouse.up();expect("截图译文 MOCK",6500)
   require(sw.evaluate("verifyCalls.some(r=>Array.isArray(r.messages[1].content)&&r.messages[1].content.some(x=>x.type==='image_url'&&x.image_url.url.startsWith('data:image/jpeg;base64,')))"),"no cropped screenshot request")
  test("capture overlay + crop + mocked OCR translation",capture)
  def offline():
   clear();sw.evaluate("verifyMode='slow'");page.locator("#word").dblclick();expect("在线超时，已显示离线释义",1800);sw.evaluate("verifyMode='ok'")
  test("offline fallback on slow API",offline)
  def key_delete():
   settings.bring_to_front();settings.locator("#delete").click();settings.reload();settings.wait_for_function("document.querySelector('#state').textContent==='未保存'")
   require(not sw.evaluate("chrome.storage.local.get('apiKey').then(x=>!!x.apiKey)"),"fake key remained")
  test("key removal persists",key_delete)
  ctx.close()
server.shutdown()
print(f"SUMMARY {sum(x[1]=='PASS' for x in results)}/{len(results)} PASS")
raise SystemExit(1 if any(x[1]=='FAIL' for x in results) else 0)
