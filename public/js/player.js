// Player rig: PC (mouse + WASD) and VR (Quest controllers). Collision against the house BVH, doors and stairs.
// NOTE: VR thumbstick walking is a TEMPORARY test mode for Step 1. Step 2 replaces it with Gorilla Tag arm locomotion.
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { CFG } from './config.js';
import { pushOut, groundHeight } from './world.js';
import { GorillaLocomotion } from './locomotion.js';
import { Ape } from './avatar.js';

const _head = new THREE.Vector3(), _f = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Player {
  constructor(renderer, scene, camera, world, interaction) {
    this.renderer = renderer; this.camera = camera; this.world = world; this.interaction = interaction;
    this.rig = new THREE.Group(); this.rig.name = 'RIG'; this.rig.add(camera); scene.add(this.rig);
    this.yaw = 0; this.pitch = 0; this.vy = 0; this.eye = CFG.eye; this.crouch = false; this.sprint = false;
    this.keys = new Set(); this.locked = false; this.snapCooldown = 0; this.enabled = true;
    this.hands = {};              // 'left' | 'right' -> { ctrl, grip, src }
    this.handPositions = { left: new THREE.Vector3(), right: new THREE.Vector3() };
    this.onSelect = null; this.onRelease = null; this.onConnected = null; this.onKey = null;
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const ctrl = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x8fa3d8, transparent: true, opacity: 0.55 })); line.scale.z = CFG.reach; line.name = 'ray'; ctrl.add(line);
      try { const model = factory.createControllerModel(grip); model.visible = CFG.showControllers; grip.add(model); } catch (e) { /* offline: ray only */ }
      ctrl.addEventListener('connected', (e) => {
        const hand = e.data.handedness; if (hand !== 'left' && hand !== 'right') return;
        this.hands[hand] = { ctrl, grip, src: e.data, line };
        this.onConnected && this.onConnected(hand, ctrl, grip);
      });
      ctrl.addEventListener('disconnected', () => { for (const h of Object.keys(this.hands)) if (this.hands[h].ctrl === ctrl) delete this.hands[h]; });
      ctrl.addEventListener('selectstart', () => { for (const h of Object.keys(this.hands)) if (this.hands[h].ctrl === ctrl) this.onSelect && this.onSelect(h, ctrl); });
      ctrl.addEventListener('selectend', () => { for (const h of Object.keys(this.hands)) if (this.hands[h].ctrl === ctrl) this.onRelease && this.onRelease(h, ctrl); });
      this.rig.add(ctrl, grip);
    }
    // Step 2: Gorilla Tag locomotion + our own ape arms
    this.loco = new GorillaLocomotion(world, this.rig, camera); this.localApe = new Ape(scene, { body: false }); this.localApe.group.visible = false;
    this.sim = false; this.fakeHands = { left: null, right: null }; this.needsPlace = false; this.stance = 'upright';
    this.spawn = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._pose = new Float32Array(13);
    this._bindDesktop(renderer.domElement);
  }

  /** true while the Gorilla Tag arm physics drive the player (VR, or the scripted test simulation) */
  get gorilla() { return (this.renderer.xr.isPresenting || this.sim) && !CFG.stickMove; }
  /** call when a VR session starts: drop the player (head ~1 m up) at the spawn point on the next frame */
  enterVR() { this.needsPlace = true; }

  /** 13 floats for the network: head pos, head quat, left hand, right hand (world space). Desktop gets hanging arms. */
  poseArray() {
    const o = this._pose, head = this.headWorld(_head), q = this.camera.getWorldQuaternion(this._q);
    o[0] = head.x; o[1] = head.y; o[2] = head.z; o[3] = q.x; o[4] = q.y; o[5] = q.z; o[6] = q.w;
    const l = this.loco.hands.left, r = this.loco.hands.right;
    if (this.gorilla && (l.tracked || r.tracked)) { o.set([l.visual.x, l.visual.y, l.visual.z, r.visual.x, r.visual.y, r.visual.z], 7); }
    else { const yaw = this.yaw, cx = Math.cos(yaw), sx = Math.sin(yaw); const hang = (s) => [head.x + cx * 0.28 * s - sx * -0.25, head.y - 0.65, head.z - sx * 0.28 * s + cx * -0.25]; o.set(hang(-1), 7); o.set(hang(1), 10); }
    return o;
  }

  _readTurn(dt) {
    const session = this.renderer.xr.getSession(); let turn = 0;
    for (const src of session ? session.inputSources : []) { const gp = src.gamepad; if (gp && gp.axes.length >= 4 && src.handedness === 'right') turn = Math.abs(gp.axes[2]) > 0.7 ? Math.sign(gp.axes[2]) : 0; }
    this.snapCooldown -= dt;
    if (turn && this.snapCooldown <= 0) { this._turnAroundHead(-turn * THREE.MathUtils.degToRad(CFG.snapTurn)); this.snapCooldown = 0.3; }
    if (!turn) this.snapCooldown = Math.min(this.snapCooldown, 0);
  }

  _updateGorilla(dt, xr) {
    const loco = this.loco;
    if (xr) this._readTurn(dt);
    if (this.needsPlace) { loco.placeHead(this.spawn.x, this.spawn.y, this.spawn.z, 1.0); this.needsPlace = false; }
    const input = {};
    // WebXR controller groups are tracked in scene/world space. Locomotion works in
    // rig space, so convert the real grip pose instead of reading grip.position,
    // which is only relative to its current parent.
    this.rig.updateMatrixWorld(true);
    for (const side of ['left', 'right']) {
      if (xr) {
        const h = this.hands[side];
        if (h && h.grip.visible) {
          const pos = h.grip.getWorldPosition(this.handPositions[side]);
          this.rig.worldToLocal(pos);
          input[side] = { pos };
        } else input[side] = null;
      }
      else input[side] = this.fakeHands[side] ? { pos: this.fakeHands[side] } : null;
    }
    loco.update(dt, input);
    // closed / swinging door leaves block the head capsule too
    const head = loco.head, rig = this.rig;
    for (const s of this.interaction.segments()) {
      if (head.y < s.y0 - 0.35 || head.y > s.y1 + 0.1) continue;
      const abx = s.bx - s.ax, abz = s.bz - s.az, L2 = abx * abx + abz * abz || 1e-6;
      const t = Math.max(0, Math.min(1, ((head.x - s.ax) * abx + (head.z - s.az) * abz) / L2)), cx = s.ax + abx * t, cz = s.az + abz * t;
      let ox = head.x - cx, oz = head.z - cz; const d = Math.hypot(ox, oz), R = 0.16 + 0.035;
      if (d < R) { if (d < 1e-4) { ox = -abz; oz = abx; } const n = Math.hypot(ox, oz) || 1; rig.position.x += (ox / n) * (R - d); rig.position.z += (oz / n) * (R - d); }
    }
    rig.updateMatrixWorld(true);
    this.stance = loco.stance;
    this.localApe.group.visible = true;
    this.camera.updateWorldMatrix(true, false); this.camera.getWorldPosition(_head); this.camera.getWorldQuaternion(this._q);
    const L = loco.hands.left, R2 = loco.hands.right;
    const fallL = _f.set(-0.25, -0.5, -0.1).applyQuaternion(this._q).add(_head).clone(), fallR = _f.set(0.25, -0.5, -0.1).applyQuaternion(this._q).add(_head).clone();
    this.localApe.setPose(_head, this._q, L.tracked ? L.visual : fallL, R2.tracked ? R2.visual : fallR);
  }

  _bindDesktop(el) {
    addEventListener('keydown', (e) => { if (e.repeat) return; this.keys.add(e.code); this.onKey && this.onKey(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === el; });
    addEventListener('mousemove', (e) => { if (!this.locked || this.renderer.xr.isPresenting) return; this.yaw -= e.movementX * 0.0022; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - e.movementY * 0.0022)); });
    el.addEventListener('mousedown', () => { if (!this.locked && !this.renderer.xr.isPresenting) el.requestPointerLock && el.requestPointerLock(); else if (this.onKey) this.onKey('Click'); });
  }

  teleport(x, y, z, yaw = this.yaw, pitch = 0) { this.rig.position.set(x, y, z); this.yaw = yaw; this.pitch = pitch; this.vy = 0; this.rig.rotation.y = yaw; this.camera.rotation.x = pitch; this.rig.updateMatrixWorld(true); }
  headWorld(out = new THREE.Vector3()) { this.camera.updateWorldMatrix(true, false); return this.camera.getWorldPosition(out); }
  haptic(hand, intensity = 0.4, ms = 40) {
    const gp = this.hands[hand]?.src?.gamepad; if (!gp) return;
    try { (gp.hapticActuators && gp.hapticActuators[0] ? gp.hapticActuators[0].pulse(intensity, ms) : gp.vibrationActuator && gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: intensity, weakMagnitude: intensity })); } catch (e) { /* ignore */ }
  }

  update(dt) {
    if (!this.enabled) return;
    const xr = this.renderer.xr.isPresenting;
    if (this.gorilla) { this._updateGorilla(dt, xr); return; }
    this.localApe.group.visible = false; this.stance = this.crouch ? 'crouch' : 'upright';
    let ix = 0, iz = 0, speed = CFG.walk;
    if (!xr) {
      const k = this.keys; ix = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0); iz = (k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0);
      speed = (k.has('ShiftLeft') || k.has('ShiftRight')) ? CFG.sprint : CFG.walk; this.crouch = k.has('KeyC') || k.has('ControlLeft');
      if (this.crouch) speed *= 0.55;
      const eyeT = this.crouch ? CFG.crouchEye : CFG.eye; this.eye += (eyeT - this.eye) * Math.min(1, dt * 10);
      this.rig.rotation.y = this.yaw; this.camera.rotation.x = this.pitch; this.camera.position.set(0, this.eye, 0);
      _f.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    } else {
      const session = this.renderer.xr.getSession();
      let turn = 0;
      for (const src of session ? session.inputSources : []) {
        const gp = src.gamepad; if (!gp || gp.axes.length < 4) continue;
        if (src.handedness === 'left') { ix = Math.abs(gp.axes[2]) > 0.15 ? gp.axes[2] : 0; iz = Math.abs(gp.axes[3]) > 0.15 ? gp.axes[3] : 0; speed = CFG.vrMove; }
        else if (src.handedness === 'right') turn = Math.abs(gp.axes[2]) > 0.7 ? Math.sign(gp.axes[2]) : 0;
      }
      this.snapCooldown -= dt;
      if (turn && this.snapCooldown <= 0) { this._turnAroundHead(-turn * THREE.MathUtils.degToRad(CFG.snapTurn)); this.snapCooldown = 0.3; }
      if (!turn) this.snapCooldown = Math.min(this.snapCooldown, 0);
      this.camera.getWorldDirection(_f); _f.y = 0; if (_f.lengthSq() < 1e-4) _f.set(0, 0, -1); _f.normalize();
    }
    // move relative to facing
    const rx = -_f.z, rz = _f.x;   // right vector
    const len = Math.hypot(ix, iz); if (len > 1) { ix /= len; iz /= len; }
    this.rig.position.x += (_f.x * -iz + rx * ix) * speed * dt;
    this.rig.position.z += (_f.z * -iz + rz * ix) * speed * dt;
    this._collide(dt);
  }

  _turnAroundHead(angle) {
    const before = this.headWorld(new THREE.Vector3());
    this.rig.rotation.y += angle; this.yaw = this.rig.rotation.y; this.rig.updateMatrixWorld(true);
    const after = this.headWorld(new THREE.Vector3());
    this.rig.position.x += before.x - after.x; this.rig.position.z += before.z - after.z; this.rig.updateMatrixWorld(true);
  }

  _collide(dt) {
    const { bvh } = this.world; const rig = this.rig; rig.updateMatrixWorld(true);
    const head = this.headWorld(_head); const feet = rig.position.y; const top = Math.max(0.9, head.y - feet + 0.08);
    const [dx, dz] = pushOut(bvh, head.x, feet, head.z, CFG.radius, CFG.stepUp, top);
    rig.position.x += dx; rig.position.z += dz;
    // door leaves
    for (const s of this.interaction.segments()) {
      if (feet < s.y0 - 0.9 || feet > s.y1 - 0.3) continue;
      const px = head.x + dx, pz = head.z + dz, abx = s.bx - s.ax, abz = s.bz - s.az, L2 = abx * abx + abz * abz || 1e-6;
      const t = Math.max(0, Math.min(1, ((px - s.ax) * abx + (pz - s.az) * abz) / L2)), cx = s.ax + abx * t, cz = s.az + abz * t;
      let ox = px - cx, oz = pz - cz; const d = Math.hypot(ox, oz), R = CFG.radius + 0.035;
      if (d < R) { if (d < 1e-4) { ox = -abz; oz = abx; } const n = Math.hypot(ox, oz) || 1; rig.position.x += (ox / n) * (R - d); rig.position.z += (oz / n) * (R - d); }
    }
    // floor / stairs / gravity
    const hx = head.x + dx, hz = head.z + dz;
    const g = groundHeight(bvh, hx, feet + CFG.stepUp + 0.3, hz); const target = Math.max(g ?? 0, 0);
    if (feet > target + 0.03) { this.vy -= CFG.gravity * dt; rig.position.y = Math.max(target, feet + this.vy * dt); if (rig.position.y === target) this.vy = 0; }
    else { this.vy = 0; rig.position.y += (target - feet) * Math.min(1, dt * 18); }
  }
}
