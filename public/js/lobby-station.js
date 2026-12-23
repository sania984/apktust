import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {COSMETICS} from './cosmetics-rules.js';
import {ITEM_PRICES} from './winter-rules.js';

// The computer sits in the living room. Its original letter keys remain ray targets.
const ANGLE=-Math.PI/2;
const ORIGIN=new THREE.Vector3(11,.79,-6);
const VIEW=new THREE.Vector3(11,0,-7.37);
const VIEW_YAW=Math.PI;
const BUTTONS={
  name:[34,93,461,88],code:[527,93,463,88],
  create:[34,211,304,82],join:[360,211,304,82],public:[686,211,304,82],
  ready:[34,316,304,82],start:[360,316,304,82],shop:[686,316,304,82],
  settings:[34,421,304,66]
};
const inside=(r,x,y)=>x>=r[0]&&y>=r[1]&&x<=r[0]+r[2]&&y<=r[1]+r[3];

export class LobbyStation {
  constructor(scene,camera,renderer,player,callbacks) {
    Object.assign(this,{scene,camera,renderer,player,callbacks,active:true,page:'lobby',field:'name',replace:true,name:'',code:'',message:'',nextDraw:0,targets:[]});
    this.group=new THREE.Group();this.group.name='Living room lobby station';this.group.position.copy(ORIGIN);this.group.rotation.y=ANGLE;scene.add(this.group);
    const wood=new THREE.MeshStandardMaterial({color:0x503b2c,roughness:.72});
    const metal=new THREE.MeshStandardMaterial({color:0x252b34,roughness:.48,metalness:.55});
    const add=(geo,mat,x,y,z)=>{
      const o=new THREE.Mesh(geo,mat);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;this.group.add(o);return o;
    };
    add(new THREE.BoxGeometry(2.65,.09,1.48),wood,0,-.045,.12);
    for(const x of [-1.17,1.17]) for(const z of [-.48,.72]) add(new THREE.BoxGeometry(.09,.75,.09),metal,x,-.42,z);
    add(new THREE.BoxGeometry(2.4,.12,.06),metal,0,-.21,-.51);
    // A soft contact shadow anchors the furniture without a costly shadow map in VR.
    const sh=document.createElement('canvas');sh.width=sh.height=64;const sc=sh.getContext('2d');
    const grad=sc.createRadialGradient(32,32,4,32,32,32);grad.addColorStop(0,'rgba(0,0,0,.65)');grad.addColorStop(1,'rgba(0,0,0,0)');
    sc.fillStyle=grad;sc.fillRect(0,0,64,64);
    const shadow=add(new THREE.PlaneGeometry(3.5,2.3),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(sh),transparent:true,depthWrite:false}),0,-.775,.12);
    shadow.rotation.x=-Math.PI/2;shadow.castShadow=false;
    this.frame=new THREE.Group();this.frame.scale.setScalar(.17);this.group.add(this.frame);
    new GLTFLoader().loadAsync('/assets/lobby/computer.glb').then(g=>{
      const model=g.scene;model.position.set(-1.1861,1.546,.005);this.frame.add(model);
      const body=new THREE.MeshStandardMaterial({color:0x20262d,roughness:.42,metalness:.42});
      const keys=new THREE.MeshStandardMaterial({color:0x424b56,roughness:.66});
      const letters=new THREE.MeshStandardMaterial({color:0xbcd1df,emissive:0x26394b,emissiveIntensity:.22});
      const screen=new THREE.MeshStandardMaterial({color:0x101b26,emissive:0x102638,emissiveIntensity:.35});
      model.traverse(o=>{
        // Bring the keyboard and its legends forward from the monitor stand so
        // they stay clear and reachable from the Quest lobby position.
        if (/^(?:keyboard|[A-Z]|ENTER(?:\.001)?|Text(?:\.\d+)?)$/.test(o.name)) o.position.x-=1.05;
        if(!o.isMesh)return;
        if(/^Monitor|^Screens__/.test(o.name)) {o.visible=false;return;}
        const n=o.name, key=n.match(/^([A-Z])__\d+$/)?.[1];
        o.material=key?keys.clone():/^Text/.test(n)?letters:/^Screens/.test(n)?screen:/^ENTER/.test(n)?keys.clone():body;
        o.castShadow=true;o.receiveShadow=true;
        if(key || /^ENTER/.test(n)) {o.userData.key=key||'ENTER';this.targets.push(o);}
      });
    }).catch(e=>console.warn('Computer model could not load',e));
    const bezel=new THREE.Mesh(new THREE.BoxGeometry(.09,.62,1),new THREE.MeshStandardMaterial({color:0x111820,roughness:.38,metalness:.3}));
    bezel.position.set(0,.49,-.08);this.group.add(bezel);
    this.canvas=document.createElement('canvas');this.canvas.width=512;this.canvas.height=300;
    this.ctx=this.canvas.getContext('2d');this.ctx.imageSmoothingEnabled=false;this.ctx.scale(.5,.5);this.texture=new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace=THREE.SRGBColorSpace;this.texture.magFilter=THREE.NearestFilter;this.texture.minFilter=THREE.NearestFilter;this.texture.anisotropy=1;
    this.screen=new THREE.Mesh(new THREE.PlaneGeometry(.90,.52),new THREE.MeshBasicMaterial({map:this.texture,toneMapped:false}));
    this.screen.rotation.y=-Math.PI/2;this.screen.position.set(-.047,.49,-.08);this.group.add(this.screen);this.targets.push(this.screen);
    const stem=new THREE.Mesh(new THREE.BoxGeometry(.075,.20,.09),new THREE.MeshStandardMaterial({color:0x29323d,roughness:.4,metalness:.35}));
    stem.position.set(.01,.13,-.08);this.group.add(stem);
    const base=new THREE.Mesh(new THREE.BoxGeometry(.39,.035,.28),new THREE.MeshStandardMaterial({color:0x343e48,roughness:.48,metalness:.4}));
    base.position.set(.01,.025,-.08);this.group.add(base);
    const glow=new THREE.PointLight(0x66ff55,1.5,3.5,2);glow.position.set(0,.43,.05);this.group.add(glow);this.glow=glow;
    const lamp=new THREE.SpotLight(0xffd5a2,24,5,Math.PI/3,.8,2);
    lamp.position.set(1,2.25,.7);lamp.target.position.set(0,.1,0);
    lamp.castShadow=true;lamp.shadow.mapSize.set(512,512);lamp.shadow.bias=-.0005;
    this.group.add(lamp,lamp.target);this.lamp=lamp;
    const capMat=new THREE.MeshStandardMaterial({color:0x36414c,roughness:.65});
    const keyGeo=new THREE.BoxGeometry(.085,.025,.085);
    const digits='1234567890';
    for(let i=0;i<12;i++) {
      const key=i<10?digits[i]:i===10?'BACKSPACE':'SPACE';
      const o=add(keyGeo,capMat,-.52+i*.095,.018,.51);
      o.userData.key=key;this.targets.push(o);
      const c=document.createElement('canvas');c.width=64;c.height=64;const x=c.getContext('2d');
      x.fillStyle='#d5e6f2';x.font='bold '+(key.length>1?12:32)+'px monospace';x.textAlign='center';x.textBaseline='middle';x.fillText(key==='BACKSPACE'?'DEL':key==='SPACE'?'SPC':key,32,32);
      const label=new THREE.Mesh(new THREE.PlaneGeometry(.07,.07),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false}));
      label.rotation.x=-Math.PI/2;label.position.set(o.position.x,.032,.51);this.group.add(label);
    }
    this.ray=new THREE.Raycaster();this.pointer=new THREE.Vector2();this.tmp=new THREE.Vector3();
    this.icons=new Map();
    for(const item of COSMETICS) {
      const image=new Image();image.onload=()=>{this.nextDraw=0;};image.src='/assets/winter/shop/'+item.id+'.png';this.icons.set(item.id,image);
    }
    renderer.domElement.addEventListener('mousedown',e=>{
      if(!this.active || renderer.xr.isPresenting) return;
      e.preventDefault();e.stopImmediatePropagation();
      const rect=renderer.domElement.getBoundingClientRect();
      this.pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
      this.ray.setFromCamera(this.pointer,camera);this.interact(this.ray.ray.origin,this.ray.ray.direction);
    },true);
    addEventListener('keydown',e=>{
      if(!this.active || renderer.xr.isPresenting || /INPUT|TEXTAREA|BUTTON|SUMMARY/.test(e.target?.tagName||''))return;
      if(e.ctrlKey || e.metaKey || e.altKey)return;
      if(e.key==='Tab' || e.key==='Escape')return;
      e.preventDefault();e.stopImmediatePropagation();
      if(e.key==='Enter')this.key('ENTER');
      else if(e.key==='Backspace')this.key('BACKSPACE');
      else if(e.key===' ')this.key('SPACE');
      else if(e.key.length===1)this.key(e.key.toUpperCase());
    },true);
    this.setView(false);this.draw();
  }
  setView(vr) {
    this.player.enabled=!!vr;this.player.needsPlace=false;
    this.player.rig.position.copy(VIEW);this.player.rig.rotation.set(0,VIEW_YAW,0);
    this.player.yaw=VIEW_YAW;this.player.pitch=-.25;
    if(!vr) {this.camera.position.set(0,1.62,0);this.camera.rotation.set(-.25,0,0);}
    this.player.rig.updateMatrixWorld(true);
  }
  close() {this.active=false;this.player.enabled=true;this.nextDraw=0;}
  open(vr=false) {this.active=true;this.page='lobby';this.setView(vr);this.nextDraw=0;}
  key(key) {
    if(!this.active || this.page!=='lobby')return;
    if(key==='ENTER') {this.commit();this.field=this.field==='name'?'code':'name';this.replace=true;}
    else {
      const prop=this.field;
      if(this.replace) {this[prop]='';this.replace=false;}
      if(key==='BACKSPACE')this[prop]=this[prop].slice(0,-1);
      else if(prop==='code' && /^[A-F0-9]$/.test(key))this.code=(this.code+key).slice(0,8);
      else if(prop==='name' && /^[A-Z0-9 _-]$/.test(key==='SPACE'?' ':key))this.name=(this.name+(key==='SPACE'?' ':key)).slice(0,16);
    }
    this.nextDraw=0;
  }
  commit() {if(this.name.trim())this.callbacks.name(this.name.trim());}
  button(action) {
    if(action==='name' || action==='code') {this.field=action;this.replace=true;return;}
    if(action==='shop') {this.page='shop';this.shopPage=0;return;}
    if(action==='settings') {this.page='settings';return;}
    if(action==='back') {this.page='lobby';return;}
    if(action==='prev') {this.shopPage=Math.max(0,this.shopPage-1);return;}
    if(action==='next') {this.shopPage=Math.min(Math.ceil(COSMETICS.length/4)-1,this.shopPage+1);return;}
    if(action.startsWith('item:')) {this.callbacks.item(action.slice(5));return;}
    if(action==='pixels' || action==='effects' || action==='mic') {this.callbacks.setting(action);return;}
    this.commit();this.message=this.callbacks.action(action,this.code)||'';
  }
  interact(o,d) {
    if(!this.active)return false;
    this.scene.updateMatrixWorld(true);
    this.ray.set(o,d);this.ray.far=4;
    const hit=this.ray.intersectObjects(this.targets,false)[0];
    if(!hit)return false;
    if(hit.object.userData.key) {
      this.key(hit.object.userData.key);
      const mat=hit.object.material;
      if(mat?.emissive) {mat.emissive.setHex(0x287fa0);clearTimeout(hit.object.userData.timer);hit.object.userData.timer=setTimeout(()=>mat.emissive.setHex(0),180);}
    } else if(hit.object===this.screen && hit.uv) {
      const x=hit.uv.x*1024,y=(1-hit.uv.y)*600;
      const buttons=this.page==='lobby'?BUTTONS:this.page==='shop'?this.shopButtons():this.settingButtons();
      for(const [action,r] of Object.entries(buttons))if(inside(r,x,y)){this.button(action);break;}
    }
    this.nextDraw=0;return true;
  }
  shopButtons() {
    const b={back:[34,510,250,62],prev:[350,510,260,62],next:[650,510,340,62]};
    for(let i=0;i<4;i++){const item=COSMETICS[this.shopPage*4+i];if(item)b['item:'+item.id]=[34,95+i*98,956,88];}
    return b;
  }
  settingButtons() {return {pixels:[34,110,956,85],effects:[34,220,956,85],mic:[34,330,956,85],back:[34,510,250,62]};}
  draw() {
    const c=this.ctx,w=1024,h=600,state=this.callbacks.state();
    const bg=c.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#062906');bg.addColorStop(.5,'#004000');bg.addColorStop(1,'#002800');c.fillStyle=bg;c.fillRect(0,0,w,h);
    c.strokeStyle='#0b5811';c.lineWidth=4;c.strokeRect(8,8,w-16,h-16);
    c.fillStyle='rgba(0,0,0,.18)';c.fillRect(16,16,w-32,h-32);
    const text=(s,x,y,size=26,color='#b5ff9b',bold=false)=>{
      c.fillStyle=color;c.font=(bold?'bold ':'')+size+'px monospace';c.shadowColor=color;c.shadowBlur=bold?5:2;c.fillText(String(s).slice(0,78),x,y);c.shadowBlur=0;
    };
    const box=(r,label,sub='',selected=false)=>{
      const [x,y,b,h]=r;
      if(selected){c.fillStyle='rgba(168,255,128,.12)';c.fillRect(x,y,b,h);c.fillStyle='#d5ffbd';c.fillRect(x,y,5,h);}
      text((selected?'> ':'  ')+label,x+14,y+(sub?32:Math.min(h-14,42)),24,selected?'#e1ffd2':'#9be88c',selected);
      if(sub)text(sub,x+14,y+h-15,19,'#70bd69');
    };
    text('HOUSE HORROR  /  ROOM TERMINAL',34,55,30,'#d9ffd0',true);
    if(this.page==='lobby') {
      text('ROOM < '+(state.lobby?'PRIVATE '+state.lobby:'PUBLIC'),34,88,24,'#a2ef91',true);
      box(BUTTONS.name,'NAME <',this.name?'ENTERED NEW NAME: '+this.name:'PRESS ENTER TO CHANGE YOUR NAME',this.field==='name');
      box(BUTTONS.code,'CODE <',this.code||'ENTER AN 8-CHARACTER PRIVATE CODE',this.field==='code');
      for(const [id,label] of Object.entries({create:'CREATE PRIVATE ROOM',join:'JOIN ROOM',public:'PUBLIC ROOM',ready:state.ready?'READY: YES':'READY: NO',start:'START ROUND',shop:'SHOP',settings:'SETTINGS'}))box(BUTTONS[id],label,'',id==='ready'&&state.ready);
      text('CURRENT NAME: '+(this.name||'APE'),34,510,21,'#d5ffd0',true);
      text((state.players||'CONNECTING').toUpperCase().slice(0,65),34,548,19,'#8bdd7a');
      text(this.message||'PRESS ENTER TO SWITCH FIELD   /   POINT AND TRIGGER TO SELECT',34,580,16,'#70bd69');
    } else if(this.page==='shop') {
      const buttons=this.shopButtons();
      for(const [action,r] of Object.entries(buttons)) {
        if(action.startsWith('item:')) {
          const item=COSMETICS.find(i=>i.id===action.slice(5)),img=this.icons.get(item.id);
          box(r,item.name.toUpperCase(),state.owned.has(item.id)?'OWNED':'BUY: '+ITEM_PRICES[item.id]+' COINS');
          if(img?.complete&&img.naturalWidth)c.drawImage(img,r[0]+r[2]-84,r[1]+5,74,74);
        } else box(r,'< '+action.toUpperCase()+' >');
      }
      text('COINS: '+state.coins+'   PAGE '+(this.shopPage+1),34,88,22,'#a2ef91',true);
    } else {
      const b=this.settingButtons();
      box(b.pixels,'PIXELS: '+(state.pixels?'ON':'OFF'));box(b.effects,'REDUCED EFFECTS: '+(state.reduced?'ON':'OFF'));
      box(b.mic,'MICROPHONE: '+(state.mic?'ON':'OFF'));box(b.back,'< BACK');
    }
    c.fillStyle='rgba(0,0,0,.12)';for(let y=0;y<h;y+=5)c.fillRect(0,y,w,1);
    const vignette=c.createRadialGradient(w/2,h/2,h*.2,w/2,h/2,h*.8);vignette.addColorStop(0,'rgba(0,0,0,0)');vignette.addColorStop(1,'rgba(0,0,0,.32)');c.fillStyle=vignette;c.fillRect(0,0,w,h);
    this.texture.needsUpdate=true;
  }
  update(now) {if(this.active && now>=this.nextDraw){this.nextDraw=now+.5;this.draw();}}
}
