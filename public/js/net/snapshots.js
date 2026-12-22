// Smooth remote movement: snapshot interpolation with clock-offset tracking. Pure maths (no three.js) so it can be unit-tested in Node.
// pose = [hx,hy,hz, qx,qy,qz,qw, lx,ly,lz, rx,ry,rz]  (head, head rotation, left hand, right hand; world space)
export const POSE_FLOATS = 13;

export class SnapshotBuffer {
  /** @param delay seconds the remote player is shown "in the past" (absorbs network jitter), @param maxExtrap seconds we may extrapolate */
  constructor(delay = 0.1, maxExtrap = 0.25) { this.delay = delay; this.maxExtrap = maxExtrap; this.snaps = []; this.offset = null; this.teleportDist = 4; }

  /** senderTime/localRecv in seconds. The offset follows the FASTEST packets, so network jitter does not move the player. */
  push(senderTime, localRecv, pose) {
    const off = localRecv - senderTime;
    if (this.offset === null) this.offset = off;
    else if (off < this.offset) this.offset += (off - this.offset) * 0.12;     // follow the fastest packets, but never jump
    else this.offset += (off - this.offset) * 0.003;                          // slow upward drift for clock skew
    const s = { t: senderTime, p: Float32Array.from(pose) };
    const a = this.snaps; let i = a.length; while (i > 0 && a[i - 1].t > s.t) i--; if (i > 0 && a[i - 1].t === s.t) return;
    a.splice(i, 0, s); if (a.length > 60) a.shift();
  }

  /** Writes the pose to show at local time `now` (seconds) into out; returns false when nothing is known yet. */
  sample(now, out) {
    const a = this.snaps; if (!a.length || this.offset === null) return false;
    const rt = now - this.offset - this.delay;
    if (rt <= a[0].t) { out.set(a[0].p); return true; }
    const last = a[a.length - 1];
    if (rt >= last.t) {                                   // ran out of data: extrapolate with the last velocity, then freeze
      out.set(last.p);
      if (a.length > 1) {
        const prev = a[a.length - 2], dt = last.t - prev.t, ex = Math.min(rt - last.t, this.maxExtrap);
        if (dt > 1e-4 && dt < 0.5) for (const k of [0, 1, 2, 7, 8, 9, 10, 11, 12]) out[k] = last.p[k] + (last.p[k] - prev.p[k]) / dt * ex;
      }
      return true;
    }
    let i = 1; while (a[i].t < rt) i++;
    const s0 = a[i - 1], s1 = a[i], f = (rt - s0.t) / (s1.t - s0.t);
    const dx = s1.p[0] - s0.p[0], dy = s1.p[1] - s0.p[1], dz = s1.p[2] - s0.p[2];
    if (dx * dx + dy * dy + dz * dz > this.teleportDist * this.teleportDist) { out.set(f < 0.5 ? s0.p : s1.p); return true; }   // respawn/teleport: no sliding across the map
    for (const k of [0, 1, 2, 7, 8, 9, 10, 11, 12]) out[k] = s0.p[k] + (s1.p[k] - s0.p[k]) * f;
    // rotation: normalised lerp along the short arc
    let q = [s0.p[3], s0.p[4], s0.p[5], s0.p[6]], r = [s1.p[3], s1.p[4], s1.p[5], s1.p[6]];
    if (q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3] < 0) r = r.map((v) => -v);
    const m = [0, 1, 2, 3].map((k) => q[k] + (r[k] - q[k]) * f), l = Math.hypot(...m) || 1;
    out[3] = m[0] / l; out[4] = m[1] / l; out[5] = m[2] / l; out[6] = m[3] / l;
    return true;
  }
}
