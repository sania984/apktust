// The server shares the remaining time for multiplayer. Offline games use the same timer.
export const PREP_MS=40000;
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
  get seconds() { return this.started ? Math.max(0,Math.ceil((this.deadline-performance.now())/1000)) : 40; }
  get active() { return this.started && performance.now()>=this.deadline; }
}
