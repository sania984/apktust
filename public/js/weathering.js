import * as THREE from 'three';

// Small transparent surface decals, shared across the scene.
export function addWeathering(scene,meta) {
  let seed=61245;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  function texture(type) {
    const c=document.createElement('canvas'); c.width=c.height=128;
    const g=c.getContext('2d');
    if (type==='message') {
      g.fillStyle='rgba(48,33,26,.8)'; g.font='bold 20px monospace'; g.translate(8,65); g.rotate(-.09); g.fillText('STAY OUT',0,0);
    } else if (type==='scratch') {
      for(let i=0;i<12;i++) {
        const x=18+rand()*90,y=15+rand()*35;
        g.strokeStyle='rgba(51,38,30,'+(.25+rand()*.5)+')'; g.lineWidth=1+rand()*2;
        g.beginPath();g.moveTo(x,y);g.lineTo(x-8+rand()*16,y+25+rand()*48);g.stroke();
      }
    } else if (type==='foot') {
      g.fillStyle='rgba(65,25,18,.56)';
      g.beginPath();g.ellipse(64,48,15,25,.08,0,Math.PI*2);g.fill();
      g.beginPath();g.ellipse(64,83,11,11,0,0,Math.PI*2);g.fill();
      g.globalCompositeOperation='destination-out';
      for(let i=0;i<90;i++) {g.fillStyle='rgba(0,0,0,.4)';g.fillRect(42+rand()*44,20+rand()*80,1+rand()*3,1+rand()*2);}
      g.globalCompositeOperation='source-over';
    } else if (type==='hand') {
      g.fillStyle='rgba(68,24,19,.65)';
      g.save();g.translate(64,72);g.rotate(-.18);
      g.beginPath();g.ellipse(0,0,20,23,0,0,Math.PI*2);g.fill();
      for(let i=0;i<4;i++) {g.beginPath();g.ellipse(-16+i*11,-25-(i===1?8:0),4,15,0,0,Math.PI*2);g.fill();}
      g.beginPath();g.ellipse(-24,-5,5,14,-.65,0,Math.PI*2);g.fill();g.restore();
    } else {
      for(let i=0;i<900;i++) {
        const a=rand()*Math.PI*2,r=Math.pow(rand(),1.8)*48;
        const x=64+Math.cos(a)*r,y=64+Math.sin(a)*r*.75;
        g.fillStyle='rgba('+(49+Math.floor(rand()*25))+','+(23+Math.floor(rand()*13))+',17,'+(.06+rand()*.28)+')';
        g.beginPath();g.ellipse(x,y,.5+rand()*4,.5+rand()*2,rand()*3,0,Math.PI*2);g.fill();
      }
    }
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.NearestFilter;return t;
  }
  const mats=Object.fromEntries(['stain','hand','foot','scratch','message'].map(t=>[t,new THREE.MeshBasicMaterial({
    map:texture(t),transparent:true,opacity:.86,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2
  })]));
  const group=new THREE.Group();group.name='Surface weathering';scene.add(group);
  function decal(type,pos,w,h,rx,ry,rz=0) {
    const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mats[type]);m.position.set(...pos);m.rotation.set(rx,ry,rz);group.add(m);
  }
  const rooms=meta.rooms.filter(r=>r.level===0);
  for(const r of rooms.slice(0,28)) {
    const x=(r.min[0]+r.max[0])/2,z=(r.min[1]+r.max[1])/2;
    decal('stain',[x,.025,z],.8+rand()*.8,.7+rand()*.8,-Math.PI/2,0,rand()*3);
  }
  for(const w of meta.windows.filter(w=>w.level===0).slice(0,12)) {
    const [x,y,z]=w.center,thin=w.thin==='x';
    decal('hand',[x+(thin?.035:0),y,z+(thin?0:.035)],.42,.52,0,thin?Math.PI/2:0);
  }
  for(const d of meta.doors.filter(d=>d.level===0).slice(0,12)) {
    const [x,y,z]=d.center,thin=d.thin==='x';
    decal('scratch',[x+(thin?.07:0),y,z+(thin?0:.07)],.52,.8,0,thin?Math.PI/2:0);
  }
  const d=meta.doors.find(d=>d.id==='front');
  for(let i=0;i<7;i++) decal('foot',[5.1+(i%2?.14:-.14),.035,-9.1+i*.46],.24,.4,-Math.PI/2,0,.08*(i%2?1:-1));
  if(d) decal('message',[d.center[0]+1.2,1.45,d.center[2]+.06],.85,.4,0,0);
  return group;
}

