// GORILLA TAG STYLE LOCOMOTION (STEP 2)
//
// How it works (same idea as Gorilla Tag):
//  * The tracked hands are small spheres. When a hand sphere touches a wall, floor, ceiling or furniture, the hand is
//    "stuck" on that surface and the whole player rig moves the OPPOSITE way the hand moves. Push down -> body goes up,
//    push back -> body goes forward, push off a wall -> body flies away from it.
//  * When the last hand lets go, the average hand speed of the last few frames becomes the player's velocity (a jump).
//  * Without hand contact there is gravity. The body is a capsule hanging below the head, so when you are not holding
//    yourself up with your arms, your head sinks to ~0.46 m above the floor (the classic ape posture).
//  * The head capsule collides with the house, so you can crawl under tables and physical leaning cannot go through walls.
// The class is independent of WebXR: it only needs the hand positions in rig-local tracking space, so it is unit-testable.
import * as THREE from 'three';
import { sphereContact, capsulePush, groundHeight } from './world.js';

export const GORILLA = {
  handRadius: 0.09, headRadius: 0.16, bodyLen: 0.30,   // body capsule: head sphere + 0.30 m hanging down
  gravity: 9.8, jumpMult: 1.1, maxSpeed: 7.0, maxFall: 20,
  slide: 0.85,          // how much of a hand dragged ALONG a surface moves the body
  airSwing: 0.8,        // small forward/back movement from arm swings when no wall or floor can be pushed off
  maxAirSwingFrame: 0.022,
  minAirSwingSpeed: 0.55,
  groundFriction: 3.5,  // 1/s horizontal damping while the body capsule rests on something
  airDrag: 0.03,
  historyFrames: 6,
  maxHandJump: 0.6,     // ignore single-frame hand jumps bigger than this (tracking glitch / teleport)
};
const SIDES = ['left', 'right'];
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _swing = new THREE.Vector3();

export class GorillaLocomotion {
  constructor(world, rig, camera) {
    this.world = world; this.rig = rig; this.camera = camera;
    this.vel = new THREE.Vector3(); this.history = []; this.wasTouching = false; this.grounded = false; this.airborne = false;
    this.hands = {}; for (const s of SIDES) this.hands[s] = { has: false, prev: new THREE.Vector3(), contact: false, normal: new THREE.Vector3(0, 1, 0), depth: 0, visual: new THREE.Vector3(), tracked: false };
    this.head = new THREE.Vector3(); this.headHeight = 0; this.stance = 'crawl'; this.speed = 0;
    this.events = { launch: 0, land: 0, hit: 0 };    // counters other systems can watch (sounds, noise for monster hearing, ...)
    this.lastImpact = 0;
  }

  /** Put the head `height` metres above the floor under (x,z) at floorY and zero the velocity. */
  placeHead(x, floorY, z, height = 1.0) {
    this.rig.updateMatrixWorld(true); this.camera.updateWorldMatrix(true, false); this.camera.getWorldPosition(_v);
    this.rig.position.x += x - _v.x; this.rig.position.z += z - _v.z; this.rig.position.y += floorY + height - _v.y;
    this.rig.updateMatrixWorld(true); this.vel.set(0, 0, 0); this.history.length = 0; this.wasTouching = false;
    for (const s of SIDES) this.hands[s].has = false;
  }

