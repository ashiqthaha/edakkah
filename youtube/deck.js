'use strict';
import {nextCrateVideo} from './rotation.js';
import {PARTY_CATALOG} from './party-catalog.js';
const $=id=>document.getElementById(id);
const sides=['A','B'];
const decks=Object.fromEntries(sides.map(side=>[side,{player:null,ready:false,video:'',status:'Select a track from the crate.'}]));
const videoPattern=/^[A-Za-z0-9_-]{11}$/;
const storeKey='edakkah-lan-film-crate-v1';
let crate=[];
try{const saved=JSON.parse(localStorage.getItem(storeKey)||'[]');if(Array.isArray(saved))crate=saved.filter(x=>typeof x?.id==='string'&&videoPattern.test(x.id)&&typeof x.name==='string').slice(0,150)}catch{}
const savedById=new Map(crate.map(row=>[row.id,row]));
const catalogIds=new Set(PARTY_CATALOG.map(row=>row.id));
crate=[...PARTY_CATALOG.map(row=>savedById.get(row.id)??row),...crate.filter(row=>!catalogIds.has(row.id))].slice(0,150);
let host=null,remote=null,ack=0,mode='host',apiStarted=false,apiReady=false,fade=Number($('fade').value);
let locked=false,inviteUntil=0,remoteCount=0,bootstrapping=true,admin=false,canPlay=false,invite='';
let crateTab='main';
const requestTitles=new Map();
let venue=false,venueRole='guest',venueOnline=false,venueRequestsVersion='',venueEpoch=0,venueLockBusy=false;
let rosterVersion='',cueVersion='';
let guestTicket='',guestBusy=false,guestSent=false,dedicationVersion='',extrasVersion='',experienceSent=false,experienceBusy=false;
const MAX_REMOTES=4;
const picker={side:null,rows:[],active:-1};
let remoteCrate=[],clearBusy=false;
const SESSION='edakkah-active-film-session-v1';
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
const clearButton=$('clearAdded');
clearButton.hidden=joined?!canPlay:localLock;
clearButton.disabled=clearBusy||(joined&&!remoteOnline)||!(joined?remoteCrate:crate).some(row=>!catalogIds.has(row.id));
$('partyControls').hidden=joined;
$('partyStart').disabled=localLock||!decks.A.ready||!decks.B.ready;
$('partyToggle').disabled=localLock;
$('fade').disabled=localLock||(joined&&!canPlay);
$('urls').disabled=localLock;
$('add').querySelector('button').disabled=localLock;
$('tracks').inert=localLock;
 for(const b of $('tracks').querySelectorAll('button'))b.disabled=joined&&!canPlay;
 for(const b of document.querySelectorAll('[data-play], [data-pause]')){
  const side=b.dataset.play||b.dataset.pause;
  b.disabled=joined?(!canPlay||!remoteOnline||!decks[side].remoteVideo):(localLock||!decks[side].ready||!decks[side].video);
 }
 for(const side of sides){const b=$('pickBtn'+side);b.disabled=!canPick();if(b.disabled&&picker.side===side)closePicker(false);}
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
function addIds(ids){const added=[];for(const id of ids){if(crate.length>=150)break;if(!crate.some(x=>x.id===id)){crate.push({id,name:fallbackName(id)});added.push(id)}}save();if(added.length){warmYT();needTitles(added);}return added.length;}
/* Real titles: the laptop asks the server, which looks them up on YouTube (oEmbed). */
const fallbackName=id=>'YouTube '+id,titleQueue=new Set();let titleBusy=false;
function needTitles(ids){if(mode!=='host')return;for(const id of ids)if(crate.some(x=>x.id===id&&x.name===fallbackName(id)))titleQueue.add(id);pumpTitles();}
async function pumpTitles(){if(titleBusy||!titleQueue.size)return;titleBusy=true;const batch=[...titleQueue].slice(0,20);batch.forEach(id=>titleQueue.delete(id));
 try{const res=await fetch(base+'api/titles',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:batch}),signal:AbortSignal.timeout(10000),cache:'no-store'});
  if(res.ok){const {titles}=await res.json();let changed=false;
   for(const row of crate){const t=titles?.[row.id];if(typeof t==='string'&&t&&row.name===fallbackName(row.id)){row.name=t.slice(0,120);changed=true;}}
   if(changed){save();if(mode==='host')for(const side of sides)if(decks[side].video)$('title'+side).textContent=deckTitle(decks[side].video);if(picker.side)renderPicker();}}}
 catch{}finally{titleBusy=false;pumpTitles();}}
