// Night environment, forest and fence.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

function noiseCanvas(size, base, vary, speck) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.35; i++) {
    const x = Math.random() * size, y = Math.random() * size, a = Math.random() * vary;
    g.fillStyle = speck(a); g.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 3);
  }
  return c;
}
const tex = (canvas, rx, ry) => { const t = new THREE.CanvasTexture(canvas); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2; return t; };

export const FOREST = { x:8, z:-5, radius:22 };

// Keep both desktop and tracked-head movement inside the forest fence.
export function constrainForest(rig, head) {
  const dx=head.x-FOREST.x, dz=head.z-FOREST.z, d=Math.hypot(dx,dz);
  const limit=FOREST.radius-.3;
  if (d>limit) { rig.position.x-=dx*(1-limit/d); rig.position.z-=dz*(1-limit/d); }
}

function buildForest(scene) {
  let seed=28179;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const group=new THREE.Group(); group.name='Forest'; scene.add(group);
  const dummy=new THREE.Object3D(), up=new THREE.Vector3(0,1,0);
  const posts=[], rails=[], trees=[];
  function beam(list,a,b,width) {
    const v=new THREE.Vector3().subVectors(b,a);
    dummy.position.copy(a).addScaledVector(v,.5);
    dummy.quaternion.setFromUnitVectors(up,v.clone().normalize());
    dummy.scale.set(width,v.length(),width); dummy.updateMatrix(); list.push(dummy.matrix.clone());
  }
  function instance(parent,geo,mat,matrices) {
    const mesh=new THREE.InstancedMesh(geo,mat,matrices.length);
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m)); mesh.instanceMatrix.needsUpdate=true;
    mesh.computeBoundingSphere(); parent.add(mesh);
  }
  for (let i=0;i<72;i++) {
    const a=i/72*Math.PI*2, b=(i+1)/72*Math.PI*2;
    const p=new THREE.Vector3(FOREST.x+Math.cos(a)*FOREST.radius,0,FOREST.z+Math.sin(a)*FOREST.radius);
    const q=new THREE.Vector3(FOREST.x+Math.cos(b)*FOREST.radius,0,FOREST.z+Math.sin(b)*FOREST.radius);
    beam(posts,p,p.clone().add(new THREE.Vector3(0,1.55,0)),.12);
    for (const y of [.55,1.2]) beam(rails,p.clone().setY(y),q.clone().setY(y),.08);
  }
  const wood=new THREE.MeshStandardMaterial({color:0x302a22,roughness:1});
  instance(group,new THREE.BoxGeometry(1,1,1),wood,posts);
  instance(group,new THREE.BoxGeometry(1,1,1),wood,rails);
  for (let i=0;i<440;i++) {
    const a=rand()*Math.PI*2, r=Math.sqrt(15*15+rand()*(47*47-15*15));
    const x=FOREST.x+Math.cos(a)*r,z=FOREST.z+Math.sin(a)*r;
    if ((z< -9 && z> -28 && Math.abs(x-5.1)<2.3) || Math.abs(r-FOREST.radius)<1.5) continue;
    trees.push({x,z,height:5+rand()*5,angle:rand()*Math.PI*2,variant:rand()<.5?0:1,width:.85+rand()*.3});
  }
  // The FBX contains two trees. Normalize each separately and batch by area for frustum culling.
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(url=>/\.(png|jpe?g)(\?.*)?$/i.test(url) ? '/assets/forest/tree.png' : url);
  Promise.all([
    new FBXLoader(manager).loadAsync('/assets/forest/trees.fbx'),
    new THREE.TextureLoader().loadAsync('/assets/forest/tree.png')
  ]).then(([model,texture])=>{
    texture.colorSpace=THREE.SRGBColorSpace; texture.magFilter=THREE.NearestFilter;
    model.updateMatrixWorld(true);
    const geometries=[];
    model.traverse(o=>{
      if (!o.isMesh) return;
      const geo=o.geometry.clone().applyMatrix4(o.matrixWorld);
      geo.computeBoundingBox();
      const box=geo.boundingBox, center=box.getCenter(new THREE.Vector3()), size=box.getSize(new THREE.Vector3());
      if (!(size.y>0)) return;
      geo.translate(-center.x,-box.min.y,-center.z); geo.scale(1/size.y,1/size.y,1/size.y);
      geo.clearGroups(); geometries.push(geo);
    });
    if (!geometries.length) throw new Error('Tree model has no meshes');
    const mat=new THREE.MeshStandardMaterial({map:texture,roughness:1,side:THREE.DoubleSide,alphaTest:.4});
    const batches=new Map();
    for (const t of trees) {
      const variant=t.variant%geometries.length, key=[variant,Math.floor(t.x/12),Math.floor(t.z/12)].join('/');
      if (!batches.has(key)) batches.set(key,{variant,matrices:[]});
      dummy.position.set(t.x,-.04,t.z); dummy.rotation.set(0,t.angle,0);
      dummy.scale.set(t.height*t.width,t.height,t.height*t.width); dummy.updateMatrix();
      batches.get(key).matrices.push(dummy.matrix.clone());
    }
    for (const b of batches.values()) instance(group,geometries[b.variant],mat,b.matrices);
  }).catch(error=>{
    console.warn('Tree model could not load, using temporary trees',error);
    buildFallbackForest(group);
  });
}

