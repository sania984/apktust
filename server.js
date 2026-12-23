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
import { randomBytes } from 'node:crypto';
import { HAMMER_USES, HAMMER_SLOTS, nearPosition } from './public/js/gear-rules.js';
import { ServerMonster } from './server-monster.js';
import { PowerRound } from './public/js/power-rules.js';
import { validCosmetic } from './public/js/cosmetics-rules.js';
import { GiftRound,GIFT_COINS,SURVIVAL_COINS,STARTER_ITEMS,isOutside } from './public/js/winter-rules.js';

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
  if (file!==ROOT && !file.startsWith(ROOT+path.sep)) { res.writeHead(403).end('Forbidden'); return; }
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
const meta=JSON.parse(fs.readFileSync(path.join(ROOT,'assets/house/house-meta.json'),'utf8'));
const nav=JSON.parse(fs.readFileSync(path.join(path.dirname(ROOT),'house-nav.json'),'utf8'));
nav.visibleSets=nav.nodes.map(n=>new Set(n.visible));
const gearTargets=new Map([...meta.doors.map(d=>['door:'+d.id,d.center]),...meta.windows.map(w=>['window:'+w.id,w.center])]);
const rooms=new Map();
function createRoom(code) {
const players=new Map(), brokenDoors=new Map(), barricades=new Map(), worldStates=new Map();
const gifts=new GiftRound();
let rewarded=false;
const gearState=()=>({t:'gearState',gear:[...players].map(([id,p])=>({id,...p.gear})),barricades:[...barricades.values()]});
const lobbyState=()=>({t:'lobbyState',host:Math.min(...players.keys()),players:[...players].map(([id,p])=>({id,name:p.name,ready:!!p.ready,cosmetic:p.cosmetic}))});
const PREP_MS=40000;
const SURVIVAL_MS=900000;
let roundDeadline=null;
const remaining=()=>roundDeadline===null ? null : Math.max(0,roundDeadline-Date.now());
const sessionRemaining=()=>roundDeadline===null ? null : Math.max(0,roundDeadline+SURVIVAL_MS-Date.now());
let photoUntil=0;
let monster=null;
let power=new PowerRound(event=>broadcastJSON(event));
const cleanName = (n, id) => { const s = String(n || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16); return s || `Ape${id}`; };
function broadcastJSON(obj, exceptId) { const m = JSON.stringify(obj); for (const [id, p] of players) if (id !== exceptId && p.ws.readyState === 1) p.ws.send(m); }
function startMonster() {
  monster=new ServerMonster(nav,meta,event=>{
    if (event.t==='monsterBreak') {
      brokenDoors.set(event.kind+':'+event.id,event);
      if (barricades.delete(event.kind+':'+event.id)) broadcastJSON(gearState());
    }
    if (event.kind==='door') monster.doorOpen.set(event.id,true);
    broadcastJSON(event);
  },(id,variant)=>players.get(id)?.ws.send(JSON.stringify({t:'caught',variant})));
  for (const [key,open] of worldStates) if (key.startsWith('door:')) monster.doorOpen.set(key.slice(5),open);
}
function tick(now) {
  if (roundDeadline!==null && now>=roundDeadline+SURVIVAL_MS && !rewarded) {
    rewarded=true;
    for (const [id,p] of players) if (!monster?.caught.has(id) && p.joined<=roundDeadline+30000)
      p.ws.send(JSON.stringify({t:'winterReward',coins:SURVIVAL_COINS}));
  }
  if (roundDeadline!==null && now>=roundDeadline && now<roundDeadline+SURVIVAL_MS) power.tick(now);
  if (!monster || !players.size || roundDeadline===null || now<roundDeadline || now>=roundDeadline+SURVIVAL_MS) return;
  monster.tick(.1,now,players);
  const packet=monster.packet();
  for (const p of players.values()) if (p.ws.readyState===1) p.ws.send(packet,{binary:true});
}
function join(ws, req) {
  let id = 0; for (let i = 1; i < 256; i++) if (!players.has(i)) { id = i; break; }
  if (!id || players.size >= MAX_PLAYERS) { ws.close(1013, 'room full'); return; }
  let name = ''; try { name = new URL(req.url, 'http://x').searchParams.get('name'); } catch { /* ignore */ }
  const used=new Set([...players.values()].map(p=>p.gear.slot));
  const slot=HAMMER_SLOTS.findIndex((_,i)=>!used.has(i));
  const me = { ws, name: cleanName(name, id), last: 0, alive: true, joined:Date.now(), owned:new Set(STARTER_ITEMS), cosmetic:'', gear:{slot,held:false,uses:HAMMER_USES} }; players.set(id, me);
  ws.send(JSON.stringify({ t: 'welcome', code, id, name: me.name, roundRemaining:remaining(), sessionRemaining:sessionRemaining(), players: [...players].filter(([k]) => k !== id).map(([k, p]) => ({ id: k, name: p.name })) }));
  ws.send(JSON.stringify(power.snapshot()));
  ws.send(JSON.stringify(gifts.snapshot()));
  for (const [other,p] of players) if (other!==id && p.cosmetic) ws.send(JSON.stringify({t:'cosmetic',id:other,item:p.cosmetic}));
  for (const entry of brokenDoors.values()) ws.send(JSON.stringify(entry));
  for (const [key,open] of worldStates) {
    const [kind,id]=key.split(':'); ws.send(JSON.stringify({t:'worldInteract',kind,id,open}));
  }
  if (monster && monster.retreatUntil>Date.now()) ws.send(JSON.stringify({t:'retreat',duration:monster.retreatUntil-Date.now()}));
  broadcastJSON(gearState());
  broadcastJSON({ t: 'join', id, name: me.name }, id);
  broadcastJSON(lobbyState());
  ws.on('pong', () => { me.alive = true; });
  ws.on('message', (data, isBinary) => {
    const host = id === Math.min(...players.keys());
    if (!isBinary) {
      if (data.length > 512) return;
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (!m || typeof m!=='object') return;
      if (m.t==='setName') {
        me.name=cleanName(m.name,id);
        broadcastJSON({t:'rename',id,name:me.name},id);broadcastJSON(lobbyState());return;
      }
      if (m.t==='winterProfile') {
        if (Array.isArray(m.owned)) for (const item of m.owned.slice(0,32)) if (typeof item==='string' && validCosmetic(item)) me.owned.add(item);
        return;
      }
      if (m.t==='equipCosmetic') {
        if (typeof m.item==='string' && validCosmetic(m.item) && (!m.item || me.owned.has(m.item))) {
          me.cosmetic=m.item; broadcastJSON({t:'cosmetic',id,item:m.item},id); broadcastJSON(lobbyState());
        }
        return;
      }
      if (m.t==='winterCollect') {
        if (roundDeadline!==null && remaining()===0 && sessionRemaining()>0 && !monster?.caught.has(id) && gifts.collect(m.id,me.pose)) {
          broadcastJSON(gifts.snapshot());
          ws.send(JSON.stringify({t:'winterReward',coins:GIFT_COINS}));
          if (me.pose) monster?.noise(me.pose,.55,Date.now());
        }
        return;
      }
      if (m.t==='coldNoise') {
        if (roundDeadline!==null && remaining()===0 && me.pose && isOutside(me.pose) && Date.now()-(me.lastCold||0)>6000) {
          me.lastCold=Date.now();monster?.noise(me.pose,.55,me.lastCold);
        }
        return;
      }
      if (m.t==='ready' && typeof m.ready==='boolean') { me.ready=m.ready; broadcastJSON(lobbyState()); return; }
      if (m.t==='gearPickup') {
        if (!me.gear.held && nearPosition(me.pose,HAMMER_SLOTS[me.gear.slot])) {
          me.gear.held=true; broadcastJSON(gearState());
        }
        return;
      }
      if (m.t==='gearUse') {
        const key=m.kind+':'+m.id, pos=gearTargets.get(key);
        if (me.gear.held && me.gear.uses>0 && pos && !barricades.has(key) && nearPosition(me.pose,pos)) {
          me.gear.uses--; barricades.set(key,{kind:m.kind,id:m.id});
          if (m.kind==='door') { monster?.doorOpen.set(m.id,false); worldStates.set(key,false); }
          broadcastJSON(gearState());
        }
        return;
      }
      if (m.t==='roundStart') {
        if (!host && roundDeadline===null) return;
        if (roundDeadline===null && players.size>1 && [...players.values()].some(p=>!p.ready)) return;
        if (roundDeadline===null) { roundDeadline=Date.now()+PREP_MS; rewarded=false;gifts.reset();power.schedule(roundDeadline); startMonster(); broadcastJSON(gifts.snapshot());broadcastJSON({t:'round',remaining:remaining(),sessionRemaining:sessionRemaining()}); }
        else ws.send(JSON.stringify({t:'round',remaining:remaining(),sessionRemaining:sessionRemaining()}));
        return;
      }
      if (m.t==='powerStart' || m.t==='powerHit') {
        if (roundDeadline===null || remaining()>0 || sessionRemaining()===0) return;
        const result=m.t==='powerStart' ? power.start(id,me.pose,Date.now()) : power.hit(id,me.pose,Date.now());
        if (result) ws.send(JSON.stringify(result));
        return;
      }
      if (m.t==='mic' && Number.isFinite(m.level) && roundDeadline!==null && remaining()===0) {
        if (Date.now()-(me.lastMic||0)<180) return;
        me.lastMic=Date.now();
        monster?.noise(me.pose,m.level,Date.now());
        if (m.level>.08) broadcastJSON({t:'mic',id,level:Math.min(1,m.level)},id);
        return;
      }
      if (m.t==='photo' && roundDeadline!==null && remaining()===0 && sessionRemaining()>0) {
        if (Date.now()-(me.lastPhoto||0)<300) return;
        me.lastPhoto=Date.now();
        const valid=me.pose && Array.isArray(m.origin) && m.origin.length===3 && m.origin.every(Number.isFinite) &&
          Array.isArray(m.rotation) && m.rotation.length===4 && m.rotation.every(Number.isFinite);
        if (!valid || Math.hypot(...m.origin.map((v,i)=>v-me.pose[i]))>2) return;
        const norm=Math.hypot(...m.rotation);
        if (norm<.9 || norm>1.1) return;
        monster?.photo(m.origin,m.rotation.map(v=>v/norm),Date.now());
        return;
      }
      if (m.t!=='worldInteract' || !['door','window'].includes(m.kind) ||
          typeof m.id !== 'string' || !/^[a-z0-9_-]{1,48}$/i.test(m.id) || typeof m.open !== 'boolean') return;
      if (!gearTargets.has(m.kind+':'+m.id) || barricades.has(m.kind+':'+m.id)) return;
      worldStates.set(m.kind+':'+m.id,m.open);
      if (m.kind==='door') monster?.doorOpen.set(m.id,m.open);
      broadcastJSON({ t:m.t, kind:m.kind, id:m.id, open:m.open }, id);
      return;
    }
    // Monster packets are generated exclusively by the server.
    if (!isBinary || data.length !== POSE_LEN || data[0] !== 1) return;
    const now = Date.now(); if (now - me.last < 15) return; me.last = now;          // max ~66 packets/s per player
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < 13; i++) if (!Number.isFinite(dv.getFloat32(9 + i * 4, true))) return;
    if (!Number.isFinite(dv.getFloat64(1, true))) return;
    me.pose=[0,1,2].map(i=>dv.getFloat32(9+i*4,true));
    me.quat=[0,1,2,3].map(i=>dv.getFloat32(21+i*4,true));
    const out = Buffer.allocUnsafe(POSE_LEN + 1); out[0] = 2; out[1] = id; data.copy(out, 2, 1, POSE_LEN);
    for (const [k, p] of players) if (k !== id && p.ws.readyState === 1) p.ws.send(out, { binary: true });
  });
  ws.on('close', () => {
    power.sessions.delete(id);
    players.delete(id); broadcastJSON({ t: 'leave', id });
    monster?.caught.delete(id);
    if (!players.size) { roundDeadline=null; monster=null; rewarded=false;gifts.reset();power=new PowerRound(event=>broadcastJSON(event)); brokenDoors.clear(); barricades.clear(); worldStates.clear(); if (code) rooms.delete(code); }
    else { broadcastJSON(gearState()); broadcastJSON(lobbyState()); }
  });
  ws.on('error', () => {});
}
return {players,join,tick};
}
const publicRoom=createRoom('');
const players=publicRoom.players;
rooms.set('',publicRoom);
server.on('upgrade', (req,socket,head)=>{
  let url; try { url=new URL(req.url,'http://x'); } catch { socket.destroy(); return; }
  if (url.pathname!=='/ws') { socket.destroy(); return; }
  const requested=(url.searchParams.get('lobby') || '').toUpperCase();
  let room;
  if (requested==='CREATE') {
    let code; do { code=randomBytes(4).toString('hex').toUpperCase(); } while (rooms.has(code));
    room=createRoom(code); rooms.set(code,room);
  } else room=rooms.get(requested);
  if (!room) { wss.handleUpgrade(req,socket,head,ws=>ws.close(4004,'Lobby not found')); return; }
  wss.handleUpgrade(req,socket,head,ws=>room.join(ws,req));
});
setInterval(() => { for (const room of rooms.values()) for (const p of room.players.values()) { if (!p.alive) { p.ws.terminate(); continue; } p.alive = false; try { p.ws.ping(); } catch { /* ignore */ } } }, 15000).unref();
setInterval(()=>{ const now=Date.now(); for (const room of rooms.values()) room.tick(now); },100).unref();
export { server, wss, players };
