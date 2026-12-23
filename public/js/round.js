// The server shares the remaining time for multiplayer. Offline games use the same timer.
export const PREP_MS=40000;
export const SURVIVAL_MS=900000;
export class Round {
  constructor() { this.started=false; this.deadline=Infinity; }
  begin() {
    if (this.started) return false;
    this.started=true; this.deadline=performance.now()+PREP_MS; return true;
  }
  sync(remaining) {
    if (!Number.isFinite(remaining)) return;
    this.started=true; this.deadline=performance.now()+Math.max(0,Math.min(PREP_MS,remaining));
  }
  syncSession(remaining) {
    if (!Number.isFinite(remaining)) return;
    this.started=true; this.deadline=performance.now()+remaining-SURVIVAL_MS;
  }
  get left() { return Math.max(0,Math.min(SURVIVAL_MS,SURVIVAL_MS-(performance.now()-this.deadline))); }
  get won() { return this.started && this.left<=0; }
  get clock() {
    const minutes=Math.floor((SURVIVAL_MS-this.left)/3000), hour=12+Math.floor(minutes/60);
    return (hour>12?hour-12:hour)+':'+String(minutes%60).padStart(2,'0')+' PM';
  }
  get seconds() { return this.started ? Math.max(0,Math.ceil((this.deadline-performance.now())/1000)) : 40; }
  get active() { return this.started && performance.now()>=this.deadline; }
}
