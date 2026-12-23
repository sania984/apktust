import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {COSMETICS,cosmeticById,validCosmetic} from './cosmetics-rules.js';

let source;
function loadCosmetics() {
  if (!source) source=new GLTFLoader().loadAsync('/assets/winter/cosmetics.glb').then(g=>{
    g.scene.updateMatrixWorld(true);
    g.scene.traverse(o=>{
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material)?o.material:[o.material]) {
        if (m.map) m.map.magFilter=THREE.NearestFilter;
      }
    });
    return g.scene;
  }).catch(e=>{source=null;throw e;});
  return source;
}

export async function makeCosmetic(id) {
  const item=cosmeticById(id);
  if (!item) return null;
  const scene=await loadCosmetics(), node=scene.getObjectByName(id);
  if (!node) throw Error('Missing cosmetic '+id);
  const clone=node.clone(true);
  node.matrixWorld.decompose(clone.position,clone.quaternion,clone.scale);
  const inner=new THREE.Group(); inner.add(clone); inner.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(inner), size=box.getSize(new THREE.Vector3());
  const center=box.getCenter(new THREE.Vector3());
  const extent=item.kind==='hat'?Math.max(size.x,size.z):size.x;
  if (!(extent>0)) throw Error('Empty cosmetic '+id);
  inner.position.set(-center.x,-(item.kind==='hat'?box.min.y:center.y),-center.z);
  const root=new THREE.Group(), scaled=new THREE.Group();
  scaled.scale.setScalar(item.width/extent); scaled.add(inner); root.add(scaled);
  if (item.kind==='hat') root.position.set(0,.075,0);
  else if (item.kind==='ears') root.position.set(0,.015,0);
  else if (item.kind==='glasses') root.position.set(0,.015,-.115);
  else root.position.set(0,-.19,-.09);
  return root;
}

export class CosmeticsShop {
  constructor(net) {
    this.net=net;
    try {this.selected=localStorage.getItem('houseHorrorCosmetic')||'';} catch {this.selected='';}
    if (!validCosmetic(this.selected)) this.selected='';
    const el=id=>document.getElementById(id);
    this.list=el('shopList'); this.dialog=el('shopDialog');
    el('shopButton').onclick=()=>{this.render();this.dialog.showModal();};
    el('closeShop').onclick=()=>this.dialog.close();
    this.render();
  }
  sync() {this.net.sendEvent({t:'equipCosmetic',item:this.selected});}
  select(id) {
    if (!validCosmetic(id)) return;
    this.selected=id;
    try {localStorage.setItem('houseHorrorCosmetic',id);} catch {}
    this.sync(); this.render();
  }
  render() {
    this.list.replaceChildren();
    for (const item of [{id:'',name:'No cosmetic'},...COSMETICS]) {
      const row=document.createElement('div'), name=document.createElement('span'), button=document.createElement('button');
      row.className='shopRow'; name.textContent=item.name;
      if (item.id) {
        const image=document.createElement('img'); image.src='/assets/winter/shop/'+item.id+'.png';
        image.alt=''; image.width=48; image.height=48; row.append(image);
      }
      button.textContent=this.selected===item.id?'EQUIPPED':'EQUIP';
      button.disabled=this.selected===item.id; button.onclick=()=>this.select(item.id);
      row.append(name,button); this.list.append(row);
    }
  }
}
