import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {request as httpRequest} from 'node:http';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
const core=process.env.DSH_CORE_ROOT,tc=process.env.TC_ROOT;assert(core&&tc);
const root=mkdtempSync(join(tmpdir(),'dsh-vendor-board-cookie-'));process.env.DSH_HOME=root;
const req=createRequire(core+'/packages/client/connection/package.json');
const {Context}=await import(req.resolve('@deepseek-ai/cordis'));
const Connection=await import(pathToFileURL(core+'/packages/client/connection/lib/index.js'));
const Token=await import(pathToFileURL(core+'/packages/host/authentication-token/lib/index.js'));
const {WebServer}=await import(pathToFileURL(core+'/packages/host/webserver/lib/index.js'));
const Board=await import(pathToFileURL(tc+'/vendor/task-board/lib/index.js'));
const ctx=new Context();let record;
ctx.provide('credentials',{async readRecord(){return record},async modifyRecord(key,fn){record=await fn(record);return record},async deleteRecord(){record=undefined}});
ctx.provide('tools',{register(){return()=>{}},lookup(){}});
ctx.provide('typertGateway',{async invoke(){return {items:[]}}});
ctx.provide('systemPrompt',{section:()=>()=>{}});
ctx.provide('workspaceRegistry',{list:()=>[],archivedSessionIds:[],snapshot:()=>({workspaces:[]})});
ctx.provide('agents',{get(){}});ctx.provide('commands',{async execute(){return{}}});
const results=[];
try{
 const server=ctx.plugin(WebServer,{host:'127.0.0.1',port:0});await server.await();
 const conn=ctx.plugin(Connection,{trustedHosts:[]});await conn.await();
 const token=ctx.plugin(Token,{cookieMaxAgeDays:1});await token.await();
 const base='http://127.0.0.1:'+ctx.webServer.port;
 const entries=[];ctx.emit('webserver/entry-url',base,entries);
 const login=await fetch(entries[0].url,{redirect:'manual'});assert([302,303].includes(login.status));
 const cookie=login.headers.get('set-cookie')?.split(';',1)[0];assert(cookie?.startsWith('dsh-auth-'));
 const fiber=ctx.plugin({inject:[...Board.inject,'connection'],apply(c){Board.apply(c,{announceToAgent:false,preventIdleSleep:false})}});await fiber.await();await new Promise(setImmediate);
 async function call(path,{method='GET',auth=cookie,origin=base,body}={}){
  const headers={cookie:auth};if(origin)headers.origin=origin;if(body)headers['content-type']='application/json';
  const response=await new Promise((resolve,reject)=>{const q=httpRequest(base+path,{method,headers},r=>{const chunks=[];r.on('data',c=>chunks.push(c));r.on('end',()=>resolve({status:r.statusCode,text:Buffer.concat(chunks).toString()}))});q.on('error',reject);q.end(body?JSON.stringify(body):undefined)});
  results.push({path,method,credential:auth===cookie?'valid':'invalid',status:response.status});return response;
 }
 const routes=[['/api/task-board/state',{}],['/api/task-board/action',{method:'POST',body:{requestId:'empty-fixture-import',action:{kind:'import',sourceId:'cookie-e2e',tasks:[]}}}]];
 for(const [path,options] of routes){
  const valid=await call(path,options);assert.equal(valid.status,200,valid.text);
  assert.equal((await call(path,{...options,auth:'dsh-auth-invalid=invalid'})).status,401);
  assert.equal((await call(path,{...options,origin:'https://attacker.invalid'})).status,403);
  const route=ctx.webServer.responderFor(path);
  for(const peer of [undefined,{principal:{kind:'guest'},signal:new AbortController().signal}]){
   const request=Object.assign(Readable.from([]),{headers:{host:new URL(base).host,origin:base},method:options.method??'GET',url:path});
   const response=new EventEmitter();let status;response.writeHead=value=>{status=value};response.end=()=>{};
   await route.handler(request,response,peer);assert.equal(status,403);results.push({path,peer:peer?'non-owner':'missing',status});
  }
 }
 console.log(JSON.stringify({actualPackagedVendor:true,actualWebServer:true,actualTokenCookie:true,results,tempRoot:root}));
}finally{await ctx.fiber.dispose()}
