// Central tuning values. Query-string overrides make Quest 2 testing easy, e.g.  /?scale=0.8&lights=3&fps=72
export const Q = new URLSearchParams(location.search);
export const TEST = Q.has('test');            // headless/automated test mode
export const CFG = {
  eye: 1.62,              // standing eye height (desktop)
  crouchEye: 0.95,
  radius: 0.2,            // player capsule radius (small on purpose: doors are only ~0.7 m wide)
  stepUp: 0.45,           // max step height (stairs are ~0.19)
  gravity: 9.8,
  walk: 2.0, sprint: 3.6, vrMove: 2.0,   // m/s   PC walking + the optional VR stick mode
  stickMove: Q.has('stick'),              // ?stick=1 -> classic thumbstick walking in VR (OFF by default: Gorilla Tag arm movement is the real locomotion)
  showControllers: Q.has('controllers'),  // ?controllers=1 -> draw the Quest controller models next to the ape hands
  playerName: (Q.get('name') || '').slice(0, 16),
  snapTurn: 30,           // degrees
  reach: 3.0,             // interaction distance (m)
  realLights: Number(Q.get('lights')) || 4,   // simultaneous real point lights (Quest 2 budget)
  xrScale: Number(Q.get('scale')) || 1.0,     // XR framebuffer scale
  frameRate: Number(Q.get('fps')) || 72,
};
