import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {english,translate} from '../src/translations.ts';
const require=createRequire(process.env.DSH_REACT_TEST_PACKAGE || import.meta.url);
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
const BOARD_MODULE='@linxin666/dsh-client-ui-task-board';
const BOARD_INJECT=['slots','sessions','workspaces','connection','configForms','locale','remote','remote.session','uiWorkspace','layout'];
// One asset, four registrations: the deep-link helper, the panel, the boarded
// UI, and the scheduled-session mark.
function load(react=React,extras={},options={}) {
  const factories=new Map(),materialized=new Map(),boardCalls=[];
  const board=options.board===undefined?{name:'fake-board',inject:BOARD_INJECT,apply:ctx=>boardCalls.push(ctx)}:options.board;
  let resolve;
  const materialize=id=>{
    if(!materialized.has(id)){const factory=factories.get(id);if(!factory)throw new Error(`module not registered: ${id}`);materialized.set(id,factory(resolve));}
    return materialized.get(id);
  };
  resolve=id=>id==='react'?react
    :id==='@deepseek-ai/dsh-client-ui-primitives'?{writeClipboard:async()=>true,MarkdownText:({text})=>React.createElement('div',{className:'md-stub'},text),MarkdownDelegateProvider:({children})=>children}
    :id===BOARD_MODULE?(board==='throw'?(()=>{throw new Error('board module unavailable')})():board)
    :materialize(id);
  const window={__ModuleLoader__:{load:entry=>factories.set(entry.id,entry.factory)},localStorage:{getItem:()=>null,setItem(){}},crypto:{randomUUID:()=> 'request-1'}};
  const context={window,AbortController,URL,URLSearchParams,queueMicrotask,setTimeout,clearTimeout,console,...extras};
  vm.runInNewContext(source,context);
  const plugin=materialize('dsh-task-center');
  return {plugin,api:plugin.__test,navigation:materialize('dsh-session-links-navigation'),window,factories,board,boardCalls};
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
  for(const operation of ['follow_up','notification_retry','create','prompt','cancel','history','update','run','enable','disable'])assert.match(source,new RegExp(`['\"]${operation}['\"]`),operation);
});
test('single scroll keeps tasks first and moves scheduled work into its own view',()=>{
  const {api}=load();
  for(const locale of ['en','zh-CN']) {
    const html=renderToStaticMarkup(React.createElement(api.Page,{ctx:context(locale)}));
    assert.ok(html.includes(translate(locale,'任务中心')));
    assert.ok(html.includes(translate(locale,'打开任务看板')));
    assert.match(html,/data-dsh-task-center="1"/);
    assert.doesNotMatch(html,/role="tablist"/);
    assert.ok(html.includes(translate(locale,'任务')));
    assert.ok(html.includes(translate(locale,'定时任务')));
    const heading='<h2>'+translate(locale,'任务')+'</h2>';
    const order=[heading,translate(locale,'设备与会话'),translate(locale,'通知与记录')].map(text=>html.indexOf(text));
    for(const index of order)assert.ok(index>=0,JSON.stringify(order));
    for(let i=1;i<order.length;i++)assert.ok(order[i-1]<order[i],'section order');
    // Demoted sections mount lazily: closed <details> render no polling UI.
    for(const label of ['新建执行会话','创建脚本','通知送达记录'])assert.ok(!html.includes(translate(locale,label)),label);
    assert.ok(html.includes(translate(locale,'暂无任务')));
    if(locale==='en')assert.doesNotMatch(html.replace(/<style>[\s\S]*?<\/style>/g,''),/[\u4e00-\u9fff]/);
  }
});
test('device badge separates offline from an online device whose session list timed out',()=>{
  const {api}=load();
  api.setLocale('zh');
  assert.equal(api.deviceBadgeLabel({online:true, sessionsAvailable:true}), '在线');
  assert.equal(api.deviceBadgeLabel({online:true, sessionsAvailable:false}), '在线（列表超时）');
  assert.equal(api.deviceBadgeValue({online:true, sessionsAvailable:false}), 'online');
  assert.equal(api.deviceBadgeLabel({online:false, status:'auth-failed'}), '认证失败');
  assert.equal(api.deviceBadgeValue({online:false, status:'auth-failed'}), 'failed');
  assert.equal(api.deviceBadgeLabel({online:false}), '离线');
  assert.equal(api.deviceBadgeValue({online:false}), 'offline');
  api.setLocale('en');
  assert.equal(api.deviceBadgeLabel({online:true, sessionsAvailable:false}), 'Online (session list timed out)');
  assert.equal(api.deviceBadgeLabel({online:true, sessionsAvailable:true}), 'Online');
});
test('a collapsed card is a title, a status tint and a session link — nothing else',()=>{
  const {api}=load();
  api.setLocale('zh');
  const session='session-11111111-1111-1111-1111-111111111111';
  const task={id:'t-1',title:'重构面板',status:'running',model:'codex/gpt-6.1-sol',permission:'high',
    executions:[{id:'e-1',startedAt:Date.now()-125000,endedAt:Date.now()-5000,sessionId:session,result:'succeeded',summary:{text:'第一行结论\n第二行正文'}}]};
  const html=renderToStaticMarkup(React.createElement(api.TaskRow,{task,ctx:context('zh')}));
  assert.ok(html.includes('重构面板'));
  assert.ok(html.includes('data-status="running"'));
  assert.ok(html.includes('data-tone="active"'),'status tint');
  assert.match(html,/<span class="dtc-sr">执行中<\/span>/);
  assert.ok(!/<span class="dtc-badge"[^>]*>执行中<\/span>/.test(html),'no status badge text');
  assert.match(html,/<button type="button" class="dtc-icon" aria-label="执行会话"/);
  // No elapsed time, no one-line summary, no dispatch handle while collapsed.
  assert.doesNotMatch(html,/dtc-task-meta|dtc-task-say/);
  assert.doesNotMatch(html,/\d+[smh]\b/,'no duration');
  assert.doesNotMatch(html,/dtc-handle/,'no run button');
  assert.ok(!html.includes('第一行结论'),'reply stays out of the collapsed row');
  assert.ok(!html.includes('dtc-task-body'),'collapsed by default');
  assert.equal(api.oneLine('a  b\nc',8),'a b c');
  assert.equal(api.oneLine('abcdefgh',4),'abc…');
  assert.equal(api.verificationOf({verification:{contract:{enabled:true},applicability:'goal-disabled',attempts:[]}}).label,'验收未启用');
  assert.equal(api.verificationOf({verification:{contract:{enabled:true},attempts:[{ok:true}]}}).tone,'success');
  assert.equal(api.verificationOf({}),null);
});
test('expanding a card shows the whole last reply, not a one-line summary',()=>{
  const {api}=load();
  api.setLocale('zh');
  const task={id:'t-2',title:'重构面板',status:'done',
    executions:[{id:'e-2',startedAt:1,endedAt:2,result:'succeeded',summary:{text:'第一行结论\n第二行正文'}}]};
  const html=renderToStaticMarkup(React.createElement(api.TaskRow,{task,ctx:context('zh'),defaultOpen:true}));
  assert.ok(html.includes('最后回答'));
  assert.match(html,/第一行结论\n第二行正文/,'full reply, line breaks kept');
  assert.ok(html.includes('打开看板'));
});
test('the reply body renders markdown instead of raw source',()=>{
  const {api}=load();
  api.setLocale('zh');
  const reply='## 结论\n\n- 第一项 **粗体**\n- 第二项 [外链](https://example.test/a) 与 [本地](/data/x.md)\n\n> 引用\n\n`code` 保持行内';
  const task={id:'t-3',title:'md',status:'done',executions:[{id:'e-3',startedAt:1,endedAt:2,result:'succeeded',summary:{text:reply}}]};
  const html=renderToStaticMarkup(React.createElement(api.TaskRow,{task,ctx:context('zh'),defaultOpen:true}));
  assert.match(html,/<h4>结论<\/h4>/);
  assert.match(html,/<ul><li>第一项 <strong>粗体<\/strong><\/li>/);
  assert.match(html,/<a href="https:\/\/example\.test\/a" target="_blank"/);
  assert.ok(!html.includes('href="/data/x.md"'),'local paths stay text');
  assert.match(html,/<blockquote>引用<\/blockquote>/);
  assert.match(html,/<code>code<\/code>/);
  const replyBlock=html.slice(html.indexOf('dtc-reply-text'),html.indexOf('dtc-actions'));
  assert.ok(!replyBlock.includes('## 结论'),'no raw heading markers in the reply');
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
  const {plugin,navigation}=load();const entries=[],registered=[],dependencies=[];let active='en';
  plugin.apply({plugin:value=>dependencies.push(value),effect:fn=>fn(),locale:{register:(...args)=>registered.push(args),getSnapshot:()=>({active})},slots:{inject:(_,fn)=>fn(),register:options=>entries.push(options)}});
  assert.deepEqual(dependencies,[navigation]);
  assert.equal(registered.length,1);assert.equal(registered[0][0],'dsh-task-center');
  assert.deepEqual(Object.keys(registered[0][1]).sort(),['en','zh']);
  assert.equal(registered[0][1].en['发送要求'],'Send request');
  const entry=entries.find(x=>x.id==='dsh-task-center');assert.equal(entry.label(),'Task center');active='zh';assert.equal(entry.label(),'任务中心');
  assert.ok(entries.find(x=>x.key==='dsh-task-center'));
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
  const original=readFileSync(new URL('../src/client.ts',import.meta.url),'utf8');
  const strings=[...original.matchAll(/tr\('((?:\\.|[^'\\])*)'\)/g)].map(x=>x[1]);
  for(const text of strings)assert.ok(Object.hasOwn(english,text),text);
  for(const [,template] of original.matchAll(/tr`([^`]*)`/g)) {
    let index=0;const key=template.replace(/\$\{[^}]*\}/g,()=>`{${index++}}`);
    assert.ok(Object.hasOwn(english,key),key);
    const values=Array.from({length:index},(_,i)=>`value-${i}`);
    const actual=translate('en',key,values);assert.doesNotMatch(actual,/[\u4e00-\u9fff]|\{\d+\}/);
    for(const value of values)assert.ok(actual.includes(value),key);
  }
  for(const [key,value] of Object.entries(english)){assert.ok(value);assert.doesNotMatch(value,/[\u4e00-\u9fff]/,key);}
  assert.equal(translate('en','第 {0} / {1} 页 · 共 {2} 条',[2,10,100]),'Page 2 of 10 · 100 records');
});

test('scheduled cards derive cadence, next run and last result',()=>{
  const {api}=load();
  api.setLocale('zh');
  const now=Date.now();
  const daily={tags:[{name:'定时'}],schedule:{enabled:true,cron:'0 8 * * *',nextRunAt:now+3600000}};
  const weekly={tags:[],schedule:{enabled:true,cron:'0 4 * * 6',nextRunAt:now+3600000}};
  const monthly={tags:[],schedule:{enabled:true,cron:'0 4 1 * *',nextRunAt:now+3600000}};
  const monitor={tags:[{name:'silent-monitor'}],schedule:{enabled:true,cron:'0 1 * * *',nextRunAt:now+3600000}};
  assert.equal(api.schedCadence(daily),'daily');
  assert.equal(api.schedCadence(weekly),'weekly');
  assert.equal(api.schedCadence(monthly),'monthly');
  assert.equal(api.schedCadence(monitor),'monitor');
  const task={id:'t1',title:'学习：每日研究资讯',status:'todo',reuseSession:true,schedule:daily.schedule,
    executions:[{id:'e1',startedAt:now-7200000,endedAt:now-3600000,result:'succeeded',summary:{text:'[SILENT]',seq:5},sessionId:'session-11111111-1111-1111-1111-111111111111'}]};
  assert.equal(api.schedState(task).key,'silent');
  assert.ok(api.schedNextLabel(task).length>0);
  const html=renderToStaticMarkup(React.createElement(api.SchedRow,{ctx:{},task,open:true,onToggle(){},onChanged(){}}));
  assert.ok(html.includes('明天') || html.includes('今天') || html.includes('后天'));
  assert.ok(html.includes('静默'));
  assert.ok(html.includes('复用'));
  assert.ok(html.includes('静默'));
  const paused={...task,schedule:{...daily.schedule,enabled:false}};
  assert.equal(api.schedState(paused).key,'paused');
});

test('cron validation remains strict after removing the continuation dock',()=>{
  const {api}=load();
  const job=api.jobInput({id:'test',title:'Test',command:'[\"python3\",\"script.py\"]',cron:'0 9 * * *',timeZone:'Asia/Shanghai',timeoutSeconds:'600',cwd:'/tmp',enabled:false},false);
  assert.equal(job.command[0],'python3');assert.equal(job.enabled,false);
  assert.throws(()=>api.jobInput({id:'../bad'},false));
});

test('production badges and collapsed identifiers render translated values',()=>{
  const {api}=load();
  for(const locale of ['en','zh']) {
    api.setLocale(locale);
    for(const [value,tone,key] of [['enabled','success','已启用'],['waiting','wait','等待执行'],['timeout','danger','超时'],['dispatching','active','安排中'],['managed','neutral','系统管理']]) {
      const html=renderToStaticMarkup(React.createElement(api.Badge,{value}));
      assert.ok(html.includes(`data-tone="${tone}"`));assert.ok(html.includes(translate(locale,key)));
    }
    const html=renderToStaticMarkup(React.createElement(api.Identifiers,{items:[[translate(locale,'任务'),'task-1'],[translate(locale,'会话'),null]]}));
    assert.match(html,/<details class="dtc-identifiers">/);assert.doesNotMatch(html,/<details[^>]* open/);
    assert.ok(html.includes(translate(locale,'标识详情')));assert.ok(html.includes(translate(locale,'{0}：{1}',[translate(locale,'任务'),'task-1'])));
    const form=renderToStaticMarkup(React.createElement(api.JobEditor,{onClose(){}}));
    assert.ok(form.includes(translate(locale,'命令与参数（JSON 数组）')));
    if(locale==='en')assert.doesNotMatch(form,/[\u4e00-\u9fff]/);
  }
});
test('production deep links validate aliases, consume cookie once and sanitize copied URLs',()=>{
  const {navigation:n}=load();const id='session-11111111-1111-1111-1111-111111111111';
  assert.equal(n.readRoute(`https://example.test/?sessionId=${id}`).sessionId,id);
  for(const query of [`session=bad`,`session=${id}&session=${id}`,`session=${id}&sessionId=session-22222222-2222-2222-2222-222222222222`])assert.equal(n.readRoute(`https://example.test/?${query}`).kind,'invalid');
  const browser={document:{cookie:`dsh-session-target=${id}`}};
  assert.equal(n.consumeTargetCookie(browser),id);assert.match(browser.document.cookie,/Max-Age=0/);
  assert.equal(n.consumeTargetCookie({document:{cookie:`dsh-session-target=${id}; dsh-session-target=${id}`}}),undefined);
  const url=new URL(n.sessionUrl(`https://user:pass@example.test/?sessionId=${id}&token=private&code=private&keep=yes#private`,id,true));
  assert.equal(url.username,'');assert.equal(url.password,'');assert.equal(url.hash,'');assert.equal(url.searchParams.get('keep'),'yes');
  assert.equal(url.searchParams.get('session'),id);for(const key of ['token','code','sessionId'])assert.equal(url.searchParams.has(key),false);
});
test('production router keeps startup, history, missing, archived and disposal behavior',()=>{
  const {navigation:n}=load();const first='session-11111111-1111-1111-1111-111111111111',second='session-22222222-2222-2222-2222-222222222222';
  let rows={phase:'ready',byId:{[first]:{id:first,retainedBy:{mainView:1}},[second]:{id:second}}};
  let archived=[],panel=null;const subscribers=new Set(),events=new Map(),queue=[],opened=[],statuses=[],writes=[];
  const list={getSnapshot:()=>rows,subscribe:fn=>{subscribers.add(fn);return()=>subscribers.delete(fn);}};
  const browser={location:{href:`https://example.test/?sessionId=${second}`},document:{cookie:''},history:{state:null},addEventListener:(key,fn)=>events.set(key,fn),removeEventListener:key=>events.delete(key)};
  for(const mode of ['replaceState','pushState'])browser.history[mode]=(_,__,url)=>{writes.push(mode);browser.location.href=String(url);};
  const router=n.createRouter({sessions:{list},workspaces:{list:{...list,getSnapshot:()=>({phase:'ready',archivedSessionIds:archived})}},layout:{panelInfo:{...list,getSnapshot:()=>({activePanelId:panel})}},browser,schedule:fn=>queue.push(fn),uiWorkspace:{openSession:id=>{opened.push(id);panel=null;rows={...rows,byId:{[first]:{id:first},[second]:{id:second,retainedBy:{mainView:1}}}};}},showStatus:state=>{statuses.push(state);panel='session-links-status';},clearStatus:()=>statuses.push(null)});
  const flush=()=>{while(queue.length)queue.shift()();};
  router.start();assert.equal(statuses.at(-1),'loading');flush();assert.deepEqual(opened,[second]);assert.equal(writes.at(-1),'replaceState');
  browser.location.href=`https://example.test/?session=${first}`;archived=[first];events.get('popstate')();flush();assert.equal(statuses.at(-1),'archived');assert.deepEqual(opened,[second]);
  archived=[];router.retry();flush();assert.deepEqual(opened,[second,first]);
  browser.location.href='https://example.test/?session=session-33333333-3333-3333-3333-333333333333';events.get('popstate')();flush();assert.equal(statuses.at(-1),'missing');
  browser.location.href='https://example.test/?session=bad';events.get('popstate')();flush();assert.equal(statuses.at(-1),'invalid');
  router.dispose();assert.equal(events.size,0);assert.equal(subscribers.size,0);
});

