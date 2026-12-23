import * as THREE from 'three';
import {GIFT_SPOTS,GIFT_COINS,SURVIVAL_COINS,GiftRound,coldStep,isOutside,nearGift} from './winter-rules.js';

export class WinterGame {
  constructor(scene,camera,net,shop,audio) {
    Object.assign(this,{scene,net,shop,audio,heat:100,outsideTime:0,nextCold:0,nextDraw:0,won:false});
    this.local=new GiftRound();this.state=this.local.snapshot();this.gifts=[];
    this.group=new THREE.Group();this.group.name='Christmas presents';scene.add(this.group);
    const box=new THREE.BoxGeometry(.28,.24,.28), band1=new THREE.BoxGeometry(.06,.245,.285), band2=new THREE.BoxGeometry(.285,.245,.055);
    const ribbon=new THREE.MeshStandardMaterial({color:0xd8ae60,roughness:.7});
    const colors=[0x962e39,0x237249,0x344d91];
    for(let i=0;i<GIFT_SPOTS.length;i++){
      const root=new THREE.Group(), body=new THREE.Mesh(box,new THREE.MeshStandardMaterial({color:colors[i%3],roughness:.9}));
      root.position.set(GIFT_SPOTS[i][0],.13,GIFT_SPOTS[i][2]);
      root.add(body,new THREE.Mesh(band1,ribbon),new THREE.Mesh(band2,ribbon));
      this.group.add(root);this.gifts.push(root);
    }
    this.panel=document.createElement('div');
    this.panel.style.cssText='position:fixed;left:12px;bottom:8%;z-index:7;color:#dce9fa;background:#0b1424dd;border:1px solid #455774;padding:7px 10px;font:14px monospace;pointer-events:none;display:none';
    document.body.append(this.panel);
    this.canvas=document.createElement('canvas');this.canvas.width=384;this.canvas.height=52;
    this.texture=new THREE.CanvasTexture(this.canvas);this.texture.colorSpace=THREE.SRGBColorSpace;
    this.vr=new THREE.Mesh(new THREE.PlaneGeometry(.48,.065),new THREE.MeshBasicMaterial({map:this.texture,depthTest:false}));
    this.vr.position.set(-.12,-.3,-.7);this.vr.renderOrder=10003;this.vr.visible=false;camera.add(this.vr);
    this.ray=new THREE.Ray();this.sphere=new THREE.Sphere();this.hit=new THREE.Vector3();
    const c=document.createElement('canvas');c.width=32;c.height=64;const ctx=c.getContext('2d');
    ctx.fillStyle='rgba(49,65,85,.7)';ctx.fillRect(8,5,16,27);ctx.fillRect(9,36,14,15);
    ctx.fillStyle='rgba(171,188,209,.6)';for(let y=10;y<31;y+=5)ctx.fillRect(8,y,16,2);
    const map=new THREE.CanvasTexture(c);map.magFilter=THREE.NearestFilter;
    const geo=new THREE.PlaneGeometry(.24,.45);geo.rotateX(-Math.PI/2);
    this.prints=Array.from({length:48},()=>{
      const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
      m.visible=false;scene.add(m);return {mesh:m,at:-Infinity};
    });
    this.tracks=new Map();this.printIndex=0;
  }
  receive(m) {
    if(m.t==='winterState') {
      this.state=m;this.local.active=new Set(m.active);this.local.collected=new Set(m.collected);
    }
    if(m.t==='winterReward' && [GIFT_COINS,SURVIVAL_COINS].includes(m.coins)) this.shop.credit(m.coins);
  }
  pick(o,d,max) {
    if(!this.playing) return null;
    this.ray.set(o,d);let best=null;
    for(const id of this.state.active) {
      if(this.state.collected.includes(id)) continue;
      this.sphere.set(new THREE.Vector3(GIFT_SPOTS[id][0],.2,GIFT_SPOTS[id][2]),.38);
      if(this.ray.intersectSphere(this.sphere,this.hit)) {
        const dist=this.hit.distanceTo(o);
        if(dist<=max && (!best || dist<best.dist)) best={kind:'gift',id,dist};
      }
    }
    return best;
  }
  action(id,head) {
    if(!this.playing || !nearGift(head,id)) return false;
    if(this.net.connected) this.net.sendEvent({t:'winterCollect',id});
    else if(this.local.collect(id,head)) {
      this.receive(this.local.snapshot());this.receive({t:'winterReward',coins:GIFT_COINS});
    }
    this.audio.play('snap',new THREE.Vector3(...GIFT_SPOTS[id]),.35);return true;
  }
  track(id,p,now) {
    if(!isOutside(p)) {this.tracks.delete(id);return;}
    const last=this.tracks.get(id);
    if(last && Math.hypot(p[0]-last[0],p[2]-last[2])<.85) return;
    const m=this.prints[this.printIndex++%this.prints.length], yaw=last?Math.atan2(p[0]-last[0],p[2]-last[2]):0;
    m.mesh.position.set(p[0],-.005,p[2]);m.mesh.rotation.y=yaw;m.mesh.visible=true;m.at=now;
    this.tracks.set(id,[...p]);
  }
  update(dt,now,round,head,vr,remotes,survival,monster) {
    this.playing=round.active && !survival.caught && !round.won;
    this.group.visible=round.started && !round.won;
    for(let i=0;i<this.gifts.length;i++) this.gifts[i].visible=this.state.active.includes(i) && !this.state.collected.includes(i);
    if(this.playing) {
      const p=head.toArray(),outside=isOutside(p);
      this.outsideTime=outside?this.outsideTime+dt:0;
      this.heat=coldStep(this.heat,outside && this.outsideTime>12,dt);
      if(this.outsideTime<=12 && outside) this.heat=Math.min(100,this.heat+dt*2);
      if(this.heat<35 && now>=this.nextCold) {
        this.nextCold=now+8;this.audio.play('steps',head,.12);
        if(this.net.connected) this.net.sendEvent({t:'coldNoise'});
        else monster.noise(head,.55);
      }
      if(now>=this.nextTrack || !this.nextTrack) {
        this.nextTrack=now+.3;this.track('local',p,now);
        for(const [id,r] of remotes.map) {const s=r.buf.snaps.at(-1)?.p;if(s) this.track(id,Array.from(s.slice(0,3)),now);}
      }
    }
    for(const p of this.prints) if(p.mesh.visible) {
      const age=now-p.at;p.mesh.visible=age<18;p.mesh.material.opacity=Math.max(0,1-age/18);
    }
    if(round.won && !this.won) {
      this.won=true;
      if(!this.net.connected && !survival.caught) this.receive({t:'winterReward',coins:SURVIVAL_COINS});
    }
    const show=this.playing, count=this.state.collected.length+'/'+this.state.active.length;
    const label='WARMTH '+Math.round(this.heat)+'%  GIFTS '+count+(this.heat<35?'  COLD':'');
    this.panel.style.display=show&&!vr?'block':'none';this.vr.visible=show&&vr;
    if(show && now>=this.nextDraw) {
      this.nextDraw=now+.25;this.panel.textContent=label+(this.heat<70?'  Return indoors to warm up':'');
      const ctx=this.canvas.getContext('2d');ctx.fillStyle='#0b1424';ctx.fillRect(0,0,384,52);
      ctx.fillStyle=this.heat<35?'#ffb3a1':'#dce9fa';ctx.font='bold 17px monospace';ctx.fillText(label,8,32);
      this.texture.needsUpdate=true;
    }
  }
}
