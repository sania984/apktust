// Shared rules for the winter event. Coordinates are on walkable ground.
export const GIFT_SPOTS=[
  [1.9,0,-6.15],[11.65,0,-6.15],[12.3,0,-2.25],[2.55,0,-2.25],
  [5.15,0,-12],[12.3,0,-12],[-2,0,-4.85],[14.9,0,-6.8],[5.15,0,-6.8]
];
export const GIFT_COINS=5, SURVIVAL_COINS=25;
export const STARTER_ITEMS=['basicbeanie','roundsunglasses','bowtie'];
export const ITEM_PRICES={
  elfhat:30,ushanka:20,basicbeanie:0,tophat:25,baseballcap:15,flowercrown:20,
  roundsunglasses:0,boxyglasses:15,bowtie:0,neckscarf:20,WITCH_HAT:35,PARTY_HAT:25,cloche:25
};
export function isOutside(p) {
  return !(p[0]>=0 && p[0]<=16 && p[2]>=-10 && p[2]<=0 && p[1]<7);
}
export function nearGift(p,id) {
  const g=Number.isInteger(id) && GIFT_SPOTS[id];
  return !!g && !!p && p.length>=3 && p.slice(0,3).every(Number.isFinite) &&
    Math.hypot(p[0]-g[0],p[1]-(g[1]+1),p[2]-g[2])<3;
}
export class GiftRound {
  constructor(random=Math.random) {this.random=random;this.reset();}
  reset() {
    const ids=GIFT_SPOTS.map((_,i)=>i);
    for(let i=ids.length-1;i>0;i--){const j=Math.floor(this.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    this.active=new Set(ids.slice(0,6));this.collected=new Set();
  }
  snapshot() {return {t:'winterState',active:[...this.active],collected:[...this.collected]};}
  collect(id,pose) {
    if(!this.active.has(id) || this.collected.has(id) || !nearGift(pose,id)) return false;
    this.collected.add(id);return true;
  }
}
export function coldStep(heat,outside,dt) {
  return Math.max(0,Math.min(100,heat+(outside?-1.35:7)*Math.max(0,Math.min(dt,1))));
}
