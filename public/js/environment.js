// Night environment: sky dome, stars, moon, fogged grass garden, gravel path. Everything is procedural (no extra downloads).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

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

export function buildEnvironment(scene, renderer) {
  const NIGHT = new THREE.Color(0x060912);
  scene.background = NIGHT;
  scene.fog = new THREE.FogExp2(0x070b16, 0.028);

  // image based ambient (very dim): gives metals something to reflect and keeps shadows from being pure black
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.13;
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
  const moonLight = new THREE.DirectionalLight(0x7f93c9, 0.32); moonLight.position.set(-30, 45, -60); moonLight.target.position.set(8, 0, -5);
  scene.add(moonLight, moonLight.target);

  // garden ground
  const gc = noiseCanvas(256, '#0e1710', 1, (a) => `rgba(${20 + a * 30 | 0},${40 + a * 60 | 0},${18 + a * 20 | 0},.55)`);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(230, 40), new THREE.MeshStandardMaterial({ map: tex(gc, 90, 90), roughness: 1, metalness: 0, color: 0x9aa59a }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03; ground.name = 'ground'; scene.add(ground);

  // gravel path from the front door
  const pc = noiseCanvas(128, '#1c1a17', 1, (a) => `rgba(${50 + a * 80 | 0},${46 + a * 70 | 0},${40 + a * 60 | 0},.7)`);
  const path = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 16), new THREE.MeshStandardMaterial({ map: tex(pc, 2, 20), roughness: 1, metalness: 0 }));
  path.rotation.x = -Math.PI / 2; path.position.set(5.1, -0.012, -20.5); path.name = 'path'; scene.add(path);

  return { moonLight, sky, stars, ground };
}
