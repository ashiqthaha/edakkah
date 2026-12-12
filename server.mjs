import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('./youtube/',import.meta.url));
const assets=new Map([['/','index.html'],['/index.html','index.html'],['/deck.js','deck.js'],['/deck.css','deck.css']]);
const rooms=new Map(), limits=new Map();
const token=()=>randomBytes(24).toString('hex');
const code=()=>randomBytes(5).toString('hex').toUpperCase();
const VIDEO=/^[A-Za-z0-9_-]{11}$/;
const fail=(status,message)=>Object.assign(new Error(message),{status});
function clean(){const now=Date.now();for(const [k,v] of rooms)if(now-v.last>12*3600e3)rooms.delete(k);for(const [k,v] of limits)if(now-v.at>60e3)limits.delete(k);}
function limit(req,kind,max){const key=req.socket.remoteAddress+kind;const n=limits.get(key)??{at:Date.now(),n:0};if(Date.now()-n.at>60e3){n.at=Date.now();n.n=0}limits.set(key,n);if(++n.n>max)throw fail(429,'Too many attempts. Try again in a minute.');}
async function body(req){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))throw fail(415,'JSON required');const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>8192)throw fail(413,'Too large');chunks.push(c)}let data;try{data=JSON.parse(Buffer.concat(chunks))}catch{throw fail(400,'Invalid JSON')}if(!data||typeof data!=='object'||Array.isArray(data))throw fail(400,'Invalid request');return data;}
function action(x){if(!x||typeof x!=='object')throw fail(400,'Invalid control');if(x.kind==='fade'&&Number.isFinite(x.value)&&Math.abs(x.value)<=1)return {kind:x.kind,value:x.value};if(x.kind==='add'&&Array.isArray(x.ids)&&x.ids.length>=1&&x.ids.length<=20&&x.ids.every(v=>typeof v==='string'&&VIDEO.test(v)))return {kind:'add',ids:[...new Set(x.ids)]};if(['A','B'].includes(x.deck)){if(['play','pause'].includes(x.kind))return {kind:x.kind,deck:x.deck};if(x.kind==='load'&&typeof x.video==='string'&&VIDEO.test(x.video))return {kind:x.kind,deck:x.deck,video:x.video};}throw fail(400,'Invalid control');}
function snapshot(s){if(!s||!Array.isArray(s.crate)||s.crate.length>50)throw fail(400,'Invalid player state');const deck=d=>({video:typeof d?.video==='string'&&VIDEO.test(d.video)?d.video:'',status:typeof d?.status==='string'?d.status.slice(0,120):''});return {A:deck(s.A),B:deck(s.B),fade:Number.isFinite(s.fade)?Math.max(-1,Math.min(1,s.fade)):0,crate:s.crate.filter(x=>typeof x?.id==='string'&&VIDEO.test(x.id)).map(x=>({id:x.id,name:String(x.name??'').slice(0,120)}))};}
export function makeServer(){return http.createServer(async(req,res)=>{
const url=new URL(req.url,'http://localhost'),path=url.pathname;
const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});res.end(JSON.stringify(data));};
try{
if(!path.startsWith('/api/')){
 const file=assets.get(path);if(req.method!=='GET'||!file)return send(404,{error:'Not found'});
 const content=await readFile(root+file);res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8','Cache-Control':'no-cache','Referrer-Policy':'strict-origin-when-cross-origin','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});return res.end(content);
}
if(req.method!=='POST')throw fail(405,'POST required');
if(req.headers['sec-fetch-site']==='cross-site'||req.headers['sec-fetch-site']==='same-site')throw fail(403,'Open Edakkah on the same site.');
const data=await body(req); clean();
if(path==='/api/host'){limit(req,'host',15);if(rooms.size>=100)throw fail(503,'Too many active rooms');let key;do{key=code()}while(rooms.has(key));const host=token();rooms.set(key,{host,remotes:new Set(),last:Date.now(),state:null,queue:[],seq:0});return send(200,{code:key,token:host});}
if(path==='/api/pair')limit(req,'pair',30);
const key=typeof data.code==='string'?data.code.trim().toUpperCase():'';
const room=rooms.get(key);if(!room)throw fail(404,'Room not found. Check the laptop code.');
if(path==='/api/pair'){if(!room.state||Date.now()-room.last>15000)throw fail(409,'The laptop is not connected yet.');if(room.remotes.size>=1)throw fail(409,'A phone is already paired. End pairing on the laptop to reset it.');const remote=token();room.remotes.add(remote);return send(200,{token:remote,state:room.state});}
const isHost=data.token===room.host,isRemote=room.remotes.has(data.token);
if(path==='/api/host-poll'&&isHost){room.last=Date.now();room.state=snapshot(data.state);const ack=Number.isSafeInteger(data.ack)?data.ack:0;room.queue=room.queue.filter(x=>x.seq>ack&&Date.now()-x.at<8000);return send(200,{commands:room.queue,paired:room.remotes.size>0});}
if(path==='/api/close'&&isHost){rooms.delete(key);return send(200,{ok:true});}
if(path==='/api/host-poll'||path==='/api/close'||!isRemote)throw fail(403,'Pair with the laptop again.');
if(path==='/api/state')return send(200,{state:room.state,online:Date.now()-room.last<6000});
if(path==='/api/command'){if(Date.now()-room.last>=6000)throw fail(409,'Laptop disconnected. Command not sent.');const cmd=action(data.action);if(room.queue.length>=80)throw fail(429,'Laptop is catching up. Try again.');room.queue.push({...cmd,seq:++room.seq,at:Date.now()});return send(200,{ok:true});}
throw fail(404,'Not found');
}catch(e){if(!res.headersSent)send(e.status??500,{error:e.status?e.message:'Server error'});}
});}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){const flag=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;const host=flag('--host')??process.env.HOST??'127.0.0.1',port=Number(flag('--port')??process.env.PORT??8787);makeServer().listen(port,host,()=>console.log('Edakkah listening on '+host+':'+port));}