  /** @param input {left:{pos:Vector3|null}, right:{...}}  hand positions in rig-local space; null = not tracked */
  update(dt, input) {
    dt = Math.min(Math.max(dt, 1e-4), 0.05);
    const { rig, world } = this, bvh = world.bvh;
    rig.updateMatrixWorld(true);
    let count = 0, swingCount=0; const sum = _a.set(0, 0, 0), swing=_swing.set(0,0,0);

    // ---- 1. hands: contact test + body displacement ----
    for (const side of SIDES) {
      const h = this.hands[side], inp = input[side]; h.contact = false; h.tracked = !!(inp && inp.pos);
      if (!h.tracked) { h.has = false; continue; }
      const L = inp.pos;
      if (!h.has || h.prev.distanceTo(L) > GORILLA.maxHandJump) { h.prev.copy(L); h.has = true; rig.localToWorld(h.visual.copy(L)); continue; }
      // sweep prev -> current (rig fixed) in 3 samples so fast swings cannot tunnel through a wall
      let depth = 0; const nrm = _n;
      for (let i = 1; i <= 3; i++) {
        _w.copy(h.prev).lerp(L, i / 3); rig.localToWorld(_w);
        _b.set(0, 1, 0); const d = sphereContact(bvh, _w, GORILLA.handRadius, _b);
        if (d > depth) { depth = d; nrm.copy(_b); }
      }
      if (depth > 0) {
        h.contact = true; h.normal.copy(nrm); h.depth = depth;
        _d.copy(h.prev).sub(L).applyQuaternion(rig.quaternion);             // rig move that keeps the hand still in the world
        const along = _d.dot(nrm);
        if (along < 0) _d.addScaledVector(nrm, -along);                      // never pull the body INTO the surface
        const nPart = _v.copy(nrm).multiplyScalar(_d.dot(nrm)); _d.sub(nPart).multiplyScalar(GORILLA.slide).add(nPart);
        sum.add(_d); count++;
      } else {
        const dx=h.prev.x-L.x,dz=h.prev.z-L.z;
        if(Math.hypot(dx,dz)/dt>GORILLA.minAirSwingSpeed){swing.x+=dx;swing.z+=dz;swingCount++;}
      }
      h.prev.copy(L);
    }
    const touching = count > 0;
    if (touching) {
      sum.divideScalar(count); rig.position.add(sum); rig.updateMatrixWorld(true);
      // keep the hand resting ON the surface (also pushes the body out when a hand is pressed into the floor)
      for (const side of SIDES) {
        const h = this.hands[side]; if (!h.contact) continue;
        rig.localToWorld(_w.copy(h.prev)); _b.copy(h.normal);
        const d = sphereContact(bvh, _w, GORILLA.handRadius, _b);
        if (d > 0) { rig.position.addScaledVector(_b, Math.min(d, 0.08)); rig.updateMatrixWorld(true); h.normal.copy(_b); }
      }
      this.vel.set(0, 0, 0);
      this.history.push(sum.clone().divideScalar(dt)); if (this.history.length > GORILLA.historyFrames) this.history.shift();
      this.wasTouching = true;
    } else {
      if(swingCount) {
        swing.divideScalar(swingCount).multiplyScalar(GORILLA.airSwing);swing.y=0;
        if(swing.length()>GORILLA.maxAirSwingFrame)swing.setLength(GORILLA.maxAirSwingFrame);
        swing.applyQuaternion(rig.quaternion);rig.position.add(swing);rig.updateMatrixWorld(true);
      }
      if (this.wasTouching) {                                            // let go: the hand speed becomes a jump
        // mean of the 3 strongest of the last frames: forgiving for short, hard pushes and for hand-tracking noise
        const top = [...this.history].sort((p, q) => q.lengthSq() - p.lengthSq()).slice(0, 3); _v.set(0, 0, 0);
        for (const s of top) _v.add(s);
        if (top.length) _v.divideScalar(top.length);
        _v.multiplyScalar(GORILLA.jumpMult); if (_v.length() > GORILLA.maxSpeed) _v.setLength(GORILLA.maxSpeed);
        this.vel.copy(_v); this.history.length = 0; this.wasTouching = false; if (this.vel.length() > 1.5) this.events.launch++;
      }
      this.vel.y = Math.max(-GORILLA.maxFall, this.vel.y - GORILLA.gravity * dt);
      const drag = Math.max(0, 1 - GORILLA.airDrag * dt); this.vel.x *= drag; this.vel.z *= drag;
    }

    // ---- 2. move + head / body capsule collision (walls, furniture, floor, table tops). Sub-steps stop fast bodies tunnelling. ----
    const steps = touching ? 1 : Math.min(8, Math.max(1, Math.ceil(this.vel.length() * dt / 0.08)));
    this.grounded = false;
    for (let s = 0; s < steps; s++) {
      if (!touching) { rig.position.addScaledVector(this.vel, dt / steps); rig.updateMatrixWorld(true); }
      this._bodyCollide(dt / steps, touching);
    }
    this.airborne = !touching && !this.grounded;
    this.speed = this.vel.length();

    // ---- 3. final hand positions for drawing (clamped to the surface) and stance ----
    this.camera.getWorldPosition(this.head);
    for (const side of SIDES) {
      const h = this.hands[side]; if (!h.tracked) continue;
      rig.localToWorld(h.visual.copy(input[side].pos));
      _b.set(0, 1, 0); const d = sphereContact(bvh, h.visual, GORILLA.handRadius, _b);
      if (d > 0) h.visual.addScaledVector(_b, d);
    }
    const g = groundHeight(bvh, this.head.x, this.head.y + 0.2, this.head.z);
    this.headHeight = this.head.y - Math.max(g ?? 0, 0);
    this.stance = this.headHeight > 0.85 ? 'upright' : this.headHeight > 0.6 ? 'crouch' : 'crawl';
  }

  _bodyCollide(dt, touching) {
    const { rig, world } = this;
    this.camera.updateWorldMatrix(true, false); this.camera.getWorldPosition(this.head);
    _a.copy(this.head); _b.copy(this.head); _b.y -= GORILLA.bodyLen;
    const disp = capsulePush(world.bvh, _a, _b, GORILLA.headRadius, _d);
    if (disp.lengthSq() < 1e-10) return;
    rig.position.add(disp); rig.updateMatrixWorld(true);
    const len = disp.length(); _n.copy(disp).divideScalar(len);
    const vn = this.vel.dot(_n);
    if (vn < 0) { if (-vn > 2.5) { this.events.hit++; this.lastImpact = -vn; } this.vel.addScaledVector(_n, -vn); }
    if (_n.y > 0.55) { this.grounded = true; if (this.airborne && vn < -1) this.events.land++; if (!touching) { const f = Math.exp(-GORILLA.groundFriction * dt); this.vel.x *= f; this.vel.z *= f; } }
  }
}
