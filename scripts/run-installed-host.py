#!/usr/bin/env python3
"""Bounded real DSH Host rehearsal; only an exclusive task-runtime fixture."""
import pathlib,os,json,subprocess,threading,re,socket,http.server,http.cookiejar,urllib.request,time,sys
root=pathlib.Path(sys.argv[1]).resolve()
assert str(root).startswith('/data/workspace/state/betterdsh-20261120/task-runtime/dependency-repair/host-')
evidence=root/'evidence';evidence.mkdir(exist_ok=True)
assert not (evidence/'process.json').exists(),'exclusive run already used'
requests=[]
class Mock(http.server.BaseHTTPRequestHandler):
 def do_POST(self):
  data=json.loads(self.rfile.read(int(self.headers['content-length'])))
  requests.append(data);raw=json.dumps({'id':'mock-'+str(len(requests))}).encode();self.send_response(200);self.send_header('content-type','application/json');self.end_headers();self.wfile.write(raw)
 def log_message(self,*_):pass
mock=http.server.ThreadingHTTPServer(('127.0.0.1',0),Mock);threading.Thread(target=mock.serve_forever,daemon=True).start()
settings=root/'home/supervisor/settings.json';settings.parent.mkdir(parents=True,exist_ok=True)
settings.write_text(json.dumps({'ntfy':{'url':f'http://127.0.0.1:{mock.server_port}/','topic':'synthetic-only'},'remoteMachines':[],'coordination':{'enabled':False}}))
routes=root/'home/cron/notify-routes.json';routes.parent.mkdir(parents=True,exist_ok=True);routes.write_text(json.dumps({'routes':{}}))
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
origin=f'http://127.0.0.1:{port}'
env={k:v for k,v in os.environ.items() if k in ['PATH','LANG','TZ','NODE_EXTRA_CA_CERTS']}
env.update(DSH_HOME=str(root/'home'),DSH_PROFILE='web',DSH_PROFILE_DIR=str(root/'home/profiles/web'),DSH_TELEMETRY_DISABLED='1',DSH_DEVICE_NAME='isolated-dependency-fixture',TASK_RUNTIME_FIXTURE_ROOT=str(root),TMPDIR=str(root/'tmp'))
args=['node','/app/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js','web','--no-open','--host','127.0.0.1','--port',str(port)]
p=subprocess.Popen(args,cwd=root/'workspace',env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
(evidence/'process.json').write_text(json.dumps({'pid':p.pid,'command':args,'env':env,'cwd':str(root/'workspace')},indent=2))
ready=threading.Event();bootstrap=[]
def logging():
 with (evidence/'startup.log').open('w') as f:
  for line in p.stdout:
   line=re.sub(r'\x1b\[[0-9;]*m','',line)
   match=re.search(r'https?://[^\s]+[?&]token=[^\s]+',line)
   if match:bootstrap.append(match.group(0));ready.set()
   f.write(re.sub(r'([?&]token=)[^\s&]+',r'\1[redacted]',line));f.flush()
thread=threading.Thread(target=logging,daemon=True);thread.start()
success=False
try:
 assert ready.wait(25),'Host did not expose bootstrap; inspect startup log'
 assert bootstrap[0].startswith(origin+'/?token='),bootstrap[0].split('?')[0]
 jar=http.cookiejar.CookieJar();op=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(jar))
 with op.open(bootstrap[0],timeout=10) as r:html=r.read().decode();assert r.status==200 and '__DSH_BOOT__' in html
 deadline=time.monotonic()+15
 while True:
  try:
   with op.open(origin+'/plugins/dsh-task-center/state',timeout=10) as r:state=json.load(r);assert r.status==200 and 'supervisor' in state
   break
  except urllib.error.HTTPError as e:
   if e.code!=404 or time.monotonic()>deadline or p.poll() is not None:raise
   time.sleep(0.2)
 (evidence/'http-state.json').write_text(json.dumps(state,indent=2))
 request=urllib.request.Request(origin+'/__dependency-fixture/run',data=b'{}',headers={'Content-Type':'application/json','Origin':origin})
 with op.open(request,timeout=55) as r:result=json.load(r)
 (evidence/'http-run.json').write_text(json.dumps(result,indent=2));assert result.get('passed') is True,result
 # A genuine second status read exercises the installed persistent notification outbox.
 with op.open(origin+'/plugins/dsh-task-center/state',timeout=10) as r:after=json.load(r)
 (evidence/'http-after.json').write_text(json.dumps(after,indent=2))
 assert len(requests)==3,{'mockNotifications':len(requests)}
 records=after['supervisor']['notifications']['records']
 assert len(records)==3 and len({x['executionId'] for x in records})==3
 assert all(x['push']['status']=='sent' and x['push']['attempts']==1 and x['chat']['status']=='archived' for x in records)
 assert {x['push']['receipt'] for x in records}=={'mock-1','mock-2','mock-3'},'execution receipt mismatch'
 success=True
finally:
 p.terminate()
 try:p.wait(timeout=12)
 except subprocess.TimeoutExpired:p.kill();p.wait(timeout=5)
 thread.join(timeout=2);mock.shutdown();mock.server_close()
 (evidence/'mock-notifications.json').write_text(json.dumps(requests,indent=2))
 closed=False
 with socket.socket() as sock:closed=sock.connect_ex(('127.0.0.1',port))!=0
 (evidence/'cleanup.json').write_text(json.dumps({'hostPid':p.pid,'exit':p.returncode,'processAbsent':not pathlib.Path(f'/proc/{p.pid}').exists(),'hostPortClosed':closed,'mockServerClosed':True,'passed':success},indent=2))
print(json.dumps({'passed':success,'root':str(root),'hostExit':p.returncode,'notifications':len(requests)}))
