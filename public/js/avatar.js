// Simple procedural gorilla avatar (head, torso, two arms, two hands). Used for the LOCAL hands/arms and for REMOTE players.
// Step 10 swaps this for your capuchin model; the pose interface (setPose) stays the same.
import * as THREE from 'three';
import { SnapshotBuffer } from './net/snapshots.js';
import { CapuchinRig } from './capuchin-rig.js';
import { makeCosmetic } from './cosmetics.js';

const geoSphere = new THREE.SphereGeometry(1, 10, 8), geoCyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
const matCache = new Map();
const mat = (color, rough = 0.9) => { const k = color + '/' + rough; if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 })); return matCache.get(k); };
const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Vector3();

function nameplate(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 6; g.strokeStyle = '#000c'; g.strokeText(text, 128, 32); g.fillStyle = '#e8eefc'; g.fillText(text, 128, 32);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false }));
  sp.scale.set(0.5, 0.125, 1); return sp;
}

export class Ape {
  /** @param opts {name, hue, body}  body=false -> only arms+hands (first person) */
  constructor(scene, { name = '', hue = 0.0, body = true } = {}) {
    this.group = new THREE.Group(); this.group.name = 'APE'; this.body = body;
    const fur = new THREE.Color().setHSL(0.04 + (hue % 0.12), 0.38, 0.2).getHex(), skin = new THREE.Color().setHSL(0.07, 0.35, 0.55).getHex();   // browns; hue only varies a little per player
    const mk = (g, m) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; this.group.add(o); return o; };
    this.hands = [mk(geoSphere, mat(fur)), mk(geoSphere, mat(fur))].map((o) => (o.scale.set(0.065, 0.045, 0.085), o));
    this.arms = [mk(geoCyl, mat(fur)), mk(geoCyl, mat(fur))];
    if (body) {
      this.head = mk(geoSphere, mat(fur)); this.head.scale.set(0.125, 0.135, 0.13);
      this.face = mk(geoSphere, mat(skin, 0.7)); this.face.scale.set(0.08, 0.075, 0.05);
      this.torso = mk(geoSphere, mat(fur)); this.torso.scale.set(0.2, 0.3, 0.15);
      if (name) { this.label = nameplate(name); this.group.add(this.label); }
    }
    scene.add(this.group);
    this.fallback=this.group.children.filter(o=>o!==this.label);
    if (body) { this.cosmeticMount=new THREE.Group(); this.group.add(this.cosmeticMount); }
    CapuchinRig.create(!body).then(rig=>{
      if(this.disposed){rig.dispose();return;}
      this.rig=rig;this.group.add(rig.root);
      for(const o of this.fallback) o.visible=false;
      if(this.lastPose) this.setPose(...this.lastPose);
    }).catch(e=>console.warn('Capuchin rig unavailable; using fallback avatar',e));
  }
  async setCosmetic(id) {
    if (!this.cosmeticMount || this.cosmeticId===id) return;
    this.cosmeticId=id; this.cosmeticMount.clear();
    if (!id) return;
    try {
      const item=await makeCosmetic(id);
      if (!this.disposed && this.cosmeticId===id && item) this.cosmeticMount.add(item);
    } catch (e) { console.warn('Cosmetic unavailable',e); }
  }
  dispose(scene) { this.disposed=true;this.rig?.dispose();scene.remove(this.group); if (this.label) { this.label.material.map.dispose(); this.label.material.dispose(); } }

  /** world-space head position + rotation (Quaternion) and hand positions */
  setPose(head, headQuat, left, right) {
    if (this.cosmeticMount) { this.cosmeticMount.position.copy(head); this.cosmeticMount.quaternion.copy(headQuat); }
    if (!this.rig && !this.lastPose) this.lastPose=[head.clone(),headQuat.clone(),left.clone(),right.clone()];
    else if (!this.rig) {this.lastPose[0].copy(head);this.lastPose[1].copy(headQuat);this.lastPose[2].copy(left);this.lastPose[3].copy(right);}
    if (this.rig) {
      this.rig.pose(head,headQuat,left,right);
      if(this.label) this.label.position.copy(head).add(_s.set(0,.33,0));
      return;
    }
    _e.setFromQuaternion(headQuat, 'YXZ'); _e.x = 0; _e.z = 0; _q.setFromEuler(_e);        // body follows head yaw only
    _f.set(0, 0, -1).applyQuaternion(_q); _r.set(1, 0, 0).applyQuaternion(_q);
    if (this.body) {
      this.head.position.copy(head); this.head.quaternion.copy(headQuat);
      this.face.position.copy(head).addScaledVector(_f, 0.1).add(_s.set(0, -0.02, 0)); this.face.quaternion.copy(_q);
      this.torso.position.copy(head).add(_s.set(0, -0.3, 0)).addScaledVector(_f, -0.03); this.torso.quaternion.copy(_q);
      if (this.label) this.label.position.copy(head).add(_s.set(0, 0.33, 0));
    }
    const hands = [left, right];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1, sh = _m.copy(head).addScaledVector(_r, side * 0.2).add(_s.set(0, -0.2, 0)), h = hands[i];
      this.hands[i].position.copy(h); this.hands[i].quaternion.copy(_q);
      const arm = this.arms[i], dir = _s.copy(h).sub(sh), len = dir.length() || 1e-3;
      arm.position.copy(sh).addScaledVector(dir, 0.5); arm.quaternion.setFromUnitVectors(UP, dir.divideScalar(len)); arm.scale.set(0.032, len, 0.032);
    }
  }
}

/** All other players: network snapshots -> smooth avatar poses. */
export class Remotes {
  constructor(scene) { this.scene = scene; this.map = new Map(); this.out = new Float32Array(13); this.q = new THREE.Quaternion(); this.h = new THREE.Vector3(); this.l = new THREE.Vector3(); this.r = new THREE.Vector3(); }
  add(id, name) { if (this.map.has(id)) return; this.map.set(id, { name, buf: new SnapshotBuffer(0.1), ape: new Ape(this.scene, { name, hue: (id * 0.137) % 1 }), shown: false }); this.map.get(id).ape.group.visible = false; }
  remove(id) { const p = this.map.get(id); if (!p) return; p.ape.dispose(this.scene); this.map.delete(id); }
  equip(id,item) { this.map.get(id)?.ape.setCosmetic(item); }
  rename(id,name) {
    const p=this.map.get(id);if(!p) return;
    p.name=name;
    if(p.ape.label) {
      const label=p.ape.label;p.ape.group.remove(label);label.material.map.dispose();label.material.dispose();
    }
    p.ape.label=nameplate(name);p.ape.group.add(p.ape.label);
  }
  pose(id, senderTime, pose, now) { if (!this.map.has(id)) this.add(id, 'Ape' + id); this.map.get(id).buf.push(senderTime, now, pose); }
  update(now) {
    for (const p of this.map.values()) {
      if (!p.buf.sample(now, this.out)) continue; const o = this.out;
      p.ape.group.visible = true;
      p.ape.setPose(this.h.set(o[0], o[1], o[2]), this.q.set(o[3], o[4], o[5], o[6]).normalize(), this.l.set(o[7], o[8], o[9]), this.r.set(o[10], o[11], o[12]));
    }
  }
}
