// Static file server for the game. Later steps add the WebSocket multiplayer server to this same process.
//   npm start            -> http://localhost:8080        (fine for PC testing, and for Quest via `adb reverse`)
//   npm run https        -> https://<your-LAN-IP>:8443   (self-signed; needed for WebXR on a Quest over Wi-Fi)
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { HAMMER_USES, HAMMER_SLOTS, nearPosition } from './public/js/gear-rules.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const useHttps = process.argv.includes('--https');
const PORT = Number(process.env.PORT) || (useHttps ? 8443 : 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function handler(req, res) {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('Bad request'); return; }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found: ' + urlPath); return; }
    const ext = path.extname(file).toLowerCase();
    const heavy = ext === '.glb' || ext === '.webp' || ext === '.ogg';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': heavy ? 'public, max-age=3600' : 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
}

let server;
if (useHttps) {
  const { default: selfsigned } = await import('selfsigned');
  const ips = lanAddresses();
  const attrs = [{ name: 'commonName', value: 'house-horror.local' }];
  const pems = await selfsigned.generate(attrs, {
    days: 365, keySize: 2048,
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...ips.map(ip => ({ type: 7, ip }))] }],
  });
  server = https.createServer({ key: pems.private, cert: pems.cert }, handler);
} else {
  server = http.createServer(handler);
}

server.listen(PORT, '0.0.0.0', () => {
  const proto = useHttps ? 'https' : 'http';
  console.log(`\n  HOUSE HORROR server running`);
  console.log(`  PC:    ${proto}://localhost:${PORT}`);
  for (const ip of lanAddresses()) console.log(`  LAN:   ${proto}://${ip}:${PORT}${useHttps ? '   (Quest: accept the certificate warning once)' : '   (WebXR will NOT start over plain http on a LAN IP; use npm run https)'}`);
  console.log('');
});

