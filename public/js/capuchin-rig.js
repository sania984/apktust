import * as THREE from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';

// Clone the hierarchy and bind each skinned mesh to its own cloned bones.
function cloneRig(source) {
  const copy=source.clone(true), map=new Map();
  function pair(a,b) {map.set(a,b);for(let i=0;i<a.children.length;i++) pair(a.children[i],b.children[i]);}
  pair(source,copy);
  source.traverse(a=>{
    if(!a.isSkinnedMesh) return;
    const b=map.get(a), skeleton=a.skeleton.clone();
    skeleton.bones=a.skeleton.bones.map(bone=>map.get(bone));
    b.bind(skeleton,a.bindMatrix);
  });
  return copy;
}

let source;
function load() {
  if (!source) source=(async()=>{
    const base='/assets/player/', manager=new THREE.LoadingManager();
    manager.setURLModifier(u=>/\.(png|jpe?g)(\?.*)?$/i.test(u)?base+'capuchinfurwhite.png':u);
    const [model,fur,face]=await Promise.all([new FBXLoader(manager).loadAsync(base+'capuchin.fbx'),
      new THREE.TextureLoader().loadAsync(base+'capuchinfurwhite.png'),new THREE.TextureLoader().loadAsync(base+'gerfegfeafew.png')]);
    fur.colorSpace=face.colorSpace=THREE.SRGBColorSpace;
    fur.magFilter=face.magFilter=THREE.NearestFilter;
    model.traverse(o=>{
      if (!o.isMesh) return;
      const materials=Array.isArray(o.material)?o.material:[o.material];
      o.material=materials.map(m=>new THREE.MeshStandardMaterial({map:/face/i.test(m.name)?face:fur,roughness:.95}));
      o.frustumCulled=false;
    });
    return model;
  })().catch(e=>{source=null;throw e;});
  return source;
}

function armsOnly(mesh) {
  const geo=mesh.geometry.clone(), indices=[], weights=geo.attributes.skinWeight, skin=geo.attributes.skinIndex;
  const armBone=new Set();
  for(let i=0;i<mesh.skeleton.bones.length;i++) {
    let b=mesh.skeleton.bones[i];
    while(b) {if(b.name==='Bone002'||b.name==='Bone005'){armBone.add(i);break;} b=b.parent;}
  }
  const oldIndex=geo.index, groups=geo.groups.length?geo.groups:[{start:0,count:oldIndex?.count||weights.count,materialIndex:0}];
  geo.clearGroups();
  for(const group of groups) {
    const start=indices.length;
    for(let i=group.start;i<group.start+group.count;i+=3) {
      const tri=[0,1,2].map(j=>oldIndex?oldIndex.getX(i+j):i+j);
      let total=0;
      for(const v of tri) for(let k=0;k<4;k++) {
        const id=[skin.getX(v),skin.getY(v),skin.getZ(v),skin.getW(v)][k];
        if(armBone.has(id)) total+=[weights.getX(v),weights.getY(v),weights.getZ(v),weights.getW(v)][k];
      }
      if(total>1.7) indices.push(...tri);
    }
    if(indices.length>start) geo.addGroup(start,indices.length-start,group.materialIndex);
  }
  geo.setIndex(indices);mesh.geometry=geo;
}

// The source hand meshes have their palms rolled upward relative to the tracked
// hand pose. Rotate each wrist half a turn around its forearm axis after IK.
const HAND_FLIP=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);
export class CapuchinRig {
  static async create(firstPerson) {
    const model=cloneRig(await load());
    return new CapuchinRig(model,firstPerson);
  }
  constructor(model,firstPerson) {
    this.root=new THREE.Group(); const frame=new THREE.Group(), offset=new THREE.Group();
    frame.rotation.y=Math.PI; frame.scale.setScalar(.0011); offset.position.set(0,-470,-100);
    this.root.add(frame);frame.add(offset);offset.add(model);
    this.bones=new Map();this.rest=new Map();this.owned=[];
    model.traverse(o=>{
      if(o.isBone){this.bones.set(o.name,o);this.rest.set(o,o.quaternion.clone());}
      if(firstPerson && o.isSkinnedMesh){armsOnly(o);this.owned.push(o.geometry);}
    });
    // The source faces +Z. After the half-turn, its positive-X arm is the player's left.
    this.chains=[['Bone005','Bone006','Bone021'],['Bone002','Bone003','Bone009']]
      .map(names=>names.map(n=>this.bones.get(n)));
    this.head=this.bones.get('Bone008');
    if(!this.head || this.chains.some(c=>c.some(b=>!b))) throw Error('Unexpected capuchin skeleton');
  }
  aim(bone,child,target) {
    const a=bone.getWorldPosition(new THREE.Vector3()), b=child.getWorldPosition(new THREE.Vector3());
    const from=b.sub(a).normalize(), to=target.clone().sub(a).normalize();
    if(to.lengthSq()<.5) return;
    const delta=new THREE.Quaternion().setFromUnitVectors(from,to);
    const world=bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(delta);
    const parent=bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.copy(parent.multiply(world));bone.updateMatrixWorld(true);
  }
  pose(head,quat,left,right) {
    for(const [bone,q] of this.rest) bone.quaternion.copy(q);
    const e=new THREE.Euler().setFromQuaternion(quat,'YXZ');e.x=0;e.z=0;
    const yaw=new THREE.Quaternion().setFromEuler(e);
    this.root.position.copy(head);this.root.quaternion.copy(yaw);this.root.updateMatrixWorld(true);
    const headDelta=quat.clone().multiply(yaw.clone().invert());
    const hq=this.head.getWorldQuaternion(new THREE.Quaternion()).premultiply(headDelta);
    this.head.quaternion.copy(this.head.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(hq));
    this.head.updateMatrixWorld(true);
    for(let i=0;i<2;i++) {
      const [upper,lower,wrist]=this.chains[i], target=i?right:left;
      const a=upper.getWorldPosition(new THREE.Vector3()), b=lower.getWorldPosition(new THREE.Vector3()), c=wrist.getWorldPosition(new THREE.Vector3());
      const l1=a.distanceTo(b),l2=b.distanceTo(c),dir=target.clone().sub(a),raw=dir.length();
      if(raw<1e-5) continue;
      dir.divideScalar(raw);
      const d=THREE.MathUtils.clamp(raw,Math.abs(l1-l2)+.001,l1+l2-.001);
      const pole=new THREE.Vector3(i?.5:-.5,-.65,.8).applyQuaternion(yaw);
      pole.addScaledVector(dir,-pole.dot(dir)).normalize();
      const along=(l1*l1-l2*l2+d*d)/(2*d), height=Math.sqrt(Math.max(0,l1*l1-along*along));
      const elbow=a.clone().addScaledVector(dir,along).addScaledVector(pole,height);
      this.aim(upper,lower,elbow);this.aim(lower,wrist,target);
      wrist.quaternion.multiply(HAND_FLIP);wrist.updateMatrixWorld(true);
    }
  }
  dispose() {for(const geo of this.owned) geo.dispose();}
}
