// Interactive doors, windows and lamps. State lives in plain objects so the multiplayer step can sync them (id + open + dir).
import * as THREE from 'three';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
function swingSign(hinge, free, d) { const fx = free[0] - hinge[0], fz = free[1] - hinge[2]; return Math.sign(d.x * fz - d.z * fx) || 1; }
function meshesOf(obj) { const out = []; obj.traverse((o) => { if (o.isMesh) out.push(o); }); return out; }

class Hinged {
  constructor(root, id, nodeName, hinge, free, maxDeg) {
    this.id = id; this.node = root.getObjectByName(nodeName); this.hinge = hinge; this.free = free; this.maxAngle = THREE.MathUtils.degToRad(maxDeg);
    this.sign = 1; this.angle = 0; this.target = 0; this.meshes = this.node ? meshesOf(this.node) : [];
  }
  update(dt) {
    if (!this.node) return;
    const d = this.target - this.angle; if (Math.abs(d) < 1e-4) { this.angle = this.target; } else this.angle += d * (1 - Math.exp(-dt * 5.5));
    this.node.rotation.y = this.sign * this.angle;
  }
  /** world-space leaf segment (hinge -> free end) at the current angle */
  segment() {
    const fx = this.free[0] - this.hinge[0], fz = this.free[1] - this.hinge[2], th = this.sign * this.angle, c = Math.cos(th), s = Math.sin(th);
    return { ax: this.hinge[0], az: this.hinge[2], bx: this.hinge[0] + fx * c + fz * s, bz: this.hinge[2] - fx * s + fz * c };
  }
}

export class Door {
  constructor(root, meta) {
    this.kind = 'door'; this.id = meta.id; this.name = meta.name; this.meta = meta; this.open = false; this.broken = false;
    this.center = new THREE.Vector3(...meta.center); this.n = meta.thin === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    this.leaves = meta.leaves.map((l, i) => new Hinged(root, `${meta.id}_${i}`, l.node, l.hinge, l.free, meta.id === 'front' ? 100 : 95));
    this.meshes = this.leaves.flatMap((l) => l.meshes); this.y0 = meta.leaves[0].hinge[1];
    // forgiving pick volume while the door is closed (ray can otherwise slip through the seam of a double door)
    const xs = meta.leaves.flatMap((l) => [l.hinge[0], l.free[0]]), zs = meta.leaves.flatMap((l) => [l.hinge[2], l.free[1]]);
    this.pickBox = new THREE.Box3(new THREE.Vector3(Math.min(...xs) - 0.07, this.y0, Math.min(...zs) - 0.07), new THREE.Vector3(Math.max(...xs) + 0.07, this.y0 + 2.05, Math.max(...zs) + 0.07));
  }
  /** open away from the actor at `fromPos`, close if already open */
  toggle(fromPos) {
    if (this.broken || this.barricaded) return this.open;
    if (!this.open) {
      const side = Math.sign(this.n.x * (fromPos.x - this.center.x) + this.n.z * (fromPos.z - this.center.z)) || 1;
      this.setOpen(true, new THREE.Vector3(-side * this.n.x, 0, -side * this.n.z));
    } else this.setOpen(false);
    return this.open;
  }
  setOpen(open, dir) {
    if (this.barricaded && open) return;
    if (this.broken && !open) return;
    this.open = open;
    for (const l of this.leaves) { if (open && dir) l.sign = swingSign(l.hinge, l.free, dir); l.target = open ? l.maxAngle : 0; }
  }
  grabAt(point) {
    if (this.broken || this.barricaded || point.y < this.y0 + .45 || point.y > this.y0 + 1.8) return null;
    let best = null;
    this.leaves.forEach((leaf, index) => {
      const s = leaf.segment(), hx = s.ax + (s.bx - s.ax) * .86, hz = s.az + (s.bz - s.az) * .86;
      const dist = Math.hypot(point.x - hx, point.z - hz);
      if (dist < .42 && (!best || dist < best.dist)) best = { door:this, leaf, index, dist };
    });
    if (best) {
      const away = point.clone().sub(this.center); away.y = 0;
      best.leaf.sign = swingSign(best.leaf.hinge, best.leaf.free, away);
    }
    return best;
  }
  drag(grab, point) {
    const leaf = grab?.leaf;
    if (!leaf || this.broken || this.barricaded) return;
    const hx = leaf.hinge[0], hz = leaf.hinge[2], fx = leaf.free[0] - hx, fz = leaf.free[1] - hz;
    const dx = point.x - hx, dz = point.z - hz;
    const dot = fx * dx + fz * dz, cross = fx * dz - fz * dx;
    const amount = THREE.MathUtils.clamp(Math.atan2(-cross, dot) * leaf.sign, 0, leaf.maxAngle);
    const ratio = amount / Math.max(.001, leaf.maxAngle);
    for (const l of this.leaves) l.target = l.maxAngle * ratio;
    this.open = ratio > .08;
  }
  releaseGrab(grab) {
    if (!grab || this.broken || this.barricaded) return false;
    const ratio = grab.leaf.target / Math.max(.001, grab.leaf.maxAngle);
    this.setOpen(ratio > .22);
    return this.open;
  }
  breakDoor(side=1) {
    this.barricaded=false;
    if (this.broken) return;
    this.broken=true;
    for (const l of this.leaves) l.maxAngle=THREE.MathUtils.degToRad(155);
    this.setOpen(true,this.n.clone().multiplyScalar(-side));
  }
  update(dt) { this.leaves.forEach((l) => l.update(dt)); }
  prompt() { return this.broken ? 'Broken door' : this.open ? `Close ${this.name}` : `Open ${this.name}`; }
  get blocking() { return this.leaves.some((l) => l.angle < l.maxAngle * 0.98); }
}

