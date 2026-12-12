import { test } from 'node:test';
import assert from 'node:assert/strict';
import {makeServer} from '../server.mjs';
import {once} from 'node:events';
test('two clients: queue from phone, load, fade, mirror and disconnect',async t=>{
 const server=makeServer().listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 async function post(path,value,headers={}){
  const r=await fetch(base+'/api/'+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});return {status:r.status,...await r.json()};
 }
 const page=await fetch(base);assert.equal(page.status,200);assert.match(await page.text(),/Join laptop session/);
 const h=await post('host',{pin:'7426'});const id='M7lc1UVf-VE';const state={A:{video:'',status:'Cued'},B:{video:'',status:'Cued'},fade:-1,crate:[]};
 assert.equal((await post('pair',{code:h.code})).status,409);
 assert.deepEqual((await post('host-poll',{...h,state})).commands,[]);
 const p=await post('pair',{code:h.code});const remote={code:h.code,token:p.token};
 assert.equal(p.status,200);assert.notEqual(h.token,p.token);assert.equal((await post('pair',{code:h.code})).status,409);
 assert.equal((await post('host-poll',{...remote,state})).status,403);
 assert.equal((await post('command',{...remote,action:{kind:'fade',value:2}})).status,400);
 assert.equal((await post('command',{...remote,action:{kind:'fade',value:1}},{'sec-fetch-site':'cross-site'})).status,403);
 const actions=[{kind:'add',ids:[id]},{kind:'load',deck:'B',video:id},{kind:'play',deck:'B'},{kind:'fade',value:0.6},{kind:'pause',deck:'A'}];
 for(const action of actions)assert.equal((await post('command',{...remote,action})).status,200);
 let events=(await post('host-poll',{...h,state})).commands;assert.deepEqual(events.map(({seq,at,controller,...a})=>a),actions);
 const next={...state,fade:.6,crate:[{id,name:'Test'}],B:{video:id,status:'Playing'}};
 assert.deepEqual((await post('host-poll',{...h,state:next,ack:events.at(-1).seq})).commands,[]);
 assert.deepEqual((await post('state',remote)).state,next);assert.equal((await post('close',h)).status,403);assert.equal((await post('unlock',{...h,pin:'7426'})).status,200);assert.equal((await post('close',h)).status,200);
 assert.equal((await post('state',remote)).status,404);
});
