import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GENERATOR, PERIOD, phaseAt, nearGenerator, PowerRound } from './power-rules.js';

const WIRE_COLORS=['#ee5654','#4ca6ff','#f2cf48','#55d783'];

export class PowerSystem {
  constructor(scene,camera,lights,net,audio) {
    Object.assign(this,{scene,camera,lights,net,audio,on:true,progress:0,challenge:null,waiting:false,mode:'timing',selectedWire:null,connectedWires:[],feedback:''});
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
    this.canvas=document.createElement('canvas'); this.canvas.width=420; this.canvas.height=240; this.ctx=this.canvas.getContext('2d');
    this.texture=new THREE.CanvasTexture(this.canvas); this.texture.colorSpace=THREE.SRGBColorSpace; this.texture.magFilter=THREE.NearestFilter;
    this.vr=new THREE.Mesh(new THREE.PlaneGeometry(.86,.49),new THREE.MeshBasicMaterial({map:this.texture,depthTest:false,transparent:true,side:THREE.DoubleSide}));
    this.vr.position.set(0,-.43,-1.08); this.vr.renderOrder=10003; camera.add(this.vr); this.vr.visible=false;
    this.raycaster=new THREE.Raycaster(); this.wasActive=false; this.nextDraw=0;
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
      if (this.on) {this.challenge=null;this.waiting=false;}
    } else if (m.t==='powerChallenge') {
      this.mode=m.mode==='wires'?'wires':'timing'; this.challenge={target:m.target,start:performance.now(),period:m.period||PERIOD,wires:m.wires||[0,1,2,3]};
      this.selectedWire=null;this.connectedWires=[];this.waiting=false;this.feedback='';
    } else if (m.t==='powerResult') {
      this.challenge=null; this.waiting=false; this.feedback=m.success?'Good timing':'Missed — try again'; this.messageUntil=performance.now()+1400;
    } else if (m.t==='powerWireResult') {
      this.connectedWires=m.connected||[]; this.waiting=false; this.selectedWire=null;
      this.feedback=m.correct?'Wire connected':'Wrong wire — board reset';
      if (m.complete) {this.challenge=null;this.progress=m.progress;this.feedback='Repair complete';this.messageUntil=performance.now()+1800;}
      else this.messageUntil=performance.now()+900;
    }
  }
  pick(o,d,max) {
    if (this.on) return null;
    const p=new THREE.Ray(o,d).intersectBox(this.bounds,new THREE.Vector3());
    return p && p.distanceTo(o)<=max ? {kind:'generator',target:this,dist:p.distanceTo(o)} : null;
  }
  prompt(hit) { return hit?.kind==='generator' ? 'Repair generator' : ''; }
  action(p,mode=this.mode) {
    if (this.on || !nearGenerator(p) || this.waiting) return false;
    if (this.net.connected) {
      this.waiting=true; this.net.sendEvent({t:'powerStart',mode}); this.waitUntil=performance.now()+2500;
    } else {
      const result=this.local.start(1,p,performance.now(),mode);
      if (result) this.receive(result);
    }
    return true;
  }
  wireAction(p,from,to) {
    if (!this.challenge || this.challenge.mode!=='wires' || this.waiting) return;
    if (this.net.connected) {this.waiting=true;this.net.sendEvent({t:'powerWire',from,to});this.waitUntil=performance.now()+2500;}
    else {const result=this.local.wire(1,p,from,to,performance.now());if(result)this.receive(result);}
  }
  pressVR(x,y,p) {
    if (!this.challenge) {
      if (y>=83 && y<=150 && x>=18 && x<207) return this.action(p,'timing');
      if (y>=83 && y<=150 && x>=213 && x<=402) return this.action(p,'wires');
      return true;
    }
    if (this.challenge.mode==='timing') {
      const ms=performance.now(), phase=phaseAt(ms-this.challenge.start), result=this.net.connected?null:this.local.hit(1,p,ms);
      if (this.net.connected) {this.waiting=true;this.net.sendEvent({t:'powerHit'});this.waitUntil=ms+2500;}
      else if(result)this.receive(result);
      return true;
    }
    const row=Math.floor((y-74)/36);
    if(row<0 || row>3) return true;
    if(x<145) {this.selectedWire=row;this.feedback='Choose a matching socket';this.messageUntil=performance.now()+900;return true;}
    if(x>270 && this.selectedWire!==null) {const from=this.selectedWire;this.selectedWire=null;this.wireAction(p,from,row);return true;}
    return true;
  }
  interactVR(origin,direction,head) {
    if(this.on || !nearGenerator(head)) return false;
    if(this.vr.visible) {
      this.vr.updateWorldMatrix(true,false); this.raycaster.set(origin,direction.clone().normalize());
      const hit=this.raycaster.intersectObject(this.vr,false)[0];
      if(hit?.uv) return this.pressVR(hit.uv.x*this.canvas.width,(1-hit.uv.y)*this.canvas.height,head);
    }
    if(this.pick(origin,direction,4)) {this.action(head);return true;}
    return false;
  }
  update(active,head,vr,now) {
    const ms=now*1000;
    if (!this.net.connected && active) {if (!this.wasActive) this.local.schedule(ms);this.local.tick(ms);}
    this.wasActive=active;
    if (this.waiting && ms>this.waitUntil) this.waiting=false;
    if(this.challenge && ms-this.challenge.start>(this.challenge.mode==='wires'?45000:15000)) {
      this.challenge=null;this.waiting=false;this.feedback='Time ran out';this.messageUntil=ms+1200;
    }
    const show=active && !this.on && nearGenerator(head);
    this.panel.style.display=show&&!vr?'block':'none'; this.vr.visible=show&&vr;
    if (!show || ms<this.nextDraw) return;
    this.nextDraw=ms+55;
    const c=this.ctx; c.fillStyle='#101419';c.fillRect(0,0,420,240);c.strokeStyle='#687b5b';c.lineWidth=2;c.strokeRect(3,3,414,234);
    c.fillStyle='#f0e8ce';c.font='bold 19px monospace';c.fillText('GENERATOR  '+this.progress+'/3',18,28);
    if (ms<this.messageUntil) {c.fillStyle='#dfca85';c.font='14px monospace';c.fillText(this.feedback,18,53);}
    if (!this.challenge) {
      c.fillStyle='#bdc8a7';c.font='13px monospace';c.fillText('Choose a repair game',18,67);
      c.fillStyle='#273226';c.fillRect(18,83,189,67);c.fillRect(213,83,189,67);
      c.strokeStyle='#8ea579';c.strokeRect(18,83,189,67);c.strokeRect(213,83,189,67);
      c.fillStyle='#fff0c6';c.font='bold 15px monospace';c.fillText('TIMING',66,110);c.fillText('WIRES',270,110);
      c.font='11px monospace';c.fillText('Stop in the green',35,132);c.fillText('Connect 4 pairs',233,132);
      c.fillStyle='#aab39c';c.font='12px monospace';c.fillText('Trigger the generator, then pick a game',18,185);
    } else if (this.challenge.mode==='timing') {
      const elapsed=ms-this.challenge.start;
      const phase=phaseAt(elapsed),target=this.challenge?.target||.65;
      c.fillStyle='#273126';c.fillRect(18,91,384,53);c.fillStyle='#6b9259';c.fillRect(18+(target-.12)*384,91,92,53);
      if(this.challenge){c.fillStyle='#fbebc7';c.fillRect(18+phase*380,86,5,63);}
      c.fillStyle='#d3dcc7';c.font='13px monospace';c.fillText('DEAD BY DAYLIGHT STYLE: TRIGGER IN GREEN',18,177);
      c.font='12px monospace';c.fillText('A miss costs progress. Complete 3 repairs.',18,198);
    } else {
      c.fillStyle='#b8c5ad';c.font='12px monospace';c.fillText('AMONG US STYLE: MATCH EACH COLORED WIRE',18,54);
      for(let i=0;i<4;i++) {
        const y=76+i*36, color=WIRE_COLORS[i];
        if(this.connectedWires.includes(i)) {
          const dest=this.challenge.wires[i], y2=76+dest*36;
          c.strokeStyle=color;c.lineWidth=4;c.beginPath();c.moveTo(65,y+10);c.lineTo(355,y2+10);c.stroke();
        }
        c.fillStyle=color;c.beginPath();c.arc(49,y+10,9,0,Math.PI*2);c.fill();
        c.fillStyle=color;c.beginPath();c.arc(370,y+10,9,0,Math.PI*2);c.fill();
        c.fillStyle=this.selectedWire===i?'#fff6b6':'#c8cfbf';c.font='12px monospace';c.fillText('L'+(i+1),68,y+14);c.fillText('R'+(i+1),383,y+14);
      }
      c.fillStyle='#e6dfc8';c.font='12px monospace';c.fillText(this.selectedWire===null?'Select a left wire, then a right socket':`Wire ${this.selectedWire+1}: choose a right socket`,18,225);
    }
    this.texture.needsUpdate=true;
    const hint=this.challenge?.mode==='wires'?'Connect matching colors':this.challenge?'Press E / trigger in the green zone':'Choose Timing or Wires';
    this.label.textContent='GENERATOR '+this.progress+'/3 · '+hint;
  }
}
