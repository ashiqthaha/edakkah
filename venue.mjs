const VIDEO=/^[\w-]{11}$/, TOKEN=/^[a-f0-9]{64}$/, LIFE=12*3600000;
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async x=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x)));
const hash=async x=>Array.from(await digest(x),v=>v.toString(16).padStart(2,'0')).join('');
const same=async(a,b)=>{if(typeof a!=='string'||a.length>256)return false;const [x,y]=await Promise.all([digest(a),digest(b)]);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;};
const clock=()=>Date.now();
function validVoice(data){
  if(typeof data!=='string'||data.length<120||data.length>106728||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return false;
  try{
    const b=Uint8Array.from(atob(data),c=>c.charCodeAt(0)),v=new DataView(b.buffer);
    const tag=i=>String.fromCharCode(...b.slice(i,i+4));
    return b.length>=844&&b.length<=80044&&b.length%2===0&&
      tag(0)==='RIFF'&&v.getUint32(4,true)===b.length-8&&tag(8)==='WAVE'&&tag(12)==='fmt '&&v.getUint32(16,true)===16&&
      v.getUint16(20,true)===1&&v.getUint16(22,true)===1&&v.getUint32(24,true)===8000&&v.getUint32(28,true)===16000&&
      v.getUint16(32,true)===2&&v.getUint16(34,true)===16&&tag(36)==='data'&&v.getUint32(40,true)===b.length-44;
  }catch{return false;}
}
const guestText=(x,max)=>typeof x==='string'?x.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
function youtubeVideo(link){
  if(typeof link!=='string'||link.length>500)return '';
  try{
    const u=new URL(link);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return '';
    const parts=u.pathname.split('/').filter(Boolean);
    const v=u.hostname==='youtu.be'&&parts.length===1?parts[0]:
      ['www.youtube.com','youtube.com','m.youtube.com','music.youtube.com'].includes(u.hostname)?
        (u.pathname==='/watch'?u.searchParams.get('v'):parts.length===2&&['shorts','live','embed'].includes(parts[0])?parts[1]:''):'';
    return VIDEO.test(v??'')?v:'';
  }catch{return '';}
}
export const venueConfigured=e=>Boolean(e.EDAKKAH_LAPTOP_KEY||e.EDAKKAH_REMOTE_CODE);
export const venueEnabled=e=>typeof e.EDAKKAH_LAPTOP_KEY==='string'&&e.EDAKKAH_LAPTOP_KEY.length>=16&&typeof e.EDAKKAH_REMOTE_CODE==='string'&&e.EDAKKAH_REMOTE_CODE.length>=8&&e.EDAKKAH_LAPTOP_KEY!==e.EDAKKAH_REMOTE_CODE;
export async function venueEdge(request,env,path,d,send,json,error){
  if(!venueEnabled(env))return venueConfigured(env)?error(503,'Live deck is not configured.'):json(200,{enabled:false});
  const type=path.slice(6);
  const cookie=name=>request.headers.get('Cookie')?.split(';').find(x=>x.trim().startsWith(name+'='))?.split('=')[1]??'';
  const host=cookie('edakkah_host'),remote=cookie('edakkah_remote');
  const data={host,remote,remoteEpoch:await hash(env.EDAKKAH_REMOTE_CODE)};
  if(['register','request-remote'].includes(type)){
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
  if(type==='suggest')Object.assign(data,{url:d.url,name:d.name,dedication:d.dedication,ticket:d.ticket,voice:d.voice});
  if(type==='feedback')Object.assign(data,{ticket:d.ticket,rating:d.rating,comment:d.comment});
  if(type==='voice'||type==='voice-play')data.id=d.id;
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
    this.state=null;this.seen=0;this.commands=[];this.seq=0;this.tickets=new Map();this.voices=new Map();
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
    stored.remotes=stored.remotes.filter(x=>x.expires>now).slice(0,1);
    stored.approved??=[];stored.dedications??=[];stored.feedback??=[];
    for(const [id,voice] of this.voices)if(voice.expires<=now)this.voices.delete(id);
    const ticket=TOKEN.test(d.ticket??'')?this.tickets.get(d.ticket):null;
    const privateVoice=item=>({...item,hasVoice:this.voices.has(item.id)});
    const approvedVoice=()=>stored.dedications.filter(x=>this.voices.has(x.id));
    const booth=()=>({requests:stored.requests.map(privateVoice),approvedVoice:approvedVoice(),feedback:stored.feedback,locked:!!stored.locked});
    const remoteId=TOKEN.test(d.remote??'')?await hash(d.remote):'';
    const remote=stored.remoteEpoch===d.remoteEpoch?stored.remotes.find(x=>x.id===remoteId):null;
    const role=isHost?'laptop':remote?'remote':'guest';
    const privateFields=role==='guest'?{}:booth();
    const state=online?this.state:null;
    const dedications=stored.dedications;
    const publicDeck=deck=>({...deck,title:state.crate.find(x=>x.id===deck.video)?.name??''});
    if(type==='view')return ok({enabled:true,role,online,state:state&&role==='guest'?{A:publicDeck(state.A),B:publicDeck(state.B),fade:state.fade}:state,dedications,...privateFields});
    if(type==='register'){
      if(isHost)return ok({enabled:true,role:'laptop'});
      if(!d.epoch||stored.hostEpoch===d.epoch)return denied();
      const token=random();stored.host=await hash(token);stored.hostEpoch=d.epoch;
      stored.remotes=[];stored.locked=false;stored.approved=[];stored.dedications=[];this.state=null;this.commands=[];this.seen=0;await save();
      return ok({enabled:true,role:'laptop',cookie:token});
    }
    if(type==='request-remote'){
      if(!online||!d.epoch||isHost)return ok({enabled:true,role:isHost?'laptop':'guest'});
      if(d.epoch!==stored.remoteEpoch){stored.remotes=[];stored.remoteEpoch=d.epoch;this.commands=[];}
      if(remote&&stored.remotes.includes(remote))return ok({enabled:true,role:'remote'});
      if(stored.remotes.length>=1)return ok({enabled:true,role:'guest'});
      const token=random();
      stored.remotes.push({id:await hash(token),expires:now+LIFE});await save();
      return ok({enabled:true,role:'remote',cookie:token});
    }
    if(type==='guest-ticket'){
      if(role!=='guest')return denied();
      for(const [key,expires] of this.tickets)if(expires.expires<=now)this.tickets.delete(key);
      if(this.tickets.size>=1000)return this.error(429,'The request desk is busy. Refresh in a minute.');
      const ticket=random();this.tickets.set(ticket,{expires:now+30*60000,song:false,feedback:false});
      return ok({ticket});
    }
    if(type==='suggest'){
      if(role!=='guest')return denied();
      if(!online)return this.error(409,'The deck is offline.');
      if(!ticket||ticket.expires<=now||ticket.song)return this.error(409,'Refresh to send a new request.');
      const video=youtubeVideo(d.url),name=guestText(d.name,48),dedication=guestText(d.dedication,180);
      if(!video||!name)return this.error(400,'Add your name and one valid YouTube video link.');
      if(stored.requests.some(x=>x.video===video)||stored.approved.some(x=>x.video===video))return this.error(409,'That song is already waiting for the DJ.');
      if(stored.requests.length>=30)return this.error(429,'The request queue is full.');
      if(d.voice&&!validVoice(d.voice))return this.error(400,'Record a voice dedication of up to five seconds.');
      if(d.voice&&this.voices.size>=30)return this.error(429,'Voice queue is full. You can still send the song request without audio.');
      const id=stored.nextRequest++;
      stored.requests.push({id,video,name,dedication});
      await save();ticket.song=true;
      if(d.voice)this.voices.set(id,{data:d.voice,expires:now+LIFE});
      return ok({ok:true,added:1});
    }
    if(type==='feedback'){
      if(role!=='guest'||!ticket||ticket.expires<=now||ticket.feedback)return denied();
      if(!Number.isInteger(d.rating)||d.rating<1||d.rating>5)return this.error(400,'Choose a rating from 1 to 5.');
      stored.feedback.unshift({rating:d.rating,comment:guestText(d.comment,240),at:now});
      stored.feedback=stored.feedback.slice(0,50);await save();ticket.feedback=true;
      return ok({ok:true});
    }
    if(type==='voice'||type==='voice-play'){
      if(type==='voice'?!remote:!remote&&(!isHost||stored.locked))return denied();
      const approved=stored.dedications.some(x=>x.id===d.id);
      const clip=this.voices.get(d.id);
      if(!clip||(!approved&&!stored.requests.some(x=>x.id===d.id)))return this.error(404,'Voice clip expired.');
      if(type==='voice')return ok({data:clip.data});
      if(!approved||!online)return denied();
      this.commands=this.commands.filter(x=>now-x.at<8000);
      if(this.commands.length>=80)return this.error(429,'Try again in a moment.');
      if(remote){
        this.commands.push({kind:'voice',id:d.id,at:now,seq:++this.seq});
        return ok({ok:true});
      }
      return ok({data:clip.data});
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
      if(d.accept&&(this.commands.length>=80||stored.approved.length>=30))return this.error(429,'Try again in a moment.');
      if(d.accept){
        const ids=new Set([...this.state.crate.map(x=>x.id),...stored.approved.map(x=>x.video)]);
        for(const cmd of this.commands){if(cmd.kind==='add')for(const id of cmd.ids)ids.add(id);else if(cmd.kind==='load')ids.add(cmd.video);}
        if(ids.size>=50&&!ids.has(stored.requests[index].video))return this.error(409,'The main queue is full. Request kept.');
      }
      const [item]=stored.requests.splice(index,1);
      if(d.accept)stored.approved.push(item);else this.voices.delete(item.id);
      await save();
      return ok({ok:true});
    }
    if(type==='broadcast'){
      if(!isHost)return denied();
      this.state=this.parseState(d.state);this.seen=now;
      const ack=Number.isSafeInteger(d.ack)?Math.max(0,d.ack):0;
      this.seq=Math.max(this.seq,ack);this.commands=this.commands.filter(x=>now-x.at<8000&&x.seq>ack);
      const crateIds=new Set(this.state.crate.map(x=>x.id));
      const delivered=stored.approved.filter(x=>crateIds.has(x.video));
      if(delivered.length){
        stored.approved=stored.approved.filter(x=>!crateIds.has(x.video));
        for(const item of delivered)if(item.name){
          const title=this.state.crate.find(x=>x.id===item.video)?.name||'';
          stored.dedications.unshift({id:item.id,video:item.video,title,name:item.name,dedication:item.dedication});
        }
        for(const aged of stored.dedications.splice(5))this.voices.delete(aged.id);
        await save();
      }
      // An approved song is retried across disconnects and restarts until the laptop reports it in the crate.
      if(stored.approved.length&&this.commands.length<80){
        const pendingIds=new Set(this.commands.flatMap(c=>c.kind==='add'?c.ids:[]));
        const ids=stored.approved.map(x=>x.video).filter(id=>!pendingIds.has(id)).slice(0,20);
        if(ids.length)this.commands.push({kind:'add',ids,seq:++this.seq,at:now});
      }
      return ok({role,online:true,commands:this.commands.map(c=>c.kind==='voice'?{...c,data:this.voices.get(c.id)?.data}:c),...booth(),dedications:stored.dedications});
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