function buildFallbackForest(scene) {
  let seed=28179;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const group=new THREE.Group(); group.name='Fallback trees'; scene.add(group);
  const trunks=[], crowns=[], posts=[], rails=[];
  const dummy=new THREE.Object3D(), up=new THREE.Vector3(0,1,0);
  function beam(list,a,b,width) {
    const v=new THREE.Vector3().subVectors(b,a);
    dummy.position.copy(a).addScaledVector(v,.5);
    dummy.quaternion.setFromUnitVectors(up,v.clone().normalize());
    dummy.scale.set(width,v.length(),width); dummy.updateMatrix(); list.push(dummy.matrix.clone());
  }
  function instance(geo,mat,matrices) {
    const mesh=new THREE.InstancedMesh(geo,mat,matrices.length);
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m)); mesh.instanceMatrix.needsUpdate=true;
    group.add(mesh);
  }
  for (let i=0;i<620;i++) {
    const a=rand()*Math.PI*2, r=Math.sqrt(15*15+rand()*(47*47-15*15));
    const x=FOREST.x+Math.cos(a)*r,z=FOREST.z+Math.sin(a)*r;
    // Leave the front path clear and keep trunks off the fence.
    if ((z< -9 && z> -28 && Math.abs(x-5.1)<2.3) || Math.abs(r-FOREST.radius)<.9) continue;
    const h=5+rand()*5, w=.17+rand()*.22;
    dummy.position.set(x,h*.5,z); dummy.rotation.set(0,rand()*6.28,0);
    dummy.scale.set(w,h,w); dummy.updateMatrix(); trunks.push(dummy.matrix.clone());
    for (let j=0;j<3;j++) {
      dummy.position.set(x+(rand()-.5)*1.2,h*(.68+j*.14),z+(rand()-.5)*1.2);
      dummy.rotation.set(rand()*.15,rand()*6.28,rand()*.15);
      const s=(2-j*.35)*( .8+rand()*.35 );
      dummy.scale.set(s,s*(.85+rand()*.4),s); dummy.updateMatrix(); crowns.push(dummy.matrix.clone());
    }
  }
  instance(new THREE.CylinderGeometry(.7,1,1,6),new THREE.MeshStandardMaterial({color:0x30251d,roughness:1}),trunks);
  instance(new THREE.IcosahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:0x14251a,roughness:1,flatShading:true}),crowns);
}

export function buildEnvironment(scene, renderer) {
  const NIGHT = new THREE.Color(0x060912);
  scene.background = NIGHT;
  scene.fog = new THREE.FogExp2(0x070b16, 0.035);

  // image based ambient (very dim): gives metals something to reflect and keeps shadows from being pure black
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.07;
  pmrem.dispose();

  // sky dome with vertical gradient
  const sg = new THREE.SphereGeometry(420, 24, 14); const col = []; const p = sg.attributes.position;
  const top = new THREE.Color(0x02030a), hor = new THREE.Color(0x0c1426), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const h = Math.max(0, p.getY(i) / 420); c.copy(hor).lerp(top, Math.pow(h, 0.55)); col.push(c.r, c.g, c.b); }
  sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const sky = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10; sky.name = 'sky'; scene.add(sky);

  // stars
  const N = 900, sp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { const u = Math.random(), v = Math.random() * 0.92 + 0.06, th = u * Math.PI * 2, ph = Math.acos(1 - v); sp[i * 3] = 400 * Math.sin(ph) * Math.cos(th); sp[i * 3 + 1] = 400 * Math.cos(ph); sp[i * 3 + 2] = 400 * Math.sin(ph) * Math.sin(th); }
  const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const stars = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: 0x9aa8d0, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8, depthWrite: false }));
  stars.name = 'stars'; scene.add(stars);

  // moon (sprite with soft glow) + very weak directional light
  const mc = document.createElement('canvas'); mc.width = mc.height = 128; const mg = mc.getContext('2d');
  const grad = mg.createRadialGradient(64, 64, 4, 64, 64, 64); grad.addColorStop(0, '#f2f5ff'); grad.addColorStop(0.18, '#cfd8f2'); grad.addColorStop(0.22, 'rgba(120,140,190,.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  mg.fillStyle = grad; mg.fillRect(0, 0, 128, 128);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), fog: false, transparent: true, depthWrite: false }));
  moon.scale.set(90, 90, 1); moon.position.set(-170, 200, -300); moon.name = 'moon'; scene.add(moon);
  const moonLight = new THREE.DirectionalLight(0x7f93c9, 0.18); moonLight.position.set(-30, 45, -60); moonLight.target.position.set(8, 0, -5);
  scene.add(moonLight, moonLight.target);

  // garden ground
  const gc = noiseCanvas(256, '#0e1710', 1, (a) => `rgba(${20 + a * 30 | 0},${40 + a * 60 | 0},${18 + a * 20 | 0},.55)`);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(230, 40), new THREE.MeshStandardMaterial({ map: tex(gc, 90, 90), roughness: 1, metalness: 0, color: 0x9aa59a }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03; ground.name = 'ground'; scene.add(ground);

  // gravel path from the front door
  const pc = noiseCanvas(128, '#1c1a17', 1, (a) => `rgba(${50 + a * 80 | 0},${46 + a * 70 | 0},${40 + a * 60 | 0},.7)`);
  const path = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 16), new THREE.MeshStandardMaterial({ map: tex(pc, 2, 20), roughness: 1, metalness: 0 }));
  path.rotation.x = -Math.PI / 2; path.position.set(5.1, -0.012, -20.5); path.name = 'path'; scene.add(path);

  buildForest(scene);
  return { moonLight, sky, stars, ground };
}
