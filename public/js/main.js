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
import { SurvivalEffects } from './survival.js';
import { TapePass } from './tape-pass.js';
import { PowerSystem } from './power.js';
import { addWeathering, Haunt } from './weathering.js';
import { WinterScene } from './winter.js';
import { CosmeticsShop } from './cosmetics.js';
import { WinterGame } from './winter-game.js';
import { HouseEvents } from './weathering.js';
import { cosmeticById } from './cosmetics-rules.js';
import { LobbyStation } from './lobby-station.js';
import { GraphicsQuality } from './graphics.js';
import { LoadingScreen } from './loading-screen.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status'), bar = $('barfill'), overlay = $('overlay'), btnVR = $('btnVR'), btnPC = $('btnPC');

const renderer = new THREE.WebGLRenderer({ antialias: !Q.has('noaa'), powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.xr.enabled = true; renderer.xr.setFramebufferScaleFactor(CFG.xrScale); renderer.xr.setFoveation(1);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 600);
const loadingScreen = new LoadingScreen(camera);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const environment=buildEnvironment(scene, renderer);
const winter=new WinterScene(scene,environment);
let game = null;

async function boot() {
  try {
    statusEl.textContent = 'Loading house model\u2026';
    const world = await loadWorld(scene, (p) => { bar.style.width = (p * 100).toFixed(0) + '%'; });
    const lights = new LightManager(scene, world.meta.lights, camera, CFG.realLights);
    const interaction = new Interaction(world, lights);
    const player = new Player(renderer, scene, camera, world, interaction);
    const flash = new Flashlight(scene);
    const graphics=new GraphicsQuality(renderer,scene,world.house,flash);
    const hud = new Hud(renderer, player, lights);
    // ---- multiplayer movement relay (Step 2). Offline is fine: ?offline=1 or no server -> single player ----
    const remotes = new Remotes(scene);
    const monster = new Monster(scene, world, interaction);
    const round = new Round(), audio = new HorrorAudio();
    let breach=null, scareNoticeUntil=0, localScareAt=0;
    const scareHands=new Map();
    monster.onBreach=b=>{breach={id:b.id,kind:b.kind,until:performance.now()+b.duration*1000};};
    monster.onBreachEnd=()=>{breach=null;};
    monster.onScare=()=>{scareNoticeUntil=performance.now()+2600;player.haptic('left',.55,100);player.haptic('right',.55,100);audio.play('snap',monster.pos,.7);};
    const survival=new SurvivalEffects(camera,world,interaction);
    survival.effect.visible=false;
    const tape=new TapePass(renderer);
    let pixel=false, reduced=true, station, inGame=false;
    document.body.classList.add('reduce-effects');
    hud.el.classList.add('hidden');
    let caughtSent=new Set(), cameraButton=false, doorGrab=null;
    let props;
    let power;
    let shop;
    let winterGame, lobbyState=null, ready=false;
    const canStart=()=>round.started || !net.connected || !!lobbyState && (lobbyState.players.length<=1 || lobbyState.players.every(p=>p.ready));
    let savedName='';try {savedName=localStorage.getItem('houseHorrorName')||'';} catch {}
    const myName = CFG.playerName || savedName || 'Ape' + (100 + Math.floor(Math.random() * 900));
    const net = new NetClient(myName, {
      lobbyState: state=>{
        $('playerList').textContent='Players '+state.players.length+' | '+state.players.map(p=>p.name+(p.id===state.host?' (host)':'')+(p.ready?' [Ready]':' [Waiting]')+(p.cosmetic?' '+(cosmeticById(p.cosmetic)?.name||''):'')).join(', ');
        lobbyState=state;
        $('startButton').disabled=state.host!==net.id || !canStart();
      },
      lobby: code => {
        ready=false; lobbyState=null; $('readyButton').textContent='READY';
        shop?.sync();
        $('lobbyStatus').textContent=code ? 'Private server code: '+code : 'Public lobby';
        $('copyInvite').classList.toggle('hidden',!code);
      },
      status: state => {
        const messages={disconnected:'Disconnected. Reconnecting…',notFound:'Lobby not found. Check the code.',full:'Lobby is full.'};
        if (messages[state]) {
          $('lobbyStatus').textContent=messages[state];
          $('copyInvite').classList.add('hidden');
        }
      },
      join: (id, name) => remotes.add(id, name), leave: (id) => remotes.remove(id),
      cosmetic: (id,item) => remotes.equip(id,item),
      rename: (id,name) => remotes.rename(id,name),
      pose: (id, t, pose) => remotes.pose(id, t, pose, performance.now() / 1000),
      monster: b => { if (monster.ready) monster.receive(b); },
      round: (remaining,session) => {
        if (Number.isFinite(session)) round.syncSession(session);
        else if (Number.isFinite(remaining)) round.sync(remaining);
        else if (round.started) net.beginRound();
      },
      event: m => {
        if (m.t.startsWith('power')) power?.receive(m);
        if (m.t.startsWith('winter')) winterGame?.receive(m);
        if (m.t==='monsterBreach') breach={id:m.id,kind:m.kind,until:performance.now()+(m.duration||10000)};
        if (m.t==='monsterScare') {
          breach=null;
          scareNoticeUntil=performance.now()+(m.duration||2600);
          if(m.player===net.id){player.haptic('left',.55,100);player.haptic('right',.55,100);audio.play('snap',monster.pos,.7);}
        }
        if (m.t==='retreat') {
          survival.retreat(m.duration);
          if (!net.connected) {
            const outside=monster.nav.nodes.filter(n=>n.y<.25 && Math.hypot(n.x-5,n.z+5)>13);
            const n=outside[Math.floor(Math.random()*outside.length)];
            if (n) monster.pos.set(n.x,n.y,n.z);
            monster.state='patrol'; monster.goal=null; monster.route=[];
          }
        }
        if (m.t==='caught') survival.caughtScreen(m.variant,audio);
      },
      gear: state => props?.apply(state),
      monsterInteract: m => {
        const target=interaction.byId(m.id);
        if (m.t==='monsterBreak') {
          if(breach?.id===m.id)breach=null;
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
    shop=new CosmeticsShop(net);
    winterGame=new WinterGame(scene,camera,net,shop,audio);
    $('playerName').value=myName;
    $('playerName').onchange=()=>{
      const name=$('playerName').value.replace(/[^\p{L}\p{N} _-]/gu,'').trim().slice(0,16)||myName;
      $('playerName').value=net.name=name;
      if(station) station.name=name;
      try {localStorage.setItem('houseHorrorName',name);} catch {}
      net.sendEvent({t:'setName',name});
    };
    const inviteLink=()=>{
      const url=new URL(location.pathname,location.origin);
      url.searchParams.set('lobby',net.lobby); return url.href;
    };
    $('copyInvite').onclick=async()=>{
      if (!net.connected || !net.lobby || net.lobby==='CREATE') return;
      const link=inviteLink();
      try { await navigator.clipboard.writeText(link); $('lobbyStatus').textContent='Invite link copied · '+net.lobby; }
      catch { window.prompt('Copy this private server link',link); }
    };
    $('makePrivate').onclick=()=>{ $('copyInvite').classList.add('hidden'); $('lobbyStatus').textContent='Creating private server…'; net.switchLobby('CREATE'); };
    $('joinPrivate').onclick=()=>$('joinForm').classList.toggle('hidden');
    $('joinForm').onsubmit=e=>{
      e.preventDefault(); const code=$('lobbyCode').value.trim().toUpperCase();
      if (!/^[A-F0-9]{8}$/.test(code)) { $('lobbyStatus').textContent='Enter an 8-character lobby code.'; return; }
      $('lobbyStatus').textContent='Joining private lobby…'; net.switchLobby(code);
      $('joinForm').classList.add('hidden');
    };
    $('publicLobby').onclick=()=>{ $('copyInvite').classList.add('hidden'); $('lobbyStatus').textContent='Connecting to public lobby…'; net.switchLobby(''); };
    $('readyButton').onclick=()=>{ ready=!ready; $('readyButton').textContent=ready?'READY - ON':'READY'; net.sendEvent({t:'ready',ready}); };
    $('startButton').onclick=()=>$('btnPC').click();
    $('settingsButton').onclick=()=>{
      $('dialogText').textContent='Settings: use the microphone and VHS buttons on the main menu. Camera: R on PC or A on Quest.';
      $('menuDialog').showModal();
    };
    $('creditsButton').onclick=()=>{
      $('dialogText').textContent='House Horror. Models and sound effects supplied with the project.';
      $('menuDialog').showModal();
    };
    $('closeDialog').onclick=()=>$('menuDialog').close();
    props=new Props(scene,interaction,net);
    props.onSwing=()=>player.haptic('right',.65,70);
    power=new PowerSystem(scene,camera,lights,net,audio);
    addWeathering(scene,world.meta);
    const haunt=new Haunt(scene,world,camera,audio);
    const houseEvents=new HouseEvents(lights,audio);
    const pickTarget=(o,d)=>winterGame.pick(o,d,CFG.reach) || power.pick(o,d,CFG.reach) || props.pick(o,d,CFG.reach) || interaction.pick(o,d,CFG.reach);
    const activate=(hit,o)=>hit?.kind==='gift' ? winterGame.action(hit.id,player.headWorld(new THREE.Vector3()).toArray()) : hit?.kind==='generator' ? power.action(player.headWorld(new THREE.Vector3()).toArray()) : props.activate(hit) || interaction.activate(hit,o);
    const prompt=hit=>hit?.kind==='gift' ? 'Collect present - 5 coins' : power.prompt(hit) || props.prompt(hit) || interaction.promptFor(hit);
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
      if (!canStart()) { $('lobbyStatus').textContent='Everyone must press Ready first.';return false; }
      audio.unlock();
      if (!net.connected || net.monsterHost) {
        if (round.begin()) net.beginRound();
      }
      return true;
    };
    const startGame=()=>{
      if(inGame || !beginPlay()) return false;
      inGame=true;station.close();flash.group.visible=true;
      hud.el.classList.remove('hidden');
      survival.effect.visible=true;
      const sp=world.meta.spawn;
      player.teleport(sp.position[0],sp.position[1],sp.position[2],sp.yaw||0);
      if(renderer.xr.isPresenting) player.enterVR();
      else {
        $('cross').style.display='block';$('help').style.display='block';
        renderer.domElement.requestPointerLock?.();
      }
      if(renderer.xr.isPresenting) {
        player.enabled=false;
        loadingScreen.show(()=>{player.enabled=true;});
      }
      overlay.classList.add('hidden');return true;
    };
    $('micButton').onclick=async()=>{
      if (survival.mic) { survival.disableMic(); $('micStatus').textContent='Microphone off.'; }
      else $('micStatus').textContent=await survival.enableMic() ? 'Microphone on. Only volume is shared.' : 'Microphone permission was denied or unavailable.';
      $('micButton').textContent=survival.mic ? 'DISABLE MICROPHONE' : 'ENABLE MICROPHONE';
    };
    $('vhsButton').onclick=()=>{ survival.enabled=!survival.enabled; $('vhsButton').textContent='VHS EFFECTS: '+(survival.enabled?'ON':'OFF'); };
    $('pixelButton').onclick=()=>{pixel=!pixel;$('pixelButton').textContent='PIXELS: '+(pixel?'ON':'OFF');};
    $('reduceButton').onclick=()=>{reduced=!reduced;document.body.classList.toggle('reduce-effects',reduced);$('reduceButton').textContent='REDUCED EFFECTS: '+(reduced?'ON':'OFF');};
    $('graphicsQuality').value=graphics.level;
    $('graphicsQuality').onchange=()=>graphics.set($('graphicsQuality').value);
    station=new LobbyStation(scene,camera,renderer,player,{
      state:()=>({ready,lobby:net.lobby,players:$('playerList').textContent,owned:shop.owned,coins:shop.coins,pixels:pixel,reduced,mic:!!survival.mic}),
      name:name=>{$('playerName').value=name;$('playerName').dispatchEvent(new Event('change'));},
      item:id=>{if(shop.owned.has(id))shop.select(id);else shop.buy(id);},
      setting:action=>$({pixels:'pixelButton',effects:'reduceButton',mic:'micButton'}[action]).click(),
      action:(action,code)=>{
        if(action==='create') {$('makePrivate').click();return 'Creating private lobby';}
        if(action==='public') {$('publicLobby').click();return 'Connecting to public lobby';}
        if(action==='join') {
          if(!/^[A-F0-9]{8}$/.test(code))return 'Enter an 8-character code';
          $('lobbyCode').value=code;$('joinForm').requestSubmit();return 'Joining private lobby';
        }
        if(action==='ready') {$('readyButton').click();return ready?'Ready':'Waiting';}
        if(action==='start') {if(!startGame())return 'Everyone must press Ready first';return '';}
        return '';
      }
    });
    station.name=myName;flash.group.visible=false;
    const takePhoto=()=>{
      if (!survival.photo(audio)) return;
      const pose=player.poseArray(), head=Array.from(pose.slice(0,3)), quat=Array.from(pose.slice(3,7));
      const ctrl=renderer.xr.isPresenting && player.hands.right?.ctrl;
      if (ctrl) {
        const p=ctrl.getWorldPosition(new THREE.Vector3()), q=ctrl.getWorldQuaternion(new THREE.Quaternion());
        head.splice(0,3,...p.toArray()); quat.splice(0,4,...q.toArray());
      }
      if (net.connected) net.sendEvent({t:'photo',origin:head,rotation:quat});
      else if (survival.visibleMonster(head,quat,monster)) {
        survival.retreat();
        const outside=monster.nav.nodes.filter(n=>n.y<.25 && Math.hypot(n.x-5,n.z+5)>13);
        const n=outside[Math.floor(Math.random()*outside.length)];
        if (n) monster.pos.set(n.x,n.y,n.z);
        monster.state='patrol'; monster.goal=null; monster.route=[];
      }
    };
    renderer.domElement.addEventListener('pointerdown',()=>audio.unlock());
    interaction.onAction = (pos,hit) => {
      if (net.monsterHost) monster.noise(pos,.9);
      if (hit.kind==='door' || hit.kind==='window') net.worldInteract(hit.kind,hit.target.id,hit.target.open);
    };
    monster.start().catch(e => console.error('Monster initialization failed',e));
    const invite=Q.get('lobby')?.toUpperCase();
    if (invite && /^[A-F0-9]{8}$/.test(invite)) net.lobby=invite;
    if (!Q.has('offline') && !Q.has('test-offline')) net.connect();
    hud.extra = () => [`stance ${player.stance}  speed ${player.loco.speed.toFixed(1)}`, `net ${net.connected ? 'id ' + net.id + ', ' + (net.players.size + 1) + ' players' : 'offline'}`];
    game = { THREE, scene, camera, renderer, world, lights, interaction, player, flash, hud, net, remotes, monster, round, audio, props, power, winter, winterGame, shop, station, graphics, loco: player.loco };

    // start state: a few lamps on near the spawn, the rest off (dark house); flashlight in hand
    const sp = world.meta.spawn;
    player.spawn.set(sp.position[0], sp.position[1], sp.position[2]);
    ['Level_0_UpToBlock-01-00', 'Level_0_LivingDiningRoom','Level_0_Kitchen'].forEach((r) => lights.setRoom(r, true));
    lights.update(0, true);
    flash.attachTo(camera, false); flash.group.position.set(0.1, -0.1, 0);

    // ---- desktop interaction ----
    const aimRay = () => { const o = player.headWorld(new THREE.Vector3()); const d = new THREE.Vector3(); camera.getWorldDirection(d); return [o, d]; };
    player.onKey = (code) => {
      if (renderer.xr.isPresenting) return;
      if (power.challenge && (code==='KeyE' || code==='Click')) {power.action(player.headWorld(new THREE.Vector3()).toArray()); return;}
      if (code === 'KeyF') flash.toggle();
      else if (code === 'KeyR') survival.toggleCamera();
      else if (code === 'KeyQ') props.toggle();
      else if (code === 'KeyL') { const any = lights.fixtures.some((f) => f.on); lights.setAll(!any); }
      else if (code === 'KeyH') $('help').classList.toggle('hidden');
      else if (code === 'Click' && survival.cameraMode) takePhoto();
      else if (code === 'KeyE' || code === 'Click') { const [o, d] = aimRay(); activate(pickTarget(o,d),o); }
    };

    // ---- VR interaction: right trigger = interact, left trigger = flashlight ----
    player.onConnected = (hand, ctrl, grip) => {
      if (hand === 'left') { flash.attachTo(ctrl); hud.attachWrist(grip); }
      if (hand === 'right') ctrl.addEventListener('squeezestart',()=>{
        if (!inGame) return;
        const p=ctrl.getWorldPosition(new THREE.Vector3());
        if (props.nearHammer(p)) props.activate({kind:'hammer'});
        else props.toggle();
      });
    };
    player.onSelect = (hand, ctrl) => {
      if (survival.ended) { location.reload(); return; }
      if(station.active) {
        if(hand==='right') {
          const o=ctrl.getWorldPosition(new THREE.Vector3()),d=new THREE.Vector3(0,0,-1).transformDirection(ctrl.matrixWorld);
          if(station.interact(o,d))player.haptic('right',.25,30);
        }
        return;
      }
      if (hand === 'left') { flash.toggle(); player.haptic('left', 0.2, 25); return; }
      if (survival.cameraMode) { takePhoto(); return; }
      const o = new THREE.Vector3(), d = new THREE.Vector3(0, 0, -1); ctrl.getWorldPosition(o); d.transformDirection(ctrl.matrixWorld);
      if (hand==='right') {
        doorGrab=interaction.grabDoor(o);
        if (doorGrab) {player.haptic('right',.18,25);return;}
        if (power.interactVR(o,d,player.headWorld(new THREE.Vector3()).toArray())) {player.haptic('right',.2,30);return;}
        if (props.equipped) return;
      }
      const hit = pickTarget(o,d);
      if (activate(hit, player.headWorld(new THREE.Vector3()))) player.haptic('right', 0.6, 60);
    };
    player.onRelease = (hand,ctrl) => {
      if (hand!=='right' || !doorGrab) return;
      const grab=doorGrab;doorGrab=null;
      const open=interaction.releaseDoor(grab),target=grab.door;
      net.worldInteract('door',target.id,open);
      if(net.monsterHost)monster.noise(target.center,.25);
      player.haptic('right',.28,35);
    };
    renderer.xr.addEventListener('sessionstart', () => {
      $('cross').style.display='none';
      if(!inGame) {station.open(true);overlay.classList.add('hidden');}
      flash.attachTo(player.hands.left ? player.hands.left.ctrl : camera, !!player.hands.left);
      const s=renderer.xr.getSession();
      try {s.supportedFrameRates && s.updateTargetFrameRate(s.supportedFrameRates.includes(CFG.frameRate)?CFG.frameRate:s.supportedFrameRates[0]);} catch {}
    });
    renderer.xr.addEventListener('sessionend', () => {
      flash.attachTo(camera,false);flash.group.position.set(.1,-.1,0);
      if(!inGame) {station.open(false);overlay.classList.remove('hidden');}
    });

    // ---- main loop ----
    const clock = new THREE.Clock(); const tmpO = new THREE.Vector3(), tmpD = new THREE.Vector3();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      loadingScreen.update(dt);
      graphics.update(station);
      player.update(dt); constrainForest(player.rig,player.headWorld(tmpO));
      if(doorGrab) {
        const hand=player.hands.right;
        if(hand) interaction.dragDoor(doorGrab,hand.ctrl.getWorldPosition(new THREE.Vector3()));
        else {interaction.releaseDoor(doorGrab);doorGrab=null;}
      }
      interaction.update(dt); lights.update(dt);
      const nowS = performance.now() / 1000; if(inGame) net.tick(dt, nowS, player.poseArray()); remotes.update(nowS);
      station.update(nowS);
      winter.update(nowS);
      if(inGame) winterGame.update(dt,nowS,round,player.headWorld(tmpO),renderer.xr.isPresenting,remotes,survival,monster);
      houseEvents.update(nowS,inGame && round.active,reduced);
      power.update(inGame && round.active && !round.won,player.headWorld(tmpO).toArray(),renderer.xr.isPresenting,nowS);
      const active=inGame && round.active, status=$('roundStatus');
      haunt.update(nowS,active && !round.won,reduced);
      if (active && monster.state==='chase' && !reduced && (!power.lastFlicker || nowS-power.lastFlicker>4)) {
        const nearest=lights.fixtures.filter(f=>f.on).sort((a,b)=>a.pos.distanceToSquared(tmpO)-b.pos.distanceToSquared(tmpO))[0];
        if (nearest) lights.flicker(nearest,1.4);
        power.lastFlicker=nowS;
      }
      const button=!!player.hands.right?.src?.gamepad?.buttons?.[4]?.pressed;
      if (renderer.xr.isPresenting && button && !cameraButton) survival.toggleCamera();
      cameraButton=button;
      $('photoFrame').classList.toggle('hidden',!survival.cameraMode || renderer.xr.isPresenting);
      if(inGame) survival.update(dt,nowS,round,net,player,monster,audio);
      if (inGame && round.won && !survival.lightingChanged) {
        survival.lightingChanged=true;
        environment.moonLight.color.set(0xffdfad); environment.moonLight.intensity=.85;
        environment.sky.material.color.set(0xffdfbf); environment.stars.visible=false;
        scene.background.set(0x756c78); scene.fog.color.set(0x756c78);
        const win=audio.play('stinger',null,.5); if (win) win.source.playbackRate.value=1.4;
      }
      hud.survivalStatus=survival.panel.textContent;
      const retreat=survival.cooldown>0;
      props.updateHeld(camera,renderer.xr.isPresenting ? player.hands.right : null,dt);
      const label=round.started && !active ? 'Prepare for the monster  ·  '+round.seconds+'s' : '';
      if (status.textContent!==label) status.textContent=label;
      status.classList.toggle('hidden',!label || renderer.xr.isPresenting);
      hud.roundStatus=label ? 'Prepare  '+round.seconds+'s' : '';
      if (monster.actor) monster.actor.root.visible=active && !round.won && !retreat && monster.ready;
      if (monster.ready && active && !round.won && !retreat) {
        if (net.connected) {
          monster.updateRemote(dt);
        } else {
          const people=[];
          if (monster.scan+dt>=.2) {
            const head=player.headWorld(new THREE.Vector3());
            const floor=Math.max(0,groundHeight(world.bvh,head.x,head.y-.12,head.z) ?? 0);
            people.push({id:'local',head,floor,hidden:survival.hiding(player,head)});
            if (survival.level>.08 && Math.hypot(head.x-monster.pos.x,head.z-monster.pos.z)<2+survival.level*12)
              monster.noise(new THREE.Vector3(head.x,floor,head.z),.5+survival.level*.5);
            for (const [id,r] of remotes.map) {
              const snaps=r.buf.snaps, p=snaps[snaps.length-1]?.p;
              if (!p) continue;
              const h=new THREE.Vector3(p[0],p[1],p[2]);
              const f=Math.max(0,groundHeight(world.bvh,h.x,h.y-.12,h.z) ?? 0);
              people.push({id,head:h,floor:f,hidden:survival.hiding(player,h)});
            }
          }
          monster.update(dt,people);
          if (monster.state==='chase') for (const p of people) {
            if ((!p.hidden || monster.state==='search') && Math.hypot(p.head.x-monster.pos.x,p.head.z-monster.pos.z)<.85 &&
                Math.abs(p.floor-monster.pos.y)<.6 && !caughtSent.has(p.id)) {
              caughtSent.add(p.id);
              if (p.id==='local') survival.caughtScreen(Math.floor(Math.random()*3),audio);
              else net.sendEvent({t:'caught',id:p.id});
            }
          }
        }
      }
      if(renderer.xr.isPresenting && active && monster.ready && !net.connected && monster.state!=='scared') {
        const head=player.headWorld(new THREE.Vector3()),forward=camera.getWorldDirection(new THREE.Vector3()),to=monster.pos.clone().add(new THREE.Vector3(0,1.3,0)).sub(head);
        const dist=to.length(),facing=to.normalize().dot(forward);
        if(dist<3.8 && facing>.5) for(const side of ['left','right']) {
          const hand=player.hands[side];if(!hand)continue;
          const p=hand.ctrl.getWorldPosition(new THREE.Vector3()),prev=scareHands.get(side);
          if(prev && dt>.001 && p.distanceTo(prev)/dt>2.35 && performance.now()>localScareAt+6500 && monster.scare(p)) {localScareAt=performance.now();break;}
          scareHands.set(side,p.clone());
        }
      } else scareHands.clear();
      const nowMs=performance.now();
      if(breach && nowMs<breach.until) hud.roundStatus=`MONSTER BREAKING ${breach.kind.toUpperCase()}  ${Math.ceil((breach.until-nowMs)/1000)}s`;
      else if(breach) breach=null;
      else if(scareNoticeUntil>nowMs) hud.roundStatus='MONSTER SCARED — ESCAPE NOW';
      const scareHead=player.headWorld(new THREE.Vector3()),scareVector=monster.pos.clone().add(new THREE.Vector3(0,1.3,0)).sub(scareHead),scareDist=scareVector.length(),scareForward=camera.getWorldDirection(new THREE.Vector3());
      hud.scareStatus=renderer.xr.isPresenting && active && scareDist<3.8 && scareVector.normalize().dot(scareForward)>.5 && monster.state!=='scared' ? 'WAVE YOUR HAND TO SCARE IT' : '';
      audio.update(camera,monster,active,nowS);
      // hover prompt / ray colour
      if (inGame && !renderer.xr.isPresenting) { const [o, d] = aimRay(); hud.setPrompt(prompt(pickTarget(o,d))); }
      else if (!inGame) hud.setPrompt('');
      else { const r = player.hands.right; if (r) { r.ctrl.getWorldPosition(tmpO); tmpD.set(0, 0, -1).transformDirection(r.ctrl.matrixWorld); const hit = interaction.pick(tmpO, tmpD, CFG.reach); r.line.material.color.set(hit ? 0xffb35a : 0x8fa3d8); r.line.material.opacity = hit ? 0.95 : 0.5; r.line.scale.z = hit ? hit.dist : CFG.reach; } }
      hud.update(dt);
      tape.render(scene,camera,nowS,inGame && survival.enabled,inGame && pixel,reduced);
    });

    // ---- start buttons ----
    statusEl.textContent = `Ready \u2014 ${world.meta.stats.triangles.toLocaleString()} triangles, ${world.meta.doors.length} doors, ${world.meta.windows.length} windows, ${world.meta.lights.length} lamps`;
    bar.style.width = '100%'; btnPC.disabled = false;
    btnPC.onclick = startGame;
    overlay.classList.add('lobby-ready');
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
