import {authorizeRequest} from './auth.mjs';
const verdict=(req,get,peer)=>{const v=authorizeRequest(req,get,peer);return v.allowed?undefined:v.status};
import test from 'node:test';
import assert from 'node:assert/strict';
const owner=()=>({principal:{kind:'owner'},signal:new AbortController().signal});
const request=()=>({headers:{host:'dsh.example',origin:'https://dsh.example'},socket:{remoteAddress:'127.0.0.1',destroyed:false}});
const modern=()=>({admit(){throw new Error('must never re-authenticate in the route')}});
test('server-admitted live owner passes without invoking nested authentication',()=>{
 assert.equal(verdict(request(),modern,owner()),undefined);
});
test('missing, malformed, non-owner and aborted server peers fail closed without legacy fallback',()=>{
 const stopped=new AbortController();stopped.abort();
 for(const peer of [undefined,null,{},false,{principal:{kind:'owner'}},{principal:{kind:'guest'},signal:new AbortController().signal},
  {principal:{kind:'owner'},signal:stopped.signal},{get principal(){throw new Error('bad peer')}}]){
  assert.equal(verdict(request(),()=>({...modern(),requestRejection:()=>undefined}),peer),403);
 }
});
test('untrusted body and header peer claims cannot replace the server argument',()=>{
 const req=request();req.peer=owner();req.body={peer:owner()};req.headers.peer='owner';
 assert.equal(verdict(req,modern),403);
});
test('unknown interface, lookup exception and throwing capability getters never downgrade',()=>{
 const fail=()=>{throw new Error('fixture')};
 for(const get of [()=>({}),()=>({admit:42,requestRejection:()=>undefined}),()=>({get admit(){return fail()}}),fail]){
  assert.equal(verdict(request(),get,owner()),403);
 }
});
test('legacy core preserves acceptance, credential refusal and exception refusal',()=>{
 assert.equal(verdict(request(),()=>({requestRejection:()=>undefined})),undefined);
 assert.equal(verdict(request(),()=>({requestRejection:()=>401})),401);
 assert.equal(verdict(request(),()=>({requestRejection(){throw new Error('fixture')}})),403);
});

test('cross-origin and cross-site remain rejected even with an owner Peer',()=>{
 const req=request();req.headers.origin='https://evil.example';assert.equal(verdict(req,modern,owner()),403);
 req.headers.origin='https://dsh.example';req.headers['sec-fetch-site']='cross-site';assert.equal(verdict(req,modern,owner()),403);
});
test('cron route descriptors forward WebServer Peer to the shared guard',async()=>{
 const {makeCronRoutes}=await import('./routes.mjs');const {Readable}=await import('node:stream');
 const routes=makeCronRoutes({getConnection:modern,service:{snapshot:()=>({jobs:[]}),validate:()=>({ok:true})}});
 const res=()=>({writeHead(status){this.status=status},end(body){this.body=JSON.parse(body)}});
 let out=res();await routes[0].handler({...request(),method:'GET'},out,owner());assert.equal(out.status,200);
 out=res();await routes[0].handler({...request(),method:'GET'},out);assert.equal(out.status,403);
 const req=Object.assign(Readable.from([Buffer.from(JSON.stringify({action:'validate',job:{}}))]),request());req.method='POST';req.headers['content-type']='application/json';
 out=res();await routes[1].handler(req,out,owner());assert.equal(out.status,200);
});
