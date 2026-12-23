import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MonsterNav } from './monster-nav.js';
import { isOutside } from './winter-rules.js';

const MODELS = [
  { name: 'The Boy and the Bath', url: '/assets/monsters/bath/model.glb', height: 2.45 },
  { name: 'The Shiver', url: '/assets/monsters/shiver/model.fbx', height: 2.55 }
];
const pick = () => Math.floor(Math.random() * MODELS.length);
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

async function loadActor(index) {
  const spec = MODELS[index], manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (/^(data:|blob:)/.test(url) || url.startsWith('/assets/')) return url;
    if (/\.(png|jpe?g|tga)(\?.*)?$/i.test(url)) return '/assets/monsters/shiver/base.png';
    return url;
  });
  let model, clips;
  if (index === 0) {
    const gltf = await new GLTFLoader(manager).loadAsync(spec.url);
    model = gltf.scene; clips = gltf.animations;
  } else {
    model = await new FBXLoader(manager).loadAsync(spec.url); clips = model.animations || [];
    const loader = new THREE.TextureLoader();
    const [base,normal,rough] = await Promise.all(['base','normal','roughness'].map(n => loader.loadAsync('/assets/monsters/shiver/'+n+'.png')));
    base.colorSpace = THREE.SRGBColorSpace; base.magFilter=THREE.NearestFilter;
    model.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { m.map = base; m.normalMap = normal; m.roughnessMap = rough; m.needsUpdate = true; }
    });
  }
  const normalizer = new THREE.Group(); normalizer.add(model);
  normalizer.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(normalizer);
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y < .0001) throw new Error('Invalid monster bounds');
  const offset = new THREE.Group(); offset.add(normalizer);
  normalizer.position.set(-center.x, -bounds.min.y, -center.z);
  offset.scale.setScalar(spec.height / size.y);
  // The Shiver FBX faces local -Z. Navigation uses +Z as forward.
  if (index===1) offset.rotation.y=Math.PI;
  model.traverse(o => { if (o.isMesh) { o.frustumCulled = false; } });
  const root = new THREE.Group(); root.name = spec.name; root.add(offset);
  const mixer = new THREE.AnimationMixer(model), actions = new Map();
  for (const clip of clips || []) actions.set(clip.name, mixer.clipAction(clip));
  const find = re => [...actions].find(([name]) => re.test(name))?.[1];
  const fallback = actions.values().next().value;
  const anim = { idle: find(/idle|breath/i) || fallback, walk: find(/walk|stalk/i) || fallback,
    run: find(/run|chase/i) || fallback, search: find(/twitch|idle/i) || fallback };
  const bones = [];
  model.traverse(o => { if (o.isBone && /thigh|upleg|upperleg|upperarm|forearm/i.test(o.name)) bones.push({ bone:o, q:o.quaternion.clone(), side:/left|(^|[_.])l([_.]|$)/i.test(o.name) ? -1 : 1 }); });
  // Find leg joints on both named and generically named skeletons.
  root.updateMatrixWorld(true);
  const joints=[];
  model.traverse(o=>{
    if (!o.isBone) return;
    const p=o.getWorldPosition(new THREE.Vector3());
    joints.push({bone:o,p});
  });
  const legs=[];
  for (const side of [-1,1]) for (const part of ['thigh','shin']) {
    const pattern=part==='thigh' ? /thigh|upleg|upperleg/i : /shin|calf|lowerleg|leg_[lr]$/i;
    const named=joints.filter(j=>pattern.test(j.bone.name) &&
      (/left|right|[_.][lr]$/i.test(j.bone.name)) &&
      ((/left|[_.]l$/i.test(j.bone.name) ? -1 : 1)===side));
    const candidates=named.length ? named : joints.filter(j=>
      j.p.x*side>0.015 && j.p.y>0.08 && j.p.y<spec.height*.7 &&
      !/foot|toe|hand|arm|finger/i.test(j.bone.name));
    const height=spec.height*(part==='thigh' ? .52 : .26);
    candidates.sort((a,b)=>Math.abs(a.p.y-height)-Math.abs(b.p.y-height));
    const bone=candidates[0]?.bone;
    if (bone && !legs.some(l=>l.bone===bone)) legs.push({bone,side,part,base:null});
  }
  return { root, model, mixer, anim, bones, legs, active:null, phase:0 };
}

