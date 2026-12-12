import http from 'node:http';
import {Readable} from 'node:stream';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import worker, {Room} from './worker.mjs';

const root = fileURLToPath(new URL('./youtube/',import.meta.url));
const assets = new Map([['/','index.html'],['/index.html','index.html'],['/deck.js','deck.js'],['/appearance.js','appearance.js'],['/rotation.js','rotation.js'],['/party-catalog.js','party-catalog.js'],['/deck.css','deck.css']]);

export function makeServer(){
  const rooms=new Map(), limits=new Map();
  const venueState=process.env.EDAKKAH_VENUE_STATE;
  const env={
    EDAKKAH_LAPTOP_KEY:process.env.EDAKKAH_LAPTOP_KEY,EDAKKAH_REMOTE_CODE:process.env.EDAKKAH_REMOTE_CODE,
    ASSETS:{async fetch(req){
      const file=assets.get(new URL(req.url).pathname);
      if(!file||req.method!=='GET')return new Response('Not found',{status:404});
      return new Response(await readFile(root+file),{headers:{
        'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8',
        'Cache-Control':'no-cache','Referrer-Policy':'strict-origin-when-cross-origin','X-Content-Type-Options':'nosniff',
        'X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com; media-src 'self' blob:; img-src 'self' https://i.ytimg.com; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      }});
    }},
    PAIR_LIMIT:{async limit({key}){
      const now=Date.now();
      for(const [k,v] of limits)if(now-v.at>=60000)limits.delete(k);
      const bucket=limits.get(key)??{at:now,n:0};limits.set(key,bucket);return {success:++bucket.n<=12};
    }},
    ROOMS:{idFromName:x=>x,get(code){return {fetch:async(url,init)=>{
      const now=Date.now();for(const [id,c] of rooms)if(c.expiry<=now)rooms.delete(id);
      let entry=rooms.get(code);const create=/^\/(create$|venue\/)/.test(new URL(url).pathname);
      if(!entry){
        if(!create)return Response.json({error:'Room not found. Check the laptop code.'},{status:404});
        if(rooms.size>=100)return Response.json({error:'Too many rooms.'},{status:503});
        const storage=new Map();entry={expiry:code==='edakkah-venue-v1'?Infinity:now+12*3600000};
        entry.room=new Room({blockConcurrencyWhile:fn=>fn(),storage:{
          get:async k=>{
            if(k!=='venue'||!venueState)return storage.get(k);
            try{return JSON.parse(await readFile(venueState,'utf8'));}catch(e){if(e.code==='ENOENT')return;throw e;}
          },put:async(k,v)=>{
            if(k!=='venue'||!venueState){storage.set(k,structuredClone(v));return;}
            const tmp=venueState+'.'+process.pid+'.tmp';
            await writeFile(tmp,JSON.stringify(v),{mode:0o600});await rename(tmp,venueState);
          },
          deleteAll:()=>{storage.clear();rooms.delete(code)},setAlarm:t=>{entry.expiry=t}
        }});
        rooms.set(code,entry);
      }
      return entry.room.fetch(new Request(url,init));
    }}}}
  };
  return http.createServer(async(req,res)=>{
    try{
      const h=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)h.set(k,Array.isArray(v)?v.join(', '):v);
      h.set('CF-Connecting-IP',req.socket.remoteAddress??'local');
      const origin=h.get('origin');let proto='http:';
      if(origin)try{const o=new URL(origin);if(o.host===h.get('host')&&['http:','https:'].includes(o.protocol))proto=o.protocol}catch{}
      const body=['GET','HEAD'].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:'half'};
      const requestUrl=new URL(req.url,'http://localhost');
      const out=await worker.fetch(new Request(proto+'//'+(h.get('host')??'localhost')+requestUrl.pathname+requestUrl.search,{method:req.method,headers:h,...body}),env);
      res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
    }catch(e){if(!res.headersSent)res.writeHead(e.status??500,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:e.status?e.message:'Server error'}));}
  });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const flag=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
  const host=flag('--host')??process.env.HOST??'127.0.0.1',port=Number(flag('--port')??process.env.PORT??8787);
  makeServer().listen(port,host,()=>console.log('Edakkah listening on '+host+':'+port));
}
