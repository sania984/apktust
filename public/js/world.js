// Loads the optimised house, its collision mesh and metadata; provides collision queries (walls, floors, stairs).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshBVH, acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';

THREE.Mesh.prototype.raycast = acceleratedRaycast;
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;

const BASE = '/assets/house/';

export async function loadWorld(scene, onProgress) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const load = (url, cb) => new Promise((res, rej) => loader.load(url, res, (e) => cb && e.total && cb(e.loaded / e.total), rej));
  const [meta, gltf, col] = await Promise.all([
    fetch(BASE + 'house-meta.json').then((r) => r.json()),
    load(BASE + 'house.glb', onProgress),
    load(BASE + 'house-collision.glb'),
  ]);
  const house = gltf.scene; house.name = 'HOUSE';
  house.traverse((o) => {
    if (!o.isMesh) return;
    o.matrixAutoUpdate = o.userData.dynamic ? true : o.matrixAutoUpdate;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) { if (m.metalness > 0.6) m.metalness = 0.6; m.envMapIntensity = 1; }
    o.frustumCulled = true;
  });
  // static meshes never move: freeze their matrices (saves CPU on Quest)
  for (const n of house.children) if (/^STATIC_/.test(n.name)) { n.matrixAutoUpdate = false; n.updateMatrix(); }
  scene.add(house);

  // collision BVH
  let colMesh = null; col.scene.traverse((o) => { if (o.isMesh && !colMesh) colMesh = o; });
  const geo = colMesh.geometry; geo.computeBoundsTree(); const bvh = geo.boundsTree;

  return { house, meta, bvh, collisionGeometry: geo };
}

// ---------- collision queries ----------
const _seg = new THREE.Line3(), _box = new THREE.Box3(), _tp = new THREE.Vector3(), _cp = new THREE.Vector3(), _dir = new THREE.Vector3();
const _ray = new THREE.Ray();

/** Push a vertical capsule out of walls/furniture. Returns the horizontal correction [dx,dz]. */
export function pushOut(bvh, x, y, z, radius, bottom, top, iterations = 3) {
  let ox = x, oz = z;
  for (let it = 0; it < iterations; it++) {
    _seg.start.set(ox, y + bottom + radius, oz); _seg.end.set(ox, y + Math.max(bottom + radius, top - radius), oz);
    _box.makeEmpty(); _box.expandByPoint(_seg.start); _box.expandByPoint(_seg.end); _box.min.addScalar(-radius); _box.max.addScalar(radius);
    let moved = false;
    bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(_box),
      intersectsTriangle: (tri) => {
        const d = tri.closestPointToSegment(_seg, _tp, _cp);
        if (d < radius) {
          const depth = radius - d; _dir.copy(_cp).sub(_tp); if (_dir.lengthSq() < 1e-10) return false; _dir.normalize();
          _dir.y = 0; if (_dir.lengthSq() < 1e-6) return false; _dir.normalize();
          _seg.start.addScaledVector(_dir, depth); _seg.end.addScaledVector(_dir, depth); moved = true;
        }
        return false;
      },
    });
    ox = _seg.start.x; oz = _seg.start.z;
    if (!moved) break;
  }
  return [ox - x, oz - z];
}

/** Height of the floor below (x, yFrom, z), or null. */
export function groundHeight(bvh, x, yFrom, z) {
  _ray.origin.set(x, yFrom, z); _ray.direction.set(0, -1, 0);
  const hit = bvh.raycastFirst(_ray, THREE.DoubleSide);
  return hit ? hit.point.y : null;
}

// ---------- STEP 2: contact queries for Gorilla Tag style hands and body ----------
const _sbox = new THREE.Box3(), _sp = new THREE.Vector3(), _sn = new THREE.Vector3(), _cs = new THREE.Line3();
const _cA = new THREE.Vector3(), _cB = new THREE.Vector3();

/** Deepest penetration of a sphere into the house (and the outdoor ground plane y=0). Writes the push-out normal. */
export function sphereContact(bvh, center, radius, outNormal) {
  let best = 0;
  _sbox.min.copy(center).addScalar(-radius); _sbox.max.copy(center).addScalar(radius);
  bvh.shapecast({
    intersectsBounds: (b) => b.intersectsBox(_sbox),
    intersectsTriangle: (tri) => {
      tri.closestPointToPoint(center, _sp);
      const d = _sp.distanceTo(center);
      if (d < radius && radius - d > best) {
        best = radius - d;
        if (d > 1e-5) outNormal.copy(center).sub(_sp).divideScalar(d); else { tri.getNormal(outNormal); }
      }
      return false;
    },
  });
  const plane = radius - center.y;                           // outdoor ground
  if (plane > best) { best = plane; outNormal.set(0, 1, 0); }
  return best;
}

/** Push a capsule (a -> b, radius r) out of the house. Returns the total displacement in `out`. */
export function capsulePush(bvh, a, b, r, out, iterations = 3) {
  out.set(0, 0, 0); _cs.start.copy(a); _cs.end.copy(b);
  for (let it = 0; it < iterations; it++) {
    _sbox.makeEmpty(); _sbox.expandByPoint(_cs.start); _sbox.expandByPoint(_cs.end); _sbox.min.addScalar(-r); _sbox.max.addScalar(r);
    let moved = false;
    bvh.shapecast({
      intersectsBounds: (bx) => bx.intersectsBox(_sbox),
      intersectsTriangle: (tri) => {
        const d = tri.closestPointToSegment(_cs, _cA, _cB);
        if (d < r) {
          _sn.copy(_cB).sub(_cA);
          if (_sn.lengthSq() < 1e-10) tri.getNormal(_sn); else _sn.normalize();
          const depth = r - d; _cs.start.addScaledVector(_sn, depth); _cs.end.addScaledVector(_sn, depth); out.addScaledVector(_sn, depth); moved = true;
        }
        return false;
      },
    });
    const low = Math.min(_cs.start.y, _cs.end.y) - r;           // outdoor ground plane
    if (low < 0) { _cs.start.y -= low; _cs.end.y -= low; out.y -= low; moved = true; }
    if (!moved) break;
  }
  return out;
}
