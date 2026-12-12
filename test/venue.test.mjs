import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer} from '../server.mjs';

test('venue gates a persistent laptop and remote, silently keeps invalid codes as guests, and separates song requests',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'edakkah-test-'));
 process.env.EDAKKAH_VENUE_STATE=join(dir,'venue.json');
 process.env.EDAKKAH_LAPTOP_KEY='test-registration-key-not-production';
 process.env.EDAKKAH_REMOTE_CODE='test-remote-key-only';
 let server;
 t.after(async()=>{if(server?.listening)await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
 async function start(){server=makeServer().listen(0,'127.0.0.1');await once(server,'listening');}
 await start();
 async function post(path,body={},cookie='',more={}){
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,...more},body:JSON.stringify(body)});
   return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')??''};
 }
 const api=(p,...args)=>post('venue/'+p,...args);
 assert.equal((await post('host',{pin:'1234'})).status,404);
 assert.deepEqual((await api('view')).body,{enabled:true,role:'guest',online:false,state:null});
 const registered=await api('register',{code:process.env.EDAKKAH_LAPTOP_KEY});
 assert.equal(registered.body.role,'laptop');
 assert.match(registered.cookie,/HttpOnly; SameSite=Strict/);
 assert.equal((await stat(process.env.EDAKKAH_VENUE_STATE)).mode&0o777,0o600);
 const host=registered.cookie.split(';')[0];
 assert.equal((await api('register',{code:process.env.EDAKKAH_LAPTOP_KEY})).status,403);
 const sample={A:{video:'M7lc1UVf-VE',status:'Playing'},B:{video:'',status:'Not loaded'},fade:-1,crate:[{id:'aqz-KE-bpKQ',name:'Private crate'}]};
 assert.equal((await api('broadcast',{state:sample,host},'')).status,403);
 await api('broadcast',{state:sample},host);
 const guest=(await api('view')).body;
 assert.equal(guest.state.A.status,'Playing');assert.equal(guest.state.crate,undefined);
 assert.equal(guest.requests,undefined);
 assert.deepEqual((await api('request-remote',{code:'wrong'})).body,{enabled:true,role:'guest'});
 assert.equal((await api('request-remote',{code:'wrong'})).cookie,'');
 assert.equal((await api('command',{action:{kind:'fade',value:.6}})).status,403);
 assert.equal((await api('suggest',{ids:['aqz-KE-bpKQ']})).body.added,1);
 const first=await api('broadcast',{state:sample},host);
 assert.equal(first.body.requests.length,1);assert.equal(first.body.commands.length,0);
 assert.equal((await api('moderate',{id:1,accept:true})).status,403);
 const phone=(await api('request-remote',{code:process.env.EDAKKAH_REMOTE_CODE})).cookie.split(';')[0];
 assert.match(phone,/^edakkah_remote=/);
 assert.equal((await api('view',{},phone)).body.role,'remote');
 for(let i=0;i<3;i++)assert.equal((await api('request-remote',{code:process.env.EDAKKAH_REMOTE_CODE})).body.role,'remote');
 assert.equal((await api('request-remote',{code:process.env.EDAKKAH_REMOTE_CODE})).body.role,'guest');
 assert.equal((await api('moderate',{id:1,accept:true},host)).status,200);
 assert.equal((await api('command',{action:{kind:'fade',value:.6}},phone)).status,200);
 assert.equal((await api('command',{action:{kind:'fade',value:.6}},phone,{Origin:'https://other.example'})).status,403);
 const queued=await api('broadcast',{state:sample},host);
 assert.deepEqual(queued.body.commands.map(x=>x.kind),['add','fade']);
 await new Promise(r=>server.close(r));await start();
 assert.equal((await api('view',{},host)).body.role,'laptop');
 assert.equal((await api('view',{},phone)).body.role,'remote');
});
