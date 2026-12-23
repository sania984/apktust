import * as THREE from 'three';
import { groundHeight, pushOut } from './world.js';

export function pointSegmentDistance(x,z,s) {
  const dx=s.bx-s.ax, dz=s.bz-s.az;
  const t=Math.max(0,Math.min(1,((x-s.ax)*dx+(z-s.az)*dz)/(dx*dx+dz*dz || 1)));
  return Math.hypot(x-s.ax-t*dx,z-s.az-t*dz);
}
function segmentDistance(a,b,s) {
  const x=b.x-a.x,z=b.z-a.z, u=s.bx-s.ax,v=s.bz-s.az;
  const den=x*v-z*u;
  if (Math.abs(den)>1e-8) {
    const qx=s.ax-a.x,qz=s.az-a.z,t=(qx*v-qz*u)/den,w=(qx*z-qz*x)/den;
    if (t>=0 && t<=1 && w>=0 && w<=1) return 0;
  }
  return Math.min(pointSegmentDistance(a.x,a.z,s),pointSegmentDistance(b.x,b.z,s),
    pointSegmentDistance(s.ax,s.az,{ax:a.x,az:a.z,bx:b.x,bz:b.z}),
    pointSegmentDistance(s.bx,s.bz,{ax:a.x,az:a.z,bx:b.x,bz:b.z}));
}

class MinHeap {
  constructor() { this.a=[]; }
  push(id, score) {
    const a=this.a, item={id,score}; let i=a.length; a.push(item);
    while (i>0) { const p=(i-1)>>1; if (a[p].score<=score) break; a[i]=a[p]; i=p; }
    a[i]=item;
  }
  pop() {
    const a=this.a, top=a[0], last=a.pop();
    if (a.length) {
      let i=0;
      while (i*2+1<a.length) {
        let c=i*2+1; if (c+1<a.length && a[c+1].score<a[c].score) c++;
        if (last.score<=a[c].score) break;
        a[i]=a[c]; i=c;
      }
      a[i]=last;
    }
    return top.id;
  }
  get length() { return this.a.length; }
}

