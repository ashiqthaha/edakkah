const VIDEO=/^[\w-]{11}$/, TOKEN=/^[a-f0-9]{64}$/, LIFE=12*3600000;
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async x=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x)));
const hash=async x=>Array.from(await digest(x),v=>v.toString(16).padStart(2,'0')).join('');
const same=async(a,b)=>{if(typeof a!=='string'||a.length>256)return false;const [x,y]=await Promise.all([digest(a),digest(b)]);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;};
const clock=()=>Date.now();
export const venueConfigured=e=>Boolean(e.EDAKKAH_LAPTOP_KEY||e.EDAKKAH_REMOTE_CODE);
export const venueEnabled=e=>typeof e.EDAKKAH_LAPTOP_KEY==='string'&&e.EDAKKAH_LAPTOP_KEY.length>=16&&typeof e.EDAKKAH_REMOTE_CODE==='string'&&e.EDAKKAH_REMOTE_CODE.length>=8&&e.EDAKKAH_LAPTOP_KEY!==e.EDAKKAH_REMOTE_CODE;
export async function venueEdge(request,env,path,d,send,json,error){
  if(!venueEnabled(env))return venueConfigured(env)?error(503,'Live deck is not configured.'):json(200,{enabled:false});
  const type=path.slice(6);
  const cookie=name=>request.headers.get('Cookie')?.split(';').find(x=>x.trim().startsWith(name+'='))?.split('=')[1]??'';
  const host=cookie('edakkah_host'),remote=cookie('edakkah_remote');
  const data={host,remote,remoteEpoch:await hash(env.EDAKKAH_REMOTE_CODE)};
  if(['register','request-remote','suggest'].includes(type)){
    const ip=request.headers.get('CF-Connecting-IP')??'local';
    if(!(await env.PAIR_LIMIT.limit({key:'venue:'+type+':'+ip})).success)return error(429,'Try again in a minute.');
  }
  if(type==='register'){
    if(!(await same(d.code,env.EDAKKAH_LAPTOP_KEY)))return json(200,{enabled:true,role:'guest'});
    data.epoch=await hash(env.EDAKKAH_LAPTOP_KEY);
  }else if(type==='request-remote'){
    if(!(await same(d.code,env.EDAKKAH_REMOTE_CODE)))return json(200,{enabled:true,role:'guest'});
    data.epoch=data.remoteEpoch;
  }
  if(type==='broadcast'){data.state=d.state;data.ack=d.ack;}
  if(type==='command')data.action=d.action;
  if(type==='laptop-lock')data.locked=d.locked;
  if(type==='suggest')data.ids=d.ids;
  if(type==='moderate'){data.id=d.id;data.accept=d.accept===true;}
  const r=await send(env,'edakkah-venue-v1','venue/'+type,data);
  if(!r.ok)return r;
  const result=await r.json(),token=result.cookie;
  delete result.cookie;
  if(type==='view'||type==='broadcast'||type==='command')result.enabled=true;
  if(!token)return json(200,result);
  const res=json(200,result),secure=new URL(request.url).protocol==='https:'?'; Secure':'';
  res.headers.append('Set-Cookie',type==='register'
    ?'edakkah_host='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000'+secure
    :'edakkah_remote='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200'+secure);
  return res;
}

export class Venue{
  constructor(storage,parseAction,parseState,json,error){
    Object.assign(this,{storage,parseAction,parseState,json,error});this.tail=Promise.resolve();
    this.state=null;this.seen=0;this.commands=[];this.seq=0;
  }
  fetch(type,d){
    const task=this.tail.then(()=>this.run(type,d));this.tail=task.catch(()=>{});return task;
  }
  async run(type,d){
    const ok=x=>this.json(200,x),denied=()=>this.error(403,'Not available.');
    const stored=(await this.storage.get('venue'))??{host:'',hostEpoch:'',remoteEpoch:'',remotes:[],nextRequest:1,requests:[]};
    const save=()=>this.storage.put('venue',stored);
    const now=clock(),online=!!this.state&&now-this.seen<10000;
    const isHost=TOKEN.test(d.host??'')&&await hash(d.host)===stored.host;
    stored.remotes=stored.remotes.filter(x=>x.expires>now);
    const remoteId=TOKEN.test(d.remote??'')?await hash(d.remote):'';
    const remote=stored.remoteEpoch===d.remoteEpoch?stored.remotes.find(x=>x.id===remoteId):null;
    const role=isHost?'laptop':remote?'remote':'guest';
    const privateFields=role==='guest'?{}:{requests:stored.requests,locked:!!stored.locked};
    const state=online?this.state:null;
    const publicDeck=deck=>({...deck,title:state.crate.find(x=>x.id===deck.video)?.name??''});
    if(type==='view')return ok({enabled:true,role,online,state:state&&role==='guest'?{A:publicDeck(state.A),B:publicDeck(state.B),fade:state.fade}:state,...privateFields});
    if(type==='register'){
      if(isHost)return ok({enabled:true,role:'laptop'});
      if(!d.epoch||stored.hostEpoch===d.epoch)return denied();
      const token=random();stored.host=await hash(token);stored.hostEpoch=d.epoch;
      stored.remotes=[];stored.locked=false;this.state=null;this.commands=[];this.seen=0;await save();
      return ok({enabled:true,role:'laptop',cookie:token});
    }
    if(type==='request-remote'){
      if(!online||!d.epoch)return ok({enabled:true,role:'guest'});
      if(d.epoch!==stored.remoteEpoch){stored.remotes=[];stored.remoteEpoch=d.epoch;this.commands=[];}
      if(remote&&stored.remotes.includes(remote))return ok({enabled:true,role:'remote'});
      if(stored.remotes.length>=4)return ok({enabled:true,role:'guest'});
      const token=random();
      stored.remotes.push({id:await hash(token),expires:now+LIFE});await save();
      return ok({enabled:true,role:'remote',cookie:token});
    }
    if(type==='suggest'){
      const ids=d.ids;
      if(!online)return this.error(409,'The deck is offline.');
      if(!Array.isArray(ids)||!ids.length||ids.length>5||ids.some(x=>typeof x!=='string'||!VIDEO.test(x)))return this.error(400,'Add up to five YouTube links.');
      const fresh=[...new Set(ids)].filter(id=>!stored.requests.some(x=>x.video===id));
      if(stored.requests.length+fresh.length>30)return this.error(429,'The request queue is full.');
      for(const id of fresh)stored.requests.push({id:stored.nextRequest++,video:id});
      if(fresh.length)await save();
      return ok({ok:true,added:fresh.length});
    }
    if(type==='laptop-lock'){
      if(!remote)return denied();
      if(typeof d.locked!=='boolean')return this.error(400,'Invalid lock state.');
      stored.locked=d.locked;await save();
      return ok({ok:true,locked:stored.locked});
    }
    if(type==='moderate'){
      if(!remote&&(!isHost||stored.locked))return denied();
      const index=stored.requests.findIndex(x=>x.id===d.id);
      if(index<0)return this.error(404,'Request already handled.');
      if(d.accept&&!online)return this.error(409,'The deck is offline.');
      this.commands=this.commands.filter(x=>now-x.at<8000);
      if(d.accept&&this.commands.length>=80)return this.error(429,'Try again in a moment.');
      if(d.accept){
        const ids=new Set(this.state.crate.map(x=>x.id));
        for(const cmd of this.commands){if(cmd.kind==='add')for(const id of cmd.ids)ids.add(id);else if(cmd.kind==='load')ids.add(cmd.video);}
        if(ids.size>=50&&!ids.has(stored.requests[index].video))return this.error(409,'The main queue is full. Request kept.');
      }
      const [item]=stored.requests.splice(index,1);await save();
      if(d.accept)this.commands.push({kind:'add',ids:[item.video],at:now,seq:++this.seq});
      return ok({ok:true});
    }
    if(type==='broadcast'){
      if(!isHost)return denied();
      this.state=this.parseState(d.state);this.seen=now;
      const ack=Number.isSafeInteger(d.ack)?Math.max(0,d.ack):0;
      this.seq=Math.max(this.seq,ack);this.commands=this.commands.filter(x=>now-x.at<8000&&x.seq>ack);
      return ok({role,online:true,commands:this.commands,requests:stored.requests,locked:!!stored.locked});
    }
    if(type==='command'){
      if(!remote||!online)return denied();
      const action=this.parseAction(d.action);
      this.commands=this.commands.filter(x=>now-x.at<8000);
      if(this.commands.length>=80)return this.error(429,'Try again in a moment.');
      this.commands.push({...action,at:now,seq:++this.seq});
      return ok({ok:true});
    }
    return this.error(404,'Not found.');
  }
}