export class Win {
  constructor(root, meta, entry) {
    this.kind = 'window'; this.id = meta.id; this.meta=meta; this.name = 'window'; this.open = false; this.broken = false;
    this.inward = new THREE.Vector3(...(entry ? entry.outward : [0, 0, 1])).multiplyScalar(-1);
    this.leaf = new Hinged(root, meta.id, meta.node, meta.hinge, meta.free, 80); this.meshes = this.leaf.meshes;
    this.center = new THREE.Vector3(...meta.center);
    const width=meta.size?.[0] || Math.abs(meta.free[0]-meta.hinge[0])+Math.abs(meta.free[1]-meta.hinge[2]);
    const half=meta.thin==='x' ? new THREE.Vector3(.07,.5,width/2) : new THREE.Vector3(width/2,.5,.07);
    this.pickBox=new THREE.Box3(this.center.clone().sub(half),this.center.clone().add(half));
    this.pane=null;
    const node=this.leaf.node;
    if (node?.isMesh) {
      // The house contains four overlapping, double-sided glass triangles per sash.
      // Separate them from the frame so the pane is drawn once and can be hidden.
      const geo=node.geometry.clone(), pos=geo.attributes.position;
      geo.computeBoundingBox();
      const bounds=geo.boundingBox, size=bounds.getSize(new THREE.Vector3());
      const keep=[], count=geo.index ? geo.index.count : pos.count;
      for (let i=0;i<count;i+=3) {
        const ids=[0,1,2].map(j=>geo.index ? geo.index.getX(i+j) : i+j);
        const [a,b,c]=ids.map(k=>new THREE.Vector3().fromBufferAttribute(pos,k));
        const area=b.sub(a).cross(c.sub(a)).length()*.5;
        if (area<size.x*size.y*.22) keep.push(...ids);
      }
      if (keep.length<count && size.x>0 && size.y>0) {
        geo.setIndex(keep); geo.clearGroups(); node.geometry=geo;
        const frame=node.material.clone(); frame.transparent=false; frame.depthWrite=true; frame.opacity=1; node.material=frame;
        this.pane=new THREE.Mesh(new THREE.PlaneGeometry(size.x*.94,size.y*.94),
          new THREE.MeshStandardMaterial({color:0x9ab4bf,transparent:true,opacity:.12,depthWrite:false,side:THREE.DoubleSide,roughness:.2,forceSinglePass:true}));
        bounds.getCenter(this.pane.position); node.add(this.pane); this.meshes=[node,this.pane];
      }
    }
  }
  toggle() { this.setOpen(!this.open); return this.open; }
  setOpen(open) { if ((this.barricaded && open) || (this.broken && !open)) return; this.open = open; if (open) this.leaf.sign = swingSign(this.leaf.hinge, this.leaf.free, this.inward); this.leaf.target = open ? this.leaf.maxAngle : 0; }
  breakWindow() {
    this.barricaded=false;
    if (this.broken) return;
    this.broken=true; this.leaf.maxAngle=THREE.MathUtils.degToRad(155); this.setOpen(true);
  }
  update(dt) { this.leaf.update(dt); if (this.pane) this.pane.visible=!this.broken && !this.barricaded; }
  prompt() { return this.broken ? 'Broken window' : this.open ? 'Close window' : 'Open window'; }
}