test('one asset registers two modules and mounts the board on the panel fiber',()=>{
  const {plugin,board,boardCalls,factories}=load();
  assert.deepEqual([...factories.keys()],['dsh-session-links-navigation','dsh-task-center',BOARD_MODULE,'dsh-scheduled-mark']);
  assert.deepEqual([...plugin.inject],[...new Set(['slots','locale','layout',...BOARD_INJECT])]);
  assert.ok(!plugin.inject.includes('sidebarRightTabs'));
  assert.ok(!plugin.inject.includes('sidebarRight'));
  assert.match(source,/sidebarRightTabs/);
  assert.match(source,/sidebar\.right\.pane\.tab/);
  // Resolve the generated declarations and exercise the actual native tab
  // registration; bundlers may preserve the template or fold it to a literal.
  const declaration=name=>{
    const match=source.match(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*[^;]+;`));
    assert.ok(match,`generated declaration for ${name}`);
    return match[0];
  };
  const start=source.indexOf('function registerTaskBoardSidebarPanel(');
  const end=source.indexOf('function registerTaskBoardPanel(',start);
  assert.ok(start>=0&&end>start,'generated native sidebar wiring exists');
  const native=vm.runInNewContext(`${declaration('TASK_BOARD_PANEL_ID')}\n${declaration('TASK_BOARD_TAB_ID')}\n${source.slice(start,end)}\nregisterTaskBoardSidebarPanel`,
    {TaskBoardPanelIcon(){},TaskBoardSidebarPanel(){},t:key=>key});
  const tabs=[],bodies=[];
  native({inject(names,fn){assert.deepEqual([...names],['sidebarRightTabs']);return fn({get:()=>({register:tab=>tabs.push(tab)})})},
    slots:{inject(name,fn){assert.equal(name,'sidebar.right.pane.tab');return fn()},register:body=>bodies.push(body)}},{});
  assert.equal(tabs[0].id,'task-board:sidebar-right');
  assert.equal(tabs[0].guide[0].id,tabs[0].id);
  assert.equal(bodies[0].key,tabs[0].id);
  const entries=[],ctx={plugin(){},effect:fn=>fn(),locale:{register(){}},slots:{inject:(_,fn)=>fn(),register:options=>entries.push(options)}};
  plugin.apply(ctx);
  assert.equal(boardCalls.length,1);assert.equal(boardCalls[0],ctx);
  assert.equal(entries.length,2);assert.ok(board.inject.length>0);
});

test('a broken board never takes the panel down and warns only once',()=>{
  for(const board of ['throw',{name:'broken',inject:[],apply(){throw new Error('boom');}},{name:'no-apply',inject:[]}]) {
    const warnings=[],entries=[];
    const {plugin}=load(React,{console:{...console,warn:(...args)=>warnings.push(args)}},{board});
    const ctx={plugin(){},effect:fn=>fn(),locale:{register(){}},slots:{inject:(_,fn)=>fn(),register:options=>entries.push(options)}};
    assert.doesNotThrow(()=>plugin.apply(ctx));
    plugin.apply(ctx);
    assert.equal(warnings.length,1,String(board));
    assert.equal(entries.length,4,String(board));
    assert.match(String(warnings[0][0]),/task board UI registration failed/);
  }
});
