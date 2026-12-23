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
  start(id,pose,now,mode='timing') {
    if (this.on || !nearGenerator(pose)) return null;
    mode=mode==='wires'?'wires':'timing';
    const s={start:now,target:.52+this.random()*.28,mode,connected:new Set()};
    if (mode==='wires') {
      s.wires=[0,1,2,3];
      for(let i=3;i>0;i--) {const j=Math.floor(this.random()*(i+1));[s.wires[i],s.wires[j]]=[s.wires[j],s.wires[i]];}
    }
    this.sessions.set(id,s);
    return {t:'powerChallenge',mode:s.mode,target:s.target,period:PERIOD,wires:s.wires};
  }
  hit(id,pose,now) {
    const s=this.sessions.get(id);
    if (!s || s.mode!=='timing' || this.on || !nearGenerator(pose) || now-s.start>15000) return null;
    this.sessions.delete(id);
    const phase=phaseAt(now-s.start);
    const success=Math.abs(phase-s.target)<=.12;
    this.progress=success ? Math.min(3,this.progress+1) : Math.max(0,this.progress-1);
    if (this.progress===3) {this.on=true; this.schedule(now);}
    this.emit(this.snapshot());
    return {t:'powerResult',success,complete:this.on,progress:this.progress};
  }
  wire(id,pose,from,to,now) {
    const s=this.sessions.get(id);
    if (!s || s.mode!=='wires' || this.on || !nearGenerator(pose) || now-s.start>45000 ||
        !Number.isInteger(from) || !Number.isInteger(to) || from<0 || from>3 || to<0 || to>3) return null;
    const correct=s.wires[from]===to;
    if (correct) s.connected.add(from); else s.connected.clear();
    const complete=s.connected.size===4;
    if (complete) {
      this.sessions.delete(id); this.progress=Math.min(3,this.progress+1);
      if (this.progress===3) {this.on=true;this.schedule(now);}
      this.emit(this.snapshot());
    }
    return {t:'powerWireResult',correct,connected:[...s.connected],complete,progress:this.progress};
  }
}
