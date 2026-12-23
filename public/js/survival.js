import * as THREE from 'three';

export class SurvivalEffects {
  constructor(camera,world,interaction) {
    this.camera=camera; this.world=world; this.interaction=interaction; this.enabled=true; this.level=0; this.mic=null;
    this.cameraMode=false; this.lastPhoto=-Infinity; this.flash=0; this.retreatUntil=0;
    this.caught=false; this.attack=0;
    const mat=new THREE.ShaderMaterial({
      transparent:true,depthTest:false,depthWrite:false,
      uniforms:{time:{value:0},strength:{value:1},flash:{value:0}},
      vertexShader:'varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
      fragmentShader:`
        varying vec2 v; uniform float time; uniform float strength; uniform float flash;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        void main(){
          float n=hash(floor(v*vec2(640.,360.))+floor(time*16.));
          float line=1.-smoothstep(.0,.013,abs(fract(v.y-time*.12)-.5));
          float scan=sin(v.y*800.)*.5+.5;
          float flick=step(.985,hash(vec2(floor(time*3.),2.)));
          vec3 col=mix(vec3(.10,.15,.12),vec3(n),.55);
          gl_FragColor=vec4(mix(col,vec3(1.),flash),max(flash,strength*(.018+n*.035+scan*.018+line*.12+flick*.09)));
        }`
    });
    this.effect=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);
    this.effect.frustumCulled=false; this.effect.renderOrder=10000; camera.add(this.effect);
    this.cameraModel=new THREE.Group(); camera.add(this.cameraModel);
    const body=new THREE.Mesh(new THREE.BoxGeometry(.19,.12,.075),new THREE.MeshStandardMaterial({color:0x20252c}));
    this.cameraModel.add(body); this.cameraModel.position.set(-.23,-.2,-.4); this.cameraModel.visible=false;
    this.tracking={};
    for (const side of ['left','right']) {
      const arm=new THREE.Group(), mat=new THREE.MeshStandardMaterial({color:0x604332});
      const hand=new THREE.Mesh(new THREE.SphereGeometry(1,10,8),mat); hand.scale.set(.055,.045,.08);
      const sleeve=new THREE.Mesh(new THREE.CylinderGeometry(.035,.045,.28,8),mat);
      sleeve.rotation.x=Math.PI/2; sleeve.position.z=.14; arm.add(hand,sleeve);
      camera.add(arm); arm.visible=false; this.tracking[side]={arm,seen:false,lost:0,blend:0};
    }
    this.panel=document.createElement('div'); this.panel.id='survivalPanel'; document.body.append(this.panel);
    this.stamp=document.createElement('div'); this.stamp.id='tapeStamp';
    this.stamp.style.cssText='position:fixed;top:18px;right:18px;z-index:5;color:#cad6bf;font:14px monospace;pointer-events:none;text-shadow:1px 1px #111';
    document.body.append(this.stamp);
    this.screen=document.createElement('div'); this.screen.id='endScreen'; this.screen.className='hidden'; document.body.append(this.screen);
    const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=256;
    this.endCanvas=canvas; this.endTexture=new THREE.CanvasTexture(canvas);
    this.vrEnd=new THREE.Mesh(new THREE.PlaneGeometry(.8,.4),new THREE.MeshBasicMaterial({map:this.endTexture,depthTest:false,depthWrite:false}));
    this.vrEnd.position.z=-.55; this.vrEnd.renderOrder=10002; this.vrEnd.visible=false; camera.add(this.vrEnd);
    this.vrShade=new THREE.Mesh(new THREE.PlaneGeometry(4,4),new THREE.MeshBasicMaterial({color:0x05070d,depthTest:false,depthWrite:false}));
    this.vrShade.position.z=-.6; this.vrShade.renderOrder=10001; this.vrShade.visible=false; camera.add(this.vrShade);
    this.nextMic=0;
  }
  async enableMic() {
    if (this.mic) return true;
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:false},video:false});
      const ctx=new AudioContext(), analyser=ctx.createAnalyser(); analyser.fftSize=512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      this.mic={stream,ctx,analyser,data:new Float32Array(analyser.fftSize)}; await ctx.resume(); return true;
    } catch { return false; }
  }
  disableMic() {
    if (!this.mic) return;
    this.mic.stream.getTracks().forEach(t=>t.stop()); this.mic.ctx.close(); this.mic=null; this.level=0;
  }
  toggleCamera() { this.cameraMode=!this.cameraMode; }
  get cooldown() { return Math.max(0,Math.ceil((this.retreatUntil-performance.now())/1000)); }
  photo(audio) {
    if (!this.cameraMode || this.cooldown) return false;
    this.flash=.18; audio.play('snap',null,.65); return true;
  }
  visibleMonster(head,quat,monster) {
    if (!monster.ready || this.cooldown || !head || !quat) return false;
    const p=new THREE.Vector3(...head), q=new THREE.Quaternion(...quat).normalize();
    const dir=new THREE.Vector3(0,0,-1).applyQuaternion(q);
    const target=monster.pos.clone().add(new THREE.Vector3(0,1.4,0)), delta=target.sub(p), dist=delta.length();
    if (dist>18 || dist<.1 || dir.dot(delta.normalize())<Math.cos(Math.PI/6)) return false;
    const ray=new THREE.Ray(p,delta), hit=this.world.bvh.raycastFirst(ray,THREE.DoubleSide);
    if (hit && hit.distance<dist-.2) return false;
    for (const s of this.interaction.segments()) {
      const vx=delta.x,vz=delta.z,wx=s.bx-s.ax,wz=s.bz-s.az,den=vx*wz-vz*wx;
      if (Math.abs(den)<1e-6) continue;
      const ax=s.ax-p.x,az=s.az-p.z,t=(ax*wz-az*wx)/den,u=(ax*vz-az*vx)/den;
      const y=p.y+t*delta.y;
      if (t>0 && t<dist-.2 && u>=0 && u<=1 && y>=s.y0 && y<=s.y1) return false;
    }
    return true;
  }
  hiding(player,head) {
    return this.world.meta.hideSpots.some(s=>!s.blocked &&
      head.x>s.min[0] && head.x<s.max[0] && head.z>s.min[2] && head.z<s.max[2] &&
      head.y<s.max[1]+.18 && head.y>s.min[1]);
  }
  retreat(duration=30000) { this.retreatUntil=performance.now()+duration; }
  caughtScreen(variant,audio) {
    if (this.caught) return;
    this.caught=true; this.attack=4; this.attackVariant=variant;
    const sound=audio?.play(['snap','stinger','steps'][variant] || 'stinger',null,.8);
    if (sound && variant===2) {
      sound.source.playbackRate.value=.72;
      setTimeout(()=>{ try { sound.source.stop(); } catch {} },4000);
    }
    this.screen.className='attack attack'+variant;
    this.screen.textContent=['Signal lost','Into the darkness','Connection fading'][variant] || 'Signal lost';
    setTimeout(()=>this.end('CAUGHT'),4000);
  }
  end(title) {
    this.screen.className=''; this.screen.replaceChildren();
    const h=document.createElement('h1'); h.textContent=title;
    const b=document.createElement('button'); b.textContent='Return to lobby'; b.onclick=()=>location.reload();
    this.screen.append(h,b);
    const g=this.endCanvas.getContext('2d'); g.fillStyle='#080a10'; g.fillRect(0,0,512,256);
    g.fillStyle='#dce4f7'; g.font='bold 38px sans-serif'; g.textAlign='center'; g.fillText(title,256,105);
    g.font='22px sans-serif'; g.fillText('Press trigger for lobby',256,170); this.endTexture.needsUpdate=true;
    this.ended=true;
  }
  update(dt,now,round,net,player,monster,audio) {
    this.attack=Math.max(0,this.attack-dt);
    const vrAttack=this.attack>0 && player.renderer.xr.isPresenting;
    this.vrEnd.visible=this.vrShade.visible=!!((this.ended || vrAttack) && player.renderer.xr.isPresenting);
    this.vrShade.material.transparent=true;
    this.vrShade.material.opacity=this.ended ? 1 : Math.min(.95,(4-this.attack)*.32);
    if (vrAttack && (!this.nextAttackFrame || now>=this.nextAttackFrame)) {
      this.nextAttackFrame=now+.05;
      const g=this.endCanvas.getContext('2d'), t=1-this.attack/4, v=this.attackVariant;
      g.clearRect(0,0,512,256); g.save();
      g.translate(256+(v===2?t*220:0),128);
      const scale=v===0?1+t*1.5:1-t*.7; g.scale(scale,scale);
      g.fillStyle='#222632'; g.beginPath(); g.ellipse(0,-63,25,32,0,0,Math.PI*2); g.fill();
      g.beginPath(); g.moveTo(-17,-38); g.lineTo(-65,-19); g.lineTo(-92,60);
      g.lineTo(-61,40); g.lineTo(-38,5); g.lineTo(-33,125); g.lineTo(35,125);
      g.lineTo(37,5); g.lineTo(63,43); g.lineTo(91,60); g.lineTo(64,-19); g.lineTo(17,-38); g.fill();
      g.restore(); this.endTexture.needsUpdate=true;
    }
    let interference=0;
    for (const [side,t] of Object.entries(this.tracking)) {
      if (player.renderer.xr.isPresenting && player.hands[side]?.grip.visible) { t.seen=true; t.lost=0; }
      else if (t.seen && player.renderer.xr.isPresenting) t.lost+=dt;
      else { t.seen=false; t.lost=0; }
      if (t.lost>=3 && !t.glitched) { t.glitched=true; audio?.play('snap',null,.15); }
      if (t.lost<3) t.glitched=false;
      t.blend+=((t.lost>=3?1:0)-t.blend)*Math.min(1,dt*5);
      t.arm.visible=t.blend>.02; t.arm.scale.setScalar(Math.max(.01,t.blend));
      t.arm.position.set(side==='left'?-.15:.15,-.34,-.18);
      interference=Math.max(interference,t.blend);
    }
    if (this.mic) {
      this.mic.analyser.getFloatTimeDomainData(this.mic.data);
      const rms=Math.sqrt(this.mic.data.reduce((s,v)=>s+v*v,0)/this.mic.data.length);
      this.level=this.level*.75+Math.min(1,rms*5)*.25;
      if (now>=this.nextMic) { this.nextMic=now+.25; net.sendEvent({t:'mic',level:this.level}); }
    }
    this.flash=Math.max(0,this.flash-dt);
    const reduced=document.body.classList.contains('reduce-effects');
    const u=this.effect.material.uniforms; u.time.value=now; u.strength.value=((this.enabled?1:0)+interference*2)*(reduced?.3:1); u.flash.value=this.flash/.18*(reduced?.25:1);
    this.cameraModel.visible=this.cameraMode;
    const controller=player.renderer.xr.isPresenting && player.hands.right?.ctrl;
    const parent=controller || this.camera;
    if (this.cameraModel.parent!==parent) {
      parent.add(this.cameraModel);
      this.cameraModel.position.set(...(controller ? [0,0,-.14] : [-.23,-.2,-.4]));
    }
    const left=Math.ceil(round.left/1000), time=String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0');
    this.panel.textContent=round.started && round.active ? 'TIME '+round.clock+'   LEFT '+time+'   MIC '+Math.round(this.level*100)+'%   CAM '+(this.cooldown||'READY')+'   PLAYERS '+(net.players.size+1) : '';
    this.stamp.textContent=this.enabled && round.started && !player.renderer.xr.isPresenting ? 'REC  '+round.clock : '';
    if (round.won && !this.caught && !this.victory) { this.victory=true; this.end('SURVIVED'); }
  }
}