export class Interaction {
  constructor(world, lights) {
    this.world = world; this.lights = lights; this.raycaster = new THREE.Raycaster();
    const entries = new Map(world.meta.entryPoints.map((e) => [e.id, e]));
    this.doors = world.meta.doors.map((m) => new Door(world.house, m));
    this.windows = world.meta.windows.map((m) => new Win(world.house, m, entries.get(m.id)));
    this.pickables = [...this.doors, ...this.windows];
  }
  byId(id) { return this.doors.find((d) => d.id === id) || this.windows.find((w) => w.id === id); }
  grabDoor(point) {
    let best = null;
    for (const door of this.doors) {
      const grab = door.grabAt(point);
      if (grab && (!best || grab.dist < best.dist)) best = grab;
    }
    return best;
  }
  dragDoor(grab, point) { grab?.door.drag(grab, point); }
  releaseDoor(grab) { return grab?.door.releaseGrab(grab) ?? false; }
  /** Best interactable along a ray: {kind, target, dist} | null */
  pick(origin, direction, maxDist) {
    const ray = new THREE.Ray(origin.clone(), direction.clone().normalize());
    this.raycaster.set(ray.origin, ray.direction); this.raycaster.far = maxDist;
    let best = null;
    const tmp = new THREE.Vector3();
    for (const p of this.pickables) {
      let dist = null;
      if (p.pickBox && !p.open && !(p.leaves || [p.leaf]).some((l) => l.angle > 0.02)) { if (ray.intersectBox(p.pickBox, tmp)) dist = tmp.distanceTo(ray.origin); }
      else { const h = this.raycaster.intersectObjects(p.meshes, false)[0]; if (h) dist = h.distance; }
      if (dist !== null && dist <= maxDist && (!best || dist < best.dist)) best = { kind: p.kind, target: p, dist };
    }
    const l = this.lights.raycast(ray, maxDist);
    if (l && (!best || l.dist < best.dist)) best = { kind: 'lamp', target: l.fixture, dist: l.dist };
    return best;
  }
  promptFor(hit) {
    if (!hit) return '';
    if (hit.kind === 'lamp') return hit.target.on ? 'Switch lamp off' : 'Switch lamp on';
    return hit.target.prompt();
  }
  activate(hit, actorPos) {
    if (!hit) return false;
    if (hit.kind === 'lamp') this.lights.toggle(hit.target);
    else hit.target.toggle(actorPos);
    this.onAction?.(actorPos,hit);
    return true;
  }
  update(dt) { this.doors.forEach((d) => d.update(dt)); this.windows.forEach((w) => w.update(dt)); }
  /** Door leaves as thin wall segments for player collision. */
  segments() {
    const out = [];
    for (const d of this.doors) for (const l of d.leaves) { const s = l.segment(); out.push({ ...s, y0: d.y0, y1: d.y0 + 2.1 }); }
    for (const t of this.pickables) if (t.barricaded) {
      const thin=t.kind==='door' ? t.meta.thin : this.world.meta.windows.find(w=>w.id===t.id)?.thin;
      const c=t.center, dx=thin==='x' ? 0 : .55, dz=thin==='x' ? .55 : 0;
      out.push({ax:c.x-dx,az:c.z-dz,bx:c.x+dx,bz:c.z+dz,
        y0:t.kind==='door' ? t.y0 : c.y-.65,y1:t.kind==='door' ? t.y0+2.1 : c.y+.65});
    }
    return out;
  }
}