function save(){try{localStorage.setItem(storeKey,JSON.stringify(crate))}catch{}renderCrate($('tracks'),crate,false);$('count').textContent=crate.length+' queued';updateControls();}
function clearAdded(){
 const before=crate.length;
 crate=crate.filter(row=>catalogIds.has(row.id));
 if(before!==crate.length){
  save();
  for(const id of titleQueue)if(!catalogIds.has(id))titleQueue.delete(id);
  if(picker.side)renderPicker();
 }
 $('note').textContent=(before-crate.length)+' added song(s) cleared. Currently loaded decks are unchanged.';
}
function showDeckStatus(side,msg,video){$('status'+side).textContent=msg;const art=$('art'+side);if(video&&art.dataset.id!==video){art.dataset.id=video;art.classList.remove('broken');art.onerror=()=>art.classList.add('broken');art.referrerPolicy='no-referrer';art.src=thumbUrl(video);}art.hidden=!video;$('jog'+side).classList.toggle('playing',!!video&&msg==='Playing');$('jog'+side).classList.toggle('loaded',!!video);}
function setStatus(side,msg){decks[side].status=msg;showDeckStatus(side,msg,decks[side].video);}
function standby(el,idle){el.classList.toggle('standby',idle);el.inert=idle;}
function updateSources(){
 for(const side of sides)standby($('source'+side),mode!=='host'||!decks[side].video);
 standby($('sources'),mode!=='host'||!sides.some(side=>decks[side].video));
}
function warmYT(){if(mode!=='host')return;launchYT();for(const side of sides)mountPlayer(side);}
function markDecks(){for(const el of $('tracks').children)for(const side of sides)el.classList.toggle('on-'+side.toLowerCase(),el.dataset.id===(mode==='host'?decks[side].video:decks[side].remoteVideo));}
function deckTitle(id,items=crate){return items.find(x=>x.id===id)?.name||(id?'YouTube '+id:'No track loaded');}
function paintFade(value){const v=(Number(value)+1)*Math.PI/4,mix=document.querySelector('.mix');mix.style.setProperty('--ga',Math.cos(v).toFixed(3));mix.style.setProperty('--gb',Math.sin(v).toFixed(3));}
function useFade(value){fade=Math.max(-1,Math.min(1,Number(value)));$('fade').value=fade;paintFade(fade);
const volumes={A:Math.round(100*Math.cos((fade+1)*Math.PI/4)),B:Math.round(100*Math.sin((fade+1)*Math.PI/4))};
for(const side of sides)if(decks[side].ready)decks[side].player.setVolume(volumes[side]);}
function launchYT(){if(apiStarted)return;apiStarted=true;
const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>sides.forEach(side=>setStatus(side,'YouTube could not connect. Refresh the laptop page.'));document.head.append(script);}
window.onYouTubeIframeAPIReady=()=>{apiReady=true;for(const side of sides)mountPlayer(side);};
function mountPlayer(side){const deck=decks[side];if(!apiReady||deck.player)return;deck.player=new YT.Player('player'+side,{width:'100%',height:'100%',playerVars:{playsinline:1,autoplay:0,controls:1,origin:location.origin},
events:{onReady:e=>{deck.ready=true;e.target.getIframe().title='YouTube deck '+side;if(!deck.video)setStatus(side,'Deck ready · load a track');useFade(fade);if(deck.video)load(side,deck.video);updateControls();},
onStateChange:e=>{const state=e.data;if(state===1||state===5)syncTitle(side,e.target);
 if(deck.prebuffer){if(state===1){e.target.pauseVideo();e.target.seekTo(0,true);}else if(state===2)endBuffer(side,true);else if(state===0)endBuffer(side,false);return;}
 if(state===1){deck.armed=false;deck.endHandled=false;if(partyEnabled)partyPlaying(side,e.target);}
 if(state===0&&!deck.endHandled&&deck.video){
  const ended=e.target.getVideoData?.()?.video_id;
  if(ended&&ended!==deck.video)return;
  deck.endHandled=true;
  if(partyEnabled&&partySide===side){partyAdvance(side);return;}
 }
 if(deck.armed&&(state===2||state===3))return setStatus(side,READY);
 const map={[-1]:'Not started',0:'Ended',1:'Playing',2:'Paused',3:'Buffering',5:'Cued · press Play'};if(state in map)setStatus(side,map[state]);if(state===1||state===5)useFade(fade);},
onAutoplayBlocked:()=>{if(deck.prebuffer)return endBuffer(side,false);if(partySide===side){clearTimeout(partyTimer);$('partyStatus').textContent='Browser paused the handoff. Press Play on Deck '+side+' to continue.';}setStatus(side,'Press Play in the YouTube source player below.');},
onError:e=>{if(deck.prebuffer){deck.prebuffer=false;clearTimeout(deck.bufTimer);e.target.unMute();}deck.armed=false;if(partyEnabled){const failed=e.target.getVideoData?.()?.video_id;if(deck.video&&(!failed||failed===deck.video)){partyFailed.add(deck.video);if(partySide===side){partyAdvance(side);return;}}}setStatus(side,[101,150].includes(e.data)?'Embedding blocked by the video owner. Try another link.':e.data===153?'YouTube rejected the site referrer. Open this over HTTPS.':'YouTube cannot play this video ('+e.data+').');}}});
}
function load(side,id,continuous=false){const deck=decks[side];deck.video=id;deck.endHandled=true;$('title'+side).textContent=deckTitle(id);updateSources();markDecks();launchYT();mountPlayer(side);updateControls();
if(!deck.ready){setStatus(side,'Waiting for the YouTube player…');return}
if(continuous){
 clearTimeout(deck.bufTimer);deck.prebuffer=false;deck.armed=false;
 deck.player.unMute();useFade(fade);
 setStatus(side,'Starting next track…');deck.player.loadVideoById({videoId:id,startSeconds:0});return;
}
prebuffer(side,id);}
/* Pre-buffer: start the track muted, stop on its first frame, rewind and unmute, so Play is instant. */
const READY='Ready · press Play';
function prebuffer(side,id){const d=decks[side];clearTimeout(d.bufTimer);d.armed=false;d.prebuffer=true;d.player.mute();d.player.loadVideoById({videoId:id,startSeconds:0});setStatus(side,'Pre-buffering…');
 d.bufTimer=setTimeout(()=>{if(!d.prebuffer)return;d.player.pauseVideo();d.player.seekTo(0,true);endBuffer(side,false);},15000);}
