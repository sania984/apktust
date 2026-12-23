import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HAMMER_SLOTS, HAMMER_USES, nearPosition } from './gear-rules.js';

const base='/assets/props/';
function normalize(model, dimensions, stretch=false) {
  model.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(model), size=box.getSize(new THREE.Vector3()), center=box.getCenter(new THREE.Vector3());
  const inner=new THREE.Group(); inner.add(model);
  model.position.sub(new THREE.Vector3(center.x,box.min.y,center.z));
  const root=new THREE.Group(); root.add(inner);
  const scale=dimensions.map((d,i)=>d/Math.max(.0001,size.getComponent(i)));
  if (stretch) root.scale.set(...scale);
  else root.scale.setScalar(Math.min(...scale));
  return root;
}
async function fbx(name,texture,dimensions) {
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(u=>/\.(png|jpe?g)(\?.*)?$/i.test(u) ? base+texture : u);
  const [model,map]=await Promise.all([
    new FBXLoader(manager).loadAsync(base+name+'.fbx'),
    new THREE.TextureLoader().loadAsync(base+texture)
  ]);
  map.colorSpace=THREE.SRGBColorSpace; map.magFilter=THREE.NearestFilter;
  model.traverse(o=>{if(o.isMesh) o.material=new THREE.MeshStandardMaterial({map,roughness:.85});});
  return normalize(model,dimensions);
}
function box(parent,xyz,size,color) {
  const m=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.9}));
  m.position.set(...xyz); parent.add(m); return m;
}

