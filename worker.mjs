import {Venue,venueEdge,venueConfigured} from './venue.mjs';
const TTL=12*60*60*1000, INVITE_MS=120000, MAX_REMOTES=4;
const PIN=/^[0-9]{4}$/;
const VIDEO=/^[A-Za-z0-9_-]{11}$/;
const CODE=/^[A-F0-9]{10}$/;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(status,body)=>Response.json(body,{status,headers});
const error=(status,message)=>json(status,{error:message});
const hex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
async function readBody(request,limit=8192){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))return {error:error(415,'JSON required')};
  const input=request.body?.getReader();
  if(!input)return {error:error(400,'Invalid request')};
  const decoder=new TextDecoder();let length=0,raw='';
  for(;;){const {value,done}=await input.read();if(done)break;length+=value.byteLength;
    if(length>limit){await input.cancel().catch(()=>{});return {error:error(413,'Too large')}}
    raw+=decoder.decode(value,{stream:true});
  }
  try{const data=JSON.parse(raw+decoder.decode());if(!data||typeof data!=='object'||Array.isArray(data))throw Error();return {data};}
  catch{return {error:error(400,'Invalid JSON')}}
}
const fail=(status,message)=>Object.assign(new Error(message),{status});
function action(x){if(!x||typeof x!=='object')throw fail(400,'Invalid control');if(x.kind==='clear-added')return {kind:'clear-added'};if(x.kind==='fade'&&Number.isFinite(x.value)&&Math.abs(x.value)<=1)return {kind:x.kind,value:x.value};if(x.kind==='add'&&Array.isArray(x.ids)&&x.ids.length>=1&&x.ids.length<=20&&x.ids.every(v=>typeof v==='string'&&VIDEO.test(v)))return {kind:'add',ids:[...new Set(x.ids)]};if(['A','B'].includes(x.deck)){if(['play','pause'].includes(x.kind))return {kind:x.kind,deck:x.deck};if(x.kind==='load'&&typeof x.video==='string'&&VIDEO.test(x.video))return {kind:x.kind,deck:x.deck,video:x.video};}throw fail(400,'Invalid control');}
function snapshot(s){if(!s||!Array.isArray(s.crate)||s.crate.length>150)throw fail(400,'Invalid player state');const deck=d=>({video:typeof d?.video==='string'&&VIDEO.test(d.video)?d.video:'',status:typeof d?.status==='string'?d.status.slice(0,120):'',title:typeof d?.title==='string'?d.title.slice(0,120):''});return {A:deck(s.A),B:deck(s.B),fade:Number.isFinite(s.fade)?Math.max(-1,Math.min(1,s.fade)):0,crate:s.crate.filter(x=>typeof x?.id==='string'&&VIDEO.test(x.id)).map(x=>({id:x.id,name:String(x.name??'').slice(0,120)}))};}
export class Room {
  constructor(state){this.state=state;this.venue=new Venue(state.storage,action,snapshot,json,error);this.data=null;this.ready=state.blockConcurrencyWhile(async()=>{this.data=(await state.storage.get('auth'))??null;});this.last=0;this.snapshot=null;this.queue=[];this.seq=0;}
  async alarm(){this.data=null;this.snapshot=null;this.queue=[];await this.state.storage.deleteAll();}
  access(phone){
    const d=this.data,admin=!!phone&&phone.id===d.admin,first= !d.admin;
    const phones=d.phones??[];
    return {locked:!!d.locked,count:phones.length,bootstrapping:first,
      inviteUntil:admin||first?d.inviteUntil??0:0,
      ...(phone?{admin,canPlay:phone.id===d.controller,deviceId:phone.id,cues:phone.cues??[]}:{}),
      ...(admin?{invite:d.inviteUntil>Date.now()?d.invite??'':'',devices:phones.map(({id,name})=>({id,name,admin:id===d.admin,canPlay:id===d.controller}))}:{})};
  }
  async save(patch){this.data={...this.data,...patch};await this.state.storage.put('auth',this.data);}
  async fetch(request){
    await this.ready;
    const path=new URL(request.url).pathname,d=await request.json();
    if(path.startsWith('/venue/'))return this.venue.fetch(path.slice(7),d);
    if(path==='/create'){
      if(this.data)return error(409,'Room code already exists.');
      if(typeof d.pin!=='string'||!PIN.test(d.pin))return error(400,'Enter a four-digit recovery PIN.');
      const host=hex(24),expires=Date.now()+TTL;
      this.data={host,pin:d.pin,phones:[],admin:null,controller:null,invite:'',locked:false,inviteUntil:Date.now()+INVITE_MS,pinFails:0,expires};
      await this.state.storage.put('auth',this.data);
      await this.state.storage.setAlarm(expires);
      return json(200,{code:d.code,token:host,...this.access()});
    }
    if(!this.data||Date.now()>=this.data.expires)return error(404,'Room not found. Check the laptop code.');
    if(path==='/pair'){
      if(!this.snapshot||Date.now()-this.last>15000)return error(409,'The laptop is not connected yet.');
      const d0=this.data;
      if(!Array.isArray(d0.phones))return error(409,'Start a new laptop session for this Edakkah update.');
      if(d0.phones.length>=MAX_REMOTES)return error(409,'Four phones are already paired. Disconnect one first.');
      if(Date.now()>=d0.inviteUntil)return error(409,'Pairing is closed. Ask the admin for an invite.');
      if(d0.admin&&(!d0.invite||d.invite!==d0.invite))return error(403,'Use the full invite from the admin phone.');
      const phone={id:hex(6),token:hex(24),name:typeof d.name==='string'&&d.name.trim()?d.name.trim().slice(0,28):'Phone '+(d0.phones.length+1),cues:[]};
      await this.save({phones:[...d0.phones,phone],admin:d0.admin??phone.id,controller:d0.controller??phone.id,locked:true,inviteUntil:0,invite:''});
      return json(200,{token:phone.token,state:this.snapshot,...this.access(phone)});
    }
    const isHost=typeof d.token==='string'&&d.token===this.data.host;
    const phone=typeof d.token==='string'?(this.data.phones??[]).find(p=>p.token===d.token):null;
    const isRemote=!!phone,isAdmin=!!phone&&phone.id===this.data.admin;
    if(['/unlock','/invite'].includes(path)){
      if(!isHost&&!isAdmin)return error(403,'Only the admin phone can manage this session.');
      if(!Array.isArray(this.data.phones))return error(409,'Start a new laptop session for this Edakkah update.');
      if(path==='/invite'&&this.data.admin&&!isAdmin)return error(403,'Only the admin phone can open a new invite.');
      if(Date.now()<(this.data.pinBlockedUntil??0))return error(429,'Too many incorrect PINs. Try again in 15 minutes.');
      if(typeof d.pin!=='string'||!PIN.test(d.pin)||d.pin!==this.data.pin){
        const pinFails=(this.data.pinFails??0)+1;
        await this.save(pinFails>=5?{pinFails:0,pinBlockedUntil:Date.now()+15*60000}:{pinFails});
        return error(pinFails>=5?429:403,pinFails>=5?'Too many incorrect PINs. Try again in 15 minutes.':'Incorrect recovery PIN.');
      }
      if(path==='/invite'&&this.data.phones.length>=MAX_REMOTES)return error(409,'Four phones are already paired. Disconnect one first.');
      await this.save(path==='/unlock'?{locked:false,inviteUntil:0,invite:'',pinFails:0}:{inviteUntil:Date.now()+INVITE_MS,invite:isAdmin?hex(4).toUpperCase():'',pinFails:0});
      return json(200,{ok:true,...this.access(phone)});
    }
    if(['/grant','/remove','/cue'].includes(path)){
      if(!isAdmin)return error(403,'Only the admin can manage phones or send private cues.');
      const target=this.data.phones.find(p=>p.id===d.deviceId);
      if(!target)return error(404,'That phone is no longer paired.');
      if(path==='/grant'){
        await this.save({controller:target.id});this.queue=this.queue.filter(x=>x.kind==='add');
      }else if(path==='/remove'){
        if(target.id===phone.id)return error(400,'Use Disconnect this phone to end admin access.');
        await this.save({phones:this.data.phones.filter(p=>p.id!==target.id),controller:this.data.controller===target.id?phone.id:this.data.controller});
        this.queue=this.queue.filter(x=>x.kind==='add'||x.controller!==target.id);
      }else{
        const message=typeof d.message==='string'?d.message.trim().slice(0,160):'';
        const video=typeof d.video==='string'&&VIDEO.test(d.video)?d.video:'';
        if(!message&&!video)return error(400,'Add a cue note or a valid video link.');
        const cue={id:hex(6),message,video};
        await this.save({phones:this.data.phones.map(p=>p.id===target.id?{...p,cues:[...(p.cues??[]),cue].slice(-6)}:p)});
      }
      return json(200,{ok:true,...this.access(this.data.phones.find(p=>p.id===phone.id))});
    }
    if(path==='/leave'&&isRemote){
      await this.save(isAdmin?{phones:[],controller:null,inviteUntil:0,invite:''}:{phones:this.data.phones.filter(p=>p.id!==phone.id),controller:this.data.controller===phone.id?this.data.admin:this.data.controller});
      this.queue=this.queue.filter(x=>x.kind==='add'||(!isAdmin&&x.controller!==phone.id));
      return json(200,{ok:true});
    }
    if(path==='/host-poll'&&isHost){
      this.snapshot=snapshot(d.state);this.last=Date.now();
      const ack=Number.isSafeInteger(d.ack)?Math.max(0,d.ack):0;
      this.seq=Math.max(this.seq,ack);
      this.queue=this.queue.filter(x=>x.seq>ack&&Date.now()-x.at<8000);
      return json(200,{commands:this.queue,...this.access()});
    }
    if(path==='/close'&&isHost){if(this.data.locked)return error(403,'Unlock the laptop before ending pairing.');this.data=null;this.snapshot=null;this.queue=[];await this.state.storage.deleteAll();return json(200,{ok:true});}
    if(path==='/host-poll'||path==='/close'||!isRemote)return error(403,'Pair with the laptop again.');
    if(path==='/state')return json(200,{state:this.snapshot,online:Date.now()-this.last<6000,...this.access(phone)});
    if(path==='/command'){
      if(Date.now()-this.last>=6000)return error(409,'Laptop disconnected. Command not sent.');
      const cmd=action(d.action);
      if(cmd.kind!=='add'&&phone.id!==this.data.controller)return error(403,'This phone can queue tracks, but it does not have playback control.');
      if(this.queue.length>=80)return error(429,'Laptop is catching up. Try again.');
      this.queue.push({...cmd,controller:phone.id,seq:++this.seq,at:Date.now()});
      return json(200,{ok:true});
    }
    return error(404,'Not found');
  }
}
/* Track titles via YouTube oEmbed, looked up server-side (the browser can't: no CORS). */
const titleCache=new Map();
async function oembedTitle(id){
  const hit=titleCache.get(id);if(hit&&Date.now()-hit.at<86400000)return hit.title;
  const url='https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+id);
  try{
    const res=await fetch(url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(3500),cf:{cacheTtl:86400,cacheEverything:true}});
    if(!res.ok){await res.body?.cancel();return null;}
    const data=await res.json();
    const title=typeof data?.title==='string'?data.title.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120):'';
    if(!title)return null;
    if(titleCache.size>=500)titleCache.delete(titleCache.keys().next().value);
    titleCache.set(id,{title,at:Date.now()});return title;
  }catch{return null;}
}
async function titles(ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>20||!ids.every(v=>typeof v==='string'&&VIDEO.test(v)))throw fail(400,'Send up to 20 YouTube video IDs.');
  const unique=[...new Set(ids)],found=await Promise.all(unique.map(oembedTitle)),out={};
  unique.forEach((id,i)=>{if(found[i])out[id]=found[i];});
  return json(200,{titles:out});
}
const actions=new Set(['pair','host-poll','close','state','command','unlock','invite','leave','grant','remove','cue']);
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
      if(!path.startsWith('venue/')&&path!=='titles'&&path!=='host'&&!actions.has(path))return error(404,'Not found');
      const parsed=await readBody(request,path==='venue/suggest'?112000:path==='host-poll'?65536:8192);if(parsed.error)return parsed.error;const d=parsed.data;
      if(path.startsWith('venue/'))return await venueEdge(request,env,path,d,send,json,error);
      if(path!=='titles'&&venueConfigured(env))return error(404,'Not found');
      if(path==='host'||path==='pair'||path==='titles'){
        const ip=request.headers.get('CF-Connecting-IP')??'local';
        if(!(await env.PAIR_LIMIT.limit({key:path+':'+ip})).success)return error(429,'Too many attempts. Try again in a minute.');
      }
      if(path==='titles')return await titles(d.ids);
      if(path==='host'){
        if(typeof d.pin!=='string'||!PIN.test(d.pin))return error(400,'Enter a four-digit recovery PIN.');
        for(let i=0;i<3;i++){const code=hex(5).toUpperCase(),r=await send(env,code,'create',{code,pin:d.pin});if(r.status!==409)return r;}
        return error(503,'Could not reserve a session.');
      }
      const rawCode=typeof d.code==='string'?d.code.trim().toUpperCase():'';
      const [code,invite,extra]=rawCode.split('-');
      if(path==='pair'&&invite&&/^[A-F0-9]{8}$/.test(invite)&&extra===undefined)d.invite=invite;
      else delete d.invite;
      if(!CODE.test(code))return error(404,'Room not found. Check the laptop code.');
      if(path==='command')d.action=action(d.action);
      if(path==='host-poll')d.state=snapshot(d.state);
      return send(env,code,path,d);
    }catch(e){return error(e.status??500,e.status?e.message:'Server error');}
  }
};
