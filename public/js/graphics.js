import * as THREE from 'three';

// Desktop shadows and resolution scale down automatically for immersive XR.
export class GraphicsQuality {
  constructor(renderer,scene,house,flash) {
    Object.assign(this,{renderer,scene,house,flash});
    this.level='high';
    try {const saved=localStorage.getItem('houseHorrorGraphics');if(['high','balanced','performance'].includes(saved))this.level=saved;} catch {}
    renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.18;
    renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    house.traverse(o=>{
      if(!o.isMesh)return;
      o.castShadow=true;o.receiveShadow=true;
      for(const m of Array.isArray(o.material)?o.material:[o.material]) if(m.map) {
        m.map.magFilter=THREE.LinearFilter;m.map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
      }
    });
    const fill=new THREE.HemisphereLight(0x9ab7eb,0x483a33,.12);scene.add(fill);
    flash.light.shadow.bias=-.0004;
    this.apply();
    renderer.xr.addEventListener('sessionstart',()=>this.apply());
    renderer.xr.addEventListener('sessionend',()=>this.apply());
  }
  apply() {
    const {renderer,flash}=this,vr=renderer.xr.isPresenting;
    const high=this.level==='high',balanced=this.level==='balanced';
    renderer.shadowMap.enabled=!vr && (high || balanced);
    flash.light.castShadow=renderer.shadowMap.enabled;
    flash.light.shadow.mapSize.set(high?1024:512,high?1024:512);
    if(!vr) {
      renderer.setPixelRatio(Math.min(devicePixelRatio,high?2:balanced?1.35:1));
      renderer.setSize(innerWidth,innerHeight);
      renderer.xr.setFramebufferScaleFactor(high?1:balanced?.85:.7);
    }
  }
  set(level) {
    if(!['high','balanced','performance'].includes(level))return;
    this.level=level;try {localStorage.setItem('houseHorrorGraphics',level);} catch {}
    this.apply();
  }
  update(station) {
    this.flash.light.castShadow=this.renderer.shadowMap.enabled && this.flash.on;
    if(station) station.lamp.castShadow=this.renderer.shadowMap.enabled && station.active;
  }
}
