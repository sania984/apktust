// Handheld flashlight: a SpotLight + a small body. If assets/models/flashlight.glb exists it is used instead of the built-in shape.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export class Flashlight {
  constructor(scene) {
    this.on = false;
    this.group = new THREE.Group(); this.group.name = 'FLASHLIGHT';
    this.light = new THREE.SpotLight(0xfff0d2, 0, 24, 0.44, 0.55, 1.6); this.light.castShadow = false;
    this.light.position.set(0, 0, -0.07); this.light.target.position.set(0, 0, -3);
    this.group.add(this.light, this.light.target);
    // built-in body (replaced automatically when a real model is supplied)
    this.body = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.5, metalness: 0.6 });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.15, 12), dark); cyl.rotation.x = Math.PI / 2; cyl.position.z = 0.02;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.02, 0.05, 12), dark); head.rotation.x = Math.PI / 2; head.position.z = -0.075;
    this.lens = new THREE.Mesh(new THREE.CircleGeometry(0.031, 12), new THREE.MeshBasicMaterial({ color: 0x222222 })); this.lens.position.z = -0.1; this.lens.rotation.y = Math.PI;
    this.body.add(cyl, head, this.lens); this.group.add(this.body);
    // optional real model: list it in assets/models/manifest.json  ({ "flashlight": "flashlight.glb" })
    fetch('/assets/models/manifest.json').then((r) => r.json()).then((m) => { if (m.flashlight) new GLTFLoader().load('/assets/models/' + m.flashlight, (g) => { this.group.remove(this.body); this.body = g.scene; this.group.add(this.body); }); }).catch(() => {});
    this.set(false);
  }
  set(on) { this.on = on; this.light.intensity = on ? 95 : 0; this.lens.material.color.set(on ? 0xfff6d8 : 0x222222); }
  toggle() { this.set(!this.on); return this.on; }
  attachTo(parent, showBody = true) { parent.add(this.group); this.group.position.set(0, 0, 0); this.group.rotation.set(0, 0, 0); this.body.visible = showBody; this.showBody = showBody; }
}
