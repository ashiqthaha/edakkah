import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { execFile } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { makeServer } from './server.mjs';

const names = Object.entries(networkInterfaces()).flatMap(([name, rows]) =>
  rows.filter(row => row.family === 'IPv4' && !row.internal && !row.address.startsWith('169.254.')).map(row => ({name, ip: row.address}))
);
if (!names.length) throw Error('Join event Wi-Fi before starting Edakah.');
let choice = names.length === 1 ? names[0] : names.find(row => /wi-fi|wireless|wlan/i.test(row.name));
if (!choice) {
  names.forEach((row, index) => console.log(`${index+1}. ${row.name}: ${row.ip}`));
  const reader = createInterface({input:process.stdin,output:process.stdout});
  try { choice = names[Number(await reader.question('Select your event Wi-Fi adapter: '))-1]; }
  finally { reader.close(); }
}
if (!choice) throw Error('No Wi-Fi adapter selected.');
// Never try to import production venue credentials into LAN mode.
for (const key of ['EDAKKAH_LAPTOP_KEY','EDAKKAH_REMOTE_CODE','EDAKKAH_VENUE_STATE']) delete process.env[key];

const port = 8879;
const dispatch = makeServer().listeners('request')[0];
const local = createServer(dispatch);
const remote = createServer((req, res) => {
  if (req.headers.host !== `${choice.ip}:${port}`) { res.writeHead(403).end(); return; }
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/api/host') { res.writeHead(403,{'Content-Type':'application/json'}).end('{"error":"Start pairing on the booth laptop."}'); return; }
  if (req.url === '/') { res.writeHead(302,{Location:'/?remote'}).end(); return; }
  dispatch(req,res);
});
function start(server,ip) {
  return new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,ip,resolve);
  });
}
try {
  await start(local,'127.0.0.1');
  await start(remote,choice.ip);
} catch (error) {
  local.close(); remote.close();
  throw error;
}
const booth = `http://127.0.0.1:${port}/`;
console.log(`Laptop deck: ${booth}`);
console.log(`iPhone Safari: http://${choice.ip}:${port}/?remote`);
console.log('Laptop: set a four-digit recovery PIN and click Pair a phone. Enter the full pairing code on the iPhone.');
console.log('Use only a trusted, venue-approved LAN. Do not reuse a password as the PIN.');
if (process.platform === 'win32') execFile('explorer.exe',[booth],()=>{});
