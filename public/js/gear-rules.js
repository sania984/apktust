// Shared locations for the hammer rack. Each connected player gets one slot.
export const HAMMER_USES=3;
export const HAMMER_SLOTS=Array.from({length:16},(_,i)=>[
  1.9+(i%4)*.52, .88, -3.45+Math.floor(i/4)*.27
]);
export const GEAR_REACH=3.2;
export function nearPosition(p,q,reach=GEAR_REACH) {
  return Array.isArray(p) && p.length===3 && p.every(Number.isFinite) &&
    Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])<=reach;
}
