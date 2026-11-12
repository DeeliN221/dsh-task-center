import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {english,translate} from '../src/translations.mjs';
const require=createRequire(process.env.DSH_REACT_TEST_PACKAGE || import.meta.url);
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
function load(react=React,extras={}) {
  let plugin;
  const window={__ModuleLoader__:{load:entry=>{plugin=entry.factory(()=>react);}},localStorage:{getItem:()=>null,setItem(){}},crypto:{randomUUID:()=> 'request-1'}};
  const context={window,AbortController,URLSearchParams,setTimeout,clearTimeout,console,...extras};
  vm.runInNewContext(source,context);
  return {plugin,api:plugin.__test,window};
}
const observable=value=>({getSnapshot:()=>value,subscribe:()=>()=>{}});
function context(locale='en',panel='dsh-task-center') {
  return {locale:observable({active:locale}),layout:{panelInfo:observable({activePanelId:panel})}};
}
test('built unified module uses exact paged panel routes and preserves native APIs',()=>{
  const {api}=load();
  assert.equal(api.panelURL('tasks',2),'/plugins/dsh-task-center/panel?section=tasks&page=2&limit=10');
  assert.equal(api.panelURL('remoteSessions',3,'work'),'/plugins/dsh-task-center/panel?section=remoteSessions&page=3&limit=10&device=work');
  assert.ok(!api.panelURL('tasks',1,'work').includes('device='));
  assert.equal(api.detailURL('notifications','n a'),'/plugins/dsh-task-center/panel?section=notifications&id=n+a');
  assert.doesNotMatch(source,/\/plugins\/dsh-(?:task-center|supervisor)\/state/);
  assert.match(source,/\/api\/task-board\/state/);assert.match(source,/\/plugins\/dsh-cron\/state/);
  for(const operation of ['follow_up','notification_retry','create','prompt','cancel','history','update','run','enable','disable'])assert.ok(source.includes(`"${operation}"`),operation);
});
test('native layout gate and all three tabs render translated labels',()=>{
  const {api,window}=load();
  for(const locale of ['en','zh-CN']) {
    const html=renderToStaticMarkup(React.createElement(api.Page,{ctx:context(locale)}));
    assert.ok(html.includes(translate(locale,'任务中心')));assert.ok(html.includes(translate(locale,'定时脚本')));assert.ok(html.includes(translate(locale,'设备执行')));
    assert.ok(html.includes(translate(locale,'打开任务看板')));
    assert.match(html,/data-dsh-task-center="1"/);
    for(const tab of ['devices','cron']) {
      window.localStorage.getItem=()=>tab;
      const tabHTML=renderToStaticMarkup(React.createElement(api.Page,{ctx:context(locale)}));
      const labels=tab==='devices'?['新建执行会话','发送任务 / 追加要求','暂停执行','查看结果','通知送达记录','追加要求记录']:['创建脚本','全部脚本','执行结果'];
      for(const label of labels)assert.ok(tabHTML.includes(translate(locale,label)),label);
      if(locale==='en')assert.doesNotMatch(tabHTML.replace(/<style>[\s\S]*?<\/style>/g,''),/[\u4e00-\u9fff]/);
    }
    window.localStorage.getItem=()=>null;
  }
});
test('server page controls preserve totals and locale without client slicing',()=>{
  const {api}=load();
  for(const locale of ['en','zh']) {
    api.setLocale(locale);
    const html=renderToStaticMarkup(React.createElement(api.Pager,{source:{value:{page:2,pages:1000,total:10000},setPage(){}}}));
    assert.ok(html.includes(translate(locale,'下一页')));assert.ok(html.includes(translate(locale,'上一页')));assert.match(html,/10000/);assert.match(html,/1000/);assert.doesNotMatch(html,/disabled/);
  }
});
test('native locale is registered and sidebar resolves current language',()=>{
  const {plugin}=load();const entries=[],registered=[];let active='en';
  plugin.apply({effect:fn=>fn(),locale:{register:(...args)=>registered.push(args),getSnapshot:()=>({active})},slots:{inject:(_,fn)=>fn(),register:options=>entries.push(options)}});
  assert.deepEqual(registered.map(x=>x[1]).sort(),['en','zh']);
  const entry=entries.find(x=>x.id==='dsh-task-center');assert.equal(entry.label(),'Task center');active='zh';assert.equal(entry.label(),'任务中心');
  assert.ok(entries.find(x=>x.key==='dsh-task-center'));assert.ok(entries.find(x=>x.id==='dsh-task-center-continue'));
});
test('actual useResource gates requests by selection, document.hidden, and demand',async()=>{
  const effects=[],calls=[],listeners=new Map();let selected=false;
  const document={hidden:false,addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
  const react={...React,useContext:()=>selected,useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useMemo:fn=>fn(),useEffect:fn=>effects.push(fn)};
  const {api}=load(react,{document,fetch:(...args)=>new Promise((resolve,reject)=>calls.push({args,resolve,reject}))});
  function mount(enabled=true) {effects.length=0;api.useResource(api.panelURL('devices'),enabled);return effects.map(fn=>fn()).filter(Boolean);}
  let cleanups=mount();assert.equal(calls.length,0);cleanups.reverse().forEach(fn=>fn());
  selected=true;document.hidden=true;cleanups=mount();assert.equal(calls.length,0);
  document.hidden=false;listeners.get('visibilitychange')();assert.equal(calls.length,1);
  document.hidden=true;listeners.get('visibilitychange')();assert.equal(calls[0].args[1].signal.aborted,true);
  calls[0].resolve({status:200,ok:true,json(){assert.fail('hidden response must be ignored');}});await new Promise(resolve=>setImmediate(resolve));cleanups.reverse().forEach(fn=>fn());
  cleanups=mount(false);assert.equal(calls.length,1);cleanups.reverse().forEach(fn=>fn());
});
test('all static Chinese UI text has English keys, plus dynamic templates',()=>{
  const original=readFileSync(new URL('../src/client.mjs',import.meta.url),'utf8');
  const strings=[...original.matchAll(/tr\('((?:\\.|[^'\\])*)'\)/g)].map(x=>x[1]);
  for(const text of strings)assert.ok(Object.hasOwn(english,text),text);
  for(const [key,value] of Object.entries(english)){assert.ok(value);assert.doesNotMatch(value,/[\u4e00-\u9fff]/,key);}
  assert.equal(translate('en','第 {0} / {1} 页 · 共 {2} 条',[2,10,100]),'Page 2 of 10 · 100 records');
});
test('migration continuation remains a prefilled draft and original cron validation works',()=>{
  const {api}=load();const id='session-14b127ca-6af3-5b22-996d-3d112c9cbec0';
  assert.match(api.continuationPrompt('codex',id),new RegExp(`请先阅读 codex ${id} 会话内容`));
  assert.match(source,/whenDraftExists: "append"/);
  const job=api.jobInput({id:'test',title:'Test',command:'["python3","script.py"]',cron:'0 9 * * *',timeZone:'Asia/Shanghai',timeoutSeconds:'600',cwd:'/tmp',enabled:false},false);
  assert.equal(job.command[0],'python3');assert.equal(job.enabled,false);
  assert.throws(()=>api.jobInput({id:'../bad'},false));
});