export class Haunt {
  constructor(scene,world,camera,audio) {
    Object.assign(this,{world,camera,audio,next:Infinity,until:0});
    const c=document.createElement('canvas');c.width=64;c.height=128;
    const g=c.getContext('2d');g.fillStyle='#111412';
    g.beginPath();g.ellipse(32,20,9,13,0,0,Math.PI*2);g.fill();
    g.beginPath();g.moveTo(24,32);g.lineTo(10,43);g.lineTo(3,92);g.lineTo(13,80);
    g.lineTo(21,56);g.lineTo(22,92);g.lineTo(17,127);g.lineTo(29,127);
    g.lineTo(33,93);g.lineTo(39,127);g.lineTo(49,127);g.lineTo(42,55);
    g.lineTo(53,84);g.lineTo(61,91);g.lineTo(53,42);g.lineTo(40,32);g.fill();
    const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.NearestFilter;
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(1,2.1),new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,side:THREE.DoubleSide}));
    this.mesh.visible=false;scene.add(this.mesh);
    this.ray=new THREE.Ray();this.dir=new THREE.Vector3();this.pos=new THREE.Vector3();
  }
  update(now,active,reduced) {
    if (!active || reduced) {this.mesh.visible=false;this.until=0;this.next=Infinity;return;}
    if (!Number.isFinite(this.next)) this.next=now+30+Math.random()*40;
    if (now>=this.next) {
      this.camera.getWorldPosition(this.ray.origin);this.camera.getWorldDirection(this.dir);
      this.dir.y=0;this.dir.normalize();this.ray.direction.copy(this.dir);
      const hit=this.world.bvh.raycastFirst(this.ray,THREE.DoubleSide);
      if (!hit || hit.distance>5.5) {
        this.pos.copy(this.ray.origin).addScaledVector(this.dir,5);
        this.mesh.position.copy(this.pos);this.mesh.position.y=this.ray.origin.y-.35;
        this.mesh.rotation.y=Math.atan2(-this.dir.x,-this.dir.z);
        this.until=now+2.5;this.audio.play('stinger',this.mesh.position,.12);
      }
      this.next=now+35+Math.random()*45;
    }
    this.mesh.visible=now<this.until;
    if (this.mesh.visible) this.mesh.material.opacity=.7*Math.min(1,(this.until-now)*2);
  }
}

// Quiet, intermittent events keep the house active between encounters.
export class HouseEvents {
  constructor(lights,audio) {this.lights=lights;this.audio=audio;this.next=Infinity;}
  update(now,active,reduced) {
    if(!active) {this.next=Infinity;return;}
    if(!Number.isFinite(this.next)) this.next=now+18+Math.random()*22;
    if(now<this.next) return;
    const fixtures=this.lights.fixtures.filter(f=>f.on);
    const f=fixtures[Math.floor(Math.random()*fixtures.length)];
    if(f && !reduced && Math.random()<.45) {
      this.lights.flicker(f,1.2);this.audio.play('snap',f.pos,.28);
    } else {
      const pos=f?.pos || new THREE.Vector3(5,1,-6);
      const sound=this.audio.play(Math.random()<.7?'snap':'glass',pos,.18);
      if(sound) sound.source.playbackRate.value=.65+Math.random()*.25;
    }
    this.next=now+20+Math.random()*35;
  }
}
