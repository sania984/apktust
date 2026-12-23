import {isOutside} from './public/js/winter-rules.js';
// Server-authoritative navigation using the baked house collision graph.
export class ServerMonster {
  constructor(nav,meta,emit,catchPlayer) {
    this.nodes=nav.nodes; this.windows=new Map(nav.windows);
    this.visible=nav.visibleSets || this.nodes.map(n=>new Set(n.visible));
    this.doors=meta.doors; this.windowsMeta=meta.windows; this.metaHide=meta.hideSpots; this.emit=emit; this.catchPlayer=catchPlayer;
    this.model=Math.random()<.5?0:1; this.yaw=0; this.state=0; this.route=[];
    const minX=Math.min(...meta.rooms.map(r=>r.min[0])), maxX=Math.max(...meta.rooms.map(r=>r.max[0]));
    const minZ=Math.min(...meta.rooms.map(r=>r.min[1])), maxZ=Math.max(...meta.rooms.map(r=>r.max[1]));
    this.outside=this.nodes.filter(n=>n.y<.2 &&
      (n.x<minX-.6 || n.x>maxX+.6 || n.z<minZ-.6 || n.z>maxZ+.6) &&
      Math.hypot(n.x-3.2,n.z+4.4)>7);
    const spawn=this.outside;
    this.at=spawn[Math.floor(Math.random()*spawn.length)] || this.nodes[0];
    this.pos={x:this.at.x,y:this.at.y,z:this.at.z}; this.doorOpen=new Map();
    this.goal=null; this.nextPlan=0; this.nextSense=0; this.until=0; this.retreatUntil=0;
    this.traverse=null; this.noiseTarget=null; this.noiseUntil=0; this.caught=new Set(); this.brokenWindows=new Set();
    this.lookUntil=0; this.searchCount=0;
    this.trails=new Map();
    this.lastSwap=Date.now();
  }
  nearest(p) {
    let best=this.nodes[0],dist=Infinity;
    for (const n of this.nodes) {
      const d=(n.x-p.x)**2+(n.z-p.z)**2+2*(n.y-p.y)**2;
      if (d<dist) { dist=d; best=n; }
    }
    return best;
  }
  playerNode(p) {
    return this.nearest({x:p[0],y:p[1]>3.1?3:0,z:p[2]});
  }
  doorCross(a,b) {
    return this.doors.find(d=>{
      const c=d.center, nx=d.thin==='x'?1:0,nz=1-nx;
      if (Math.abs((a.y+b.y)*.5-d.leaves[0].hinge[1])>.7) return false;
      const u=(a.x-c[0])*nx+(a.z-c[2])*nz,v=(b.x-c[0])*nx+(b.z-c[2])*nz;
      if ((u>0)===(v>0) || Math.abs(u-v)<1e-6) return false;
      const t=u/(u-v), x=a.x+(b.x-a.x)*t-c[0],z=a.z+(b.z-a.z)*t-c[2];
      return Math.abs(x*nz-z*nx)<(d.leaves.length>1?.95:.7);
    });
  }
  path(a,b) {
    const open=[{id:a.id,f:0}], cost=new Map([[a.id,0]]), prev=new Map(), via=new Map(), done=new Set();
    const h=n=>Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z);
    while (open.length) {
      open.sort((x,y)=>y.f-x.f); const {id}=open.pop();
      if (done.has(id)) continue;
      if (id===b.id) {
        const route=[]; let k=id;
        while(k!==a.id) { route.push({node:this.nodes[k],window:via.get(k)}); k=prev.get(k); }
        return route.reverse();
      }
      done.add(id); const n=this.nodes[id];
      const edges=[...n.links.map(to=>({to})),...(this.windows.get(id)||[])];
      for (const e of edges) {
        if (done.has(e.to)) continue;
        const m=this.nodes[e.to], door=e.window?null:this.doorCross(n,m);
        const c=cost.get(id)+Math.hypot(n.x-m.x,n.y-m.y,n.z-m.z)+(e.window?4.6:door&&!this.doorOpen.get(door.id)?2.5:0);
        if (c>=(cost.get(e.to)??Infinity)) continue;
        cost.set(e.to,c); prev.set(e.to,id); via.set(e.to,e.window); open.push({id:e.to,f:c+h(m)});
      }
    }
    return [];
  }
  sees(p) {
    const n=this.playerNode(p), at=this.nearest(this.pos);
    const dx=p[0]-this.pos.x,dz=p[2]-this.pos.z,d=Math.hypot(dx,dz);
    if (d>9 || !this.visible[at.id].has(n.id)) return false;
    if (d>1.7 && (Math.sin(this.yaw)*dx+Math.cos(this.yaw)*dz)/d<.12) return false;
    const door=this.doorCross(at,n);
    return !door || this.doorOpen.get(door.id);
  }
  hidden(p) {
    return this.metaHide.some(s=>!s.blocked && p[0]>s.min[0] && p[0]<s.max[0] &&
      p[2]>s.min[2] && p[2]<s.max[2] && p[1]>s.min[1] && p[1]<s.max[1]+.18);
  }
  photo(p,q,now) {
    if (!p || !q || now<this.retreatUntil) return false;
    const at=this.nearest(this.pos), n=this.playerNode(p);
    if (!this.visible[n.id].has(at.id) || (this.doorCross(n,at) && !this.doorOpen.get(this.doorCross(n,at).id))) return false;
    const [x,y,z,w]=q;
    const forward=[-2*(x*z+w*y),-2*(y*z-w*x),-(1-2*(x*x+y*y))];
    const d=[this.pos.x-p[0],this.pos.y+1.4-p[1],this.pos.z-p[2]], len=Math.hypot(...d);
    if (len>18 || len<.1 || d.reduce((s,v,i)=>s+v*forward[i],0)/len<Math.cos(Math.PI/6)) return false;
    this.retreatUntil=now+30000; this.route=[]; this.traverse=null; this.goal=null; this.state=0;
    this.emit({t:'retreat',duration:30000}); return true;
  }
  noise(p,level,now) {
    if (!p || level<=.08 || Math.hypot(p[0]-this.pos.x,p[2]-this.pos.z)>2+level*12) return;
    this.noiseTarget=this.playerNode(p); this.noiseUntil=now+4000;
  }
  tick(dt,now,players) {
    if (now<this.retreatUntil) return;
    if (this.retreatUntil) {
      const outside=this.outside;
      const n=outside[Math.floor(Math.random()*outside.length)];
      if (n) this.pos={x:n.x,y:n.y,z:n.z};
      this.retreatUntil=0; this.nextPlan=0;
    }
    if (now-this.lastSwap>90000 && [...players.values()].every(p=>!p.pose ||
        Math.hypot(p.pose[0]-this.pos.x,p.pose[2]-this.pos.z)>12)) {
      this.model=1-this.model; this.lastSwap=now;
    }
    if (this.traverse) {
      const t=this.traverse, f=Math.min(1,(now-t.start)/t.duration);
      if (t.kind==='climb') {
        const s=f*f*(3-2*f);
        this.pos={x:t.from.x+(t.to.x-t.from.x)*s,y:t.from.y+(t.to.y-t.from.y)*s+Math.sin(Math.PI*s)*(1.15+Math.abs(t.to.y-t.from.y)*.4),z:t.from.z+(t.to.z-t.from.z)*s};
      }
      if (f>=1) {
        if (t.kind==='break') {
          this.doorOpen.set(t.id,true);
          this.emit({t:'monsterBreak',kind:'door',id:t.id,side:t.side});
        }
        this.traverse=null; this.state=t.resume ?? 4; this.nextPlan=0;
      }
      return;
    }
    if (now>=this.nextSense) {
      this.nextSense=now+300;
      let target=null,dist=Infinity;
      for (const [id,p] of players) {
        if (!p.pose || this.caught.has(id)) continue;
        if (isOutside(p.pose)) {
          const trail=this.trails.get(id)||[], last=trail[trail.length-1];
          if (!last || Math.hypot(p.pose[0]-last.p[0],p.pose[2]-last.p[2])>1) {
            trail.push({p:[...p.pose],at:now,used:false});this.trails.set(id,trail);
          }
          while (trail.length && (trail.length>12 || now-trail[0].at>15000)) trail.shift();
        }
        const d=Math.hypot(p.pose[0]-this.pos.x,p.pose[2]-this.pos.z);
        if (!this.hidden(p.pose) && this.sees(p.pose) && d<dist) {target={id,node:this.playerNode(p.pose)};dist=d;}
        if (p.previousPose) {
          const speed=Math.hypot(p.pose[0]-p.previousPose[0],p.pose[2]-p.previousPose[2])/.3;
          if (speed>.65 && d<Math.min(7,2+speed*1.4)) this.noise(p.pose,Math.min(1,.4+speed*.1),now);
          p.previousPose=[...p.pose];
        } else p.previousPose=[...p.pose];
        if (d<.85 && (!this.hidden(p.pose) || this.state===3) && Math.abs(this.playerNode(p.pose).y-this.pos.y)<.6) {
          const variant=Math.floor(Math.random()*3);
          this.caught.add(id); this.catchPlayer(id,variant);
          this.yaw=Math.atan2(p.pose[0]-this.pos.x,p.pose[2]-this.pos.z);
          this.traverse={kind:'attack',start:now,duration:4000,resume:2}; this.state=7+variant;
          return;
        }
      }
      if (target) { this.goal=target.node; this.state=4; this.lastSeen=now; }
      else if (this.state===4 && now-(this.lastSeen||0)>7000) {this.state=2; this.nextPlan=0;}
      else if (this.noiseUntil>now && this.state!==4) {this.goal=this.noiseTarget;this.state=2;}
      else if (this.state===0 || this.state===1) {
        const at=this.nearest(this.pos);
        const trace=[...this.trails.values()].flat().filter(t=>!t.used && now-t.at<15000 &&
          Math.hypot(t.p[0]-this.pos.x,t.p[2]-this.pos.z)<10)
          .sort((a,b)=>b.at-a.at).find(t=>this.visible[at.id].has(this.playerNode(t.p).id));
        if (trace) {trace.used=true;this.goal=this.playerNode(trace.p);this.state=2;this.nextPlan=0;}
      }
    }
    if (this.goal && Math.hypot(this.goal.x-this.pos.x,this.goal.y-this.pos.y,this.goal.z-this.pos.z)<.15) {
      if (this.state===2 || this.state===3) {
        if (!this.lookUntil) { this.lookUntil=now+2200; this.state=3; this.searchCount++; }
        this.yaw+=dt*.8;
        if (now<this.lookUntil) return;
        this.lookUntil=0;
        const spots=this.metaHide.filter(s=>Math.hypot((s.min[0]+s.max[0])/2-this.pos.x,(s.min[2]+s.max[2])/2-this.pos.z)<5);
        if (this.searchCount<3 && spots.length) {
          const s=spots[Math.floor(Math.random()*spots.length)];
          this.goal=this.nearest({x:(s.min[0]+s.max[0])/2,y:s.min[1],z:(s.min[2]+s.max[2])/2});
          this.nextPlan=0; this.route=[]; return;
        }
      } else if (this.state===0 && !this.lookUntil && Math.random()<.4) {
        this.state=1; this.lookUntil=now+1800;
      }
      if (this.state===1 && now<this.lookUntil) { this.yaw+=dt*.45; return; }
      this.lookUntil=0; this.searchCount=0;
      if (this.state!==4) {this.goal=null; this.route=[];}
    } else if (this.state!==3) this.lookUntil=0;
    if (!this.goal) {
      const choices=this.nodes.filter(n=>Math.hypot(n.x-this.pos.x,n.z-this.pos.z)>3);
      this.goal=choices[Math.floor(Math.random()*choices.length)]; this.state=0; this.nextPlan=0;
    }
    if (!this.goal) return;
    if (now>=this.nextPlan) {
      this.route=this.path(this.nearest(this.pos),this.goal);
      this.nextPlan=now+1200;
    }
    const step=this.route[0]; if (!step) return;
    const n=step.node, dx=n.x-this.pos.x,dz=n.z-this.pos.z,d=Math.hypot(dx,dz);
    if (step.window) {
      const resume=this.state;
      this.route.shift(); this.state=6; this.yaw=Math.atan2(dx,dz);
      this.traverse={kind:'climb',start:now,duration:3900,from:{...this.pos},to:n,resume};
      if (!this.brokenWindows.has(step.window)) {
        this.brokenWindows.add(step.window);
        this.emit({t:'monsterBreak',kind:'window',id:step.window,side:1});
      }
      return;
    }
    const door=this.doorCross(this.pos,n);
    if (door && !this.doorOpen.get(door.id) && d<1.4) {
      this.yaw=Math.atan2(dx,dz);
      if (Math.random()<.5) {
        this.state=5; this.traverse={kind:'break',start:now,duration:5000,id:door.id,side:1}; return;
      }
      this.doorOpen.set(door.id,true); this.emit({t:'monsterInteract',kind:'door',id:door.id,open:true});
    }
    const distance=Math.hypot(dx,n.y-this.pos.y,dz);
    if (distance<.1) {this.route.shift(); return;}
    const speed=this.state===4?3.1:this.state===2?1.65:1.1, t=Math.min(1,speed*dt/distance);
    this.yaw=Math.atan2(dx,dz);
    this.pos.x+=dx*t; this.pos.y+=(n.y-this.pos.y)*t; this.pos.z+=dz*t;
    if (t===1) this.route.shift();
  }
  packet() {
    const b=Buffer.alloc(19); b[0]=4;
    [this.pos.x,this.pos.y,this.pos.z,this.yaw].forEach((v,i)=>b.writeFloatLE(v,1+i*4));
    b[17]=this.state; b[18]=this.model; return b;
  }
}
