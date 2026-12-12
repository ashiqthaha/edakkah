const TTL=12*60*60*1000;
const VIDEO=/^[A-Za-z0-9_-]{11}$/;
const CODE=/^[A-F0-9]{10}$/;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(status,body)=>Response.json(body,{status,headers});
const error=(status,message)=>json(status,{error:message});
const hex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
async function readBody(request){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))return {error:error(415,'JSON required')};
  const input=request.body?.getReader();
  if(!input)return {error:error(400,'Invalid request')};
  const decoder=new TextDecoder();let length=0,raw='';
  for(;;){const {value,done}=await input.read();if(done)break;length+=value.byteLength;
    if(length>8192){await input.cancel().catch(()=>{});return {error:error(413,'Too large')}}
    raw+=decoder.decode(value,{stream:true});
  }
  try{const data=JSON.parse(raw+decoder.decode());if(!data||typeof data!=='object'||Array.isArray(data))throw Error();return {data};}
  catch{return {error:error(400,'Invalid JSON')}}
}
const fail=(status,message)=>Object.assign(new Error(message),{status});
function action(x){if(!x||typeof x!=='object')throw fail(400,'Invalid control');if(x.kind==='fade'&&Number.isFinite(x.value)&&Math.abs(x.value)<=1)return {kind:x.kind,value:x.value};if(x.kind==='add'&&Array.isArray(x.ids)&&x.ids.length>=1&&x.ids.length<=20&&x.ids.every(v=>typeof v==='string'&&VIDEO.test(v)))return {kind:'add',ids:[...new Set(x.ids)]};if(['A','B'].includes(x.deck)){if(['play','pause'].includes(x.kind))return {kind:x.kind,deck:x.deck};if(x.kind==='load'&&typeof x.video==='string'&&VIDEO.test(x.video))return {kind:x.kind,deck:x.deck,video:x.video};}throw fail(400,'Invalid control');}
function snapshot(s){if(!s||!Array.isArray(s.crate)||s.crate.length>50)throw fail(400,'Invalid player state');const deck=d=>({video:typeof d?.video==='string'&&VIDEO.test(d.video)?d.video:'',status:typeof d?.status==='string'?d.status.slice(0,120):''});return {A:deck(s.A),B:deck(s.B),fade:Number.isFinite(s.fade)?Math.max(-1,Math.min(1,s.fade)):0,crate:s.crate.filter(x=>typeof x?.id==='string'&&VIDEO.test(x.id)).map(x=>({id:x.id,name:String(x.name??'').slice(0,120)}))};}
export class Room {
  constructor(state){this.state=state;this.data=null;this.ready=state.blockConcurrencyWhile(async()=>{this.data=(await state.storage.get('auth'))??null;});this.last=0;this.snapshot=null;this.queue=[];this.seq=0;}
  async alarm(){this.data=null;this.snapshot=null;this.queue=[];await this.state.storage.deleteAll();}
  async fetch(request){
    await this.ready;
    const path=new URL(request.url).pathname,d=await request.json();
    if(path==='/create'){
      if(this.data)return error(409,'Room code already exists.');
      const host=hex(24),expires=Date.now()+TTL;
      this.data={host,remote:null,expires};
      await this.state.storage.put('auth',this.data);
      await this.state.storage.setAlarm(expires);
      return json(200,{code:d.code,token:host});
    }
    if(!this.data||Date.now()>=this.data.expires)return error(404,'Room not found. Check the laptop code.');
    if(path==='/pair'){
      if(!this.snapshot||Date.now()-this.last>15000)return error(409,'The laptop is not connected yet.');
      if(this.data.remote)return error(409,'A phone is already paired. End pairing on the laptop to reset it.');
      const remote=hex(24);this.data={...this.data,remote};await this.state.storage.put('auth',this.data);
      return json(200,{token:remote,state:this.snapshot});
    }
    const isHost=typeof d.token==='string'&&d.token===this.data.host,isRemote=typeof d.token==='string'&&d.token===this.data.remote;
    if(path==='/host-poll'&&isHost){
      this.snapshot=snapshot(d.state);this.last=Date.now();
      const ack=Number.isSafeInteger(d.ack)?Math.max(0,d.ack):0;
      this.seq=Math.max(this.seq,ack);
      this.queue=this.queue.filter(x=>x.seq>ack&&Date.now()-x.at<8000);
      return json(200,{commands:this.queue,paired:!!this.data.remote});
    }
    if(path==='/close'&&isHost){this.data=null;this.snapshot=null;this.queue=[];await this.state.storage.deleteAll();return json(200,{ok:true});}
    if(path==='/host-poll'||path==='/close'||!isRemote)return error(403,'Pair with the laptop again.');
    if(path==='/state')return json(200,{state:this.snapshot,online:Date.now()-this.last<6000});
    if(path==='/command'){
      if(Date.now()-this.last>=6000)return error(409,'Laptop disconnected. Command not sent.');
      const cmd=action(d.action);
      if(this.queue.length>=80)return error(429,'Laptop is catching up. Try again.');
      this.queue.push({...cmd,seq:++this.seq,at:Date.now()});
      return json(200,{ok:true});
    }
    return error(404,'Not found');
  }
}
const actions=new Set(['pair','host-poll','close','state','command']);
const send=(env,code,path,data)=>env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room.invalid/'+path,{method:'POST',body:JSON.stringify(data)});
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
    try{
      if(request.method!=='POST')return error(405,'POST required');
      const site=request.headers.get('Sec-Fetch-Site'),origin=request.headers.get('Origin');
      if(site==='cross-site'||site==='same-site'||(origin&&origin!==url.origin))return error(403,'Open Edakkah on the same site.');
      const path=url.pathname.slice(5);
      if(path!=='host'&&!actions.has(path))return error(404,'Not found');
      const parsed=await readBody(request);if(parsed.error)return parsed.error;const d=parsed.data;
      if(path==='host'||path==='pair'){
        const ip=request.headers.get('CF-Connecting-IP')??'local';
        if(!(await env.PAIR_LIMIT.limit({key:path+':'+ip})).success)return error(429,'Too many attempts. Try again in a minute.');
      }
      if(path==='host'){
        for(let i=0;i<3;i++){const code=hex(5).toUpperCase(),r=await send(env,code,'create',{code});if(r.status!==409)return r;}
        return error(503,'Could not reserve a session.');
      }
      const code=typeof d.code==='string'?d.code.trim().toUpperCase():'';
      if(!CODE.test(code))return error(404,'Room not found. Check the laptop code.');
      if(path==='command')d.action=action(d.action);
      if(path==='host-poll')d.state=snapshot(d.state);
      return send(env,code,path,d);
    }catch(e){return error(e.status??500,e.status?e.message:'Server error');}
  }
};
