// Lamps: every fixture in the house can be switched on/off. Only the nearest few lit fixtures get a REAL light
// (Quest 2 budget); all lit fixtures get a cheap glow bulb (one instanced draw call). Flicker support for horror events (Step 6/15).
import * as THREE from 'three';

const KIND = {
  wall_lamp:          { color: 0xffc58a, I: 7,  dist: 6.5, glow: 0.075 },
  floor_lamp:         { color: 0xffd3a0, I: 10, dist: 7.5, glow: 0.10 },
  ceiling_light_flat: { color: 0xfff1da, I: 16, dist: 9.0, glow: 0.15 },
  sportlight:         { color: 0xffe4b8, I: 11, dist: 8.0, glow: 0.07 },
};
const DEF = KIND.wall_lamp;

export class LightManager {
  constructor(scene, metaLights, camera, maxReal = 4) {
    this.camera = camera; this.timer = 0; this.power=true;
    this.fixtures = metaLights.map((m, i) => {
      const k = KIND[m.kind] || DEF;
      return { id: m.id, kind: m.kind, room: m.room, level: m.level, pos: new THREE.Vector3(...m.pos), k, on: false, flicker: 0, gain: 0, color: new THREE.Color(k.color), pool: -1 };
    });
    // glow bulbs
    const geo = new THREE.SphereGeometry(1, 8, 6);
    this.glow = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, toneMapped: false }), this.fixtures.length);
    this.glow.frustumCulled = false; this.glow.name = 'LAMP_GLOWS';
    this.fixtures.forEach((f, i) => this.glow.setColorAt(i, f.color));
    scene.add(this.glow);
    // fixed pool of real lights (never added/removed -> no shader recompiles)
    this.pool = [];
    for (let i = 0; i < maxReal; i++) { const l = new THREE.PointLight(0xffffff, 0, 8, 2); l.castShadow = false; scene.add(l); this.pool.push({ light: l, fix: null, cur: 0 }); }
    this._m = new THREE.Matrix4(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
    this.refreshGlow();
  }

  get(id) { return this.fixtures.find((f) => f.id === id); }
  setPower(on) { if (this.power!==on) {this.power=on; this.refreshGlow();} }
  set(f, on) { f.on = on; this.refreshGlow(); }
  toggle(f) { this.set(f, !f.on); return f.on; }
  setAll(on) { this.fixtures.forEach((f) => (f.on = on)); this.refreshGlow(); }
  setRoom(room, on) { this.fixtures.filter((f) => f.room === room).forEach((f) => (f.on = on)); this.refreshGlow(); }
  /** Make a lamp (or every lamp in a room) flicker for `seconds`. Used by monster / horror events. */
  flicker(target, seconds = 1.2) { const list = typeof target === 'string' ? this.fixtures.filter((f) => f.id === target || f.room === target) : [target]; list.forEach((f) => (f.flicker = seconds)); }

  refreshGlow() {
    this.fixtures.forEach((f, i) => {
      const s = f.on && this.power ? f.k.glow * (0.4 + 0.6 * f.gain) : 0.0001;
      this._m.compose(f.pos, new THREE.Quaternion(), this._s.set(s, s, s)); this.glow.setMatrixAt(i, this._m);
    });
    this.glow.instanceMatrix.needsUpdate = true;
  }

  /** Ray vs lamp spheres; returns {fixture, dist} or null. */
  raycast(ray, maxDist) {
    let best = null; const sph = new THREE.Sphere(); const hit = new THREE.Vector3();
    for (const f of this.fixtures) {
      sph.set(f.pos, f.kind === 'floor_lamp' ? 0.45 : 0.32);
      if (ray.intersectSphere(sph, hit)) { const d = hit.distanceTo(ray.origin); if (d <= maxDist && (!best || d < best.dist)) best = { fixture: f, dist: d }; }
    }
    return best;
  }

  update(dt, force = false) {
    // flicker: modulates gain
    let dirty = false;
    for (const f of this.fixtures) {
      if (f.flicker > 0) { f.flicker -= dt; f.gain = f.flicker > 0 ? .45+.55*(.5+.5*Math.cos(f.flicker*5)) : 1; dirty = true; }
      else if (f.gain !== 1) { f.gain = 1; dirty = true; }
    }
    if (dirty) this.refreshGlow();
    this.timer -= dt; if (this.timer > 0 && !force) { this._fade(dt); return; }
    this.timer = 0.15;
    // choose the nearest lit fixtures (same floor preferred) to receive real lights
    const cam = this._v; this.camera.getWorldPosition(cam);
    const lit = this.fixtures.filter((f) => f.on).map((f) => ({ f, s: f.pos.distanceToSquared(cam) + (Math.abs(f.pos.y - cam.y) > 2.3 ? 60 : 0) })).sort((a, b) => a.s - b.s).slice(0, this.pool.length).map((e) => e.f);
    for (const p of this.pool) if (p.fix && !lit.includes(p.fix)) p.release = true;
    for (const f of lit) {
      if (this.pool.some((p) => p.fix === f && !p.release)) continue;
      const free = this.pool.find((p) => !p.fix) || this.pool.find((p) => p.release && p.cur < 0.05);
      if (free) { free.fix = f; free.release = false; free.light.position.copy(f.pos); free.light.color.copy(f.color); free.light.distance = f.k.dist; if (force) free.cur = 1; }
    }
    this._fade(dt, force);
  }
  _fade(dt, force = false) {
    for (const p of this.pool) {
      const target = this.power && p.fix && !p.release && p.fix.on ? p.fix.gain : 0;
      p.cur = force ? target : p.cur + (target - p.cur) * Math.min(1, dt * 8);
      p.light.intensity = p.fix ? p.fix.k.I * p.cur : 0;
      if (p.release && p.cur < 0.02) { p.fix = null; p.release = false; p.light.intensity = 0; }
    }
  }
}
