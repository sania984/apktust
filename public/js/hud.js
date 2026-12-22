// Performance + prompt HUD. DOM overlay on PC, small canvas "wrist panel" on the left controller in VR.
import * as THREE from 'three';

export class Hud {
  constructor(renderer, player, lights) {
    this.renderer = renderer; this.player = player; this.lights = lights;
    this.el = document.getElementById('hud'); this.promptEl = document.getElementById('prompt'); this.cross = document.getElementById('cross');
    this.fps = 60; this.acc = 0; this.frames = 0; this.last = ''; this.text = '';
    this.canvas = document.createElement('canvas'); this.canvas.width = 320; this.canvas.height = 250; this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.125), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false })); this.panel.renderOrder = 999;
    this.panel.rotation.x = -Math.PI / 3; this.panel.position.set(0, 0.05, 0.09); this.panel.visible = false;
  }
  attachWrist(grip) { grip.add(this.panel); this.panel.visible = true; }
  setPrompt(text) {
    if (text !== this.last) { this.last = text; this.promptEl.textContent = text; this.promptEl.style.display = text && !this.renderer.xr.isPresenting ? 'block' : 'none'; }
  }
  update(dt) {
    this.acc += dt; this.frames++;
    if (this.acc < 0.5) return;
    this.fps = this.frames / this.acc; this.acc = 0; this.frames = 0;
    const info = this.renderer.info, xr = this.renderer.xr.isPresenting, k = xr ? 2 : 1;
    const p = this.player.rig.position, on = this.lights.fixtures.filter((f) => f.on).length;
    const lines = [...(this.roundStatus ? [this.roundStatus] : []), `FPS ${this.fps.toFixed(0)}`, `draw calls ${Math.round(info.render.calls / k)}`, `triangles ${Math.round(info.render.triangles / k / 1000)}k`, `textures ${info.memory.textures}  geo ${info.memory.geometries}`, `lamps on ${on}/${this.lights.fixtures.length}`, `pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`, ...(this.extra ? this.extra() : [])];
    this.text = lines.join('\n'); this.el.textContent = this.text;
    const g = this.ctx; g.fillStyle = 'rgba(5,8,16,.82)'; g.fillRect(0, 0, 320, 250); g.strokeStyle = '#3a4a73'; g.strokeRect(1, 1, 318, 248);
    g.fillStyle = '#b8c6ee'; g.font = '21px monospace'; lines.forEach((l, i) => g.fillText(l, 14, 30 + i * 27)); this.tex.needsUpdate = true;
  }
}