export class Monster {
  constructor(scene, world, interaction) {
    this.scene=scene; this.world=world; this.interaction=interaction; this.nav=new MonsterNav(world);
    this.actor=null; this.modelIndex=-1; this.pos=new THREE.Vector3(); this.yaw=0;
    this.state='patrol'; this.route=[]; this.goal=null; this.timer=0; this.repath=0;
    this.suspicion=0; this.lastSeen=null; this.lastNoise=null; this.noiseTime=0;
    this.elapsed=0; this.unseen=0; this.scan=0; this.targetId=null; this.history=new Map();
    this.windowGoal=null; this.searchIndex=0; this.ready=false; this.remote=false;
    this.cache=new Map(); this.ray=new THREE.Ray(); this.tmp=new THREE.Vector3();
    this.plannedGoal=null; this.stuckTime=0; this.stuckCount=0; this.progressPos=new THREE.Vector3();
    this.nav.doors=interaction.doors; this.nav.windows=interaction.windows; this.steerSide=1;
    this.detour=null; this.detourTime=0;
    this.breakTime=0; this.breakTarget=null; this.breakSide=1; this.breakKind='door'; this.breakClimbEnd=null; this.resumeState='patrol';
    this.scaredUntil=0; this.scareSource=null; this.ignoreUntil=0;
    this.climb=null; this.climbTime=0;
    this.trails=new Map();
  }
  async getActor(i) {
    if (!this.cache.has(i)) this.cache.set(i, loadActor(i));
    return this.cache.get(i);
  }
  async start() {
    const i=pick();
    try { await this.useModel(i); } catch (e) {
      console.warn('Monster model failed', e);
      try { await this.useModel(1-i); } catch (err) { console.error('Both monster models failed', err); return; }
    }
    await this.nav.build();
    // Spawn outdoors, beyond the house footprint, and away from the player spawn.
    const minX=Math.min(...this.world.meta.rooms.map(r=>r.min[0]));
    const maxX=Math.max(...this.world.meta.rooms.map(r=>r.max[0]));
    const minZ=Math.min(...this.world.meta.rooms.map(r=>r.min[1]));
    const maxZ=Math.max(...this.world.meta.rooms.map(r=>r.max[1]));
    const candidates=this.nav.nodes.filter(n => n.y < .25 &&
      (n.x<minX-.6 || n.x>maxX+.6 || n.z<minZ-.6 || n.z>maxZ+.6) &&
      Math.hypot(n.x-3.2,n.z+4.4)>7);
    const n=candidates[Math.floor(Math.random()*candidates.length)];
    if (!n) return;
    this.pos.set(n.x,n.y,n.z); this.ready=true; this.actor.root.visible=false;
    const front=this.interaction.doors.find(d=>d.id==='front');
    if (front) {
      const inside=front.center.clone();
      inside.y=0;
      inside.addScaledVector(front.n,1.2);
      // The front door is on the negative Z side of this house.
      if (front.n.z) inside.z=front.center.z+1.2;
      this.setGoal(inside,'patrol');
    } else this.choosePatrol();
  }
  async useModel(i) {
    const actor=await this.getActor(i);
    if (this.actor) this.scene.remove(this.actor.root);
    this.actor=actor; this.modelIndex=i; actor.root.visible=this.ready; this.scene.add(actor.root);
    actor.root.position.copy(this.pos);
  }
  noise(pos, strength=1) {
    this.lastNoise=pos.clone(); this.noiseTime=4; this.suspicion=Math.max(this.suspicion, Math.min(1,strength));
  }
  visible(p) {
    const eye=this.tmp.set(this.pos.x,this.pos.y+Math.min(2.15, MODELS[this.modelIndex].height*.88),this.pos.z);
    const dir=p.head.clone().sub(eye), d=dir.length();
    if (d > 9 || Math.abs(p.head.y-eye.y)>3) return false;
    dir.normalize();
    if (d>1.7 && Math.sin(this.yaw)*dir.x+Math.cos(this.yaw)*dir.z < .12) return false;
    this.ray.origin.copy(eye); this.ray.direction.copy(dir);
    const hit=this.world.bvh.raycastFirst(this.ray, THREE.DoubleSide);
    if (hit && hit.distance < d-.25) return false;
    // Closed and partly open door leaves also occlude sight.
    for (const s of this.interaction.segments()) {
      const vx=p.head.x-eye.x, vz=p.head.z-eye.z, wx=s.bx-s.ax, wz=s.bz-s.az;
      const den=vx*wz-vz*wx;
      if (Math.abs(den)<1e-6) continue;
      const ax=s.ax-eye.x, az=s.az-eye.z, t=(ax*wz-az*wx)/den, u=(ax*vz-az*vx)/den;
      const y=eye.y+t*(p.head.y-eye.y);
      if (t>0 && t<1 && u>=0 && u<=1 && y>=s.y0 && y<=s.y1) return false;
    }
    if (p.hidden && d>2.1) return false;
    return true;
  }
  setGoal(p, state) {
    this.goal=new THREE.Vector3(p.x,p.y,p.z); this.state=state; this.repath=0; this.route=[]; this.timer=0;
    this.plannedGoal=null; this.stuckTime=0; this.stuckCount=0; this.progressPos.copy(this.pos);
    this.detour=null; this.detourTime=0;
  }
  choosePatrol() {
    this.windowGoal=null;
    if (Math.random()<.28) {
      const wins=this.interaction.windows.filter(w => this.world.meta.entryPoints.some(e => e.id===w.id && e.exterior));
      const w=wins[Math.floor(Math.random()*wins.length)];
      const e=this.world.meta.entryPoints.find(e => e.id===w?.id);
      if (w && e) {
        const p=w.center.clone().addScaledVector(new THREE.Vector3(...e.outward),.85);
        p.y=e.level===0 ? 0 : 3;
        this.windowGoal=w; this.setGoal(p,'window'); return;
      }
    }
    const rooms=this.world.meta.rooms;
    for (let k=0;k<8;k++) {
      const r=rooms[Math.floor(Math.random()*rooms.length)];
      const p=new THREE.Vector3((r.min[0]+r.max[0])/2,r.level===0 ? 0 : 3,(r.min[1]+r.max[1])/2);
      const n=this.nav.nearest(p);
      if (n && Math.hypot(n.x-this.pos.x,n.z-this.pos.z)>1.5) { this.setGoal(n,'patrol'); return; }
    }
    this.setGoal(this.pos,'patrol');
  }
  searchFurniture() {
    const spots=this.world.meta.hideSpots;
    if (!spots.length) { this.choosePatrol(); return; }
    const near=this.lastSeen || this.lastNoise || this.pos;
    const sorted=spots.map(s => {
      const p=new THREE.Vector3((s.min[0]+s.max[0])/2,s.min[1],(s.min[2]+s.max[2])/2);
      return {s,p,d:p.distanceTo(near)};
    }).sort((a,b)=>a.d-b.d);
    const entry=sorted[this.searchIndex++ % Math.min(3,sorted.length)];
    // Approach an edge so the actor can lean down and inspect the space.
    entry.p.x=entry.s.min[0]-.4; entry.p.y=entry.s.level===0 ? 0 : 3;
    this.setGoal(entry.p,'search');
  }
  sense(players, dt) {
    let seen=null;
    for (const p of players) {
      if(isOutside(p.head.toArray())) {
        const trail=this.trails.get(p.id)||[],last=trail[trail.length-1];
        if(!last || Math.hypot(last.pos.x-p.head.x,last.pos.z-p.head.z)>1) {
          trail.push({pos:p.head.clone().setY(p.floor),at:this.elapsed,used:false});this.trails.set(p.id,trail);
        }
        while(trail.length && (trail.length>12 || this.elapsed-trail[0].at>15)) trail.shift();
      }
      const prev=this.history.get(p.id);
      const speed=prev ? p.head.distanceTo(prev)/dt : 0;
      this.history.set(p.id,p.head.clone());
      const dist=Math.hypot(p.head.x-this.pos.x,p.head.z-this.pos.z);
      if (speed>.65 && dist < Math.min(7, 2+speed*1.4)) {
        this.noise(new THREE.Vector3(p.head.x,p.floor,p.head.z), Math.min(.85,.25+speed*.14));
      }
      if (this.visible(p) && !(this.elapsed<this.ignoreUntil && dist<8) && (!seen || dist<seen.dist)) seen={p,dist};
    }
    if (seen) {
      this.lastSeen=new THREE.Vector3(seen.p.head.x,seen.p.floor,seen.p.head.z);
      this.targetId=seen.p.id; this.suspicion=1; this.unseen=0;
      if (this.state!=='chase') this.setGoal(this.lastSeen,'chase');
      else this.goal=this.lastSeen.clone();
    } else {
      this.unseen+=dt;
      if (this.state==='chase' && this.unseen>7) {
        this.searchIndex=0; this.setGoal(this.lastSeen || this.pos,'investigate');
      }
      if (this.noiseTime>0 && this.suspicion>.45 && !['chase','search','investigate'].includes(this.state)) {
        this.setGoal(this.lastNoise,'investigate'); this.searchIndex=0;
      } else if (['patrol','window'].includes(this.state)) {
        const trace=[...this.trails.values()].flat().filter(t=>!t.used && this.elapsed-t.at<15 &&
          Math.hypot(t.pos.x-this.pos.x,t.pos.z-this.pos.z)<10)
          .sort((a,b)=>b.at-a.at)[0];
        if(trace) {
          const ray=new THREE.Ray(this.pos.clone().add(new THREE.Vector3(0,1.5,0)),new THREE.Vector3());
          const dir=trace.pos.clone().add(new THREE.Vector3(0,.1,0)).sub(ray.origin),dist=dir.length();
          ray.direction.copy(dir.normalize());const hit=this.world.bvh.raycastFirst(ray,THREE.DoubleSide);
          if(!hit || hit.distance>=dist-.15) {
            trace.used=true;this.lastNoise=trace.pos.clone();this.setGoal(trace.pos,'investigate');this.searchIndex=0;
          }
        }
      }
    }
  }
  scare(source,duration=2.6) {
    if (!source || !this.ready || this.remote || this.state.startsWith('attack') || this.state==='scared' ||
        Math.hypot(source.x-this.pos.x,source.z-this.pos.z)>3.6) return false;
    if(this.breakTarget)this.onBreachEnd?.(this.breakTarget.id,this.breakKind);
    this.scareSource=source.clone();this.scaredUntil=this.elapsed+duration;this.state='scared';this.goal=null;
    this.ignoreUntil=this.elapsed+7;this.route=[];this.breakTarget=null;this.breakClimbEnd=null;this.onScare?.();return true;
  }
  update(dt, players) {
    if (!this.ready || !this.actor || this.remote) return;
    this.elapsed+=dt; this.scan+=dt; this.repath-=dt; this.noiseTime=Math.max(0,this.noiseTime-dt);
    if (this.state==='scared') {
      if (this.elapsed<this.scaredUntil) {this.animate(dt,false);return;}
      const away=this.pos.clone().sub(this.scareSource||this.pos).setY(0).normalize();
      if(away.lengthSq()<.01)away.set(Math.sin(this.yaw),0,Math.cos(this.yaw));
      const next=this.nav.nearest(this.pos.clone().addScaledVector(away,7));
      this.goal=new THREE.Vector3(next.x,next.y,next.z);this.state='investigate';this.route=[];this.repath=0;this.scareSource=null;
    }
    if (this.state==='climb' && this.climb) {
      const c=this.climb;
      this.climbTime+=dt;
      const t=Math.max(0,Math.min(1,(this.climbTime-.5)/3.4)), s=t*t*(3-2*t);
      this.pos.lerpVectors(c.start,c.end,s);
      this.pos.y+=Math.sin(Math.PI*s)*(1.15+Math.abs(c.end.y-c.start.y)*.4);
      if (t>=1) {
        this.pos.copy(c.end); this.route.shift(); this.climb=null;
        this.state=this.resumeState; this.repath=0;
      }
      this.animate(dt,false); return;
    }
    if (this.state==='break') {
      this.breakTime+=dt;
      if (this.breakTime>=10) {
        if (this.breakKind==='window' && this.breakTarget) {
          const window=this.breakTarget;window.breakWindow();this.onWindowBreak?.(window.id);this.onBreachEnd?.(window.id,'window');
          this.climb={start:this.pos.clone(),end:this.breakClimbEnd.clone()};
          this.yaw=Math.atan2(this.climb.end.x-this.pos.x,this.climb.end.z-this.pos.z);
          this.state='climb';this.climbTime=0;this.breakTarget=null;this.breakClimbEnd=null;
          this.animate(dt,false);return;
        }
        this.breakTarget?.breakDoor(this.breakSide);
        if (this.breakTarget) {this.onBreak?.(this.breakTarget.id,this.breakSide);this.onBreachEnd?.(this.breakTarget.id,'door');}
        this.breakTarget=null; this.state=this.resumeState; this.repath=0;
      }
      this.animate(dt,false);
      return;
    }
    if (this.scan>=.2) { const step=this.scan; this.scan=0; this.sense(players,step); }
    if (!this.goal) this.choosePatrol();
    if (this.repath<=0) {
      const moved=!this.plannedGoal || this.plannedGoal.distanceTo(this.goal)>.8;
      if (moved || !this.route.length) {
        this.route=this.nav.path(this.pos,this.goal);
        this.plannedGoal=this.goal.clone();
      }
      this.repath=this.state==='chase' ? .7 : 3;
    }
    const next=this.route[0];
    let moving=false;
    if (next) {
      if (next.viaWindow && this.pos.distanceTo(new THREE.Vector3(next.viaFrom.x,next.viaFrom.y,next.viaFrom.z))<.16) {
        const w=this.interaction.windows.find(w=>w.id===next.viaWindow);
        if (w) {
          if ((!w.open || w.barricaded) && !w.broken) {
            this.breakTarget=w;this.breakKind='window';this.breakTime=0;this.breakClimbEnd=new THREE.Vector3(next.x,next.y,next.z);
            this.resumeState=this.state;this.state='break';this.yaw=Math.atan2(w.center.x-this.pos.x,w.center.z-this.pos.z);
            this.onBreach?.({id:w.id,kind:'window',duration:10});this.animate(dt,false);return;
          }
          this.climb={start:this.pos.clone(),end:new THREE.Vector3(next.x,next.y,next.z)};
          this.yaw=Math.atan2(next.x-this.pos.x,next.z-this.pos.z);
          this.resumeState=this.state; this.state='climb'; this.climbTime=0;
          this.animate(dt,false); return;
        }
      }
      const dest=next.viaWindow ? next.viaFrom : next;
      const dx=dest.x-this.pos.x, dz=dest.z-this.pos.z, d=Math.hypot(dx,dz);
      if (!next.viaWindow && d<.10 && Math.abs(dest.y-this.pos.y)<.2) { if (!this.detour) this.route.shift(); }
      else {
        const want=Math.atan2(dx,dz);
        this.yaw+=wrapAngle(want-this.yaw)*Math.min(1,dt*7);
        const speed=this.state==='chase' ? 3.1 : this.state==='investigate' ? 1.65 : 1.1;
        const turn=Math.abs(wrapAngle(want-this.yaw));
        const pace=speed*Math.max(.28,1-turn/Math.PI*.75);
        const t=Math.min(1,pace*dt/Math.max(Math.hypot(d,dest.y-this.pos.y),.001));
        // Open a door before moving into its leaf.
        for (const door of this.interaction.doors) {
          const ox=door.center.x-this.pos.x, oz=door.center.z-this.pos.z;
          if ((!door.open || door.barricaded) && Math.abs(door.center.y-this.pos.y-1)<1.2 &&
              Math.hypot(ox,oz)<1.3 && ox*dx+oz*dz>0) {
            // Each closed door encounter gives the monster an equal chance to kick or open it.
            if (door.barricaded || Math.random()<.5) {
              this.breakSide=Math.sign(door.n.x*ox*-1+door.n.z*oz*-1)||1;
              this.breakTarget=door;this.breakKind='door'; this.breakTime=0; this.resumeState=this.state; this.state='break';
              this.onBreach?.({id:door.id,kind:'door',duration:10});
              this.yaw=Math.atan2(ox,oz); this.animate(dt,false); return;
            }
            door.toggle(this.pos); this.onInteract?.('door',door.id,true);
          }
        }
        const y=this.pos.y+(dest.y-this.pos.y)*t;
        this.pos.set(this.pos.x+dx*t,y,this.pos.z+dz*t); moving=true;
        this.stuckTime+=dt;
        if (this.stuckTime>=1.8) {
          const progress=this.pos.distanceTo(this.progressPos);
          if (progress<.18) {
            this.nav.avoidToward(this.pos,next);
            this.route=[]; this.repath=0; this.stuckCount++;
            if (this.stuckCount>=3 && this.state!=='chase') { this.choosePatrol(); }
          } else this.stuckCount=0;
          this.progressPos.copy(this.pos); this.stuckTime=0;
        }
      }
    } else if (this.goal && Math.hypot(this.goal.x-this.pos.x,this.goal.z-this.pos.z)<1.25) {
      this.timer+=dt;
      if (this.state==='window' && this.windowGoal) {
        const w=this.windowGoal;
        this.yaw=Math.atan2(w.center.x-this.pos.x,w.center.z-this.pos.z);
        if (this.timer>1.2 && !w.open) { w.setOpen(true); this.onInteract?.('window',w.id,true); }
      } else if (this.state==='search') {
        this.yaw+=dt*.8;
      }
      if (this.timer>3 && this.state!=='chase') {
        this.timer=0;
        if (this.state==='investigate' || (this.state==='search' && this.searchIndex<3)) this.searchFurniture();
        else { this.suspicion=0; this.choosePatrol(); }
      }
    } else if (this.repath>0 && !next && this.state!=='chase') {
      this.timer+=dt; if (this.timer>3) { this.timer=0; this.choosePatrol(); }
    }
    this.animate(dt,moving);
    // Reroll only after a long period away from players, so the change stays out of view.
    if (this.elapsed>90 && this.unseen>15 && players.every(p => p.head.distanceTo(this.pos)>9) && !this.swapping) {
      this.swapping=true;
      this.useModel(pick()).then(() => { this.elapsed=0; this.choosePatrol(); })
        .catch(e => console.warn('Monster reroll failed',e)).finally(() => { this.swapping=false; });
    }
  }
  packet() {
    const states=['patrol','window','investigate','search','chase','break','climb','attackWall','attackPull','attackDrag','scared'];
    const b=new ArrayBuffer(19), v=new DataView(b);
    v.setUint8(0,3); [this.pos.x,this.pos.y,this.pos.z,this.yaw].forEach((x,i)=>v.setFloat32(1+i*4,x,true));
    v.setUint8(17,Math.max(0,states.indexOf(this.state))); v.setUint8(18,Math.max(0,this.modelIndex));
    return b;
  }
  async receive(buffer) {
    const v=new DataView(buffer), states=['patrol','window','investigate','search','chase','break','climb','attackWall','attackPull','attackDrag','scared'];
    if (v.byteLength!==19 || v.getUint8(0)!==4) return;
    const vals=[1,5,9,13].map(i=>v.getFloat32(i,true)), index=v.getUint8(18);
    if (!vals.every(Number.isFinite) || index>=MODELS.length) return;
    if (this.modelIndex!==index && !this.loadingRemote) {
      this.loadingRemote=true;
      try { await this.useModel(index); } catch(e) { console.warn(e); } finally { this.loadingRemote=false; }
    }
    this.remoteTarget={ pos:new THREE.Vector3(...vals.slice(0,3)), yaw:vals[3], state:states[v.getUint8(17)] || 'patrol' };
  }
  updateRemote(dt) {
    if (!this.actor || !this.remoteTarget) return;
    const t=this.remoteTarget, moving=this.pos.distanceTo(t.pos)>.04;
    if (this.pos.distanceTo(t.pos)>4) this.pos.copy(t.pos);
    else this.pos.lerp(t.pos,Math.min(1,dt*10));
    this.yaw+=wrapAngle(t.yaw-this.yaw)*Math.min(1,dt*10);
    if (this.state!==t.state) this.breakTime=0;
    if (this.state!==t.state) this.climbTime=0;
    if (this.state!==t.state) this.attackTime=0;
    this.state=t.state;
    if (this.state==='break') this.breakTime+=dt;
    if (this.state==='climb') this.climbTime+=dt;
    if (this.state.startsWith('attack')) this.attackTime+=dt;
    this.animate(dt,moving);
  }
  animate(dt,moving) {
    this.moving=moving && !['break','climb'].includes(this.state);
    const a=this.actor, kind=moving ? (this.state==='chase' ? 'run' : 'walk') : this.state==='search' ? 'search' : 'idle';
    const action=a.anim[kind] || a.anim.walk || a.anim.idle;
    if (action && action!==a.active) {
      if (a.active) a.active.fadeOut(.25);
      action.reset().fadeIn(.25).play(); a.active=action;
    }
    if (action) action.timeScale = a.anim.idle===a.anim.walk ? (moving ? (this.state==='chase' ? 1.35 : 1) : .18) : 1;
    for (const l of a.legs) if (l.base) l.bone.quaternion.copy(l.base);
    for (const b of a.bones) if (b.base) b.bone.quaternion.copy(b.base);
    a.mixer.update(dt); a.phase+=dt*(this.state==='chase' ? 11 : 6);
    a.root.position.copy(this.pos);
    a.root.position.y+=moving ? Math.abs(Math.sin(a.phase))*.025 : 0;
    const kicking=this.state==='break';
    const kickPhase=kicking ? (this.breakTime*0.8)%1 : 0;
    const kick=kicking ? Math.pow(Math.max(0,Math.sin(kickPhase*Math.PI)),3) : 0;
    const climbing=this.state==='climb';
    const attacking=this.state.startsWith('attack'), at=this.attackTime||0;
    const reach=attacking ? Math.sin(Math.min(1,at/1.1)*Math.PI/2) : 0;
    a.root.rotation.set(attacking ? .6*reach : climbing ? .45 : kicking ? -.12+kick*.25 : this.state==='scared' ? -.32 : this.state==='search' ? .32 : this.state==='window' && !moving ? .16+Math.min(this.timer,2)*.12 : moving ? Math.sin(a.phase)*.045 : Math.sin(a.phase*.25)*.018,this.yaw,attacking && this.state==='attackDrag' ? Math.sin(at*4)*.12 : 0,'YXZ');
    for (const b of a.bones) {
      b.base=b.bone.quaternion.clone();
      if (!attacking || !/upperarm|forearm/i.test(b.bone.name)) continue;
      const axis=new THREE.Vector3(Math.cos(this.yaw),0,-Math.sin(this.yaw));
      axis.applyQuaternion(b.bone.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
      const pull=this.state==='attackWall' ? reach*1.1 : reach*(.8+Math.sin(at*4)*.25);
      b.bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis,-pull));
    }
    // Add a restrained gait to the animated clips, and four forward kicks over five seconds.
    for (const l of a.legs) {
      l.base=l.bone.quaternion.clone();
      const wave=Math.sin(a.phase)*l.side;
      const procedural=!a.anim.walk || a.anim.walk===a.anim.idle;
      const angle=climbing ? Math.sin(this.climbTime*5+l.side*1.57)*(l.part==='thigh' ? .6 : .35)
        : kicking ? (l.side===1 ? kick*(l.part==='thigh' ? -1.25 : .48) : 0)
        : moving ? (l.part==='thigh' ? -wave*(procedural ? .55 : .18)
          : Math.max(0,wave)*(procedural ? .42 : .12)) : 0;
      if (!angle) continue;
      const axis=new THREE.Vector3(Math.cos(this.yaw),0,-Math.sin(this.yaw));
      const q=l.bone.getWorldQuaternion(new THREE.Quaternion()).invert();
      axis.applyQuaternion(q).normalize();
      l.bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis,angle));
    }
  }
}
