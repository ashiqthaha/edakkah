import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker,{Room} from '../worker.mjs';
function runtime(){
  const rooms=new Map();
  const request=(url,init)=>new Request(url,init);
  const env={ASSETS:{fetch:()=>new Response('Edakkah')},PAIR_LIMIT:{limit:async()=>({success:true})},ROOMS:{
    idFromName:code=>code,
    get(code){
      if(!rooms.has(code)) {
        const items=new Map();
        const room=new Room({blockConcurrencyWhile:fn=>fn(),storage:{get:k=>items.get(k),put:(k,v)=>items.set(k,structuredClone(v)),deleteAll:()=>items.clear(),setAlarm:()=>{}}});
        rooms.set(code,room);
      }
      return {fetch:(url,init)=>rooms.get(code).fetch(request(url,init))};
    }
  }};
  const send=async(path,data,headers={})=>{
    const res=await worker.fetch(request('https://edakkah.example/api/'+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)}),env);
    return {status:res.status,...await res.json()};
  };
  return {send,env,rooms};
}
test('Cloudflare room: admin, handoff, private cue, four-phone cap and revoke',async()=>{
  const {send,env}=runtime();
  assert.equal(await (await worker.fetch(new Request('https://edakkah.example/'),env)).text(),'Edakkah');
  assert.equal((await send('host',{}, {origin:'https://other.example'})).status,403);
  assert.equal((await send('create',{})).status,404);
  const h=await send('host',{pin:'7426'});assert.equal(h.status,200);assert.match(h.code,/^[0-9A-F]{10}$/);
  const other=await send('host',{pin:'7426'});
  const state={A:{video:'',status:'Cued'},B:{video:'',status:'Cued'},fade:-1,crate:[]};
  assert.equal((await send('pair',{code:h.code})).status,409);
  assert.deepEqual((await send('host-poll',{...h,state})).commands,[]);
  const phone=await send('pair',{code:h.code});assert.equal(phone.status,200);
  const r={code:h.code,token:phone.token};
  assert.equal((await send('pair',{code:h.code})).status,409);
  assert.equal((await send('state',{...r,code:other.code})).status,403);
  assert.equal((await send('close',r)).status,403);
  const id='M7lc1UVf-VE',actions=[{kind:'add',ids:[id]},{kind:'load',deck:'B',video:id},{kind:'fade',value:.4}];
  for(const action of actions)assert.equal((await send('command',{...r,action})).status,200);
  const commands=(await send('host-poll',{...h,state})).commands;
  assert.deepEqual(commands.map(({seq,at,controller,...a})=>a),actions);
  const next={...state,fade:.4,crate:[{id,name:'Test'}],B:{video:id,status:'Cued'}};
  assert.equal((await send('host-poll',{...h,state:next,ack:commands.at(-1).seq})).commands.length,0);
  assert.deepEqual((await send('state',r)).state,next);
  assert.equal((await send('close',h)).status,403);
  assert.equal((await send('invite',{...r,pin:'1111'})).status,403);
  assert.equal(phone.admin,true);
  assert.equal(phone.canPlay,true);
  const phones=[{...r,id:phone.deviceId}];
  while(phones.length<4){
    const invitation=await send('invite',{...r,pin:'7426'});
    assert.equal(invitation.status,200);assert.match(invitation.invite,/^[A-F0-9]{8}$/);
    const hostAccess=await send('host-poll',{...h,state:next,ack:commands.at(-1).seq});
    assert.equal(hostAccess.invite,undefined);assert.equal(hostAccess.inviteUntil,0);
    assert.equal((await send('pair',{code:h.code})).status,403);
    const res=await send('pair',{code:h.code+'-'+invitation.invite,name:'Test '+phones.length});
    assert.equal(res.status,200);assert.equal(res.locked,true);assert.equal(res.admin,false);assert.equal(res.canPlay,false);
    assert.equal(res.invite,undefined);assert.equal(res.devices,undefined);
    phones.push({code:h.code,token:res.token,id:res.deviceId});
  }
  const second=phones[1],third=phones[2];
  assert.equal((await send('command',{...second,action:{kind:'play',deck:'A'}})).status,403);
  assert.equal((await send('command',{...second,action:{kind:'add',ids:[id]}})).status,200);
  assert.equal((await send('invite',{...second,pin:'7426'})).status,403);
  assert.equal((await send('invite',{...h,pin:'7426'})).status,403);
  assert.equal((await send('grant',{...r,deviceId:second.id})).status,200);
  assert.equal((await send('command',{...second,action:{kind:'play',deck:'A'}})).status,200);
  assert.equal((await send('command',{...r,action:{kind:'play',deck:'A'}})).status,403);
  assert.equal((await send('cue',{...second,deviceId:third.id,message:'not allowed'})).status,403);
  assert.equal((await send('cue',{...r,deviceId:second.id,message:'Get ready on B',video:id})).status,200);
  assert.equal((await send('state',second)).cues[0].message,'Get ready on B');
  assert.deepEqual((await send('state',third)).cues,[]);
  assert.equal((await send('pair',{code:h.code})).status,409);
  assert.equal((await send('invite',{...r,pin:'7426'})).status,409);
  assert.equal((await send('remove',{...r,deviceId:second.id})).status,200);
  assert.equal((await send('state',second)).status,403);
  assert.equal((await send('state',r)).canPlay,true);
  const afterRemoval=await send('invite',{...r,pin:'7426'});assert.equal(afterRemoval.status,200);
  assert.equal((await send('pair',{code:h.code+'-'+afterRemoval.invite})).count,4);
  const unlocked=await send('unlock',{...h,pin:'7426'});assert.equal(unlocked.status,200);assert.equal(unlocked.locked,false);
  assert.equal((await send('close',h)).status,200);
  assert.equal((await send('state',r)).status,404);
});

test('titles: oEmbed lookup, validation, cache and failures',async()=>{
  const {send}=runtime();
  const real=globalThis.fetch,calls=[];
  globalThis.fetch=async(url)=>{calls.push(url);const id=decodeURIComponent(new URL(url).searchParams.get('url')).split('v=')[1];
    if(new URL(url).hostname!=='www.youtube.com')throw Error('unexpected host');
    if(id==='privateVid0')return new Response('Unauthorized',{status:401});
    return Response.json({title:'Song \u0007'+id,author_name:'Artist'});};
  try{
    assert.equal((await send('titles',{ids:['bad']})).status,400);
    assert.equal((await send('titles',{ids:Array.from({length:21},(_,i)=>'abcdefghi'+String(i).padStart(2,'0'))})).status,400);
    const r=await send('titles',{ids:['M7lc1UVf-VE','privateVid0','M7lc1UVf-VE']});
    assert.equal(r.status,200);
    assert.deepEqual(r.titles,{'M7lc1UVf-VE':'Song  M7lc1UVf-VE'});
    assert.equal(calls.length,2);
    await send('titles',{ids:['M7lc1UVf-VE']});
    assert.equal(calls.length,2,'second lookup is served from cache');
    assert.equal((await send('titles',{ids:['M7lc1UVf-VE']},{origin:'https://other.example'})).status,403);
  }finally{globalThis.fetch=real;}
});
