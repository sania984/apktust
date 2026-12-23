// WebSocket client: sends our pose 20x/s, receives other players' poses. Works offline too (the game just has no remote players).
import { POSE_FLOATS } from './snapshots.js';

export class NetClient {
  constructor(name, hooks = {}) {
    this.name = name; this.hooks = hooks; this.id = 0; this.ws = null; this.connected = false; this.players = new Map();
    this.sendInterval = 1 / 20; this.sendTimer = 0; this.buf = new ArrayBuffer(61); this.dv = new DataView(this.buf); this.dv.setUint8(0, 1);
    this.bytesIn = 0; this.bytesOut = 0; this.packetsIn = 0; this.tries = 0;
  }
  connect() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?name=${encodeURIComponent(this.name)}&lobby=${encodeURIComponent(this.lobby || '')}`;
    let ws; try { ws = new WebSocket(url); } catch (e) { return; }
    ws.binaryType = 'arraybuffer'; this.ws = ws;
    ws.onopen = () => { this.connected = true; this.tries = 0; };
    ws.onclose = e => {
      this.connected=false; this.id=0;
      for (const id of [...this.players.keys()]) this._leave(id);
      if (e.code===4004 || e.code===1013) { this.hooks.status?.(e.code===4004 ? 'notFound' : 'full'); return; }
      this.hooks.status?.('disconnected');
      if (this.tries++<6) setTimeout(()=>this.connect(),Math.min(5000,800*this.tries));
    };
    ws.onerror = () => {};
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'welcome') { this.id = m.id; this.lobby=m.code || ''; this.hooks.lobby?.(this.lobby); m.players.forEach((p) => this._join(p.id, p.name)); this.hooks.round?.(m.roundRemaining,m.sessionRemaining); this.hooks.status && this.hooks.status('connected'); }
        else if (m.t === 'round') this.hooks.round?.(m.remaining,m.sessionRemaining);
        else if (['mic','photoRequest','retreat','caught','powerState','powerChallenge','powerResult','powerWireResult','winterState','winterReward','monsterBreach','monsterScare'].includes(m.t)) this.hooks.event?.(m);
        else if (m.t === 'gearState') this.hooks.gear?.(m);
        else if (m.t === 'cosmetic') this.hooks.cosmetic?.(m.id,m.item);
        else if (m.t === 'rename') {
          if(this.players.has(m.id)) this.players.set(m.id,m.name);
          this.hooks.rename?.(m.id,m.name);
        }
        else if (m.t === 'lobbyState') this.hooks.lobbyState?.(m);
        else if (m.t === 'join') this._join(m.id, m.name); else if (m.t === 'leave') this._leave(m.id);
        else if (m.t === 'monsterInteract' || m.t === 'worldInteract' || m.t === 'monsterBreak') this.hooks.monsterInteract?.(m);
        return;
      }
      const dv = new DataView(ev.data); this.bytesIn += ev.data.byteLength; this.packetsIn++;
      if (dv.byteLength === 19 && dv.getUint8(0) === 4) { this.hooks.monster?.(ev.data); return; }
      if (dv.byteLength !== 62 || dv.getUint8(0) !== 2) return;
      const pose = new Float32Array(POSE_FLOATS); for (let i = 0; i < POSE_FLOATS; i++) pose[i] = dv.getFloat32(10 + i * 4, true);
      this.hooks.pose && this.hooks.pose(dv.getUint8(1), dv.getFloat64(2, true), pose);
    };
  }
  switchLobby(code) {
    if (this.ws) { this.ws.onclose=null; this.ws.onmessage=null; this.ws.close(); }
    this.connected=false; this.id=0;
    for (const id of [...this.players.keys()]) this._leave(id);
    this.lobby=code; this.tries=0; this.connect();
  }
  get monsterHost() { return !this.connected || (this.id > 0 && [...this.players.keys()].every(id => id > this.id)); }
  sendMonster(buffer) { if (this.connected && this.monsterHost && this.ws.readyState === 1) this.ws.send(buffer); }
  beginRound() {
    if (this.connected && this.ws.readyState===1) this.ws.send(JSON.stringify({t:'roundStart'}));
  }
  gearAction(action,kind,id) {
    if (this.connected && this.ws.readyState===1) this.ws.send(JSON.stringify({t:action,kind,id}));
  }
  sendEvent(event) { if (this.connected && this.ws.readyState===1) this.ws.send(JSON.stringify(event)); }
  monsterInteract(kind,id,open) {
    if (this.connected && this.monsterHost && this.ws.readyState === 1) this.ws.send(JSON.stringify({t:'monsterInteract',kind,id,open}));
  }
  monsterBreak(id,side,kind='door') {
    if (this.connected && this.monsterHost && this.ws.readyState === 1) this.ws.send(JSON.stringify({t:'monsterBreak',id,side,kind}));
  }
  worldInteract(kind,id,open) {
    if (this.connected && this.ws.readyState === 1) this.ws.send(JSON.stringify({t:'worldInteract',kind,id,open}));
  }
  _join(id, name) { this.players.set(id, name); this.hooks.join && this.hooks.join(id, name); }
  _leave(id) { if (this.players.delete(id)) this.hooks.leave && this.hooks.leave(id); }
  /** call every frame; throttles itself to 20 Hz. pose: array/Float32Array of 13 floats, now in seconds (performance.now()/1000) */
  tick(dt, now, pose) {
    this.sendTimer += dt; if (this.sendTimer < this.sendInterval || !this.connected || this.ws.readyState !== 1) return;
    this.sendTimer %= this.sendInterval; this.dv.setFloat64(1, now, true);
    for (let i = 0; i < POSE_FLOATS; i++) this.dv.setFloat32(9 + i * 4, pose[i], true);
    this.ws.send(this.buf); this.bytesOut += 61;
  }
}
