'use strict';
const $=id=>document.getElementById(id), tracks=[], deck={}, status=$('status');
let ctx, master, comp;
const AudioEngine=window.AudioContext||window.webkitAudioContext;
function buildAudio(){
 if(ctx)return;
 ctx=new AudioEngine();master=ctx.createGain();comp=ctx.createDynamicsCompressor();
 comp.threshold.value=-8;comp.ratio.value=12;master.connect(comp).connect(ctx.destination);
 for(const d of Object.values(deck)){d.gain=ctx.createGain();d.gain.connect(master);}
 updateMixer();
}
async function unlock(){
 buildAudio(); await ctx.resume();
 if(ctx.state!=='running')throw Error('Audio did not start. Try pressing Enable audio again.');
 $('start').textContent='Audio enabled';$('start').disabled=true;
}
function updateMixer(){
 const t=(Number($('cross').value)+1)*Math.PI/4, mix=document.querySelector('.mix');
 mix.style.setProperty('--ga',(Number($('volA').value)*Math.cos(t)).toFixed(3));mix.style.setProperty('--gb',(Number($('volB').value)*Math.sin(t)).toFixed(3));
 if(!ctx)return;
 const smooth=(node,value)=>node.gain.setTargetAtTime(value,ctx.currentTime,.012);
 smooth(deck.A.gain,Number($('volA').value)*Math.cos(t));
 smooth(deck.B.gain,Number($('volB').value)*Math.sin(t));
 smooth(master,Number($('master').value));
}
function renderDeck(k){
 $(k).innerHTML='<div class="screen"><div class="screen-top"><span class="eyebrow">DECK '+k+'</span><span class="led" aria-hidden="true"></span></div><h2 class="name">No track loaded</h2><canvas width="360" height="54" aria-hidden="true"></canvas><div class="readout"><span class="time">0:00 / 0:00</span><span class="bpm">—</span></div></div><input class="seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Seek deck '+k+'"><div class="jog-row"><div class="jog" aria-hidden="true"><div class="jog-disc"><i></i></div><div class="jog-badge"><small>DECK</small><strong>'+k+'</strong></div></div><label class="tempo">Tempo<input class="pitch vfader" type="range" min="-12" max="12" step=".5" value="0"><span class="pitchValue">0%</span></label></div><div class="transport"><button class="cue"><span class="ico" aria-hidden="true">⇤</span><span class="lbl">Cue</span></button><button class="loop" aria-pressed="false"><span class="ico" aria-hidden="true">⟲</span><span class="lbl">Loop</span></button><button class="play"><span class="ico" aria-hidden="true">▶</span><span class="lbl">Play</span></button></div>';

 const find=s=>$(k).querySelector(s), d=deck[k]={k,find,track:null,source:null,gain:null,offset:0,start:0,rate:1,loop:false};
 find('.play').onclick=async()=>{if(!d.track)return;try{if(d.source)pause(d);else {await unlock();if(!d.source)play(d);}}catch(e){status.textContent=e.message;}};
 find('.cue').onclick=()=>seek(d,0,false);
 find('.loop').onclick=()=>{const t=position(d), was=!!d.source; if(was)stop(d);d.offset=t;d.loop=!d.loop;find('.loop').setAttribute('aria-pressed',String(d.loop));if(was)play(d);};
 find('.pitch').oninput=e=>{const p=Number(e.target.value), t=position(d);d.rate=1+p/100;d.offset=t;if(d.source){d.start=ctx.currentTime;d.source.playbackRate.value=d.rate;}find('.pitchValue').textContent=(p>0?'+':'')+p+'%';readout(d);};
 const q=find('.seek');q.onpointerdown=()=>d.scrubbing=true; q.onpointerup=q.onpointercancel=q.onblur=()=>d.scrubbing=false;
 q.oninput=()=>{if(d.track)seek(d,q.value/1000*d.track.buffer.duration,!!d.source);};state(d);
}
function position(d){if(!d.track)return 0;const len=d.track.buffer.duration, n=d.offset+(d.source?(ctx.currentTime-d.start)*d.rate:0);return d.loop?n%len:Math.min(n,len);}
function stop(d){const s=d.source;if(!s)return;d.source=null;s.onended=null;s.stop();s.disconnect();}
function pause(d){d.offset=position(d);stop(d);state(d);}
function seek(d,t,resume){if(!d.track)return;stop(d);d.offset=Math.max(0,Math.min(t,d.track.buffer.duration));if(resume)play(d);else state(d);}
function play(d){if(!d.track||!ctx||d.source)return;const b=d.track.buffer;if(d.offset>=b.duration-.01)d.offset=0;const s=ctx.createBufferSource();s.buffer=b;s.loop=d.loop;s.playbackRate.value=d.rate;s.connect(d.gain);d.start=ctx.currentTime;d.source=s;s.onended=()=>{if(d.source!==s)return;d.source=null;s.disconnect();d.offset=b.duration;state(d);};s.start(0,d.offset);state(d);}
function state(d){d.find('.play').disabled=!d.track;d.find('.cue').disabled=!d.track;d.find('.seek').disabled=!d.track;d.find('.loop').disabled=!d.track;d.find('.play .lbl').textContent=d.source?'Pause':'Play';d.find('.play .ico').textContent=d.source?'❚❚':'▶';d.find('.jog').classList.toggle('playing',!!d.source);d.find('.jog').classList.toggle('loaded',!!d.track);readout(d);}
function fmt(n){n=Math.floor(n);return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');}
function readout(d){const t=position(d), tr=d.track, len=tr?.buffer.duration||0;d.find('.time').textContent=fmt(t)+' / '+fmt(len);d.find('.bpm').textContent=tr?.bpm?Math.round(tr.bpm*d.rate)+' BPM':'—';if(!d.scrubbing)d.find('.seek').value=len?t/len*1000:0;d.find('.seek').style.setProperty('--p',(len?t/len*100:0)+'%');}
function waveform(d){const c=d.find('canvas'), x=c.getContext('2d'), p=d.track?.peaks;x.clearRect(0,0,c.width,c.height);if(!p)return;x.fillStyle=d.k==='A'?'#22c7ff':'#ff3d9a';for(let i=0;i<p.length;i++){let h=Math.max(2,p[i]*(c.height-2));x.fillRect(i*3,(c.height-h)/2,2,h);}}
function measure(buffer){const data=buffer.getChannelData(0), step=Math.max(1,Math.floor(data.length/120));return Array.from({length:120},(_,i)=>{let max=0;for(let j=i*step;j<Math.min((i+1)*step,data.length);j+=Math.max(1,Math.floor(step/40)))max=Math.max(max,Math.abs(data[j]));return max;});}
function load(d,tr){stop(d);d.track=tr;d.offset=0;d.loop=tr.demo;d.find('.loop').setAttribute('aria-pressed',String(d.loop));d.find('.name').textContent=tr.name;state(d);waveform(d);status.textContent=tr.name+' loaded on Deck '+d.k+'.';}
function add(name,buffer,bpm,demo=false,id=null){const tr={name,buffer,bpm,demo,id,peaks:measure(buffer)};tracks.push(tr);const row=document.createElement('div');row.className='row';const title=document.createElement('span');title.textContent=name;const meta=document.createElement('small');meta.textContent=(demo?'Demo · ':'Local · ')+fmt(buffer.duration)+(bpm?' · '+bpm+' BPM':'');title.append(meta);row.append(title);const actions=document.createElement('div');actions.className='controls';for(const k of ['A','B']){const b=document.createElement('button');b.textContent='Load '+k;b.className='load-'+k.toLowerCase();b.setAttribute('aria-label','Load '+name+' to Deck '+k);b.onclick=()=>load(deck[k],tr);actions.append(b);}if(!demo){const remove=document.createElement('button');remove.textContent='×';remove.className='btn-danger';remove.setAttribute('aria-label','Remove '+name+' from crate');remove.onclick=async()=>{if(Object.values(deck).some(d=>d.track===tr)){status.textContent='Load another track on the deck before removing '+name+'.';return;}try{if(tr.id!==null)await dbOperation('readwrite',s=>s.delete(tr.id));tracks.splice(tracks.indexOf(tr),1);row.remove();$('ready').textContent=tracks.length+' ready';status.textContent=name+' removed.';}catch{status.textContent='Could not remove the saved track.';}};actions.append(remove);}row.append(actions);$('tracks').append(row);$('ready').textContent=tracks.length+' ready';return tr;}
function demo(bpm,style){
 const sr=22050, beat=60/bpm, bars=4, n=Math.round(sr*beat*4*bars), buffer=ctx.createBuffer(1,n,sr), d=buffer.getChannelData(0), roots=[55,65.406,73.416,49,61.735], notes=[0,3,5,7];let seed=style+729;
 const rnd=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)*2-1;
 for(let i=0;i<n;i++){const t=i/sr,b=t/beat,j=Math.floor(b),u=(b-j)*beat,hat=(b*2-Math.floor(b*2))*beat/2;
 const kick=Math.sin(2*Math.PI*(46*u+2.8*(1-Math.exp(-38*u))))*Math.exp(-15*u);
 const snare=j%2?rnd()*Math.exp(-26*u):0;
 const bass=Math.sin(2*Math.PI*roots[style]*Math.pow(2,notes[Math.floor(j/4)%4]/12)*u)*Math.exp(-6*u)*(1-Math.exp(-100*u));
 const tone=Math.sin(2*Math.PI*roots[style]*Math.pow(2,notes[(j+style)%4]/12)*4*hat)*Math.exp(-20*hat)*(1-Math.exp(-300*hat));
 d[i]=(.38*kick*(style===3&&j%4===3?.4:1)+.12*snare+.08*rnd()*Math.exp(-65*hat)+.19*bass+.08*tone)*Math.min(1,i/50,(n-1-i)/50);
 }return buffer;
}
for(const k of ['A','B'])renderDeck(k);
for(const id of ['volA','volB','master','cross'])$(id).oninput=updateMixer;
updateMixer();
$('start').onclick=()=>unlock().catch(e=>status.textContent=e.message);
$('files').onchange=async e=>{const files=[...e.target.files];e.target.value='';if(!files.length)return;if(files.length>10){status.textContent='Select up to 10 files at once.';return;}e.target.disabled=true;const errors=[];let count=0,saved=0;try{for(const f of files){status.textContent='Preparing '+f.name+'…';try{if(f.size>maxBytes)throw Error('over 60 MB');const tr=await prepareBytes(f.name,await f.arrayBuffer());count++;if(tr.id!==null)saved++;}catch(err){errors.push(f.name+' ('+err.message+')');}}}finally{e.target.disabled=false;}status.textContent=count+' ready, '+saved+' saved.'+(errors.length?' Could not prepare: '+errors.join(', '):'');};
try{buildAudio();for(const [i,[n,bpm]] of [['Backwater Pulse',108],['Kochi After Dark',116],['Monsoon Circuit',122],['Chenda Spark',126],['Night Ferry',98]].entries())add(n,demo(bpm,i),bpm,true);load(deck.A,tracks[0]);load(deck.B,tracks[1]);status.textContent='Five demo loops ready. Press Play on either deck to start.';}catch(e){status.textContent='Audio is not supported in this browser.';}
setInterval(()=>{for(const d of Object.values(deck))if(d.source)readout(d);},120);

