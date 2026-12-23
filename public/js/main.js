// HOUSE HORROR - Step 1 bootstrap
import * as THREE from 'three';
import { CFG, TEST, Q } from './config.js';
import { buildEnvironment, constrainForest } from './environment.js';
import { loadWorld, pushOut, groundHeight } from './world.js';
import { LightManager } from './lights.js';
import { Interaction } from './interact.js';
import { Flashlight } from './flashlight.js';
import { Player } from './player.js';
import { Hud } from './hud.js';
import { NetClient } from './net/client.js';
import { Remotes } from './avatar.js';
import { Monster } from './monster.js';
import { Round } from './round.js';
import { HorrorAudio } from './audio.js';
import { Props } from './props.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status'), bar = $('barfill'), overlay = $('overlay'), btnVR = $('btnVR'), btnPC = $('btnPC');

const renderer = new THREE.WebGLRenderer({ antialias: !Q.has('noaa'), powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.xr.enabled = true; renderer.xr.setFramebufferScaleFactor(CFG.xrScale); renderer.xr.setFoveation(1);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 600);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

buildEnvironment(scene, renderer);
let game = null;

async function boot() {
  try {
    statusEl.textContent = 'Loading house model\u2026';
    const world = await loadWorld(scene, (p) => { bar.style.width = (p * 100).toFixed(0) + '%'; });
    const lights = new LightManager(scene, world.meta.lights, camera, CFG.realLights);
    const interaction = new Interaction(world, lights);
    const player = new Player(renderer, scene, camera, world, interaction);
    const flash = new Flashlight(scene);
    const hud = new Hud(renderer, player, lights);
    // ---- multiplayer movement relay (Step 2). Offline is fine: ?offline=1 or no server -> single player ----
    const remotes = new Remotes(scene);
    const monster = new Monster(scene, world, interaction);
    const round = new Round(), audio = new HorrorAudio();
    let props;
    const myName = CFG.playerName || 'Ape' + (100 + Math.floor(Math.random() * 900));
    const net = new NetClient(myName, {
      join: (id, name) => remotes.add(id, name), leave: (id) => remotes.remove(id),
      pose: (id, t, pose) => remotes.pose(id, t, pose, performance.now() / 1000),
      monster: b => { if (!net.monsterHost && monster.ready) monster.receive(b); },
      round: remaining => {
        if (Number.isFinite(remaining)) round.sync(remaining);
        else if (round.started) net.beginRound();
      },
      gear: state => props?.apply(state),
      monsterInteract: m => {
        const target=interaction.byId(m.id);
        if (m.t==='monsterBreak') {
          if (target?.kind==='door' && m.kind!=='window') target.breakDoor(m.side);
          if (target?.kind==='window' && m.kind==='window') target.breakWindow();
          if (target) audio.event(target.kind,target.center);
          return;
        }
        if (target && target.kind===m.kind) {
          target.setOpen(m.open);
          if (m.t==='worldInteract' && net.monsterHost) monster.noise(target.center,.9);
        }
      }
    });
    props=new Props(scene,interaction,net);
    const pickTarget=(o,d)=>props.pick(o,d,CFG.reach) || interaction.pick(o,d,CFG.reach);
    const activate=(hit,o)=>props.activate(hit) || interaction.activate(hit,o);
    const prompt=hit=>props.prompt(hit) || interaction.promptFor(hit);
    monster.onInteract = (kind,id,open) => net.monsterInteract(kind,id,open);
    monster.onBreak = (id,side) => {
      props.clear('door',id);
      net.monsterBreak(id,side);
      const d=interaction.byId(id); if (d) audio.event('door',d.center);
    };
    monster.onWindowBreak = id => {
      props.clear('window',id);
      net.monsterBreak(id,1,'window');
      const w=interaction.byId(id); if (w) audio.event('window',w.center);
    };
    const beginPlay=()=>{
      audio.unlock();
      if (round.begin()) net.beginRound();
    };
    renderer.domElement.addEventListener('pointerdown',()=>audio.unlock());
    interaction.onAction = (pos,hit) => {
      if (net.monsterHost) monster.noise(pos,.9);
      if (hit.kind==='door' || hit.kind==='window') net.worldInteract(hit.kind,hit.target.id,hit.target.open);
    };
    monster.start().catch(e => console.error('Monster initialization failed',e));
    if (!Q.has('offline') && !Q.has('test-offline')) net.connect();
    hud.extra = () => [`stance ${player.stance}  speed ${player.loco.speed.toFixed(1)}`, `net ${net.connected ? 'id ' + net.id + ', ' + (net.players.size + 1) + ' players' : 'offline'}`];
    game = { THREE, scene, camera, renderer, world, lights, interaction, player, flash, hud, net, remotes, monster, round, audio, loco: player.loco };

    // start state: a few lamps on near the spawn, the rest off (dark house); flashlight in hand
    const sp = world.meta.spawn;
    player.teleport(sp.position[0], sp.position[1], sp.position[2], sp.yaw || 0); player.spawn.set(sp.position[0], sp.position[1], sp.position[2]);
    ['Level_0_UpToBlock-01-00', 'Level_0_LivingDiningRoom'].forEach((r) => lights.setRoom(r, true));
    lights.update(0, true);
    flash.attachTo(camera, false); flash.group.position.set(0.1, -0.1, 0);

    // ---- desktop interaction ----
    const aimRay = () => { const o = player.headWorld(new THREE.Vector3()); const d = new THREE.Vector3(); camera.getWorldDirection(d); return [o, d]; };
    player.onKey = (code) => {
      if (renderer.xr.isPresenting) return;
      if (code === 'KeyF') flash.toggle();
      else if (code === 'KeyQ') props.toggle();
      else if (code === 'KeyL') { const any = lights.fixtures.some((f) => f.on); lights.setAll(!any); }
      else if (code === 'KeyH') $('help').classList.toggle('hidden');
      else if (code === 'KeyE' || code === 'Click') { const [o, d] = aimRay(); activate(pickTarget(o,d),o); }
    };

    // ---- VR interaction: right trigger = interact, left trigger = flashlight ----
    player.onConnected = (hand, ctrl, grip) => {
      if (hand === 'left') { flash.attachTo(ctrl); hud.attachWrist(grip); }
      if (hand === 'right') ctrl.addEventListener('squeezestart',()=>props.toggle());
    };
    player.onSelect = (hand, ctrl) => {
      if (hand === 'left') { flash.toggle(); player.haptic('left', 0.2, 25); return; }
      const o = new THREE.Vector3(), d = new THREE.Vector3(0, 0, -1); ctrl.getWorldPosition(o); d.transformDirection(ctrl.matrixWorld);
      const hit = pickTarget(o,d);
      if (activate(hit, player.headWorld(new THREE.Vector3()))) player.haptic('right', 0.6, 60);
    };
    renderer.xr.addEventListener('sessionstart', () => { beginPlay(); $('cross').style.display = 'none'; player.enterVR(); flash.attachTo(player.hands.left ? player.hands.left.ctrl : camera, !!player.hands.left); const s = renderer.xr.getSession(); try { s.supportedFrameRates && s.updateTargetFrameRate(s.supportedFrameRates.includes(CFG.frameRate) ? CFG.frameRate : s.supportedFrameRates[0]); } catch (e) { /* ignore */ } });
    renderer.xr.addEventListener('sessionend', () => { flash.attachTo(camera, false); flash.group.position.set(0.1, -0.1, 0); });

    // ---- main loop ----
    const clock = new THREE.Clock(); const tmpO = new THREE.Vector3(), tmpD = new THREE.Vector3();
    let monsterNetTimer=0, wasHost=true;
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      player.update(dt); constrainForest(player.rig,player.headWorld(tmpO)); interaction.update(dt); lights.update(dt);
      const nowS = performance.now() / 1000; net.tick(dt, nowS, player.poseArray()); remotes.update(nowS);
      const active=round.active, status=$('roundStatus');
      props.updateHeld(camera,renderer.xr.isPresenting ? player.hands.right : null);
      const label=round.started && !active ? 'Prepare for the monster  ·  '+round.seconds+'s' : '';
      if (status.textContent!==label) status.textContent=label;
      status.classList.toggle('hidden',!label || renderer.xr.isPresenting);
      hud.roundStatus=label ? 'Prepare  '+round.seconds+'s' : '';
      if (monster.actor) monster.actor.root.visible=active && monster.ready;
      if (monster.ready && active) {
        const host=net.monsterHost;
        if (host) {
          if (!wasHost) { monster.goal=null; monster.state='patrol'; monster.history.clear(); }
          const people=[];
          if (monster.scan+dt>=.2) {
            const head=player.headWorld(new THREE.Vector3());
            const floor=Math.max(0,groundHeight(world.bvh,head.x,head.y-.12,head.z) ?? 0);
            people.push({id:'local',head,floor,hidden:player.stance==='crawl'});
            for (const [id,r] of remotes.map) {
              const snaps=r.buf.snaps, p=snaps[snaps.length-1]?.p;
              if (!p) continue;
              const h=new THREE.Vector3(p[0],p[1],p[2]);
              const f=Math.max(0,groundHeight(world.bvh,h.x,h.y-.12,h.z) ?? 0);
              people.push({id,head:h,floor:f,hidden:h.y-f<.75});
            }
          }
          monster.update(dt,people);
          monsterNetTimer+=dt;
          if (monsterNetTimer>=.1) { monsterNetTimer=0; net.sendMonster(monster.packet()); }
        } else monster.updateRemote(dt);
        wasHost=host;
      }
      audio.update(camera,monster,active,nowS);
      // hover prompt / ray colour
      if (!renderer.xr.isPresenting) { const [o, d] = aimRay(); hud.setPrompt(prompt(pickTarget(o,d))); }
      else { const r = player.hands.right; if (r) { r.ctrl.getWorldPosition(tmpO); tmpD.set(0, 0, -1).transformDirection(r.ctrl.matrixWorld); const hit = interaction.pick(tmpO, tmpD, CFG.reach); r.line.material.color.set(hit ? 0xffb35a : 0x8fa3d8); r.line.material.opacity = hit ? 0.95 : 0.5; r.line.scale.z = hit ? hit.dist : CFG.reach; } }
      hud.update(dt);
      renderer.render(scene, camera);
    });

    // ---- start buttons ----
    statusEl.textContent = `Ready \u2014 ${world.meta.stats.triangles.toLocaleString()} triangles, ${world.meta.doors.length} doors, ${world.meta.windows.length} windows, ${world.meta.lights.length} lamps`;
    bar.style.width = '100%'; btnPC.disabled = false;
    btnPC.onclick = () => { beginPlay(); overlay.classList.add('hidden'); $('cross').style.display = 'block'; $('help').style.display = 'block'; renderer.domElement.requestPointerLock && renderer.domElement.requestPointerLock(); };
    if (navigator.xr && await navigator.xr.isSessionSupported('immersive-vr').catch(() => false)) {
      btnVR.disabled = false;
      const enterVR = async () => {
        audio.unlock();
        try {
          const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
          renderer.xr.setReferenceSpaceType('local-floor'); await renderer.xr.setSession(session); overlay.classList.add('hidden');
          session.addEventListener('end', () => overlay.classList.remove('hidden'));
        } catch (e) { statusEl.textContent = 'Could not start VR: ' + e.message; }
      };
      btnVR.onclick = enterVR;
      if (window.getDigitalGoodsService !== undefined) await enterVR();
    } else btnVR.textContent = 'VR NOT AVAILABLE';

    // ---- hooks used by the automated tests (and handy for the next steps) ----
    game.advance = (sec) => { for (let t = 0; t < sec; t += 0.05) { interaction.update(0.05); lights.update(0.05); } };   // test helper: run animations without rendering
    game.pause = () => renderer.setAnimationLoop(null);
    game.collide = { pushOut, groundHeight };
    window.__game = game;
    window.setCam = (x, y, z, tx, ty, tz) => {
      const dx = tx - x, dy = ty - y, dz = tz - z; player.eye = CFG.eye;
      player.enabled = false; player.rig.position.set(x, y - CFG.eye, z); player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      player.rig.rotation.y = player.yaw; camera.rotation.x = player.pitch; camera.position.set(0, CFG.eye, 0); camera.updateMatrixWorld(true); scene.updateMatrixWorld(true);
      lights.update(0, true); renderer.render(scene, camera);
    };
    window.clipY = (y) => { renderer.clippingPlanes = y == null ? [] : [new THREE.Plane(new THREE.Vector3(0, -1, 0), y)]; };
    window.__ready = true;
    if (TEST || Q.has('autostart')) { beginPlay(); overlay.classList.add('hidden'); }
  } catch (err) {
    console.error(err); statusEl.textContent = 'Error: ' + err.message; window.__err = String(err.stack || err);
  }
}
boot();
