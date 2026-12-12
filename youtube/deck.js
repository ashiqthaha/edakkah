'use strict';
const $=id=>document.getElementById(id);
const sides=['A','B'];
const decks=Object.fromEntries(sides.map(side=>[side,{player:null,ready:false,video:'',status:'Select a track from the crate.'}]));
const videoPattern=/^[A-Za-z0-9_-]{11}$/;
const storeKey='edakkah-youtube-crate';
let crate=[];
try{const saved=JSON.parse(localStorage.getItem(storeKey)||'[]');if(Array.isArray(saved))crate=saved.filter(x=>typeof x?.id==='string'&&videoPattern.test(x.id)&&typeof x.name==='string').slice(0,50)}catch{}
let host=null,remote=null,ack=0,mode='host',apiStarted=false,fade=Number($('fade').value);
const base=(location.pathname.endsWith('/')?location.pathname:location.pathname.replace(/[^/]+$/,''));
function extract(raw){try{const url=new URL(raw);if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.port)return null;
  const prefix=url.pathname.split('/').filter(Boolean);
  const yt=['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(url.hostname);
  const id=url.hostname==='youtu.be'?prefix[0]:yt?(prefix[0]==='watch'?url.searchParams.get('v'):['shorts','live','embed'].includes(prefix[0])?prefix[1]:null):null;
  return id&&videoPattern.test(id)?id:null;
}catch{return null;}}
function idsFrom(value){const lines=value.trim().split(/\s+/).filter(Boolean), ids=[...new Set(lines.map(extract).filter(Boolean))].slice(0,20);return {ids,invalid:lines.filter(x=>!extract(x)).length};}
function addIds(ids){let added=0;for(const id of ids){if(crate.length>=50)break;if(!crate.some(x=>x.id===id)){crate.push({id,name:'YouTube '+id});added++}}save();return added;}
function save(){try{localStorage.setItem(storeKey,JSON.stringify(crate))}catch{}renderCrate($('tracks'),crate,false);$('count').textContent=crate.length+' queued'}
function setStatus(side,msg){decks[side].status=msg;$('status'+side).textContent=msg;}
function deckTitle(id,items=crate){return items.find(x=>x.id===id)?.name||(id?'YouTube '+id:'No track loaded');}
function useFade(value){fade=Math.max(-1,Math.min(1,Number(value)));$('fade').value=fade;
const volumes={A:Math.round(100*Math.cos((fade+1)*Math.PI/4)),B:Math.round(100*Math.sin((fade+1)*Math.PI/4))};
for(const side of sides)if(decks[side].ready)decks[side].player.setVolume(volumes[side]);}
function launchYT(){if(apiStarted)return;apiStarted=true;
const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>sides.forEach(side=>setStatus(side,'YouTube could not connect. Refresh the laptop page.'));document.head.append(script);}
window.onYouTubeIframeAPIReady=()=>{
for(const side of sides){const deck=decks[side];deck.player=new YT.Player('player'+side,{width:'100%',height:'100%',playerVars:{playsinline:1,autoplay:0,controls:1,origin:location.origin},
events:{onReady:e=>{deck.ready=true;e.target.getIframe().title='YouTube deck '+side;setStatus(side,'Select a track from the crate.');useFade(fade);if(deck.video)load(side,deck.video);},
onStateChange:e=>{const state=e.data;const map={[-1]:'Not started',0:'Ended',1:'Playing',2:'Paused',3:'Buffering',5:'Cued · press Play'};if(state in map)setStatus(side,map[state]);if(state===1||state===5){useFade(fade);const meta=e.target.getVideoData?.();const row=crate.find(x=>x.id===deck.video);if(row&&meta?.video_id===row.id&&meta.title&&row.name!==meta.title){row.name=meta.title.slice(0,120);$('title'+side).textContent=row.name;save();}}},
onAutoplayBlocked:()=>setStatus(side,'Click Play in this laptop player first.'),
onError:e=>setStatus(side,[101,150].includes(e.data)?'Embedding blocked by the video owner. Try another link.':e.data===153?'YouTube rejected the site referrer. Open this over HTTPS.':'YouTube cannot play this video ('+e.data+').')}});}
};
function load(side,id){launchYT();const deck=decks[side];deck.video=id;$('title'+side).textContent=deckTitle(id);
if(!deck.ready){setStatus(side,'Waiting for the YouTube player…');return}
deck.player.cueVideoById(id);setStatus(side,'Cue requested · press Play');}
function perform(a){if(a.kind==='fade')return useFade(a.value);
if(a.kind==='add')return addIds(a.ids);
if(a.kind==='load'){addIds([a.video]);return load(a.deck,a.video)}
const d=decks[a.deck];if(!d?.ready||!d.video)return;
if(a.kind==='play')d.player.playVideo();
if(a.kind==='pause')d.player.pauseVideo();}
function renderCrate(container,items,isRemote){container.replaceChildren();
for(const row of items){const el=document.createElement('div');el.className='track';const title=document.createElement('span');title.textContent=row.name;
const actions=document.createElement('div');for(const side of sides){const button=document.createElement('button');button.textContent='Load '+side;button.onclick=()=>isRemote?sendCommand({kind:'load',deck:side,video:row.id}):load(side,row.id);actions.append(button);}el.append(title,actions);container.append(el);}}
function localState(){return {fade,crate,A:{video:decks.A.video,status:decks.A.status},B:{video:decks.B.video,status:decks.B.status}};}
async function api(path,body){const res=await fetch(base+'api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(4500),cache:'no-store'});const data=await res.json();if(!res.ok)throw Object.assign(new Error(data.error??'Request failed'),{status:res.status});return data;}
let hostNote='';
async function pollHost(active){if(host!==active)return;
try{const out=await api('host-poll',{...active,state:localState(),ack});if(host!==active)return;
if(out.paired)hostNote='Phone paired. End pairing to remove access.';for(const a of out.commands){if(a.seq>ack){try{perform(a)}catch{}ack=a.seq;}}
$('hostNote').textContent=hostNote;
}catch(e){if(host===active)$('hostNote').textContent=e.status===404?'Pairing expired. End pairing and start a new code.':'Remote connection interrupted. Laptop playback is unchanged.';}
if(host===active)setTimeout(()=>pollHost(active),500);}
function selectView(next){mode=next;const joined=next==='remote';
for(const side of sides){$('frame'+side).hidden=joined;$('remoteDeck'+side).hidden=!joined;}
$('create').hidden=joined;$('disconnect').hidden=!joined;$('remoteMode').hidden=joined;
$('playHelp').textContent=joined?'Phone controls only. The laptop plays through the amp.':'Press Play in both visible players. Use the fader to blend their volumes.';
if(!joined){$('fade').value=fade;for(const side of sides){$('title'+side).textContent=deckTitle(decks[side].video);$('status'+side).textContent=decks[side].status;}save();}}
$('remoteMode').onclick=()=>{if(host||sides.some(side=>decks[side].video)){$('hostNote').textContent='Leave the laptop console open. Join from your phone.';return;}$('pair').hidden=false;$('code').focus();};
$('cancelPair').onclick=()=>{$('pair').hidden=true;$('pairNote').textContent='';};
$('fade').oninput=e=>{if(mode==='host')return useFade(e.target.value);lastTouch=Date.now();pendingFade=Number(e.target.value);if(!fadeTimer)fadeTimer=setTimeout(flushFade,70);};
$('fade').onchange=()=>{if(mode==='remote')flushFade();};
$('add').onsubmit=async e=>{e.preventDefault();const {ids,invalid}=idsFrom($('urls').value);if(!ids.length){$('note').textContent='Paste a valid YouTube video link.';return;}
if(mode==='remote'){if(await sendCommand({kind:'add',ids})){$('urls').value='';$('note').textContent=ids.length+' link(s) sent to laptop'+(invalid?' (some links skipped).':'.');}return;}
const n=addIds(ids);$('note').textContent=n+' added. '+(invalid?invalid+' invalid or unsupported. ':'')+'Up to 20 links per paste; crate holds 50.';if(n)$('urls').value='';};
$('create').onclick=async()=>{if(host)return;$('create').disabled=true;
try{host=await api('host',{});ack=0;hostNote='Phone: open this site, tap Join laptop session, and enter '+host.code;$('hostNote').textContent=hostNote;$('close').hidden=false;pollHost(host);}
catch(e){$('hostNote').textContent=e.message;$('create').disabled=false;}};
$('close').onclick=async()=>{const old=host;host=null;$('close').hidden=true;$('create').disabled=false;$('hostNote').textContent='Pairing ended. Laptop playback is unchanged.';if(old)try{await api('close',old)}catch{}};
let crateVersion='',lastTouch=0,remoteOnline=false;
function renderRemote(s){if(!s)return;
for(const side of sides){$('title'+side).textContent=deckTitle(s[side].video,s.crate);$('status'+side).textContent=s[side].status;}
if(Date.now()-lastTouch>650)$('fade').value=s.fade;
const version=JSON.stringify(s.crate);if(version!==crateVersion){crateVersion=version;renderCrate($('tracks'),s.crate,true);$('count').textContent=s.crate.length+' queued';}}
async function pollRemote(active){if(remote!==active)return;try{const out=await api('state',active);if(remote!==active)return;remoteOnline=out.online;renderRemote(out.state);if(!remoteOnline)$('hostNote').textContent='Laptop disconnected. Controls unavailable.';else if(Date.now()-lastNotice>3000)$('hostNote').textContent='Connected. Sound stays on the laptop.';}
catch(e){if(remote===active){remoteOnline=false;$('hostNote').textContent=e.status===404?'Room ended. Disconnect and pair again.':'Connection interrupted.';}}
if(remote===active)setTimeout(()=>pollRemote(active),650);}
let lastNotice=0;
async function sendCommand(action){const active=remote;if(!active||!remoteOnline)return false;try{await api('command',{...active,action});return true;}catch(e){if(remote===active){lastNotice=Date.now();$('hostNote').textContent=e.message;}return false;}}
$('pair').onsubmit=async e=>{e.preventDefault();const code=$('code').value.trim().toUpperCase(),button=e.submitter;button.disabled=true;
try{const out=await api('pair',{code});remote={code,token:out.token};remoteOnline=true;crateVersion='';selectView('remote');$('pair').hidden=true;$('hostNote').textContent='Connected. Sound stays on the laptop.';renderRemote(out.state);pollRemote(remote);}
catch(e){$('pairNote').textContent=e.message;}finally{button.disabled=false;}};
$('disconnect').onclick=()=>{remote=null;remoteOnline=false;selectView('host');$('pair').hidden=true;$('hostNote').textContent='Disconnected. Laptop playback is unchanged.';};
for(const button of document.querySelectorAll('[data-play], [data-pause]'))button.onclick=()=>sendCommand({kind:button.dataset.play?'play':'pause',deck:button.dataset.play||button.dataset.pause});
let fadeTimer=null,sendFadeBusy=false,pendingFade=null;
async function flushFade(){clearTimeout(fadeTimer);fadeTimer=null;if(sendFadeBusy||pendingFade===null)return;
const value=pendingFade;pendingFade=null;sendFadeBusy=true;await sendCommand({kind:'fade',value});sendFadeBusy=false;if(pendingFade!==null)flushFade();}
save();
selectView('host');
if(new URLSearchParams(location.search).has('remote'))$('pair').hidden=false;