export class Props {
  constructor(scene,interaction,net) {
    this.scene=scene; this.interaction=interaction; this.net=net;
    this.group=new THREE.Group(); this.group.name='House props'; scene.add(this.group);
    this.hammers=new THREE.Group(); this.boards=new THREE.Group(); this.group.add(this.hammers,this.boards);
    this.gear=[]; this.barricades=[]; this.equipped=false; this.templates={}; this.held=new THREE.Group();
    this.lastHand=null; this.lastSwing=0;
    this.held.visible=false; this.scene.add(this.held); this.offline();
    this.load().catch(e=>console.warn('Props failed to load',e));
  }
  async load() {
    // A small rack keeps the available hammers together in the living room.
    const wood=0x49352b;
    box(this.group,[2.68,.79,-3.04],[2.35,.12,1.28],wood);
    for (const x of [1.66,3.70]) for (const z of [-3.53,-2.55]) box(this.group,[x,.38,z],[.1,.76,.1],wood);
    const tvStand=new THREE.Group(); tvStand.position.set(1.8,0,-6.1); this.group.add(tvStand);
    this.tvCanvas=document.createElement('canvas'); this.tvCanvas.width=128; this.tvCanvas.height=96;
    this.tvTexture=new THREE.CanvasTexture(this.tvCanvas); this.tvTexture.colorSpace=THREE.SRGBColorSpace;
    this.tvTexture.magFilter=THREE.NearestFilter;
    box(tvStand,[0,.67,0],[1.2,.13,.8],wood);
    for (const x of [-.48,.48]) for (const z of [-.28,.28]) box(tvStand,[x,.32,z],[.08,.64,.08],wood);
    const tasks=[
      fbx('tv','tv.png',[1,.76,.7]).then(tv=>{
        tv.position.y=.735; tv.rotation.y=Math.atan2(3.2-1.8,-4.4+6.1); tvStand.add(tv);
        const screen=new THREE.Mesh(new THREE.PlaneGeometry(.61,.43),new THREE.MeshBasicMaterial({map:this.tvTexture}));
        screen.position.set(0,.40,.32); tv.add(screen);
      }),
      fbx('hammer','hammer.png',[.45,.45,.45]).then(h=>{
        this.templates.hammer=h; this.renderGear();
      }),
      new GLTFLoader().loadAsync(base+'planks.glb').then(g=>{
        this.templates.planks=normalize(g.scene,[.95,1.35,.18],true); this.renderBoards();
      })
    ];
    await Promise.allSettled(tasks);
  }
  offline() {
    this.gear=[{id:1,slot:0,held:false,uses:HAMMER_USES}]; this.barricades=[]; this.equipped=false;
    this.apply({gear:this.gear,barricades:[]},1);
  }
  apply(state,localId=this.net?.id || 1) {
    const old=this.gear.find(g=>g.id===localId);
    this.gear=state.gear || []; this.barricades=state.barricades || []; this.localId=localId;
    const mine=this.gear.find(g=>g.id===localId);
    if (mine?.held && !old?.held) this.equipped=true;
    if (!mine?.held || !mine.uses) this.equipped=false;
    const keys=new Set(this.barricades.map(b=>b.kind+':'+b.id));
    for (const t of this.interaction.pickables) {
      const next=keys.has(t.kind+':'+t.id);
      if (next && !t.barricaded && !t.broken) t.setOpen(false);
      t.barricaded=next;
    }
    this.renderGear(); this.renderBoards();
  }
  clear(kind,id) {
    this.apply({gear:this.gear,barricades:this.barricades.filter(b=>b.kind!==kind || b.id!==id)},this.localId);
  }
  get mine() { return this.gear.find(g=>g.id===this.localId); }
  renderGear() {
    if (!this.hammers) return;
    this.hammers.clear(); this.held.clear();
    const h=this.templates.hammer;
    if (!h) return;
    for (const g of this.gear) if (!g.held) {
      const obj=h.clone(true); obj.rotation.z=Math.PI/2; obj.position.set(...HAMMER_SLOTS[g.slot]);
      obj.position.x+=.2; this.hammers.add(obj);
    }
    const held=h.clone(true); held.position.set(-.04,-.15,0); held.rotation.set(Math.PI/2,0,-.35); this.held.add(held);
  }
  renderBoards() {
    if (!this.boards) return;
    this.boards.clear(); const p=this.templates.planks;
    if (!p) return;
    for (const b of this.barricades) {
      const t=this.interaction.byId(b.id); if (!t || t.kind!==b.kind) continue;
      const obj=new THREE.Group(), fit=new THREE.Group(); obj.add(fit); fit.add(p.clone(true));
      const thin=t.kind==='door' ? t.meta.thin : this.interaction.world.meta.windows.find(w=>w.id===t.id)?.thin;
      const width=t.kind==='window'
        ? (t.meta.size?.[0] || Math.abs(t.meta.free[0]-t.meta.hinge[0])+Math.abs(t.meta.free[1]-t.meta.hinge[2]))
        : t.meta.leaves.reduce((sum,l)=>sum+Math.hypot(l.free[0]-l.hinge[0],l.free[1]-l.hinge[2]),0);
      const height=t.kind==='window' ? (t.meta.size?.[1] || 1) : 2.1;
      const boardHeight=t.kind==='window' ? height*.88 : 1.35;
      fit.scale.set(width*.94/.95,boardHeight/1.35,1);
      fit.position.y=-boardHeight/2;
      obj.position.copy(t.center);
      // Mount the boards on the room side of the glass and frame.
      if (t.kind==='window') obj.position.addScaledVector(t.inward,.20);
      else obj.position.addScaledVector(t.n,.20);
      if (thin==='x') obj.rotation.y=Math.PI/2;
      this.boards.add(obj);
    }
  }
  toggle() { if (this.mine?.held && this.mine.uses) this.equipped=!this.equipped; }
  nearHammer(point, radius=.62) {
    if (!this.mine || this.mine.held || !point) return false;
    return point.distanceTo(new THREE.Vector3(...HAMMER_SLOTS[this.mine.slot])) <= radius;
  }
  pick(origin,dir,reach) {
    if (this.mine && !this.mine.held) {
      const p=new THREE.Vector3(...HAMMER_SLOTS[this.mine.slot]), ray=new THREE.Ray(origin,dir);
      if (p.distanceTo(origin)<=reach && ray.distanceToPoint(p)<.28) return {kind:'hammer'};
    }
    return null;
  }
  activate(hit) {
    if (hit?.kind==='hammer') {
      if (this.net.connected) this.net.gearAction('gearPickup');
      else this.apply({gear:this.gear.map(g=>({...g,held:true})),barricades:this.barricades},1);
      return true;
    }
    if (this.equipped && this.mine?.uses && ['door','window'].includes(hit?.kind) && !hit.target.barricaded) {
      if (this.net.connected) this.net.gearAction('gearUse',hit.kind,hit.target.id);
      else this.apply({gear:this.gear.map(g=>({...g,uses:g.uses-1})),barricades:[...this.barricades,{kind:hit.kind,id:hit.target.id}]},1);
      return true;
    }
    return false;
  }
  prompt(hit) {
    if (hit?.kind==='hammer') return 'Pick up your hammer';
    if (this.equipped && this.mine?.uses && ['door','window'].includes(hit?.kind) && !hit.target.barricaded)
      return 'Barricade ('+this.mine.uses+' uses left)';
    return null;
  }
  updateHeld(camera,hand,dt=1/72) {
    const t=performance.now()/1000;
    if (this.tvCanvas && (!this.nextTV || t>=this.nextTV)) {
      this.nextTV=t+.15;
      const c=this.tvCanvas.getContext('2d');
      c.fillStyle='#151a16';c.fillRect(0,0,128,96);
      c.strokeStyle='#455046';c.lineWidth=1;
      for(const x of [0,28,52,76,100,128]) {c.beginPath();c.moveTo(x,96);c.lineTo(64+(x-64)*.3,38);c.stroke();}
      const y=48+Math.sin(t*.6)*3;
      c.fillStyle='#080b09';c.beginPath();c.ellipse(64,y-10,5,7,0,0,Math.PI*2);c.fill();
      c.fillRect(58,y-4,12,22);c.fillRect(56,y,3,19);c.fillRect(69,y,3,19);
      c.fillRect(59,y+17,4,15);c.fillRect(66,y+17,4,15);
      c.fillStyle='rgba(190,200,180,.10)';
      for(let i=0;i<96;i+=3) c.fillRect(0,i,128,1);
      c.fillStyle='#c5c9b7';c.font='9px monospace';c.fillText('CAM 03  REC',4,10);
      this.tvTexture.needsUpdate=true;
    }
    const parent=hand?.ctrl || camera;
    if (this.held.parent!==parent) parent.add(this.held);
    this.held.visible=!!(this.equipped && this.mine?.uses);
    if (hand) {
      this.held.position.set(0,-.03,-.12); this.held.rotation.set(0,0,0);
      const point=hand.ctrl.getWorldPosition(new THREE.Vector3());
      if (this.equipped && this.lastHand && dt>0) {
        const velocity=point.clone().sub(this.lastHand), speed=velocity.length()/dt;
        if (speed>2.35 && t-this.lastSwing>.65) {
          const dir=velocity.normalize(), hit=this.interaction.pick(this.lastHand,dir,Math.min(1.35,speed*dt+.35));
          if (hit && ['door','window'].includes(hit.kind) && this.activate(hit)) { this.lastSwing=t; this.onSwing?.(hit); }
        }
      }
      this.lastHand=point.clone();
    }
    else { this.held.position.set(.28,-.23,-.48); this.held.rotation.set(0,0,0); }
    if (!hand) this.lastHand=null;
  }
}