function endBuffer(side,ok){const d=decks[side];if(!d.prebuffer)return;d.prebuffer=false;clearTimeout(d.bufTimer);d.player.unMute();useFade(fade);d.armed=ok;setStatus(side,ok?READY:'Cued · press Play');}
function syncTitle(side,p){const meta=p.getVideoData?.(),row=crate.find(x=>x.id===decks[side].video);if(row&&meta?.video_id===row.id&&meta.title&&row.name!==meta.title){row.name=meta.title.slice(0,120);$('title'+side).textContent=row.name;save();}}
function perform(a){if(a.kind==='voice'){if(venue&&venueRole==='laptop'&&a.data)void playBoothVoice(a.data);return;}if(a.kind==='fade')return useFade(a.value);
if(a.kind==='add')return addIds(a.ids);
if(a.kind==='clear-added')return clearAdded();
if(a.kind==='load'){addIds([a.video]);return load(a.deck,a.video)}
const d=decks[a.deck];if(!d?.ready||!d.video)return;
if(a.kind==='play'){if(partyEnabled){clearTimeout(partyTimer);partyFailed.clear();partySide=a.deck;}if(d.prebuffer){d.prebuffer=false;clearTimeout(d.bufTimer);d.player.seekTo(0,true);d.player.unMute();useFade(fade);}d.armed=false;d.player.playVideo();}
if(a.kind==='pause'){if(partySide===a.deck){clearTimeout(partyTimer);partySide=null;}d.armed=false;d.player.pauseVideo();}}
let partyEnabled=true, partySide=null, partyTimer=null;
const partyFailed=new Set();
const opposite=side=>side==='A'?'B':'A';
function partyNext(current){
 const ids=crate.map(x=>x.id),at=ids.indexOf(current);
 for(let step=1;step<=ids.length;step++){
  const id=ids[(at+step)%ids.length];
  if(!partyFailed.has(id)&&(id!==current||ids.length===1))return id;
 }
 return null;
}
function partyCue(side,id){
 const d=decks[side]; if(!d.ready||!id)return;
 clearTimeout(d.bufTimer);d.prebuffer=false;d.armed=false;d.endHandled=true;
 d.video=id; $('title'+side).textContent=deckTitle(id);updateSources();markDecks();updateControls();
 setStatus(side,'Up next');d.player.cueVideoById({videoId:id,startSeconds:0});
}
function partyPlaying(side,player){
 if(!partySide)partySide=side;
 if(partySide!==side)return;
 const id=player.getVideoData?.()?.video_id;if(id&&id!==decks[side].video)return;
 clearTimeout(partyTimer);
 const next=partyNext(decks[side].video),other=opposite(side);
 $('partyStatus').textContent='Playing deck '+side+(next?' · Next: '+deckTitle(next):'');
 if(next&&decks[other].video!==next&&decks[other].status!=='Playing')partyCue(other,next);
}
function partyBegin(side,id){
 clearTimeout(partyTimer);
 partySide=side;
 useFade(side==='A'?-1:1);
 if(decks[side].video===id&&decks[side].ready&&!decks[side].prebuffer&&decks[side].status!=='Playing'){
  const d=decks[side];d.endHandled=true;d.armed=false;d.player.unMute();d.player.playVideo();
 }else load(side,id,true);
 $('partyStatus').textContent='Starting deck '+side+' · '+deckTitle(id);
 partyTimer=setTimeout(()=>{
  if(!partyEnabled||partySide!==side||decks[side].video!==id||decks[side].status==='Playing')return;
  partyFailed.add(id);partyAdvance(side);
 },12000);
}
function partyAdvance(side){
 clearTimeout(partyTimer);
 const next=partyNext(decks[side].video);
 if(!next){partySide=null;$('partyStatus').textContent='No playable track found. Pick a track or restart the mix.';return;}
 partyBegin(opposite(side),next);
}
$('partyToggle').onclick=()=>{
 partyEnabled=!partyEnabled;
 $('partyToggle').textContent=partyEnabled?'Auto DJ on':'Auto DJ off';
 $('partyToggle').setAttribute('aria-pressed',String(partyEnabled));
 if(!partyEnabled){clearTimeout(partyTimer);partySide=null;return;}
 partyFailed.clear(); const active=sides.find(side=>decks[side].status==='Playing');
 if(active)partyPlaying(active,decks[active].player);
};
$('partyStart').onclick=()=>{
 if(locked||mode!=='host'||!crate.length)return;
 if(!partyEnabled)$('partyToggle').click();
 partyFailed.clear(); for(const side of sides)if(decks[side].status==='Playing')decks[side].player.pauseVideo();
 partyBegin('A',crate[0].id);
};