// ---------------------------------------------------------------------------------------------
// STEP 2: movement relay. One shared room for now (Step 10 adds public/private lobbies + codes).
// Binary protocol (little endian), pose packets are tiny so 20 Hz x 8 players is only a few KB/s:
//   client -> server : [u8 1][f64 senderTime][13 x f32 pose]                       = 61 bytes
//   server -> others : [u8 2][u8 playerId][f64 senderTime][13 x f32 pose]          = 62 bytes
//   pose = head xyz, head quaternion xyzw, left hand xyz, right hand xyz (world space)
// Control messages are JSON text: welcome / join / leave.
// ---------------------------------------------------------------------------------------------
const MAX_PLAYERS = 16, POSE_LEN = 61;
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 });
const players = new Map();   // id -> { ws, name, last }
const brokenDoors = new Map();
const barricades=new Map();
const meta=JSON.parse(fs.readFileSync(path.join(ROOT,'assets/house/house-meta.json'),'utf8'));
const gearTargets=new Map([...meta.doors.map(d=>['door:'+d.id,d.center]),...meta.windows.map(w=>['window:'+w.id,w.center])]);
const gearState=()=>({t:'gearState',gear:[...players].map(([id,p])=>({id,...p.gear})),barricades:[...barricades.values()]});
const PREP_MS=40000;
let roundDeadline=null;
const remaining=()=>roundDeadline===null ? null : Math.max(0,roundDeadline-Date.now());
server.on('upgrade', (req, socket, head) => {
  let p = ''; try { p = new URL(req.url, 'http://x').pathname; } catch { /* ignore */ }
  if (p !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});
const cleanName = (n, id) => { const s = String(n || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16); return s || `Ape${id}`; };
function broadcastJSON(obj, exceptId) { const m = JSON.stringify(obj); for (const [id, p] of players) if (id !== exceptId && p.ws.readyState === 1) p.ws.send(m); }
wss.on('connection', (ws, req) => {
  let id = 0; for (let i = 1; i < 256; i++) if (!players.has(i)) { id = i; break; }
  if (!id || players.size >= MAX_PLAYERS) { ws.close(1013, 'room full'); return; }
  let name = ''; try { name = new URL(req.url, 'http://x').searchParams.get('name'); } catch { /* ignore */ }
  const used=new Set([...players.values()].map(p=>p.gear.slot));
  const slot=HAMMER_SLOTS.findIndex((_,i)=>!used.has(i));
  const me = { ws, name: cleanName(name, id), last: 0, alive: true, gear:{slot,held:false,uses:HAMMER_USES} }; players.set(id, me);
  ws.send(JSON.stringify({ t: 'welcome', id, name: me.name, roundRemaining:remaining(), players: [...players].filter(([k]) => k !== id).map(([k, p]) => ({ id: k, name: p.name })) }));
  for (const entry of brokenDoors.values()) ws.send(JSON.stringify(entry));
  broadcastJSON(gearState());
  broadcastJSON({ t: 'join', id, name: me.name }, id);
  ws.on('pong', () => { me.alive = true; });
  ws.on('message', (data, isBinary) => {
    const host = id === Math.min(...players.keys());
    if (!isBinary) {
      if (data.length > 200) return;
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (!m || typeof m!=='object') return;
      if (m.t==='gearPickup') {
        if (!me.gear.held && nearPosition(me.pose,HAMMER_SLOTS[me.gear.slot])) {
          me.gear.held=true; broadcastJSON(gearState());
        }
        return;
      }
      if (m.t==='gearUse') {
        const key=m.kind+':'+m.id, pos=gearTargets.get(key);
        if (me.gear.held && me.gear.uses>0 && pos && !barricades.has(key) && nearPosition(me.pose,pos)) {
          me.gear.uses--; barricades.set(key,{kind:m.kind,id:m.id}); broadcastJSON(gearState());
        }
        return;
      }
      if (m.t==='roundStart') {
        if (roundDeadline===null) { roundDeadline=Date.now()+PREP_MS; broadcastJSON({t:'round',remaining:remaining()}); }
        else ws.send(JSON.stringify({t:'round',remaining:remaining()}));
        return;
      }
      if (m.t==='monsterBreak') {
        const kind=m.kind || 'door';
        if (!host || !['door','window'].includes(kind) || typeof m.id!=='string' || !/^[a-z0-9_-]{1,48}$/i.test(m.id) || ![1,-1].includes(m.side)) return;
        const entry={t:m.t,id:m.id,side:m.side,kind};
        brokenDoors.set(kind+':'+m.id,entry); broadcastJSON(entry,id);
        if (barricades.delete(kind+':'+m.id)) broadcastJSON(gearState());
        return;
      }
      if (!['monsterInteract','worldInteract'].includes(m.t) || (m.t==='monsterInteract' && !host) || !['door','window'].includes(m.kind) ||
          typeof m.id !== 'string' || !/^[a-z0-9_-]{1,48}$/i.test(m.id) || typeof m.open !== 'boolean') return;
      broadcastJSON({ t:m.t, kind:m.kind, id:m.id, open:m.open }, id);
      return;
    }
    if (data.length === 19 && data[0] === 3) {
      if (!host || Date.now() - (me.lastMonster || 0) < 65) return;
      for (let i=0; i<4; i++) if (!Number.isFinite(data.readFloatLE(1+i*4))) return;
      if (data[17] > 6 || data[18] > 1) return;
      me.lastMonster=Date.now();
      const out=Buffer.from(data); out[0]=4;
      for (const [k,p] of players) if (k!==id && p.ws.readyState===1) p.ws.send(out,{binary:true});
      return;
    }
    if (!isBinary || data.length !== POSE_LEN || data[0] !== 1) return;
    const now = Date.now(); if (now - me.last < 15) return; me.last = now;          // max ~66 packets/s per player
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < 13; i++) if (!Number.isFinite(dv.getFloat32(9 + i * 4, true))) return;
    if (!Number.isFinite(dv.getFloat64(1, true))) return;
    me.pose=[0,1,2].map(i=>dv.getFloat32(9+i*4,true));
    const out = Buffer.allocUnsafe(POSE_LEN + 1); out[0] = 2; out[1] = id; data.copy(out, 2, 1, POSE_LEN);
    for (const [k, p] of players) if (k !== id && p.ws.readyState === 1) p.ws.send(out, { binary: true });
  });
  ws.on('close', () => {
    players.delete(id); broadcastJSON({ t: 'leave', id });
    if (!players.size) { roundDeadline=null; brokenDoors.clear(); barricades.clear(); }
    else broadcastJSON(gearState());
  });
  ws.on('error', () => {});
});
setInterval(() => { for (const [id, p] of players) { if (!p.alive) { p.ws.terminate(); continue; } p.alive = false; try { p.ws.ping(); } catch { /* ignore */ } } }, 15000).unref();
export { server, wss, players };
