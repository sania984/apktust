import * as THREE from 'three';

const FILES={ambient:'ambient.mp3',steps:'steps.mp3',glass:'glass.mp3',snap:'snap.mp3',stinger:'stinger.mp3'};

export class HorrorAudio {
  constructor() {
    this.ctx=null; this.buffers={}; this.loading=null; this.ambient=null; this.steps=null;
    this.lastState=''; this.nextListener=0; this.tmp=new THREE.Vector3(); this.dir=new THREE.Vector3(); this.up=new THREE.Vector3();
  }
  // Call from the Play / Enter VR button gesture so browsers allow audio.
  unlock() {
    if (!this.ctx) {
      const Audio=window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.ctx=new Audio();
      this.master=this.ctx.createGain(); this.master.gain.value=.7; this.master.connect(this.ctx.destination);
      this.loading=Promise.all(Object.entries(FILES).map(async ([key,file])=>{
        try {
          const response=await fetch('/assets/audio/'+file);
          if (!response.ok) throw new Error(response.status);
          this.buffers[key]=await this.ctx.decodeAudioData(await response.arrayBuffer());
        } catch (e) { console.warn('Audio could not load',file,e); }
      })).then(()=>{ if (!this.ambient && this.buffers.ambient) this.ambient=this.play('ambient',null,.12,true); });
    }
    this.ctx.resume().catch(()=>{});
  }
  play(key,pos,volume=1,loop=false) {
    if (!this.ctx || !this.buffers[key]) return null;
    const source=this.ctx.createBufferSource(), gain=this.ctx.createGain();
    source.buffer=this.buffers[key]; source.loop=loop; gain.gain.value=volume;
    let pan=null;
    if (pos) {
      pan=this.ctx.createPanner(); pan.panningModel='equalpower'; pan.distanceModel='inverse';
      pan.refDistance=2; pan.maxDistance=22; pan.rolloffFactor=1.4;
      this.position(pan,pos); source.connect(gain); gain.connect(pan); pan.connect(this.master);
    } else { source.connect(gain); gain.connect(this.master); }
    source.onended=()=>{source.disconnect(); gain.disconnect(); pan?.disconnect();};
    source.start(); return {source,gain,pan};
  }
  position(pan,p) {
    if (pan.positionX) {
      pan.positionX.value=p.x; pan.positionY.value=p.y; pan.positionZ.value=p.z;
    } else pan.setPosition(p.x,p.y,p.z);
  }
  stopSteps() { if (this.steps) { this.steps.source.stop(); this.steps=null; } }
  event(kind,pos) {
    if (kind==='door') this.play('snap',pos,.8);
    if (kind==='window') this.play('glass',pos,.85);
  }
  update(camera,monster,active,now) {
    if (!this.ctx) return;
    if (now>=this.nextListener) {
      this.nextListener=now+.05;
      camera.getWorldPosition(this.tmp); camera.getWorldDirection(this.dir);
      this.up.set(0,1,0).transformDirection(camera.matrixWorld);
      const l=this.ctx.listener;
      if (l.positionX) {
        l.positionX.value=this.tmp.x; l.positionY.value=this.tmp.y; l.positionZ.value=this.tmp.z;
        l.forwardX.value=this.dir.x; l.forwardY.value=this.dir.y; l.forwardZ.value=this.dir.z;
        l.upX.value=this.up.x; l.upY.value=this.up.y; l.upZ.value=this.up.z;
      } else { l.setPosition(this.tmp.x,this.tmp.y,this.tmp.z); l.setOrientation(this.dir.x,this.dir.y,this.dir.z,this.up.x,this.up.y,this.up.z); }
      if (this.steps?.pan) this.position(this.steps.pan,monster.pos);
    }
    const moving=active && monster.ready && monster.moving;
    if (moving && !this.steps) this.steps=this.play('steps',monster.pos,.48,true);
    if (!moving) this.stopSteps();
    if (this.steps) this.steps.source.playbackRate.value=monster.state==='chase' ? 1.25 : .9;
    const state=active ? monster.state : '';
    if (state==='chase' && this.lastState!=='chase') this.play('stinger',monster.pos,.7);
    this.lastState=state;
  }
}