const thumbUrl=id=>'https://i.ytimg.com/vi/'+id+'/mqdefault.jpg';
function thumbImg(id,cls){const img=new Image();img.className=cls;img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.onerror=()=>img.classList.add('broken');img.src=thumbUrl(id);return img;}
function sendToDeck(side,id){if(mode==='remote'){if(canPlay)sendCommand({kind:'load',deck:side,video:id});}else if(!locked)load(side,id);}
function renderCrate(container,items,isRemote){const scroll=container.scrollTop;container.replaceChildren();
items.forEach((row,i)=>{const el=document.createElement('div');el.className='track';el.dataset.id=row.id;
const num=document.createElement('small');num.className='num';num.textContent=String(i+1).padStart(2,'0');
const title=document.createElement('span');title.textContent=row.name;title.title=row.name;
const actions=document.createElement('div');for(const side of sides){const button=document.createElement('button');button.textContent='Load '+side;button.className='load-'+side.toLowerCase();button.disabled=isRemote&&!canPlay;button.setAttribute('aria-label','Load '+row.name+' on deck '+side);button.onclick=()=>sendToDeck(side,row.id);actions.append(button);}
el.append(num,thumbImg(row.id,'thumb'),title,actions);container.append(el);});markDecks();container.scrollTop=scroll;}
/* Track picker: a dropdown opened from the jog centre */
function canPick(){return venue?(venueRole==='laptop'?!locked:venueRole==='remote'&&venueOnline):mode==='remote'?canPlay&&remoteOnline:!locked;}
function onDeck(side){return mode==='remote'?decks[side].remoteVideo:decks[side].video;}
function pickerRows(side){const items=mode==='remote'?remoteCrate:crate,start=items.findIndex(x=>x.id===onDeck(side))+1,q=$('pickerSearch').value.trim().toLowerCase();
 return items.map((_,i)=>items[(start+i)%items.length]).map(row=>({row,num:items.indexOf(row)+1,on:sides.find(s=>onDeck(s)===row.id)}))
  .filter(x=>!q||x.row.name.toLowerCase().includes(q)||x.row.id.toLowerCase().includes(q)).sort((a,b)=>!!a.on-!!b.on);}
function renderPicker(){const list=$('pickerList'),searching=!!$('pickerSearch').value.trim();list.replaceChildren();picker.rows=pickerRows(picker.side);
 if(!picker.rows[picker.active]||picker.rows[picker.active].on)picker.active=picker.rows.findIndex(x=>!x.on);
 picker.rows.forEach((x,i)=>{const li=document.createElement('li');li.id='pk'+i;li.className='pk-row';li.setAttribute('role','option');if(x.on)li.setAttribute('aria-disabled','true');
  const meta=document.createElement('div');meta.className='pk-meta';const t=document.createElement('strong');t.textContent=x.row.name;const sub=document.createElement('small');sub.textContent='#'+String(x.num).padStart(2,'0');meta.append(t,sub);
  const tag=document.createElement('span');tag.className='pk-tag';
  if(x.on){tag.textContent='ON '+x.on;tag.classList.add('on-'+x.on.toLowerCase());}else if(!searching&&i===0){tag.textContent='UP NEXT';tag.classList.add('next');}else{tag.textContent='LOAD ▸';tag.classList.add('go');}
  li.append(thumbImg(x.row.id,'pk-thumb'),meta,tag);li.onclick=()=>choosePick(i);li.onpointermove=()=>{if(!x.on&&picker.active!==i){picker.active=i;syncActive(false);}};list.append(li);});
 if(!picker.rows.length){const li=document.createElement('li');li.className='pk-empty';li.textContent='No crate tracks match.';list.append(li);}
 syncActive(true);}
function syncActive(scroll){const input=$('pickerSearch');for(const li of $('pickerList').children)if(li.id)li.setAttribute('aria-selected',String(li.id==='pk'+picker.active));
 if(picker.active<0)return input.removeAttribute('aria-activedescendant');input.setAttribute('aria-activedescendant','pk'+picker.active);if(scroll)$('pk'+picker.active).scrollIntoView({block:'nearest'});}
