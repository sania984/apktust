import * as THREE from 'three';

function snowTexture() {
  const c=document.createElement('canvas'); c.width=c.height=64;
  const g=c.getContext('2d'); let seed=8613;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  g.fillStyle='#a7b4c8'; g.fillRect(0,0,64,64);
  for(let i=0;i<800;i++){
    const v=Math.floor(145+rand()*70);
    g.fillStyle='rgb('+v+','+Math.min(255,v+9)+','+Math.min(255,v+20)+')';
    g.fillRect(Math.floor(rand()*64),Math.floor(rand()*64),1+Math.floor(rand()*3),1+Math.floor(rand()*2));
  }
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace;
  t.wrapS=t.wrapT=THREE.RepeatWrapping; t.magFilter=THREE.NearestFilter; t.minFilter=THREE.LinearMipmapLinearFilter;
  return t;
}

function snowfall(scene) {
  let seed=93651;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const count=1400, p=new Float32Array(count*3), s=new Float32Array(count);
  for(let i=0;i<count;i++){
    p[i*3]=8+(rand()-.5)*64; p[i*3+1]=rand()*19; p[i*3+2]=-5+(rand()-.5)*64; s[i]=rand();
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(p,3)); geo.setAttribute('seed',new THREE.BufferAttribute(s,1));
  const mat=new THREE.ShaderMaterial({
    uniforms:{time:{value:0}},transparent:true,depthWrite:false,
    vertexShader:`
      attribute float seed;
      uniform float time;
      varying float alpha;
      void main(){
        vec3 p=position;
        p.y=mod(p.y-time*(.45+seed*.9),19.0);
        p.x+=sin(time*.65+seed*38.0)*.55+sin(time*.22)*.7;
        p.z+=cos(time*.5+seed*20.0)*.35;
        vec4 mv=modelViewMatrix*vec4(p,1.0);
        bool indoors=p.x>-.3 && p.x<16.3 && p.z> -10.3 && p.z<.3 && p.y<7.5;
        alpha=indoors?0.0:clamp(1.0-length(mv.xyz)/27.0,0.0,.75);
        gl_PointSize=clamp((1.3+seed*2.4)*8.0/max(1.0,-mv.z),1.0,5.0);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying float alpha;
      void main(){
        vec2 q=abs(gl_PointCoord-.5);
        if(alpha<.02 || q.x+q.y>.76) discard;
        gl_FragColor=vec4(.64,.73,.88,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const points=new THREE.Points(geo,mat); points.frustumCulled=false; points.name='Snowfall'; scene.add(points);
  return mat;
}

function unpack(s,T) {
  const raw=atob(s), bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
  return new T(bytes.buffer);
}

async function decorations(scene) {
  const [data,atlas]=await Promise.all([
    fetch('/assets/winter/decor.json').then(r=>{if(!r.ok) throw Error('Winter decorations unavailable');return r.json();}),
    new THREE.TextureLoader().loadAsync('/assets/winter/atlas.png')
  ]);
  atlas.colorSpace=THREE.SRGBColorSpace; atlas.magFilter=THREE.NearestFilter;
  const material=new THREE.MeshStandardMaterial({map:atlas,roughness:1,side:THREE.DoubleSide});
  const parts={};
  for(const [name,meshes] of Object.entries(data)) parts[name]=meshes.map(m=>{
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(unpack(m.p,Float32Array),3));
    if(m.n) g.setAttribute('normal',new THREE.BufferAttribute(unpack(m.n,Float32Array),3));
    if(m.uv) g.setAttribute('uv',new THREE.BufferAttribute(unpack(m.uv,Float32Array),2));
    if(m.idx) g.setIndex(new THREE.BufferAttribute(unpack(m.idx,Uint32Array),1));
    if(!m.n) g.computeVertexNormals();
    return g;
  });
  const group=new THREE.Group(); group.name='Winter decorations'; scene.add(group);
  function place(name,x,y,z,height,angle=0) {
    const obj=new THREE.Group(); obj.position.set(x,y,z); obj.rotation.y=angle; obj.scale.setScalar(height);
    for(const geo of parts[name]||[]) obj.add(new THREE.Mesh(geo,material));
    group.add(obj);
  }
  place('tree',9,0,-7,1.95,.4);
  place('gift',8.45,0,-6.8,.32,.8); place('gift',9.45,0,-6.7,.26,2);
  place('tree',10.6,0,-15,3.1,1.1);
  place('gift',10,0,-14.6,.48,.2); place('gift',11.2,0,-14.7,.38,2);
  place('snowman',12,0,-13.8,1.45,.4);
  place('cane',3.8,0,-10.8,.95,.3); place('cane',6.4,0,-10.8,.95,-.3);
  place('stocking',1.3,1.4,-5.5,.36,.3);
}

export class WinterScene {
  constructor(scene,environment) {
    scene.background.set(0x02040a); scene.fog.color.set(0x030610); scene.fog.density=.045;
    scene.environmentIntensity=.025; environment.moonLight.intensity=.08;
    environment.stars.material.opacity=.35;
    const texture=snowTexture(), ground=environment.ground;
    texture.repeat.set(90,90); ground.material.map=texture; ground.material.color.set(0xa9b6c9);
    ground.material.needsUpdate=true;
    const path=scene.getObjectByName('path');
    if(path) {
      const t=texture.clone();t.repeat.set(2,18);t.needsUpdate=true;
      path.material.map=t;path.material.color.set(0x778397);path.material.needsUpdate=true;
    }
    // Low snow drifts along the garden, leaving the entrance clear.
    let seed=4872;
    const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    const matrices=[], o=new THREE.Object3D();
    for(let i=0;i<190;i++){
      const x=8+(rand()-.5)*48,z=-5+(rand()-.5)*48;
      if((x>-.7&&x<16.7&&z>-10.7&&z<.7)||(Math.abs(x-5.1)<2&&z< -9&&z> -29)) continue;
      o.position.set(x,-.045,z);o.rotation.y=rand()*Math.PI;
      o.scale.set(.4+rand()*1.1,.045+rand()*.10,.4+rand()*1.2);o.updateMatrix();matrices.push(o.matrix.clone());
    }
    const driftGeo=new THREE.IcosahedronGeometry(1,2), pos=driftGeo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),z=pos.getZ(i), k=1+.17*Math.sin(8*x+3*z)*Math.cos(7*z-2*x);
      pos.setX(i,x*k);pos.setZ(i,z*k);
    }
    driftGeo.computeVertexNormals();
    const driftMap=texture.clone();driftMap.repeat.set(1,1);driftMap.needsUpdate=true;
    const drift=new THREE.InstancedMesh(driftGeo,
      new THREE.MeshStandardMaterial({map:driftMap,color:0xa9b6c9,roughness:1,flatShading:true}),matrices.length);
    matrices.forEach((m,i)=>drift.setMatrixAt(i,m));scene.add(drift);
    this.snow=snowfall(scene);
    decorations(scene).catch(e=>console.warn('Winter decorations could not load',e));
  }
  update(now) {this.snow.uniforms.time.value=now;}
}
