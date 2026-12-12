'use strict';
const $=id=>document.getElementById(id);
const sides=['A','B'];
const decks=Object.fromEntries(sides.map(side=>[side,{player:null,ready:false,video:'',status:'Select a track from the crate.'}]));
const videoPattern=/^[A-Za-z0-9_-]{11}$/;
const storeKey='edakkah-youtube-crate';
let crate=[];
try{const saved=JSON.parse(localStorage.getItem(storeKey)||'[]');if(Array.isArray(saved))crate=saved.filter(x=>typeof x?.id==='string'&&videoPattern.test(x.id)&&typeof x.name==='string').slice(0,50)}catch{}
let host=null,remote=null,ack=0,mode='host',apiStarted=false,apiReady=false,fade=Number($('fade').value);
let locked=false,inviteUntil=0,remoteCount=0,bootstrapping=true,admin=false,canPlay=false,invite='';
let venue=false,venueRole='guest',venueOnline=false,venueRequestsVersion='',venueEpoch=0,venueLockBusy=false;
let rosterVersion='',cueVersion='';
const MAX_REMOTES=4;
const SESSION='edakkah-active-session-v1';
function saveSession(){try{if(host||remote)sessionStorage.setItem(SESSION,JSON.stringify({host,remote,ack,locked,fade,decks:sides.map(side=>decks[side].video)}));else sessionStorage.removeItem(SESSION);}catch{}}
function roomAccess(data){
 if(typeof data.locked==='boolean')locked=data.locked;
 if(Number.isInteger(data.count))remoteCount=data.count;
 if(Number.isFinite(data.inviteUntil))inviteUntil=data.inviteUntil;
 if(typeof data.bootstrapping==='boolean')bootstrapping=data.bootstrapping;
 if(typeof data.admin==='boolean')admin=data.admin;
 if(typeof data.canPlay==='boolean')canPlay=data.canPlay;
 if(typeof data.invite==='string')invite=data.invite;
 if(Array.isArray(data.devices))renderDevices(data.devices);
 if(Array.isArray(data.cues))renderCues(data.cues);
 updateControls();
}
function updateControls(){
 if(venue)return updateVenueControls();
const joined=mode==='remote', localLock=mode==='host'&&locked;
$('fade').disabled=localLock||(joined&&!canPlay);
$('urls').disabled=localLock;
$('add').querySelector('button').disabled=localLock;
$('tracks').inert=localLock;
 for(const b of $('tracks').querySelectorAll('button'))b.disabled=joined&&!canPlay;
 for(const b of document.querySelectorAll('[data-play], [data-pause]')){
  const side=b.dataset.play||b.dataset.pause;
  b.disabled=joined?(!canPlay||!remoteOnline||!decks[side].remoteVideo):(localLock||!decks[side].ready||!decks[side].video);
 }
 $('adminPanel').hidden=!joined||!admin;
 $('myCues').hidden=!joined||!$('cueList').childElementCount;
$('startSession').hidden=joined||!!host;
$('recovery').hidden=joined?!admin:!host;
$('close').hidden=joined||!host||localLock;
$('disconnect').hidden=!joined;
$('remoteMode').hidden=joined||localLock||!!host;
$('unlockHost').hidden=!locked;
$('inviteHost').hidden=joined?!admin:!bootstrapping;
$('inviteHost').disabled=remoteCount>=MAX_REMOTES;
$('roomNotice').textContent=host||remote?(remoteCount+' of '+MAX_REMOTES+' phones paired. '+(localLock?'Laptop mixer locked. YouTube’s player controls remain available.':joined?(admin?'Admin · ':'')+(canPlay?'Playback control.':'Queue only.'):'Laptop mixer unlocked.')):'';
}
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
function showDeckStatus(side,msg,video){$('status'+side).textContent=msg;$('jog'+side).classList.toggle('playing',!!video&&msg==='Playing');$('jog'+side).classList.toggle('loaded',!!video);}
function setStatus(side,msg){decks[side].status=msg;showDeckStatus(side,msg,decks[side].video);}
function updateSources(){
 for(const side of sides)$('source'+side).hidden=mode!=='host'||!decks[side].video;
 $('sources').hidden=mode!=='host'||!sides.some(side=>decks[side].video);
}
function deckTitle(id,items=crate){return items.find(x=>x.id===id)?.name||(id?'YouTube '+id:'No track loaded');}
function paintFade(value){const v=(Number(value)+1)*Math.PI/4,mix=document.querySelector('.mix');mix.style.setProperty('--ga',Math.cos(v).toFixed(3));mix.style.setProperty('--gb',Math.sin(v).toFixed(3));}
function useFade(value){fade=Math.max(-1,Math.min(1,Number(value)));$('fade').value=fade;paintFade(fade);
const volumes={A:Math.round(100*Math.cos((fade+1)*Math.PI/4)),B:Math.round(100*Math.sin((fade+1)*Math.PI/4))};
for(const side of sides)if(decks[side].ready)decks[side].player.setVolume(volumes[side]);}
function launchYT(){if(apiStarted)return;apiStarted=true;
const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>sides.forEach(side=>setStatus(side,'YouTube could not connect. Refresh the laptop page.'));document.head.append(script);}
window.onYouTubeIframeAPIReady=()=>{apiReady=true;for(const side of sides)mountPlayer(side);};
function mountPlayer(side){const deck=decks[side];if(!apiReady||!deck.video||deck.player)return;deck.player=new YT.Player('player'+side,{width:'100%',height:'100%',playerVars:{playsinline:1,autoplay:0,controls:1,origin:location.origin},
events:{onReady:e=>{deck.ready=true;e.target.getIframe().title='YouTube deck '+side;setStatus(side,'Select a track from the crate.');useFade(fade);if(deck.video)load(side,deck.video);},
onStateChange:e=>{const state=e.data;const map={[-1]:'Not started',0:'Ended',1:'Playing',2:'Paused',3:'Buffering',5:'Cued · press Play'};if(state in map)setStatus(side,map[state]);if(state===1||state===5){useFade(fade);const meta=e.target.getVideoData?.();const row=crate.find(x=>x.id===deck.video);if(row&&meta?.video_id===row.id&&meta.title&&row.name!==meta.title){row.name=meta.title.slice(0,120);$('title'+side).textContent=row.name;save();}}},
onAutoplayBlocked:()=>setStatus(side,'Press Play in the YouTube source player below.'),
onError:e=>setStatus(side,[101,150].includes(e.data)?'Embedding blocked by the video owner. Try another link.':e.data===153?'YouTube rejected the site referrer. Open this over HTTPS.':'YouTube cannot play this video ('+e.data+').')}});
}
function load(side,id){const deck=decks[side];deck.video=id;$('title'+side).textContent=deckTitle(id);updateSources();launchYT();mountPlayer(side);updateControls();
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
const actions=document.createElement('div');for(const side of sides){const button=document.createElement('button');button.textContent='Load '+side;button.className='load-'+side.toLowerCase();button.disabled=isRemote&&!canPlay;button.onclick=()=>isRemote?sendCommand({kind:'load',deck:side,video:row.id}):!locked&&load(side,row.id);actions.append(button);}el.append(title,actions);container.append(el);}}
function localState(){return {fade,crate,A:{video:decks.A.video,status:decks.A.status},B:{video:decks.B.video,status:decks.B.status}};}
async function api(path,body){const res=await fetch(base+'api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(4500),cache:'no-store'});const data=await res.json();if(!res.ok)throw Object.assign(new Error(data.error??'Request failed'),{status:res.status});return data;}
let hostNote='';
function inviteNotice(code){
 if(inviteUntil<=Date.now())return '';
 if(mode==='host'&&bootstrapping)return 'First phone only. Code: '+code;
 if(mode==='remote'&&admin&&invite)return 'Share this one-use invite (two minutes): '+code+'-'+invite;
 return '';
}
function renderDevices(devices){
 const version=JSON.stringify(devices);if(version===rosterVersion)return;rosterVersion=version;
 const select=$('cueTo'),prior=select.value;select.replaceChildren();$('devices').replaceChildren();
 for(const d of devices){
  const opt=document.createElement('option');opt.value=d.id;opt.textContent=d.name;select.append(opt);
  const row=document.createElement('div');row.className='track';
  const text=document.createElement('span');text.textContent=d.name+(d.admin?' · Admin':'')+(d.canPlay?' · On deck':' · Queue only');
  const group=document.createElement('div');
  if(!d.canPlay){const b=document.createElement('button');b.textContent=d.admin?'Take playback':'Give playback';b.className='btn-go';b.onclick=()=>manage('grant',{deviceId:d.id});group.append(b);}
  if(!d.admin){const b=document.createElement('button');b.textContent='Remove';b.className='btn-danger';b.onclick=()=>manage('remove',{deviceId:d.id});group.append(b);}
  row.append(text,group);$('devices').append(row);
 }
 if(devices.some(d=>d.id===prior))select.value=prior;
}
function renderCues(cues){
 const version=JSON.stringify(cues);if(version===cueVersion)return;cueVersion=version;
 const list=$('cueList');list.replaceChildren();
 for(const c of cues){const el=document.createElement('p');el.textContent=c.message;if(c.video){const link=document.createElement('a');link.href='https://www.youtube.com/watch?v='+c.video;link.target='_blank';link.rel='noopener noreferrer';link.textContent=' Open cue track';el.append(link);}list.append(el);}
}
async function manage(kind,args){
 if(!remote||!admin)return false;
 try{const out=await api(kind,{...remote,...args});roomAccess(out);$('adminStatus').textContent=kind==='cue'?'Cue sent.':kind==='grant'?'Playback control updated.':'Phone removed.';return true;}
 catch(e){$('adminStatus').textContent=e.message;return false;}
}
$('cueForm').onsubmit=async e=>{e.preventDefault();const raw=$('cueUrl').value.trim(),video=raw?extract(raw):'';
 if(raw&&!video){$('adminStatus').textContent='Use a valid YouTube video link.';return;}
 if(await manage('cue',{deviceId:$('cueTo').value,message:$('cueNote').value,video})){$('cueNote').value='';$('cueUrl').value='';}
};

const pendingHostErrors=new Set([404,403]);
function resetHost(){host=null;locked=false;inviteUntil=0;remoteCount=0;ack=0;saveSession();updateControls();}

async function pollHost(active){if(host!==active)return;
try{const out=await api('host-poll',{...active,state:localState(),ack});if(host!==active)return;
roomAccess(out);for(const a of out.commands){if(a.seq>ack){try{perform(a)}catch{}ack=a.seq;}}
if(Date.now()-lastNotice>3000)$('hostNote').textContent=inviteNotice(active.code)||hostNote;
saveSession();
}catch(e){if(host===active){if(pendingHostErrors.has(e.status)){resetHost();$('hostNote').textContent='Session ended. Start a new pairing.';}else $('hostNote').textContent='Remote connection interrupted. Laptop playback is unchanged.';}}
if(host===active)setTimeout(()=>pollHost(active),500);}
function selectView(next){mode=next;const joined=next==='remote';
updateSources();
updateControls();
$('playHelp').textContent=joined?'Phone controls only. The laptop plays through the amp.':'Load a track on each deck, then blend with the crossfader.';
if(!joined){$('fade').value=fade;for(const side of sides){$('title'+side).textContent=deckTitle(decks[side].video);showDeckStatus(side,decks[side].status,decks[side].video);}save();}}
$('remoteMode').onclick=()=>{if(host||sides.some(side=>decks[side].video)){$('hostNote').textContent='Leave the laptop console open. Join from your phone.';return;}$('pair').hidden=false;$('code').focus();};
$('cancelPair').onclick=()=>{$('pair').hidden=true;$('pairNote').textContent='';};
$('fade').oninput=e=>{if(mode==='host'){if(!locked)useFade(e.target.value);return;}if(!canPlay)return;paintFade(e.target.value);lastTouch=Date.now();pendingFade=Number(e.target.value);if(!fadeTimer)fadeTimer=setTimeout(flushFade,70);};
$('fade').onchange=()=>{if(mode==='remote')flushFade();};
$('add').onsubmit=async e=>{e.preventDefault();if(mode==='host'&&locked)return;const {ids,invalid}=idsFrom($('urls').value);if(!ids.length){$('note').textContent='Paste a valid YouTube video link.';return;}
if(venue&&venueRole==='guest'){
 try{const out=await api('venue/suggest',{ids:ids.slice(0,5)});$('note').textContent=out.added?out.added+' request(s) sent.':'Already requested.';$('urls').value='';}
 catch(e){$('note').textContent=e.message;}return;
}
if(mode==='remote'){if(await sendCommand({kind:'add',ids})){$('urls').value='';$('note').textContent=ids.length+' link(s) sent to laptop'+(invalid?' (some links skipped).':'.');}return;}
const n=addIds(ids);$('note').textContent=n+' added. '+(invalid?invalid+' invalid or unsupported. ':'')+'Up to 20 links per paste; crate holds 50.';if(n)$('urls').value='';};
$('startSession').onsubmit=async e=>{e.preventDefault();if(host)return;$('create').disabled=true;
try{const out=await api('host',{pin:$('newPin').value});host={code:out.code,token:out.token};$('newPin').value='';ack=0;hostNote='The first paired phone manages invitations.';roomAccess(out);$('hostNote').textContent=inviteNotice(host.code);saveSession();pollHost(host);}
catch(e){$('hostNote').textContent=e.message;}finally{$('create').disabled=false;}};
$('close').onclick=async()=>{if(!host||locked)return;try{await api('close',host);resetHost();$('hostNote').textContent='Pairing ended. Laptop playback is unchanged.';}catch(e){$('hostNote').textContent=e.message;}};
async function lockAction(active,kind,pin){
  if(!active)return;
  try{const out=await api(kind,{...active,pin});roomAccess(out);saveSession();lastNotice=Date.now();$('hostNote').textContent=kind==='invite'?inviteNotice(active.code):'Laptop mixer unlocked.';}
  catch(e){lastNotice=Date.now();$('hostNote').textContent=e.message;}
}
$('recovery').onsubmit=e=>{e.preventDefault();const kind=e.submitter.value,pin=$('pin').value;$('pin').value='';lockAction(host??remote,kind,pin);};
let crateVersion='',lastTouch=0,remoteOnline=false;
function renderRemote(s){if(!s)return;
for(const side of sides){$('title'+side).textContent=s[side].title||deckTitle(s[side].video,s.crate);decks[side].remoteVideo=s[side].video;showDeckStatus(side,s[side].status,s[side].video);}
updateControls();if(Date.now()-lastTouch>650){$('fade').value=s.fade;paintFade(s.fade);}
const version=JSON.stringify(s.crate);if(version!==crateVersion){crateVersion=version;renderCrate($('tracks'),s.crate,true);$('count').textContent=s.crate.length+' queued';}}
async function pollRemote(active){if(remote!==active)return;try{const out=await api('state',active);if(remote!==active)return;remoteOnline=out.online;roomAccess(out);renderRemote(out.state);if(!remoteOnline)$('hostNote').textContent='Laptop disconnected. Controls unavailable.';else if(Date.now()-lastNotice>3000)$('hostNote').textContent=inviteNotice(active.code)||'Connected. Sound stays on the laptop.';}
catch(e){if(remote===active){remoteOnline=false;updateControls();$('hostNote').textContent=[403,404].includes(e.status)?'Room ended or access revoked. Disconnect and pair again.':'Connection interrupted.';}}
if(remote===active)setTimeout(()=>pollRemote(active),650);}
let lastNotice=0;
async function sendCommand(action){
if(venue){
 if(venueRole!=='remote'||!venueOnline)return false;
 try{await api('venue/command',{action});return true;}catch(e){$('note').textContent=e.message;return false;}
}
const active=remote;if(!active||!remoteOnline)return false;try{await api('command',{...active,action});return true;}catch(e){if(remote===active){lastNotice=Date.now();$('hostNote').textContent=e.message;}return false;}}
$('pair').onsubmit=async e=>{e.preventDefault();const code=$('code').value.trim().toUpperCase(),button=e.submitter;button.disabled=true;
try{const out=await api('pair',{code,name:$('phoneName').value});remote={code:code.split('-')[0],token:out.token};remoteOnline=true;crateVersion='';selectView('remote');roomAccess(out);saveSession();$('pair').hidden=true;$('hostNote').textContent='Connected. Sound stays on the laptop.';renderRemote(out.state);pollRemote(remote);}
catch(e){$('pairNote').textContent=e.message;}finally{button.disabled=false;}};
$('disconnect').onclick=async()=>{if(!remote)return;try{await api('leave',remote);}catch(e){if(![403,404].includes(e.status)){$('hostNote').textContent='Could not release this phone. Try again.';return;}}
remote=null;remoteOnline=false;locked=false;remoteCount=0;inviteUntil=0;admin=false;canPlay=false;invite='';rosterVersion='';cueVersion='';$('devices').replaceChildren();$('cueList').replaceChildren();saveSession();selectView('host');$('pair').hidden=true;$('hostNote').textContent='Disconnected. Laptop playback is unchanged.';};
for(const button of document.querySelectorAll('[data-play], [data-pause]'))button.onclick=()=>{
 const action={kind:button.dataset.play?'play':'pause',deck:button.dataset.play||button.dataset.pause};
 if(mode==='remote'){if(canPlay)sendCommand(action);}else if(!locked)perform(action);
};
let fadeTimer=null,sendFadeBusy=false,pendingFade=null;
async function flushFade(){clearTimeout(fadeTimer);fadeTimer=null;if(sendFadeBusy||pendingFade===null)return;
const value=pendingFade;pendingFade=null;sendFadeBusy=true;await sendCommand({kind:'fade',value});sendFadeBusy=false;if(pendingFade!==null)flushFade();}
function startLegacy(){
save();
let restored;
try{restored=JSON.parse(sessionStorage.getItem(SESSION)||'null');}catch{}
if(restored?.host){
 host=restored.host;locked=true;ack=Number(restored.ack)||0;
 if(Number.isFinite(restored.fade))useFade(restored.fade);
 if(Array.isArray(restored.decks))sides.forEach((side,i)=>{if(videoPattern.test(restored.decks[i]??''))load(side,restored.decks[i]);});
 selectView('host');pollHost(host);
}else if(restored?.remote){
 remote=restored.remote;locked=!!restored.locked;selectView('remote');pollRemote(remote);
}else{
 selectView('host');if(new URLSearchParams(location.search).has('remote'))$('pair').hidden=false;
}

}

function updateVenueControls(){
 const local=venueRole==='laptop',controller=venueRole==='remote',guest=!local&&!controller,localLock=local&&locked,play=(local&&!localLock)||(controller&&venueOnline);
 canPlay=play;
 for(const id of ['pair','startSession','recovery','close','disconnect','remoteMode','adminPanel','myCues'])$(id).hidden=true;
 $('fade').disabled=!play;
 $('urls').disabled=$('addButton').disabled=localLock||(!local&&!venueOnline);
 $('tracks').hidden=guest;
 $('tracks').inert=!play;
 $('venueRequests').hidden=guest;
 $('requestRows').inert=localLock||(!local&&!venueOnline);
 $('venueLock').hidden=!controller;
 $('venueLock').disabled=venueLockBusy;
 $('venueLock').textContent=locked?'Unlock laptop':'Lock laptop';
 $('count').hidden=guest;
 $('urlLabel').textContent=guest?'Suggest up to five YouTube links':'Paste YouTube links, one per line';
 $('addButton').textContent=guest?'Request songs':'Add to crate';
 $('venueRemote').hidden=!guest||!venueOnline||!$('venuePasscode').hidden;
 for(const b of document.querySelectorAll('[data-play], [data-pause]')){
   const side=b.dataset.play||b.dataset.pause;
   b.disabled=!play||!(local?decks[side].ready&&decks[side].video:decks[side].remoteVideo);
 }
 $('playHelp').textContent=local?'Load tracks and blend with the crossfader.':controller?'Audio plays on the registered laptop.':'Live deck view. Audio stays at the venue.';
}
function renderVenueRequests(items=[]){
 const v=JSON.stringify(items);if(v===venueRequestsVersion)return;venueRequestsVersion=v;
 const rows=$('requestRows');rows.replaceChildren();
 if(!items.length){rows.textContent='No pending requests.';return;}
 for(const item of items){
  const row=document.createElement('div');row.className='track';
  const link=document.createElement('a');link.href='https://www.youtube.com/watch?v='+item.video;link.target='_blank';link.rel='noopener noreferrer';link.textContent='YouTube '+item.video;
  const actions=document.createElement('div');
  for(const accept of [true,false]){
   const b=document.createElement('button');b.type='button';b.textContent=accept?'Add to crate':'Dismiss';b.onclick=async()=>{try{await api('venue/moderate',{id:item.id,accept});}catch(e){$('note').textContent=e.message;}};actions.append(b);
  }
  row.append(link,actions);rows.append(row);
 }
}
function showVenue(out){
 const before=venueRole;venueRole=out.role??'guest';venueOnline=!!out.online;
 mode=venueRole==='laptop'?'host':'remote';locked=!!out.locked;
 if(before!==venueRole)crateVersion='';
 $('venuePanel').hidden=false;
 $('venueSetup').hidden=!(new URLSearchParams(location.search).has('setup')&&venueRole==='guest');
 $('venueStatus').textContent=venueRole==='laptop'?(locked?'Registered laptop · Locked':'Registered laptop · Live'):!venueOnline?'Deck offline':venueRole==='remote'?'Remote control · Live':'Live view';
 updateSources();
 if(venueRole!=='laptop')renderRemote(out.state?{...out.state,crate:out.state.crate??[]}:{A:{video:'',status:'Deck offline'},B:{video:'',status:'Deck offline'},crate:[],fade:-1});
 if(venueRole!=='guest')renderVenueRequests(out.requests);
 updateVenueControls();
}
async function venuePoll(epoch){
 if(epoch!==venueEpoch)return;
 try{
  if(venueRole==='laptop'){
   const out=await api('venue/broadcast',{state:localState(),ack});
   if(epoch!==venueEpoch)return;
   for(const a of out.commands)if(a.seq>ack){try{perform(a);}catch{}ack=a.seq;}
   showVenue(out);
  }else{
   const out=await api('venue/view',{});
   if(epoch!==venueEpoch)return;showVenue(out);
  }
 }catch(e){$('venueStatus').textContent='Connection interrupted';venueOnline=false;updateVenueControls();}
 if(epoch===venueEpoch)setTimeout(()=>venuePoll(epoch),venueRole==='laptop'?650:venueRole==='remote'?850:5000);
}
$('venueLock').onclick=async()=>{
 if(venueRole!=='remote'||venueLockBusy)return;
 const shouldLock=!locked,epoch=++venueEpoch;venueLockBusy=true;updateVenueControls();
 try{const out=await api('venue/laptop-lock',{locked:shouldLock});locked=out.locked;}
 catch(e){$('note').textContent=e.message;}
 finally{venueLockBusy=false;updateVenueControls();venuePoll(epoch);}
};
$('venueRemote').onclick=()=>{$('venuePasscode').hidden=false;$('venueCode').focus();updateVenueControls();};
$('venueCancel').onclick=()=>{$('venuePasscode').hidden=true;$('venueCode').value='';updateVenueControls();};
$('venuePasscode').onsubmit=async e=>{
 e.preventDefault();const code=$('venueCode').value;$('venueCode').value='';$('venuePasscode').hidden=true;
 try{await api('venue/request-remote',{code});}catch{}
 venuePoll(++venueEpoch);
};
$('venueSetup').onsubmit=async e=>{
 e.preventDefault();const code=$('venueLaptopKey').value;$('venueLaptopKey').value='';
 try{
  const out=await api('venue/register',{code});
  if(out.role!=='laptop'){$('venueStatus').textContent='Laptop not registered.';return;}
  location.replace(location.pathname);
 }catch(e){$('venueStatus').textContent=e.message;}
};
(async()=>{
 document.querySelector('#host').inert=true;
 try{
  const out=await api('venue/view',{});
  if(!out.enabled){startLegacy();return;}
  venue=true;
  if(out.role==='laptop')save();
  showVenue(out);venuePoll(++venueEpoch);
 }catch{$('venuePanel').hidden=false;$('venueStatus').textContent='Could not connect to Edakkah. Refresh to retry.';return;}
 finally{document.querySelector('#host').inert=false;}
})();
