import * as THREE from 'three';
import { groundHeight, pushOut } from './world.js';

// A small, layered navigation grid. Stairs connect layers through their actual floor heights.
export class MonsterNav {
  constructor(world) {
    this.world = world; this.nodes = []; this.cells = new Map();
    this.step = 0.65; this.ready = false;
  }
  async build() {
    const { bvh, meta } = this.world, s = this.step;
    const minX = Math.min(...meta.rooms.map(r => r.min[0])) - 2;
    const maxX = Math.max(...meta.rooms.map(r => r.max[0])) + 2;
    const minZ = Math.min(...meta.rooms.map(r => r.min[1])) - 2;
    const maxZ = Math.max(...meta.rooms.map(r => r.max[1])) + 2;
    let work = 0;
    for (let ix = 0; minX + ix*s <= maxX; ix++) {
      for (let iz = 0; minZ + iz*s <= maxZ; iz++) {
        const x = minX + ix*s, z = minZ + iz*s, cell = [];
        for (const ref of [0, .5, 1, 1.5, 2, 2.5, 3, 3.5]) {
          const hit = groundHeight(bvh, x, ref + .27, z);
          const y = hit === null ? (ref === 0 ? 0 : null) : Math.max(0, hit);
          if (y === null || Math.abs(y-ref) > .27 || cell.some(n => Math.abs(n.y-y) < .28)) continue;
          const [dx,dz] = pushOut(bvh, x, y, z, .18, .24, 1.65, 2);
          if (Math.hypot(dx,dz) > .08) continue;
          const n = { id: this.nodes.length, ix, iz, x, y, z, links: [] };
          cell.push(n); this.nodes.push(n);
        }
        this.cells.set(ix+','+iz, cell);
        if (++work % 45 === 0) await new Promise(r => setTimeout(r, 0));
      }
    }
    const ray = new THREE.Ray(), dir = new THREE.Vector3();
    for (const n of this.nodes) {
      for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        for (const m of this.cells.get((n.ix+dx)+','+(n.iz+dz)) || []) {
          if (Math.abs(n.y-m.y) > .43) continue;
          ray.origin.set(n.x,n.y+1.05,n.z);
          dir.set(m.x-n.x,m.y-n.y,m.z-n.z);
          const length = dir.length(); ray.direction.copy(dir).normalize();
          const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
          if (!hit || hit.distance > length-.08) n.links.push(m.id);
        }
      }
    }
    // The turning staircase has narrow treads that can fall between grid samples.
    const stairs=this.nodes.filter(n => n.x>3.7 && n.x<7.9 && n.z>-10 && n.z<-5.1);
    for (const n of stairs) for (const m of stairs) {
      if (n.id===m.id || n.links.includes(m.id)) continue;
      const flat=Math.hypot(m.x-n.x,m.z-n.z), rise=Math.abs(m.y-n.y);
      if (flat>1.45 || rise>1.1 || rise<.18) continue;
      ray.origin.set(n.x,n.y+1.1,n.z);
      dir.set(m.x-n.x,m.y-n.y,m.z-n.z);
      const length=dir.length(); ray.direction.copy(dir).normalize();
      const hit=bvh.raycastFirst(ray,THREE.DoubleSide);
      if (!hit || hit.distance>length-.08) n.links.push(m.id);
    }
    this.ready = true;
  }
  nearest(p) {
    let best = null, d = Infinity;
    for (const n of this.nodes) {
      const v = (n.x-p.x)**2 + (n.z-p.z)**2 + 2*(n.y-p.y)**2;
      if (v < d) { d=v; best=n; }
    }
    return best;
  }
  path(from, to) {
    const a=this.nearest(from), b=this.nearest(to);
    if (!a || !b) return [];
    const open = new Set([a.id]), cost = new Map([[a.id,0]]), prev = new Map();
    const heuristic = n => Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z);
    let closest=a.id, closestDist=heuristic(a);
    const finish = end => {
      const route=[]; while (end !== a.id) { route.push(this.nodes[end]); end=prev.get(end); }
      return route.reverse();
    };
    while (open.size) {
      let id=-1, score=Infinity;
      for (const k of open) { const f=cost.get(k)+heuristic(this.nodes[k]); if (f<score) { score=f; id=k; } }
      if (id === b.id) return finish(id);
      open.delete(id);
      const n=this.nodes[id];
      const distance=heuristic(n);
      if (distance<closestDist) { closestDist=distance; closest=id; }
      for (const k of n.links) {
        const m=this.nodes[k], c=cost.get(id)+Math.hypot(n.x-m.x,n.y-m.y,n.z-m.z);
        if (c < (cost.get(k) ?? Infinity)) { cost.set(k,c); prev.set(k,id); open.add(k); }
      }
    }
    return finish(closest);
  }
}
