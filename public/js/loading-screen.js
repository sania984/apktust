import * as THREE from 'three';

export class LoadingScreen {
  constructor(camera) {
    this.canvas=document.createElement('canvas');this.canvas.width=512;this.canvas.height=320;
    this.ctx=this.canvas.getContext('2d');this.texture=new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace=THREE.SRGBColorSpace;this.texture.magFilter=THREE.NearestFilter;this.texture.minFilter=THREE.NearestFilter;
    this.material=new THREE.MeshBasicMaterial({map:this.texture,transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.22,.76),this.material);
    this.mesh.position.set(0,0,-1.35);this.mesh.renderOrder=20000;this.mesh.visible=false;camera.add(this.mesh);
    this.active=false;this.elapsed=0;this.duration=2.6;this.nextDraw=0;this.onDone=null;
  }
  show(onDone) {
    this.active=true;this.elapsed=0;this.nextDraw=0;this.onDone=onDone;this.mesh.visible=true;this.draw(0);
  }
  draw(progress) {
    const c=this.ctx,w=this.canvas.width,h=this.canvas.height;
    const bg=c.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#09110c');bg.addColorStop(.55,'#061009');bg.addColorStop(1,'#020503');
    c.fillStyle=bg;c.fillRect(0,0,w,h);
    c.strokeStyle='rgba(142,211,143,.16)';c.lineWidth=1;c.strokeRect(8,8,w-16,h-16);
    c.textAlign='center';c.fillStyle='#c4e8c0';c.shadowColor='#78c889';c.shadowBlur=9;
    c.font='bold 27px monospace';c.fillText('HOUSE HORROR',w/2,72);
    c.shadowBlur=0;c.fillStyle='#79b87c';c.font='13px monospace';c.fillText('FIELD NOTE  /  01',w/2,100);
    c.fillStyle='#d2e7cf';c.font='bold 17px monospace';c.fillText('THE FRONT DOOR IS OPEN.',w/2,145);
    c.fillStyle='#a5c7a1';c.font='13px monospace';c.fillText('YOU HAVE 40 SECONDS TO PREPARE.',w/2,174);
    c.fillText('FIND THE GENERATOR. STAY TOGETHER.',w/2,198);
    c.fillStyle='#17251a';c.fillRect(70,230,372,17);c.strokeStyle='#557b57';c.strokeRect(70,230,372,17);
    c.fillStyle='#91d78e';c.fillRect(74,234,364*Math.max(0,Math.min(1,progress)),9);
    c.fillStyle='#80ad80';c.font='12px monospace';c.fillText('ENTERING THE HOUSE',w/2,278);
    c.fillStyle='rgba(0,0,0,.2)';for(let y=0;y<h;y+=4)c.fillRect(0,y,w,1);
    this.texture.needsUpdate=true;
  }
  update(dt) {
    if(!this.active)return;
    this.elapsed+=dt;
    if(this.elapsed>=this.nextDraw){this.nextDraw=this.elapsed+.08;this.draw(this.elapsed/this.duration);}
    const fadeIn=Math.min(1,this.elapsed/.22),fadeOut=Math.min(1,Math.max(0,(this.duration-this.elapsed)/.36));
    this.material.opacity=fadeIn*fadeOut;
    if(this.elapsed>=this.duration){
      this.active=false;this.mesh.visible=false;this.onDone?.();this.onDone=null;
    }
  }
}