const maxBytes=60*1024*1024;
async function prepareUrl(raw){
 const u=new URL(raw,location.href);
 const h=u.hostname.toLowerCase();
 if(h==='youtu.be'||h==='youtube.com'||h.endsWith('.youtube.com')||h==='youtube-nocookie.com'||h.endsWith('.youtube-nocookie.com'))throw Error('YouTube watch links cannot supply deck audio. Use a direct media link or import an authorized export.');
 const local=u.origin===location.origin&&['127.0.0.1','localhost'].includes(h)&&u.protocol==='http:';
 if((u.protocol!=='https:'&&!local)||u.username||u.password)throw Error('Use a direct HTTPS media link.');
 let response;
 try{response=await fetch(u.href,{credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)});}
 catch{throw Error('Could not fetch the file. Check that the link is direct and the host allows browser access (CORS).');}
 if(!response.ok)throw Error('Media host returned HTTP '+response.status+'.');
 if(/^(text\/|application\/(json|xml))/i.test(response.headers.get('content-type')||''))throw Error('This points to a page, not a media file.');
 if(Number(response.headers.get('content-length'))>maxBytes){await response.body?.cancel();throw Error('File exceeds 60 MB.');}
 if(!response.body)throw Error('No file received.');
 const chunks=[], reader=response.body.getReader();
 let bytes=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel();throw Error('File exceeds 60 MB.');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const payload=new Uint8Array(bytes);let offset=0;for(const item of chunks){payload.set(item,offset);offset+=item.byteLength;}
 let name=u.pathname.split('/').filter(Boolean).pop()||'Linked audio';
 try{name=decodeURIComponent(name);}catch{}
 return prepareBytes(name,payload.buffer);
}
$('links').onsubmit=async event=>{
 event.preventDefault();
 const form=$('urls'), btn=$('prepare'), output=$('linkResult');
 const urls=[...new Set(form.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
 if(!urls.length)return;
 if(urls.length>10){output.textContent='Prepare up to 10 links at a time.';return;}
 btn.disabled=true; form.disabled=true; const results=[];
 try{for(const [i,url] of urls.entries()){output.textContent=[...results,'Preparing '+(i+1)+' of '+urls.length+'…'].join('\n');try{const tr=await prepareUrl(url);results.push('Ready: '+tr.name+(tr.id===null?' (this session only)':' (saved)'));}catch(e){results.push((i+1)+'. '+(e instanceof TypeError?'Use a valid direct audio link.':e.message));}}}
 finally{output.textContent=results.join('\n');btn.disabled=false;form.disabled=false;}
};


let crateDb, reservedPcm=0;
function dbOperation(mode, action){
 crateDb??=new Promise((resolve,reject)=>{const req=indexedDB.open('edakkah-crate',1);req.onupgradeneeded=()=>req.result.createObjectStore('tracks',{keyPath:'id',autoIncrement:true});req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Storage is blocked'));});
 return crateDb.then(db=>new Promise((resolve,reject)=>{const tx=db.transaction('tracks',mode), req=action(tx.objectStore('tracks'));tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);}));
}
function pcmSize(b){return b.length*b.numberOfChannels*4;}
function checkAudio(b){if(b.duration>900)throw Error('Track exceeds 15 minutes.');if(tracks.reduce((n,t)=>n+pcmSize(t.buffer),0)+reservedPcm+pcmSize(b)>220*1024*1024)throw Error('Crate memory limit reached. Remove a track first.');}
async function prepareBytes(name,bytes){
 buildAudio();
 let b;try{b=await ctx.decodeAudioData(bytes.slice(0));}catch{throw Error('Cannot decode this media file. Try WAV or MP3.');}
 checkAudio(b);
 reservedPcm+=pcmSize(b);
 let id=null;
 try{id=await dbOperation('readwrite',s=>s.add({name,bytes}));}
 catch{status.textContent='Browser storage unavailable; the new track is ready for this session only.';}
 finally{reservedPcm-=pcmSize(b);}
 return add(name,b,null,false,id);
}
async function restoreCrate(){
 const label=$('crateStorage');$('files').disabled=true;$('prepare').disabled=true;
 try{
 let restored=0, failed=0;
 const keys=await dbOperation('readonly',s=>s.getAllKeys());if(!keys.length)return;
 label.textContent='Preparing saved tracks…';
 for(const key of keys){try{const item=await dbOperation('readonly',s=>s.get(key));if(!item)continue;const b=await ctx.decodeAudioData(item.bytes);checkAudio(b);add(item.name,b,null,false,key);restored++;}catch{failed++;}}
 label.textContent=restored+' saved track'+(restored===1?'':'s')+' restored.'+(failed?' '+failed+' not ready; still saved.':'');
 }catch{label.textContent='Browser storage unavailable. Imports are session-only.';}
 finally{$('files').disabled=false;$('prepare').disabled=false;}
}
restoreCrate();