function movePick(step){const n=picker.rows.length;let i=picker.active<0?(step>0?-1:0):picker.active;for(let k=0;k<n;k++){i=(i+step+n)%n;if(!picker.rows[i].on){picker.active=i;return syncActive(true);}}}
function choosePick(i){const x=picker.rows[i],side=picker.side;if(!x||x.on)return;closePicker(true);sendToDeck(side,x.row.id);}
function openPicker(side){if(!canPick())return;
 if(!(mode==='remote'?remoteCrate:crate).length){$('note').textContent='Add YouTube links to the crate first.';if(!$('urls').disabled)$('urls').focus();return;}
 if(picker.side)closePicker(false);
 const el=$('picker'),jog=$('jog'+side);jog.closest('.deck').append(el);el.style.setProperty('--top',(jog.offsetTop-6)+'px');
 picker.side=side;picker.active=-1;$('pickerSearch').value='';$('pickerDeck').textContent='DECK '+side;renderPicker();
 el.hidden=false;jog.classList.add('picking');$('pickBtn'+side).setAttribute('aria-expanded','true');
 (matchMedia('(pointer:fine)').matches?$('pickerSearch'):el).focus({preventScroll:true});}
function closePicker(focusBtn){const side=picker.side;if(!side)return;picker.side=null;$('picker').hidden=true;$('jog'+side).classList.remove('picking');
 const b=$('pickBtn'+side);b.setAttribute('aria-expanded','false');if(focusBtn)b.focus();}
for(const side of sides)$('pickBtn'+side).onclick=()=>picker.side===side?closePicker(true):openPicker(side);
$('pickerClose').onclick=()=>closePicker(true);
$('pickerSearch').oninput=()=>{picker.active=-1;renderPicker();};
$('picker').addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();movePick(e.key==='ArrowDown'?1:-1);}
 else if(e.key==='Enter'&&(e.target.id==='pickerSearch'||e.target.id==='picker')){e.preventDefault();choosePick(picker.active);}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&picker.side)closePicker(true);});
document.addEventListener('pointerdown',e=>{if(picker.side&&!$('picker').contains(e.target)&&!$('pickBtn'+picker.side).contains(e.target))closePicker(false);});
function localState(){return {fade,crate,A:{video:decks.A.video,status:decks.A.status,title:$('titleA').textContent},B:{video:decks.B.video,status:decks.B.status,title:$('titleB').textContent}};}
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
if(venue&&venueRole==='guest')return;
if(mode==='remote'){if(await sendCommand({kind:'add',ids})){$('urls').value='';$('note').textContent=ids.length+' link(s) sent to laptop'+(invalid?' (some links skipped).':'.');}return;}
const n=addIds(ids);$('note').textContent=n+' added. '+(invalid?invalid+' invalid or unsupported. ':'')+'Up to 20 links per paste; crate holds 150.';if(n)$('urls').value='';};
$('clearAdded').onclick=async()=>{
 if(venue||clearBusy||$('clearAdded').disabled)return;
 if(!window.confirm('Clear added songs from the crate? The built-in film remixes and currently loaded tracks stay.'))return;
 if(mode==='host'){if(!locked)clearAdded();return;}
 if(!canPlay||!remoteOnline)return;
 clearBusy=true;updateControls();
 try{if(await sendCommand({kind:'clear-added'}))$('note').textContent='Clear sent to laptop. Built-in tracks stay.';}
 finally{clearBusy=false;updateControls();}
};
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
function renderRemote(s){if(!s)return;remoteCrate=Array.isArray(s.crate)?s.crate:[];
for(const side of sides){$('title'+side).textContent=s[side].title||deckTitle(s[side].video,remoteCrate);decks[side].remoteVideo=s[side].video;showDeckStatus(side,s[side].status,s[side].video);}markDecks();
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
 selectView('host');warmYT();needTitles(crate.map(x=>x.id));pollHost(host);
}else if(restored?.remote){
 remote=restored.remote;locked=!!restored.locked;selectView('remote');pollRemote(remote);
}else{
 selectView('host');if(new URLSearchParams(location.search).has('remote'))$('pair').hidden=false;else if(crate.length){warmYT();}
}

}

