export const GENERATOR=[8.2,0,-13.1];
export const PERIOD=1900;
export const phaseAt=(elapsed)=>1-Math.abs(((Math.max(0,elapsed)%PERIOD)/PERIOD)*2-1);
export const nearGenerator=p=>!!p && Math.hypot(p[0]-GENERATOR[0],p[2]-GENERATOR[2])<3 && Math.abs(p[1]-1.5)<2;
export class PowerRound {
  constructor(emit,random=Math.random) {
    this.emit=emit; this.random=random; this.on=true; this.progress=0;
    this.next=Infinity; this.sessions=new Map();
  }
  schedule(now) { this.next=now+35000+this.random()*45000; }
  snapshot() { return {t:'powerState',on:this.on,progress:this.progress}; }
  tick(now) {
    if (this.on && now>=this.next) {
      this.on=false; this.progress=0; this.sessions.clear(); this.emit(this.snapshot());
    }
  }
  start(id,pose,now) {
    if (this.on || !nearGenerator(pose)) return null;
    const s={start:now,target:.52+this.random()*.28};
    this.sessions.set(id,s);
    return {t:'powerChallenge',target:s.target,period:PERIOD};
  }
  hit(id,pose,now) {
    const s=this.sessions.get(id);
    if (!s || this.on || !nearGenerator(pose) || now-s.start>15000) return null;
    this.sessions.delete(id);
    const phase=phaseAt(now-s.start);
    const success=Math.abs(phase-s.target)<=.12;
    this.progress=success ? Math.min(3,this.progress+1) : Math.max(0,this.progress-1);
    if (this.progress===3) {this.on=true; this.schedule(now);}
    this.emit(this.snapshot());
    return {t:'powerResult',success,complete:this.on,progress:this.progress};
  }
}