// A small, layered navigation grid. Stairs connect layers through their actual floor heights.
export class MonsterNav {
  constructor(world) {
    this.world = world; this.nodes = []; this.cells = new Map();
    this.step = 0.65; this.ready = false; this.avoid = new Map();
    this.ray=new THREE.Ray(); this.dir=new THREE.Vector3();
    this.doors=[]; this.windows=[]; this.windowLinks=new Map(); this.doorObstacles=[];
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
          const stair=x>3.7 && x<7.9 && z>-10 && z<-5.1;
          const [dx,dz] = pushOut(bvh, x, y, z, stair ? .18 : .19, stair ? .24 : .28, stair ? 1.65 : 1.55, 2);
          if (Math.hypot(dx,dz) > (stair ? .08 : .035)) continue;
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
          const [px,pz]=pushOut(bvh,(n.x+m.x)/2,(n.y+m.y)/2,(n.z+m.z)/2,.19,.28,1.55,2);
          const stair=n.x>3.7 && n.x<7.9 && n.z>-10 && n.z<-5.1;
          if ((!hit || hit.distance > length-.08) && (stair || Math.hypot(px,pz)<.035)) n.links.push(m.id);
        }
      }
    }
    // The turning staircase has narrow treads that can fall between grid samples.
    const stairs=this.nodes.filter(n => n.x>2.3 && n.x<8.4 && n.z>-10.5 && n.z<-4.8);
    for (const n of stairs) for (const m of stairs) {
      if (n.id===m.id || n.links.includes(m.id)) continue;
      const flat=Math.hypot(m.x-n.x,m.z-n.z), rise=Math.abs(m.y-n.y);
      if (flat>1.6 || rise>1.15 || rise<.18) continue;
      ray.origin.set(n.x,n.y+1.1,n.z);
      dir.set(m.x-n.x,m.y-n.y,m.z-n.z);
      const length=dir.length(); ray.direction.copy(dir).normalize();
      const hit=bvh.raycastFirst(ray,THREE.DoubleSide);
      if (!hit || hit.distance>length-.08) n.links.push(m.id);
    }
    // Bridge a missing grid cell only when the capsule and floor checks pass.
    for (const n of this.nodes) {
      for (const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2],[1,1],[1,-1],[-1,1],[-1,-1]]) {
        for (const m of this.cells.get((n.ix+dx)+','+(n.iz+dz)) || []) {
          if (Math.abs(n.y-m.y)>.18 || n.links.includes(m.id)) continue;
          if (this.shortcut(n,m)) n.links.push(m.id);
        }
      }
      if (n.id%60===0) await new Promise(r=>setTimeout(r,0));
    }
    this.buildWindowLinks();
    this.ready = true;
  }
  // Windows are explicit traversal links, including climbs from the ground to an upper floor.
  buildWindowLinks() {
    for (const e of this.world.meta.entryPoints) {
      if (e.type!=='window' || !e.exterior) continue;
      const w=this.windows.find(w=>w.id===e.id);
      if (!w) continue;
      const out=new THREE.Vector3(...e.outward), c=w.center;
      const nearestSide=(side,y)=>{
        let best=null,score=Infinity;
        for (const n of this.nodes) {
          if (Math.abs(n.y-y)>.38) continue;
          const dx=n.x-c.x,dz=n.z-c.z,depth=(dx*out.x+dz*out.z)*side;
          const lateral=Math.abs(dx*out.z-dz*out.x);
          if (depth<.55 || depth>2.05 || lateral>.8) continue;
          const d=(depth-1.05)**2+2*lateral*lateral+3*(n.y-y)**2;
          if (d<score) {score=d;best=n;}
        }
        return best;
      };
      const outside=nearestSide(1,0), inside=nearestSide(-1,e.level*3);
      if (!outside || !inside) continue;
      for (const [a,b] of [[outside,inside],[inside,outside]]) {
        if (!this.windowLinks.has(a.id)) this.windowLinks.set(a.id,[]);
        this.windowLinks.get(a.id).push({to:b.id,window:w.id});
      }
    }
  }
  doorCost(a,b) {
    let cost=0;
    for (const d of this.doors) {
      if ((d.open && !d.barricaded) || Math.abs((a.y+b.y)/2-d.y0)>.6) continue;
      const x=(a.x-d.center.x)*d.n.x+(a.z-d.center.z)*d.n.z;
      const z=(b.x-d.center.x)*d.n.x+(b.z-d.center.z)*d.n.z;
      if ((x>0)===(z>0) || Math.abs(x-z)<1e-6) continue;
      const t=x/(x-z), px=a.x+(b.x-a.x)*t-d.center.x, pz=a.z+(b.z-a.z)*t-d.center.z;
      if (Math.abs(px*d.n.z-pz*d.n.x)<(d.leaves.length>1 ? .95 : .7)) cost+=2.5;
    }
    return cost;
  }
  nearest(p, accessible=false) {
    if (accessible) {
      // A node just across a wall can be geometrically closer than the current corridor.
      const near=this.nodes.map(n=>({n,d:(n.x-p.x)**2+(n.z-p.z)**2+2*(n.y-p.y)**2}))
        .sort((a,b)=>a.d-b.d).slice(0,32);
      for (const {n} of near) {
        if (Math.abs(n.y-p.y)>.65) continue;
        if (this.doorBlocked(p,n)) continue;
        this.ray.origin.set(p.x,p.y+1.05,p.z);
        this.dir.set(n.x-p.x,n.y-p.y,n.z-p.z);
        const length=this.dir.length();
        if (length<.03) return n;
        this.ray.direction.copy(this.dir).divideScalar(length);
        const hit=this.world.bvh.raycastFirst(this.ray,THREE.DoubleSide);
        if (!hit || hit.distance>length-.04) return n;
      }
    }
    let best = null, d = Infinity;
    for (const n of this.nodes) {
      const v = (n.x-p.x)**2 + (n.z-p.z)**2 + 2*(n.y-p.y)**2;
      if (v < d) { d=v; best=n; }
    }
    return best;
  }
  edgeKey(a,b) { return a<b ? a+':'+b : b+':'+a; }
  doorwayClear(a,b) {
    for (const d of this.doors) {
      if (Math.max(a.y,b.y)>d.y0+1.8 || Math.min(a.y,b.y)+1.55<d.y0) continue;
      const da=(a.x-d.center.x)*d.n.x+(a.z-d.center.z)*d.n.z;
      const db=(b.x-d.center.x)*d.n.x+(b.z-d.center.z)*d.n.z;
      if (da*db>=0 || Math.abs(da-db)<1e-6) continue;
      const t=da/(da-db), x=a.x+(b.x-a.x)*t, z=a.z+(b.z-a.z)*t;
      const lateral=Math.abs((x-d.center.x)*d.n.z-(z-d.center.z)*d.n.x);
      const width=d.leaves.length>1 ? .72 : .48;
      if (lateral<width+.15 && lateral>.22) return false;
    }
    return true;
  }
  refreshDoors() {
    this.doorObstacles=[];
    for (const door of this.doors) {
      if (!door.open) continue;
      for (const l of door.leaves) {
        const fx=l.free[0]-l.hinge[0], fz=l.free[1]-l.hinge[2];
        const th=l.sign*l.target, c=Math.cos(th), s=Math.sin(th);
        this.doorObstacles.push({ax:l.hinge[0],az:l.hinge[2],
          bx:l.hinge[0]+fx*c+fz*s,bz:l.hinge[2]-fx*s+fz*c,y0:door.y0,y1:door.y0+2.1});
      }
    }
  }
  doorBlocked(a,b) {
    return this.doorObstacles.some(s => {
      if (Math.max(a.y,b.y)>=s.y1-.2 || Math.min(a.y,b.y)+1.55<=s.y0) return false;
      const da=pointSegmentDistance(a.x,a.z,s), db=pointSegmentDistance(b.x,b.z,s);
      // Permit a character already beside a leaf to move away from it.
      const side=p=>(s.bx-s.ax)*(p.z-s.az)-(s.bz-s.az)*(p.x-s.ax);
      if (da<.24 && db>da+.03 && side(a)*side(b)>=0) return false;
      return segmentDistance(a,b,s)<.24;
    });
  }
  avoidToward(pos, waypoint) {
    const a=this.nearest(pos,true);
    if (!a) return;
    let b=null, best=Infinity;
    for (const id of a.links) {
      const n=this.nodes[id], d=Math.hypot(n.x-waypoint.x,n.y-waypoint.y,n.z-waypoint.z);
      if (d<best) { best=d; b=n; }
    }
    if (b) this.avoid.set(this.edgeKey(a.id,b.id),performance.now()+8000);
  }
  shortcut(a,b) {
    const dx=b.x-a.x, dz=b.z-a.z, flat=Math.hypot(dx,dz);
    if (flat>3.2 || Math.abs(a.y-b.y)>.2) return false;
    if (!this.doorwayClear(a,b)) return false;
    if (this.doorBlocked(a,b)) return false;
    if (flat<.03) return true;
    this.ray.origin.set(a.x,a.y+1.05,a.z);
    this.ray.direction.set(dx, b.y-a.y, dz).normalize();
    const hit=this.world.bvh.raycastFirst(this.ray,THREE.DoubleSide);
    if (hit && hit.distance<flat-.04) return false;
    const steps=Math.ceil(flat/.24);
    for (let i=1;i<=steps;i++) {
      const t=i/steps, x=a.x+dx*t, z=a.z+dz*t, y=a.y+(b.y-a.y)*t;
      const floor=groundHeight(this.world.bvh,x,y+.3,z);
      if (Math.abs(Math.max(0,floor ?? 0)-y)>.25) return false;
      const [px,pz]=pushOut(this.world.bvh,x,y,z,.19,.24,1.65,2);
      if (Math.hypot(px,pz)>.055) return false;
    }
    return true;
  }
  smooth(from, route) {
    const now=performance.now();
    for (const [key,until] of this.avoid) if (until<=now) this.avoid.delete(key);
    // Preserve the alternate edges selected by A* during a recovery.
    if (this.avoid.size || route.length<2) return route;
    const result=[]; let at=from, i=0;
    while (i<route.length) {
      let end=i;
      for (let j=Math.min(route.length-1,i+5);j>i;j--) {
        if (this.shortcut(at,route[j])) { end=j; break; }
      }
      result.push(route[end]); at=route[end]; i=end+1;
    }
    return result;
  }
  path(from, to) {
    this.refreshDoors();
    const a=this.nearest(from,true), b=this.nearest(to);
    if (!a || !b) return [];
    const open=new MinHeap(), cost=new Map([[a.id,0]]), prev=new Map(), via=new Map(), closed=new Set();
    const heuristic = n => Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z);
    open.push(a.id,heuristic(a));
    const now=performance.now();
    let closest=a.id, closestDist=heuristic(a);
    const finish = end => {
      const route=[]; while (end !== a.id) {
        route.push(via.has(end) ? {...this.nodes[end],viaWindow:via.get(end),viaFrom:this.nodes[prev.get(end)]} : this.nodes[end]);
        end=prev.get(end);
      }
      route.reverse();
      return route.some(n=>n.viaWindow) ? route : this.smooth(from,route);
    };
    while (open.length) {
      const id=open.pop();
      if (closed.has(id)) continue;
      if (id === b.id) return finish(id);
      closed.add(id);
      const n=this.nodes[id];
      const distance=heuristic(n);
      if (distance<closestDist) { closestDist=distance; closest=id; }
      const edges=[...n.links.map(to=>({to})),...(this.windowLinks.get(id)||[])];
      for (const edge of edges) {
        const k=edge.to;
        if (closed.has(k)) continue;
        const m=this.nodes[k], penalty=((this.avoid.get(this.edgeKey(id,k)) || 0)>now ? 12 : 0)
          + (this.doorBlocked(n,m) ? 24 : 0);
        const window=this.windows.find(w=>w.id===edge.window);
        const actionCost=edge.window ? (window?.barricaded ? 8.4 : window?.open ? 3.4 : 4.6) : this.doorCost(n,m);
        const c=cost.get(id)+Math.hypot(n.x-m.x,n.y-m.y,n.z-m.z)+penalty+actionCost;
        if (c < (cost.get(k) ?? Infinity)) {
          cost.set(k,c); prev.set(k,id);
          if (edge.window) via.set(k,edge.window); else via.delete(k);
          open.push(k,c+heuristic(m));
        }
      }
    }
    return finish(closest);
  }
}