function updateVenueControls(){
 const local=venueRole==='laptop',controller=venueRole==='remote',guest=!local&&!controller,localLock=local&&locked,play=(local&&!localLock)||(controller&&venueOnline);
 canPlay=play;
 for(const id of ['pair','startSession','recovery','close','disconnect','remoteMode','adminPanel','myCues'])$(id).hidden=true;
 $('fade').disabled=!play;
 $('urls').disabled=$('addButton').disabled=localLock||(!local&&!venueOnline);
 $('libMain').hidden=guest;
 $('studio-crate').hidden=guest;
 $('guestRequest').hidden=!guest||!$('venueSetup').hidden;
 $('guestSubmit').disabled=!venueOnline||!guestTicket||guestBusy||guestSent||!!capture;
 $('guestFeedbackPanel').hidden=!guest||!$('venueSetup').hidden;
 $('edCredit').hidden=!guest||!$('venueSetup').hidden;
 $('boothExtras').hidden=guest;
 $('boothVoices').inert=!play;
 $('experienceSend').disabled=!guestTicket||experienceSent||experienceBusy;
 $('tracks').inert=!play;
 setCrateTab(crateTab);
 $('requestRows').inert=localLock||(!local&&!venueOnline);
 $('venueLock').hidden=!controller;
 $('venueLock').disabled=venueLockBusy;
 $('venueLock').textContent=locked?'Unlock laptop':'Lock laptop';
 $('count').hidden=guest;
 $('urlLabel').textContent=guest?'Suggest up to five YouTube links':'Paste YouTube links, one per line';
 $('addButton').textContent=guest?'Request songs':'Add to crate';
 $('venueRemote').hidden=!guest||!new URLSearchParams(location.search).has('remote')||!venueOnline||!$('venuePasscode').hidden;
 for(const b of document.querySelectorAll('[data-play], [data-pause]')){
   const side=b.dataset.play||b.dataset.pause;
   b.disabled=!play||!(local?decks[side].ready&&decks[side].video:decks[side].remoteVideo);
 }
 for(const side of sides){const b=$('pickBtn'+side);b.disabled=!canPick();if(b.disabled&&picker.side===side)closePicker(false);}
 $('playHelp').textContent=local?'Load tracks and blend with the crossfader.':controller?'Audio plays on the registered laptop.':'Live deck view. Audio stays at the venue.';
}
function setCrateTab(next,focus=false){
 crateTab=next;
 const privileged=venue&&venueRole!=='guest',requested=privileged&&next==='requested';
 $('crateTabs').hidden=!privileged;
 $('crateMain').hidden=requested;
 $('venueRequests').hidden=!requested;
 for(const [id,on] of [['mainTab',!requested],['requestedTab',requested]]) {
  const button=$(id);button.setAttribute('aria-selected',String(on));button.tabIndex=on?0:-1;
  if(on&&focus)button.focus();
 }
}
$('mainTab').onclick=()=>setCrateTab('main');
$('requestedTab').onclick=()=>setCrateTab('requested');
$('crateTabs').onkeydown=e=>{
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 e.preventDefault();
 setCrateTab(e.key==='Home'?'main':e.key==='End'?'requested':crateTab==='main'?'requested':'main',true);
};
async function labelRequests(rows){
 const ids=[...rows.querySelectorAll('[data-request-video]')].map(a=>a.dataset.requestVideo);
 const unknown=ids.filter(id=>!requestTitles.has(id));
 for(let i=0;i<unknown.length;i+=20){
  const batch=unknown.slice(i,i+20);
  batch.forEach(id=>requestTitles.set(id,''));
  try{
   const {titles}=await api('titles',{ids:batch});
   for(const id of batch)if(typeof titles?.[id]==='string')requestTitles.set(id,titles[id]);
  }catch{}
 }
 for(const link of rows.querySelectorAll('[data-request-video]')){
  const title=requestTitles.get(link.dataset.requestVideo);
  if(title)link.textContent=title;
 }
 if(requestTitles.size>150)requestTitles.clear();
}
function renderVenueRequests(items=[]){
 const v=JSON.stringify(items);if(v===venueRequestsVersion)return;venueRequestsVersion=v;
 $('requestCount').textContent=items.length;
 const rows=$('requestRows');rows.replaceChildren();
 if(!items.length){rows.textContent='No pending requests.';return;}
 for(const item of items){
  const row=document.createElement('div');row.className='track request-row';
  const link=document.createElement('a');link.href='https://www.youtube.com/watch?v='+item.video;link.target='_blank';link.rel='noopener noreferrer';link.dataset.requestVideo=item.video;link.textContent=requestTitles.get(item.video)||'YouTube '+item.video;
  const actions=document.createElement('div');
  for(const accept of [true,false]){
   const b=document.createElement('button');b.type='button';b.textContent=accept?'Approve & queue':'Dismiss';if(accept)b.className='btn-primary';
   b.onclick=async()=>{
    const feedback=$('requestStatus');
    const buttons=[...actions.querySelectorAll('button')];buttons.forEach(x=>x.disabled=true);
    try{await api('venue/moderate',{id:item.id,accept});feedback.textContent=accept?'Approved. Sending to the booth.':'Request dismissed.';}
    catch(e){feedback.textContent=e.message;buttons.forEach(x=>x.disabled=false);}
    feedback.hidden=false;
   };
   actions.append(b);
  }
  const detail=document.createElement('section');detail.className='request-detail';
  detail.append(link);
  if(item.name){
   const from=document.createElement('small');from.textContent='From '+item.name;detail.append(from);
   if(item.dedication){const note=document.createElement('p');note.textContent=item.dedication;detail.append(note);}
  }
  if(item.hasVoice){
   if(venueRole==='remote'){
    const preview=document.createElement('button');preview.type='button';preview.textContent='Listen privately';
    preview.title='Use earbuds or the phone speaker, not the venue PA';
    preview.onclick=()=>void previewVoice(item.id,detail,preview);
    detail.append(preview);
   }else{
    const notice=document.createElement('small');notice.textContent='Voice attached · review on the paired phone';detail.append(notice);
   }
  }
  row.append(thumbImg(item.video,'thumb'),detail,actions);rows.append(row);
 }
 void labelRequests(rows);
}
let recording='',recordingUrl='',capture=null,hold=false,voiceOutput=null;
const samplesToWav=samples=>{
 const bytes=new Uint8Array(44+samples.length*2),v=new DataView(bytes.buffer);
 const tag=(i,s)=>{for(const c of s)bytes[i++]=c.charCodeAt(0);};
 tag(0,'RIFF');v.setUint32(4,bytes.length-8,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);
 v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,samples.length*2,true);
 for(let i=0;i<samples.length;i++)v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
};
const voiceUrl=data=>URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'audio/wav'}));
function clearVoice(){
 if(recordingUrl)URL.revokeObjectURL(recordingUrl);
 recordingUrl='';recording='';$('voiceReview').pause();$('voiceReview').removeAttribute('src');$('voiceReview').hidden=true;$('voiceRemove').hidden=true;
}
function stopVoice(discard=false){
 const rec=capture;if(!rec)return;
 capture=null;clearTimeout(rec.timer);rec.node?.disconnect();rec.input?.disconnect();
 rec.stream?.getTracks().forEach(t=>t.stop());void rec.ctx.close().catch(()=>{});
 $('voiceRecord').textContent='Hold to record';
 if(!discard&&rec.samples.length>=400){
  clearVoice();recording=samplesToWav(rec.samples);recordingUrl=voiceUrl(recording);$('voiceReview').src=recordingUrl;
  $('voiceReview').hidden=false;$('voiceRemove').hidden=false;$('voiceStatus').textContent='Listen back before sending. You can also remove and re-record it.';
 }else $('voiceStatus').textContent=discard?'Recording canceled.':'Hold again to record at least a fraction of a second.';
 updateVenueControls();
}
async function beginVoice(){
 if(capture||guestSent||guestBusy)return;
 const AudioContext=window.AudioContext||window.webkitAudioContext;
 if(!navigator.mediaDevices?.getUserMedia||!AudioContext){$('voiceStatus').textContent='Microphone unavailable. You can still send a text dedication.';return;}
 let rec;
 try{
  const ctx=new AudioContext();
  rec={ctx,samples:[],total:0,phase:0,sum:0,count:0};
  capture=rec;updateVenueControls();
  void ctx.resume().catch(()=>{});
  $('voiceStatus').textContent='Allow microphone access if prompted, then hold to talk.';
  const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false});
  if(capture!==rec){stream.getTracks().forEach(t=>t.stop());return;}
  rec.stream=stream;
  rec.input=ctx.createMediaStreamSource(stream);rec.node=ctx.createScriptProcessor(1024,1,1);
  const silent=ctx.createGain();silent.gain.value=0;
  rec.input.connect(rec.node);rec.node.connect(silent);silent.connect(ctx.destination);
  rec.node.onaudioprocess=e=>{
   if(capture!==rec)return;
   const buffer=e.inputBuffer.getChannelData(0);
   for(const sample of buffer){
    rec.sum+=sample;rec.count++;rec.phase+=8000;
    if(rec.phase>=ctx.sampleRate){
     rec.phase-=ctx.sampleRate;rec.samples.push(rec.sum/rec.count);rec.sum=0;rec.count=0;
     if(rec.samples.length===40000){stopVoice();return;}
    }
   }
  };
  $('voiceRecord').textContent='Recording…';
  $('voiceStatus').textContent='Recording. Release to stop (5 seconds max).';
  rec.timer=setTimeout(()=>stopVoice(),5000);
 }catch{
  if(capture===rec)stopVoice(true);
  $('voiceStatus').textContent='Could not open the microphone. You can still send text.';
 }
}
$('voiceRecord').onpointerdown=e=>{
 if(e.button!==0)return;e.preventDefault();hold=true;
 $('voiceRecord').setPointerCapture(e.pointerId);void beginVoice();
};
$('voiceRecord').onpointerup=()=>{if(hold){hold=false;stopVoice();}};
$('voiceRecord').onpointercancel=()=>{hold=false;stopVoice(true);};
$('voiceRecord').onclick=e=>{if(e.detail===0){if(capture)stopVoice();else void beginVoice();}};
$('voiceRecord').oncontextmenu=e=>e.preventDefault();
$('voiceRemove').onclick=()=>{clearVoice();$('voiceStatus').textContent='Recording removed.';};
window.addEventListener('pagehide',()=>{if(capture)stopVoice(true);});
function voiceAudio(data){
 const a=new Audio(voiceUrl(data));a.controls=true;a.preload='none';return a;
}
async function previewVoice(id,target,button){
 button.disabled=true;
 try{
  const {data}=await api('venue/voice',{id});
  const audio=voiceAudio(data);target.append(audio);
  try{await audio.play();}catch{}
 }catch(e){$('requestStatus').textContent=e.message;$('requestStatus').hidden=false;button.disabled=false;}
}
async function playBoothVoice(data){
 const status=$('voiceBoothStatus');
 if(voiceOutput){voiceOutput.pause();URL.revokeObjectURL(voiceOutput.src);voiceOutput.remove();}
 voiceOutput=voiceAudio(data);$('boothExtras').open=true;status.after(voiceOutput);
 try{await voiceOutput.play();status.textContent='Playing approved shout-out.';}
 catch{status.textContent='Select Play on the laptop to send the shout-out to the speakers.';}
}
function renderExtras(voices=[],feedback=[]){
 const v=JSON.stringify([voices,feedback]);if(v===extrasVersion)return;extrasVersion=v;
 const list=$('boothVoices'),notes=$('boothFeedback');list.replaceChildren();notes.replaceChildren();
 const heading=document.createElement('h3');heading.textContent='Approved voice clips';list.append(heading);
 if(!voices.length)list.append('No approved clips.');
 for(const item of voices){
  const button=document.createElement('button');button.type='button';button.textContent='Play '+item.name+' on booth';
  button.onclick=async()=>{
   try{
    const out=await api('venue/voice-play',{id:item.id});
    if(out.data)await playBoothVoice(out.data);
    else $('voiceBoothStatus').textContent='Sent to the booth laptop.';
   }catch(e){$('voiceBoothStatus').textContent=e.message;}
  };
  list.append(button);
 }
 const title=document.createElement('h3');title.textContent='Private guest feedback ('+feedback.length+')';notes.append(title);
 for(const item of feedback){
  const p=document.createElement('p');p.textContent=item.rating+'/5'+(item.comment?' · '+item.comment:'');notes.append(p);
 }
}
$('experienceForm').onsubmit=async e=>{
 e.preventDefault();
 if(!guestTicket||experienceBusy||experienceSent)return;
 experienceBusy=true;updateVenueControls();
 try{
  await api('venue/feedback',{ticket:guestTicket,rating:Number($('experienceRating').value),comment:$('experienceComment').value});
  experienceSent=true;$('experienceForm').reset();$('experienceStatus').textContent='Feedback sent privately.';
 }catch(e){$('experienceStatus').textContent=e.message;}
 finally{experienceBusy=false;updateVenueControls();}
};
function showDedications(items=[]){
 const version=JSON.stringify(items);if(version===dedicationVersion)return;dedicationVersion=version;
 $('dedicationBoard').hidden=!items.length;
 const cards=$('dedicationRows');cards.replaceChildren();
 for(const item of items){
  const card=document.createElement('article');
  const title=document.createElement('a');title.href='https://www.youtube.com/watch?v='+item.video;title.target='_blank';title.rel='noopener noreferrer';title.textContent=item.title&&item.title!==item.video?item.title:'YouTube song';
  const from=document.createElement('small');from.textContent='Requested by '+item.name;
  card.append(from,title);
  if(item.dedication){const note=document.createElement('p');note.textContent=item.dedication;card.append(note);}
  cards.append(card);
 }
}
$('guestForm').onsubmit=async e=>{
 e.preventDefault();
 if(venueRole!=='guest'||!venueOnline||!guestTicket||guestBusy||guestSent)return;
 guestBusy=true;updateVenueControls();
 try{
  await api('venue/suggest',{url:$('guestUrl').value.trim(),name:$('guestName').value,dedication:$('guestNote').value,ticket:guestTicket,voice:recording});
  guestSent=true;clearVoice();$('voiceRecord').disabled=true;$('guestForm').reset();
  $('guestFeedback').textContent='Sent to the DJ. Refresh to request another song.';
 }catch(e){$('guestFeedback').textContent=e.message;}
 finally{guestBusy=false;updateVenueControls();}
};
function showVenue(out){
 const before=venueRole;venueRole=out.role??'guest';venueOnline=!!out.online;
 mode=venueRole==='laptop'?'host':'remote';locked=!!out.locked;
 if(before!==venueRole){crateVersion='';venueRequestsVersion='';}
 $('venuePanel').hidden=false;
 $('venueSetup').hidden=!(new URLSearchParams(location.search).has('setup')&&venueRole==='guest');
 $('venueStatus').textContent=venueRole==='laptop'?(locked?'Registered laptop · Locked':'Registered laptop · Live'):!venueOnline?'Deck offline':venueRole==='remote'?'Remote control · Live':'Live view';
 updateSources();
 if(venueRole!=='laptop')renderRemote(out.state?{...out.state,crate:out.state.crate??[]}:{A:{video:'',status:'Deck offline'},B:{video:'',status:'Deck offline'},crate:[],fade:-1});
 if(venueRole!=='guest')renderVenueRequests(out.requests);
 showDedications(out.dedications);
 if(venueRole!=='guest')renderExtras(out.approvedVoice,out.feedback);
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
  showVenue(out);
  if(out.role==='guest'&&!$('guestRequest').hidden){
   void api('venue/guest-ticket',{}).then(r=>{guestTicket=r.ticket;updateVenueControls();}).catch(e=>{$('guestFeedback').textContent=e.message;});
  }
  if(out.role==='laptop'&&crate.length){warmYT();needTitles(crate.map(x=>x.id));}
  venuePoll(++venueEpoch);
 }catch{$('venuePanel').hidden=false;$('venueStatus').textContent='Could not connect to Edakkah. Refresh to retry.';return;}
 finally{document.querySelector('#host').inert=false;}
})();
