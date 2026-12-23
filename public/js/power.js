import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GENERATOR, PERIOD, phaseAt, nearGenerator, PowerRound } from './power-rules.js';

export class PowerSystem {
  constructor(scene,camera,lights,net,audio) {
    Object.assign(this,{scene,camera,lights,net,audio,on:true,progress:0,challenge:null,waiting:false});
    this.local=new PowerRound(e=>this.receive(e));
    this.group=new THREE.Group(); this.group.position.set(...GENERATOR); scene.add(this.group);
    this.bounds=new THREE.Box3(new THREE.Vector3(GENERATOR[0]-.9,0,GENERATOR[2]-.65),new THREE.Vector3(GENERATOR[0]+.9,1.4,GENERATOR[2]+.65));
    this.beacon=new THREE.Mesh(new THREE.SphereGeometry(.055,8,6),new THREE.MeshBasicMaterial({color:0x85c88c}));
    this.beacon.position.set(GENERATOR[0],1.2,GENERATOR[2]+.45); scene.add(this.beacon);
    this.load().catch(e=>console.warn('Generator model',e));
    this.panel=document.createElement('div'); this.panel.id='powerPanel';
    this.panel.style.cssText='position:fixed;bottom:16%;left:50%;transform:translateX(-50%);background:#101419ed;color:#e1dfc8;border:1px solid #78805e;padding:12px;font:16px monospace;z-index:8;pointer-events:none;text-align:center;display:none';
    this.panel.innerHTML='<div id="powerText"></div><canvas width="300" height="38"></canvas>';
    document.body.append(this.panel); this.label=this.panel.firstElementChild;
    this.canvas=this.panel.querySelector('canvas'); this.ctx=this.canvas.getContext('2d');
    this.texture=new THREE.CanvasTexture(this.canvas);
    this.vr=new THREE.Mesh(new THREE.PlaneGeometry(.62,.13),new THREE.MeshBasicMaterial({map:this.texture,depthTest:false}));
    this.vr.position.set(0,-.28,-.72); this.vr.renderOrder=10003; camera.add(this.vr); this.vr.visible=false;
    this.wasActive=false; this.nextDraw=0;
  }
  async load() {
    const base='/assets/generator/', manager=new THREE.LoadingManager();
    manager.setURLModifier(u=>/\.(png|jpe?g)(\?.*)?$/i.test(u)?base+'base_color.jpg':u);
    const [model,map,normal]=await Promise.all([new FBXLoader(manager).loadAsync(base+'generator.fbx'),
      new THREE.TextureLoader().loadAsync(base+'base_color.jpg'),new THREE.TextureLoader().loadAsync(base+'normal_map.jpg')]);
    map.colorSpace=THREE.SRGBColorSpace; map.magFilter=THREE.NearestFilter;
    model.traverse(o=>{if(o.isMesh)o.material=new THREE.MeshStandardMaterial({map,normalMap:normal,roughness:.85});});
    model.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(model), size=box.getSize(new THREE.Vector3()), center=box.getCenter(new THREE.Vector3());
    const inner=new THREE.Group(); inner.add(model); model.position.sub(new THREE.Vector3(center.x,box.min.y,center.z));
    const scale=1.2/Math.max(size.x,size.y,size.z); inner.scale.setScalar(scale); this.group.add(inner);
  }
  receive(m) {
    if (m.t==='powerState') {
      const changed=this.on!==m.on; this.on=m.on; this.progress=m.progress;
      this.lights.setPower(this.on); this.beacon.material.color.set(this.on?0x85c88c:0xd99b54);
      if (changed) this.audio.play('snap',new THREE.Vector3(...GENERATOR),.55);
      if (this.on) this.challenge=null;
    } else if (m.t==='powerChallenge') {
      this.challenge={target:m.target,start:performance.now(),period:m.period||PERIOD}; this.waiting=false;
    } else if (m.t==='powerResult') {
      this.challenge=null; this.waiting=false; this.message=m.success?'Good timing':'Missed — try again';
      this.messageUntil=performance.now()+1400;
    }
  }
  pick(o,d,max) {
    if (this.on) return null;
    const p=new THREE.Ray(o,d).intersectBox(this.bounds,new THREE.Vector3());
    return p && p.distanceTo(o)<=max ? {kind:'generator',target:this,dist:p.distanceTo(o)} : null;
  }
  prompt(hit) { return hit?.kind==='generator' ? 'Repair generator' : ''; }
  action(p) {
    if (this.on || !nearGenerator(p)) return false;
    const hit=!!this.challenge;
    if (this.waiting) return true;
    if (this.net.connected) {
      this.waiting=true; this.net.sendEvent({t:hit?'powerHit':'powerStart'});
      this.waitUntil=performance.now()+2500;
    } else {
      const now=performance.now();
      const result=hit?this.local.hit(1,p,now):this.local.start(1,p,now);
      if (result) this.receive(result);
    }
    return true;
  }
  update(active,head,vr,now) {
    const ms=now*1000;
    if (!this.net.connected && active) {
      if (!this.wasActive) this.local.schedule(ms);
      this.local.tick(ms);
    }
    this.wasActive=active;
    if (this.waiting && ms>this.waitUntil) this.waiting=false;
    const show=active && !this.on && nearGenerator(head);
    this.panel.style.display=show&&!vr?'block':'none'; this.vr.visible=show&&vr;
    if (!show || ms<this.nextDraw) return;
    this.nextDraw=ms+40;
    const c=this.ctx, elapsed=this.challenge ? ms-this.challenge.start : 0;
    if (this.challenge && elapsed>15000) {this.challenge=null; this.waiting=false;}
    const phase=phaseAt(elapsed), target=this.challenge?.target||.65;
    c.fillStyle='#151918'; c.fillRect(0,0,300,38);
    c.fillStyle='#708b58'; c.fillRect((target-.12)*300,7,72,24);
    if (this.challenge) {c.fillStyle='#f4e8c6'; c.fillRect(phase*296,3,4,32);}
    this.texture.needsUpdate=true;
    const hint=this.challenge?'Press E / trigger in the green zone': 'Press E / trigger to repair';
    this.label.textContent='GENERATOR '+this.progress+'/3 · '+(ms<this.messageUntil?this.message:hint);
    // The same timing bar is visible on the headset without moving the view.
    if (vr) {
      c.fillStyle='#151918'; c.fillRect(0,0,300,38);
      c.fillStyle='#708b58'; c.fillRect((target-.12)*300,5,72,14);
      if (this.challenge) {c.fillStyle='#f4e8c6'; c.fillRect(phase*296,2,4,19);}
      c.fillStyle='#eee6cf'; c.font='11px monospace'; c.fillText('GENERATOR '+this.progress+'/3  '+(this.challenge?'Trigger in green':'Trigger to repair'),5,33);
      this.texture.needsUpdate=true;
    }
  }
}
