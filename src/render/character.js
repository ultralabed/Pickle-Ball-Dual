// Procedural realistic pickleball athlete with a real joint hierarchy (same joint / IK interface as before).
// Anatomy is built from tapered elliptical tubes (see body.js), merged per joint to keep draw calls low.
import * as THREE from 'three';
import { C, NCH } from './pose.js';
import { clamp, damp, canvasTexture, makeCanvas } from './util.js';
import { tube, ring, merge, headGeo, weaveTexture } from './body.js';

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _e = new THREE.Euler(), _d = new THREE.Vector3();

// Adult proportions (metres, look.height scales the whole body: 1.0 = 1.78 m)
export const L1 = 0.44, L2 = 0.43, ANK = 0.07, HIP_H = L1 + L2 + ANK;
const HIP_X = 0.088, SH_X = 0.19, SH_Y = 0.45, UA = 0.32, FA = 0.26, NECK_Y = 0.50, HEAD_Y = 0.16;
const HEAD = { hx: 0.078, hy: 0.118, hz: 0.098 };

let QUALITY = null;
export function setCharacterQuality(q) { QUALITY = q === 'low' ? 'low' : q === 'medium' ? 'medium' : 'high'; }
function defaultQuality() {
  try { if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600) return 'low'; } catch (e) { /* ignore */ }
  return 'high';
}

const LOOKS = [
  { sex: 'm', skin: '#e6a77c', hair: '#3a2417', hairStyle: 'short', head: 'visor', shirt: '#ff7a1f', trim: '#ffffff', shorts: '#23324d', shoe: '#f4f4f4', paddle: '#ff4a3d', paddle2: '#ffd23f', height: 1.0, build: 1.0, sleeves: true, neck: 'v', bottom: 'shorts', short: 0.27, jaw: 0.34 },
  { sex: 'f', skin: '#7d4528', hair: '#17110d', hairStyle: 'puff', head: 'band', shirt: '#ff4f6e', trim: '#ffe3ea', shorts: '#ffffff', shoe: '#ffd23f', paddle: '#ffd23f', paddle2: '#ff4f6e', height: 0.955, build: 0.95, sleeves: true, neck: 'crew', bottom: 'shorts', short: 0.17, jaw: 0.42 },
  { sex: 'f', skin: '#f0b99a', hair: '#d9a93e', hairStyle: 'ponytail', head: 'none', shirt: '#7c4dff', trim: '#d9ccff', shorts: '#2a2350', shoe: '#8fe3ff', paddle: '#7cf0c9', paddle2: '#7c4dff', height: 0.935, build: 0.92, sleeves: false, neck: 'crew', bottom: 'skirt', short: 0.15, jaw: 0.44 },
  { sex: 'm', skin: '#bf7448', hair: '#241a14', hairStyle: 'buzz', head: 'cap', glasses: true, shirt: '#f4f1ea', trim: '#7c4dff', shorts: '#4a3a8a', shoe: '#7c4dff', paddle: '#2ec4b6', paddle2: '#f4f1ea', height: 1.035, build: 1.1, sleeves: true, neck: 'crew', bottom: 'shorts', short: 0.3, jaw: 0.3 },
];

const Qs = {
  high: { seg: 11, sub: 1, hw: 22, hh: 16, detail: true },
  medium: { seg: 10, sub: 1, hw: 20, hh: 14, detail: true },
  low: { seg: 8, sub: 0, hw: 14, hh: 10, detail: false },
};

// ------------------------------------------------------------------ paddle (unchanged look)
function numberTexture(num, trim) {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = trim; g.font = '900 86px system-ui, "Arial Black", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 6;
  g.strokeText(num, 64, 68); g.fillText(num, 64, 68);
  return canvasTexture(c);
}
function paddleTexture(c1, c2) {
  const c = makeCanvas(128, 160), g = c.getContext('2d');
  g.fillStyle = c1; g.fillRect(0, 0, 128, 160);
  g.fillStyle = c2;
  g.beginPath(); g.arc(64, 62, 40, 0, Math.PI * 2); g.fill();
  g.fillStyle = c1; g.beginPath(); g.arc(64, 62, 22, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)';
  for (let i = 0; i < 3; i++) g.fillRect(0, 118 + i * 12, 128, 5);
  return canvasTexture(c);
}
function buildPaddle(look) {
  const g = new THREE.Group();
  const W = 0.21, H = 0.27, R = 0.07, TH = 0.024;
  const sh = new THREE.Shape();
  const x0 = -W / 2, x1 = W / 2, y0 = -H, y1 = 0;
  sh.moveTo(x0 + 0.045, y0);
  sh.lineTo(x1 - 0.045, y0); sh.quadraticCurveTo(x1, y0, x1, y0 + 0.05);
  sh.lineTo(x1, y1 - R); sh.quadraticCurveTo(x1, y1, x1 - R, y1);
  sh.lineTo(x0 + R, y1); sh.quadraticCurveTo(x0, y1, x0, y1 - R);
  sh.lineTo(x0, y0 + 0.05); sh.quadraticCurveTo(x0, y0, x0 + 0.045, y0);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: TH, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 6 });
  geo.translate(0, 0, -TH / 2);
  const uv = geo.attributes.uv, pos = geo.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / W + 0.5, (pos.getY(i) + H) / H);
  const faceMat = new THREE.MeshStandardMaterial({ map: paddleTexture(look.paddle, look.paddle2), roughness: 0.45, metalness: 0.05 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: '#202225', roughness: 0.6 });
  const face = new THREE.Mesh(geo, [faceMat, edgeMat]);
  face.castShadow = true;
  face.position.y = -0.12;
  g.add(face);
  const handleMat = new THREE.MeshStandardMaterial({ color: '#2b2d31', roughness: 0.8 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.023, 0.15, 10), handleMat);
  handle.position.y = -0.065; handle.castShadow = true;
  g.add(handle);
  return { group: g, mats: [faceMat, edgeMat, handleMat] };
}

// ------------------------------------------------------------------ static body recipe (cached per look + quality)
const RECIPES = new Map();

function buildRecipe(look, lookIdx, qn) {
  const Q = Qs[qn];
  const parts = [];   // {bone, mat, geo}
  const put = (bone, mat, geo, o = {}) => {
    if (o.pos || o.rot || o.scale) {
      const m = new THREE.Matrix4().compose(
        o.pos ? new THREE.Vector3(...o.pos) : new THREE.Vector3(),
        new THREE.Quaternion().setFromEuler(o.rot ? new THREE.Euler(...o.rot) : new THREE.Euler()),
        o.scale ? new THREE.Vector3(...o.scale) : new THREE.Vector3(1, 1, 1));
      geo.applyMatrix4(m);
    }
    parts.push({ bone, mat, geo });
  };
  const b = look.build, fem = look.sex === 'f';
  const S = (rows, k = b) => rows.map((r) => [r[0], r[1] * k, r[2] * k, r[3] || 0, (r[4] || 0)]);   // girth scale
  const T = (rows, seg, o) => tube(rows, seg || Q.seg, Q.sub, o);
  const ball = (r, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
  const shw = fem ? 0.9 : 1.0;           // shoulder width factor
  const sx = SH_X * shw * (0.5 + 0.5 * b);

  // ---- pelvis (shorts / skirt) in hips frame (origin = hip joint line)
  const pel = fem
    ? [[0.1, 0.13, 0.092], [0.05, 0.15, 0.1], [0.0, 0.178, 0.106, 0, 0.004], [-0.08, 0.172, 0.104, 0, 0.004], [-0.14, 0.125, 0.094], [-0.185, 0.05, 0.05]]
    : [[0.1, 0.135, 0.095], [0.05, 0.152, 0.1], [0.0, 0.176, 0.11, 0, 0.008], [-0.08, 0.17, 0.11, 0, 0.01], [-0.14, 0.12, 0.092], [-0.185, 0.05, 0.05]];
  put('hips', 'shorts', T(S(pel, fem ? b : b * 0.98)));
    if (look.bottom === 'skirt') {
    put('hips', 'shorts', tube([[0.1, 0.176, 0.12], [0.0, 0.2, 0.14], [-0.1, 0.225, 0.162], [-0.17, 0.238, 0.178]], Q.seg + 4, 1, { cap1: false }));
    put('hips', 'trim', tube([[-0.145, 0.2365, 0.1765], [-0.172, 0.24, 0.18]], Q.seg + 4, 0, { cap0: false, cap1: false }));
  }

  // ---- torso (shirt) in spine frame (origin = 0.06 above hip joint)
  const W = fem ? 0.93 : 1.0;
  const tor = [
    [fem ? -0.12 : -0.2, fem ? 0.2 : 0.212, fem ? 0.132 : 0.138, 0, 0.004],      // hem drape
    [fem ? -0.04 : -0.08, fem ? 0.178 : 0.186, 0.12],
    [0.06, 0.152 * W, 0.1],
    [0.15, 0.138 * W, 0.093 * (fem ? 0.98 : 1)],                                    // waist
    [0.27, 0.166 * W, 0.108 + (fem ? 0.01 : 0), 0, fem ? -0.01 : -0.002],
    [0.36, 0.19 * W * shw, 0.116 + (fem ? 0.014 : 0.002), 0, fem ? -0.012 : -0.004],  // chest
    [0.425, (look.sleeves ? 0.205 : 0.172) * W * shw, 0.1, 0, 0.0],
    [0.47, (look.sleeves ? 0.17 : 0.135) * shw, 0.082, 0, 0.004],
    [0.505, 0.082, 0.064, 0, 0.008],
    [0.525, 0.064, 0.058, 0, 0.01],
  ];

  put('spine', 'shirt', T(S(tor, b), Q.seg + 6));
  put('spine', 'trim', ring(0.064 * b + 0.004, 0.058 * b + 0.004, 0.0075, 0.5, { seg: 20, cz: 0.01 }));   // collar
  // chest logo + back number plate area are added at runtime (bent planes)
  // ---- neck (skin) in neck frame (origin at collar)
  const nk = fem ? 0.043 : 0.052;
  put('neck', 'skin', T([[-0.09, nk * 1.12, nk * 1.15, 0, 0.004], [0.0, nk * 1.05, nk * 1.1, 0, 0.004], [0.08, nk, nk * 1.04, 0, 0.0], [0.17, nk * 0.98, nk * 1.0, 0, -0.004]], 12));
  if (look.neck === 'v') {   // skin V under the collar
    const vg = new THREE.BufferGeometry();
    const v = new Float32Array([-0.05, 0.003, -0.07, 0.05, 0.003, -0.07, 0, -0.07, -0.1]);
    vg.setAttribute('position', new THREE.BufferAttribute(v, 3)); vg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]), 3));
    vg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    put('neck', 'skin', vg);
  }

  // ---- head
  const HP = { ...HEAD, jaw: look.jaw };
  const skull = headGeo(HP, { w: Q.hw, h: Q.hh });
  const raw = skull.clone();
  put('head', 'skin', skull);
  // surface probe for facial features
  const probe = new THREE.Mesh(raw, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  probe.updateMatrixWorld(true);
  const rc = new THREE.Raycaster();
  const faceZ = (x, y) => { rc.set(new THREE.Vector3(x, y, -1), new THREE.Vector3(0, 0, 1)); const h = rc.intersectObject(probe, false)[0]; return h ? h.point.z : -0.09; };
  const F = { eyeX: fem ? 0.03 : 0.032, eyeY: 0.01, browY: 0.037, mouthY: -0.057 };
  F.eyeZ = faceZ(F.eyeX, F.eyeY); F.browZ = faceZ(F.eyeX, F.browY); F.mouthZ = faceZ(0, F.mouthY);
  // ears
  for (const s of [-1, 1]) {
    const ex = faceZ(0, 0) * 0 + s * HEAD.hx * 0.99;
    put('head', 'skin', new THREE.SphereGeometry(0.02, 6, 5), { pos: [ex, -0.008, 0.012], scale: [0.4, 1.15, 0.78], rot: [0, 0, s * 0.12] });
  }
  // nose
  const nz = faceZ(0, 0.012), nw = fem ? 0.9 : 1.0;
  put('head', 'skin', tube([[0.014, 0.0045 * nw, 0.004, 0, -0.001], [0.0, 0.0062 * nw, 0.006, 0, -0.006], [-0.016, 0.0074 * nw, 0.008, 0, -0.011], [-0.026, 0.0085 * nw, 0.008, 0, -0.013]], 8, 1), { pos: [0, 0, nz + 0.004] });
  put('head', 'skin', ball(0.0092 * nw, 8, 6), { pos: [0, -0.027, nz - 0.01], scale: [1, 0.85, 0.95] });
  for (const s of [-1, 1]) put('head', 'skin', ball(0.006, 6, 5), { pos: [s * 0.009 * nw, -0.025, nz - 0.005], scale: [1, 0.9, 0.85] });
  // hair
  const hairCap = (len, tilt, grow = 1.05) => {
    put('head', 'hair', headGeo(HP, { w: Q.hw, h: Q.hh, grow, cut: { tau: tilt, len } }));
  };
  switch (look.hairStyle) {
    case 'short': hairCap(1.62, 0.48, 1.055); break;
    case 'buzz': hairCap(1.6, 0.4, 1.03); break;
    case 'puff': {
      hairCap(1.66, 0.5, 1.06);
      put('head', 'hair', new THREE.SphereGeometry(0.1, Q.hw - 6, Q.hh - 4), { pos: [0, 0.075, 0.035], scale: [1.08, 0.78, 1.0] });
      break;
    }
    case 'ponytail': {
      hairCap(1.74, 0.75, 1.06);
      put('head', 'hair', ball(0.034, 10, 8), { pos: [0, 0.052, 0.098], scale: [1, 0.9, 1] });
      put('head', 'trim', ring(0.024, 0.024, 0.006, 0, { seg: 10, rad: 4 }), { pos: [0, 0.05, 0.118], rot: [Math.PI / 2 - 0.4, 0, 0] });
      put('head', 'hair', tube([[0.0, 0.026, 0.026], [-0.05, 0.03, 0.03], [-0.13, 0.026, 0.024], [-0.2, 0.014, 0.012], [-0.235, 0.003, 0.003]], 10, 1), { pos: [0, 0.05, 0.12], rot: [-0.45, 0, 0] });
      break;
    }
    default: break;
  }
  // headwear
  if (look.head === 'visor') {
    put('head', 'trim', tube([[0.034, 0.0835, 0.1035], [0.07, 0.0795, 0.0985]], Q.seg + 6, 0, { cap0: false, cap1: false }), { rot: [-0.1, 0, 0] });
    brim(put, 'shirt', 0.066, 0.12, 1.8, 0.3, 0.022, 0.012, -0.09);
  } else if (look.head === 'band') {
    put('head', 'trim', tube([[0.03, 0.0835, 0.1035], [0.062, 0.079, 0.099]], Q.seg + 6, 0, { cap0: false, cap1: false }), { rot: [-0.12, 0, 0] });
  } else if (look.head === 'cap') {
    put('head', 'trim', headGeo(HP, { w: Q.hw, h: Q.hh, grow: 1.1, cut: { tau: 0.2, len: 1.5 } }), { pos: [0, 0.004, 0.0] });
    put('head', 'shirt', ball(0.009, 6, 4), { pos: [0, 0.136, 0.022] });
    brim(put, 'shirt', 0.09, 0.15, 1.8, 0.35, 0.05, 0.01, -0.09);
  }
  if (look.glasses) {
    for (const s of [-1, 1]) {
      const lens = new THREE.CylinderGeometry(0.024, 0.024, 0.004, Q.detail ? 14 : 8); lens.scale(1.18, 1, 0.9);
      put('head', 'lens', lens, { pos: [s * F.eyeX, F.eyeY - 0.002, F.eyeZ - 0.011], rot: [Math.PI / 2, 0, 0] });
      put('head', 'trim', ring(0.0285, 0.0225, 0.0025, 0, { seg: 14, rad: 4 }), { pos: [s * F.eyeX, F.eyeY - 0.002, F.eyeZ - 0.0105], rot: [Math.PI / 2, 0, 0] });
      put('head', 'trim', new THREE.BoxGeometry(0.003, 0.004, 0.09), { pos: [s * (HEAD.hx * 0.96), F.eyeY + 0.006, F.eyeZ + 0.045] });
    }
    put('head', 'trim', new THREE.BoxGeometry(0.02, 0.004, 0.004), { pos: [0, F.eyeY + 0.006, F.eyeZ - 0.012] });
  }

  // ---- arms
  for (const [nm, s] of [['R', 1], ['L', -1]]) {
    const ua = S([[0.03, 0.052, 0.054], [-0.04, 0.054, 0.056], [-0.12, 0.05, 0.054, 0, -0.004], [-0.22, 0.041, 0.044], [-0.3, 0.037, 0.04], [-0.33, 0.037, 0.039]], Math.sqrt(b));
    const fa = [[0.03, 0.037, 0.039], [-0.04, 0.039, 0.039], [-0.11, 0.04, 0.037], [-0.2, 0.031, 0.03], [-0.255, 0.028, 0.027], [-0.272, 0.027, 0.027]].map((r) => [r[0], r[1] * Math.sqrt(b), r[2] * Math.sqrt(b), 0, 0]);
    put('sh' + nm, 'skin', T(ua));
    put('el' + nm, 'skin', T(fa, Q.seg));
    put('el' + nm, 'skin', ball(0.031 * Math.sqrt(b), 8, 6));
    if (look.sleeves) {
      put('sh' + nm, 'shirt', T([[0.05, 0.058, 0.06], [0.0, 0.063, 0.064], [-0.07, 0.06, 0.062], [-0.15, 0.056, 0.058]].map((r) => [r[0], r[1] * Math.sqrt(b), r[2] * Math.sqrt(b)]), Q.seg, { cap1: false }));
      put('sh' + nm, 'trim', tube([[-0.125, 0.0565 * Math.sqrt(b), 0.0585 * Math.sqrt(b)], [-0.152, 0.0575 * Math.sqrt(b), 0.0595 * Math.sqrt(b)]], Q.seg, 0, { cap0: false, cap1: false }));
    } else {
      put('sh' + nm, 'skin', ball(0.058 * Math.sqrt(b), 10, 8), { pos: [0, 0.0, 0] });
      put('sh' + nm, 'shirt', ball(0.0, 3, 2));    // placeholder keeps part list uniform
    }
    // wrist band
    put('el' + nm, 'trim', T([[-0.19, 0.0325, 0.0325], [-0.2, 0.036, 0.036], [-0.245, 0.0355, 0.0355], [-0.256, 0.0335, 0.0335]], Q.seg, 0, { cap0: false, cap1: false }));
  }
  // ---- hands
  buildFist(put, Q);
  buildOpenHand(put, Q);

  // ---- legs
  for (const nm of ['R', 'L']) {
    const k = Math.sqrt(b);
    const th = [[-0.09, 0.088, 0.092], [-0.17, 0.087, 0.091, 0, 0.002], [-0.25, 0.077, 0.08], [-0.36, 0.061, 0.066], [-0.4, 0.056, 0.062], [-0.445, 0.056, 0.062]].map((r) => [r[0], r[1] * k, r[2] * k, 0, r[4] || 0]);
    put('th' + nm, 'skin', T(th, Q.seg));
    const sl = look.short + 0.03;
    if (look.bottom === 'skirt') {
      put('th' + nm, 'shorts', tube([[-0.07, 0.098 * k, 0.1 * k], [-0.11, 0.103 * k, 0.106 * k], [-0.15, 0.104 * k, 0.106 * k]], Q.seg, 1, { cap1: false }));
    } else {
      put('th' + nm, 'shorts', tube([[-0.07, 0.098 * k, 0.1 * k], [-0.11, 0.103 * k, 0.106 * k], [-sl * 0.5, 0.114 * k, 0.114 * k], [-sl, (0.118 + (fem ? 0.004 : 0.014)) * k, (0.118 + (fem ? 0.004 : 0.014)) * k]], Q.seg, 1, { cap1: false }));
      { const hr = (0.118 + (fem ? 0.004 : 0.014)) * k; put('th' + nm, 'trim', tube([[-sl + 0.026, hr + 0.0012, hr + 0.0012], [-sl - 0.002, hr + 0.0022, hr + 0.0022]], Q.seg, 0, { cap0: false, cap1: false })); }
    }
    put('kn' + nm, 'skin', ball(0.045 * k, 8, 6));
    const sh = [[0.03, 0.056, 0.062], [-0.05, 0.057, 0.063], [-0.13, 0.058, 0.066, 0, 0.012], [-0.25, 0.044, 0.049, 0, 0.005], [-0.36, 0.034, 0.037], [-0.42, 0.031, 0.034], [-0.445, 0.031, 0.034]].map((r) => [r[0], r[1] * k, r[2] * k, 0, r[4] || 0]);
    put('kn' + nm, 'skin', T(sh, Q.seg));
    // crew sock
    put('kn' + nm, 'sock', T([[-0.27, 0.047 * k, 0.053 * k, 0, 0.004], [-0.34, 0.039 * k, 0.043 * k], [-0.405, 0.036 * k, 0.04 * k], [-0.445, 0.037 * k, 0.04 * k]], Q.seg, 1, { cap0: false, cap1: false }));
    put('kn' + nm, 'trim', tube([[-0.272, 0.0485 * k, 0.0545 * k, 0, 0.004], [-0.298, 0.0455 * k, 0.0505 * k, 0, 0.004]], Q.seg, 0, { cap0: false, cap1: false }));
    buildShoe(put, 'an' + nm, Q, look.trim);
  }

  // merge by (bone, mat)
  const groups = new Map();
  for (const p of parts) {
    if (p.geo.attributes.position.count < 4) continue;
    const key = p.bone + '|' + p.mat;
    if (!groups.has(key)) groups.set(key, { bone: p.bone, mat: p.mat, list: [] });
    groups.get(key).list.push(p.geo);
  }
  const merged = [];
  let tris = 0;
  for (const g of groups.values()) {
    const geo = merge(g.list);
    geo.userData.shared = true;
    tris += geo.attributes.position.count / 3;
    merged.push({ bone: g.bone, mat: g.mat, geo });
    for (const x of g.list) x.dispose();
  }
  raw.dispose(); probe.material.dispose();
  return { merged, F, tris };
}

function brim(put, mat, r0, r1, arc, droop, z0, y0, zc) {
  const sh = new THREE.RingGeometry(r0, r1, 20, 1, Math.PI / 2 - arc / 2, arc);
  sh.rotateX(-Math.PI / 2);
  // flatten to a curved peak: raise sides, droop the front
  const p = sh.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setY(i, p.getY(i) + (-z) * -droop * 0.35 - Math.abs(p.getX(i)) * 0.15); }
  sh.computeVertexNormals();
  const dbl = new THREE.BufferGeometry();
  // make double sided by duplicating with flipped winding
  const flip = sh.clone(); const ix = flip.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  flip.computeVertexNormals();
  void dbl;
  put('head', mat, sh, { pos: [0, y0 + 0.07 + z0 * 0, zc * 0 + 0.0] });
  put('head', mat, flip, { pos: [0, y0 + 0.07 + z0 * 0 - 0.0005, 0.0] });
}

// Right hand gripping the paddle handle (axis = -y through the origin = wrist). Roll about this axis is free.
function buildFist(put, Q) {
  const FIST = 'fist';
  // wrist + back of hand (palm slab on +z side of the handle)
  put(FIST, 'skin', tube([[0.025, 0.029, 0.029], [-0.012, 0.039, 0.03, 0, 0.012], [-0.05, 0.045, 0.022, 0, 0.029], [-0.09, 0.043, 0.02, 0, 0.029], [-0.118, 0.034, 0.016, 0, 0.026]], Q.detail ? 10 : 7, 0));
  // four fingers wrapped around the handle
  const arc = Math.PI * 1.15;
  const ys = [-0.026, -0.05, -0.074, -0.097];
  for (let i = 0; i < 4; i++) {
    const r = 0.0105 - (i === 3 ? 0.0012 : 0);
    const t = new THREE.TorusGeometry(0.0305, r, Q.detail ? 5 : 4, Q.detail ? 10 : 7, arc);
    t.rotateX(Math.PI / 2);
    put(FIST, 'skin', t, { pos: [0, ys[i], 0], rot: [0, arc / 2 + Math.PI / 2, 0] });
  }
  // thumb across the front of the fingers
  put(FIST, 'skin', new THREE.CapsuleGeometry(0.0115, 0.04, 1, 5), { pos: [-0.034, -0.02, 0.016], rot: [0.5, 0, 0.45] });
  put(FIST, 'skin', new THREE.CapsuleGeometry(0.0105, 0.034, 1, 5), { pos: [-0.028, -0.052, -0.026], rot: [1.15, 0.25, 0.1] });
  // little knuckle row shading ridge
  put(FIST, 'skin', new THREE.SphereGeometry(0.014, 5, 4), { pos: [-0.03, -0.098, 0.03] });
}

// Relaxed open left hand. Palm faces +x (medial for the left arm), thumb toward -z.
function buildOpenHand(put, Q) {
  const B = 'wrL';
  put(B, 'skin', tube([[0.02, 0.028, 0.028], [-0.012, 0.033, 0.04], [-0.05, 0.015, 0.045], [-0.085, 0.012, 0.042], [-0.098, 0.01, 0.035]].map((r) => [r[0], r[1], r[2], 0, 0]), Q.detail ? 10 : 7, 0));
  const fl = [0.07, 0.078, 0.072, 0.058];
  for (let i = 0; i < 4; i++) {
    const z = -0.026 + i * 0.0175;
    const l = fl[i];
    put(B, 'skin', new THREE.CapsuleGeometry(0.0085, l * 0.55, 1, 5), { pos: [0.003, -0.1 - l * 0.28, z], rot: [0, 0, 0.12] });
    if (Q.detail) put(B, 'skin', new THREE.CapsuleGeometry(0.0078, l * 0.42, 1, 5), { pos: [0.021, -0.1 - l * 0.62, z], rot: [0, 0, 0.62] });
  }
  put(B, 'skin', new THREE.CapsuleGeometry(0.0105, 0.04, 1, 5), { pos: [0.012, -0.045, -0.045], rot: [0.62, 0, -0.1] });
  if (Q.detail) put(B, 'skin', new THREE.CapsuleGeometry(0.0095, 0.03, 1, 5), { pos: [0.012, -0.083, -0.062], rot: [0.28, 0, -0.1] });
}

function buildShoe(put, bone, Q, trimMat) {
  void trimMat;
  // upper: tube along the foot, ankle origin; heel at z=+0.06, toe at -0.22
  const prof = [
    [0.0, 0.03, 0.03, 0, -0.016],
    [0.03, 0.038, 0.046, 0, 0.0],
    [0.08, 0.042, 0.048, 0, 0.002],
    [0.13, 0.046, 0.036, 0, -0.01],
    [0.18, 0.048, 0.027, 0, -0.018],
    [0.23, 0.042, 0.021, 0, -0.024],
    [0.265, 0.03, 0.015, 0, -0.03],
    [0.282, 0.014, 0.008, 0, -0.036],
  ];
  const up = tube(prof, Q.detail ? 12 : 8, Q.detail ? 1 : 0);
  up.rotateX(-Math.PI / 2); up.translate(0, 0, 0.062);
  put(bone, 'shoe', up);
  // sole
  const half = [[0, -0.066], [0.026, -0.062], [0.038, -0.036], [0.042, 0.02], [0.05, 0.09], [0.054, 0.14], [0.05, 0.19], [0.038, 0.235], [0.015, 0.262]];
  const loop = half.map((p) => [p[0], p[1]]).concat([[0, 0.268]]).concat(half.slice(1).reverse().map((p) => [-p[0], p[1]]));
  const shp = new THREE.Shape();
  shp.moveTo(loop[0][0], loop[0][1]); for (let i = 1; i < loop.length; i++) shp.lineTo(loop[i][0], loop[i][1]);
  const so = new THREE.ExtrudeGeometry(shp, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 1 });
  so.rotateX(-Math.PI / 2);
  so.translate(0, -ANK + 0.004, 0);
  put(bone, 'sole', so);
  // laces: little bars on the instep + heel pull tab
  const laceN = Q.detail ? 4 : 0;
  for (let i = 0; i < laceN; i++) {
    const s = 0.095 + i * 0.026, yt = 0.049 - (s - 0.08) * 0.44;
    put(bone, 'laces', new THREE.BoxGeometry(0.036, 0.0035, 0.009), { pos: [0, yt + 0.001, 0.062 - s], rot: [-0.41, 0, 0] });
  }
  if (Q.detail) {
    put(bone, 'laces', new THREE.BoxGeometry(0.014, 0.012, 0.004), { pos: [0, 0.052, 0.068] });
    for (const s of [-1, 1]) put(bone, 'laces', new THREE.BoxGeometry(0.003, 0.012, 0.09), { pos: [s * 0.046, -0.022, -0.045], rot: [0.05, 0, 0] });
  }
}

// ------------------------------------------------------------------ factory
export function createCharacter(def) {
  const lookIdx = (def.look != null ? def.look : def.id) % LOOKS.length;
  const look = LOOKS[lookIdx];
  const qn = def.quality || QUALITY || defaultQuality();
  const Q = Qs[qn];
  const mats = [];
  const M = (color, o = {}, physical = false) => {
    const m = physical ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.65, ...o }) : new THREE.MeshStandardMaterial({ color, roughness: 0.65, ...o });
    mats.push(m); return m;
  };
  const weave = qn === 'low' ? null : weaveTexture();
  const cloth = (c, r = 0.82) => M(c, { roughness: r, ...(weave ? { bumpMap: weave, bumpScale: 0.35 } : {}) });
  const sk = new THREE.Color(look.skin);
  const skin = qn === 'high'
    ? M(look.skin, { roughness: 0.42, sheen: 0.6, sheenRoughness: 0.5, sheenColor: sk.clone().lerp(new THREE.Color('#ff6a50'), 0.45), clearcoat: 0.06, clearcoatRoughness: 0.5, emissive: sk.clone().lerp(new THREE.Color('#ff3a1a'), 0.5), emissiveIntensity: 0.07 }, true)
    : M(look.skin, { roughness: 0.45, emissive: sk.clone().lerp(new THREE.Color('#ff3a1a'), 0.5), emissiveIntensity: 0.08 });
  const matSet = {
    skin,
    shirt: cloth(look.shirt, 0.8), trim: cloth(look.trim, 0.8), shorts: cloth(look.shorts, 0.85),
    shoe: M(look.shoe, { roughness: 0.55 }), sole: M(new THREE.Color(look.shoe).lerp(new THREE.Color('#ffffff'), 0.75).getStyle(), { roughness: 0.75 }),
    sock: cloth('#f6f6f6', 0.95), laces: M('#ffffff', { roughness: 0.6 }),
    hair: M(look.hair, { roughness: 0.75 }), lens: M('#14161b', { roughness: 0.12, metalness: 0.4 }),
  };
  const lipC = sk.clone().lerp(new THREE.Color(sk.getHSL({}).l > 0.5 ? '#b8444e' : '#6a2528'), 0.55);
  const lipMat = M(lipC.getStyle(), { roughness: 0.45 });
  const white = M('#f3f1ee', { roughness: 0.3 });
  const iris = M(look.sex === 'm' ? '#4b3322' : '#3a2a20', { roughness: 0.3 });
  const dark = M('#0b0a0a', { roughness: 0.25 });
  const mouthIn = M('#3a1214', { roughness: 0.7 });
  const lidMat = skin;
  const browMat = M(new THREE.Color(look.hair).multiplyScalar(0.8).getStyle(), { roughness: 0.8 });

  const key = lookIdx + qn;
  let recipe = RECIPES.get(key);
  if (!recipe) { recipe = buildRecipe(look, lookIdx, qn); RECIPES.set(key, recipe); }
  const F = recipe.F;

  const root = new THREE.Group();
  const body = new THREE.Group();
  const sc = look.height;
  body.scale.set(def.handed === 'L' ? -sc : sc, sc, sc);
  root.add(body);
  const J = {};
  const hips = J.hips = new THREE.Group(); body.add(hips);
  hips.rotation.order = 'YXZ';
  const spine = J.spine = new THREE.Group(); spine.position.y = 0.06; spine.rotation.order = 'YXZ'; hips.add(spine);
  const neck = J.neck = new THREE.Group(); neck.position.set(0, NECK_Y, 0); neck.rotation.order = 'YXZ'; spine.add(neck);
  const head = J.head = new THREE.Group(); head.position.y = HEAD_Y; head.rotation.order = 'YXZ'; neck.add(head);

  const b = look.build, fem = look.sex === 'f';
  const sxw = SH_X * (fem ? 0.9 : 1.0) * (0.5 + 0.5 * b);
  const arms = {};
  const bones = { hips, spine, neck, head };
  for (const [name, sx, N] of [['r', 1, 'R'], ['l', -1, 'L']]) {
    const sh = new THREE.Group(); sh.position.set(sx * sxw, SH_Y, 0); sh.rotation.order = 'YXZ'; spine.add(sh);
    const el = new THREE.Group(); el.position.y = -UA; el.rotation.order = 'XYZ'; sh.add(el);
    const wr = new THREE.Group(); wr.position.y = -FA; wr.rotation.order = 'XYZ'; el.add(wr);
    arms[name] = { sh, el, wr, sx };
    bones['sh' + N] = sh; bones['el' + N] = el;
  }
  bones.wrL = arms.l.wr;
  const pad = buildPaddle(look);
  pad.group.position.y = -0.04; arms.r.wr.add(pad.group);
  const fist = new THREE.Group(); fist.position.y = 0.04; pad.group.add(fist); bones.fist = fist;
  const paddleFace = new THREE.Object3D(); paddleFace.position.y = -0.255; pad.group.add(paddleFace);   // sweet spot (contact point)
  const holdMat = new THREE.MeshStandardMaterial({ color: '#d7e83a', roughness: 0.5 }); mats.push(holdMat);
  const holdBall = new THREE.Mesh(new THREE.SphereGeometry(0.037, 12, 8), holdMat);
  holdBall.visible = false; holdBall.position.set(0.02, -0.1, -0.01); arms.l.wr.add(holdBall);

  const legs = {};
  for (const [name, sx, N] of [['r', 1, 'R'], ['l', -1, 'L']]) {
    const th = new THREE.Group(); th.position.set(sx * HIP_X * (0.55 + 0.45 * b), 0, 0); th.rotation.order = 'ZXY'; hips.add(th);
    const kn = new THREE.Group(); kn.position.y = -L1; kn.rotation.order = 'XYZ'; th.add(kn);
    const an = new THREE.Group(); an.position.y = -L2; an.rotation.order = 'XYZ'; kn.add(an);
    legs[name] = { th, kn, an, sx };
    bones['th' + N] = th; bones['kn' + N] = kn; bones['an' + N] = an;
  }
  const skinOnly = (o) => { void o; };
  void skinOnly;
  for (const k in bones) bones[k].name = k;
  for (const p of recipe.merged) {
    const mesh = new THREE.Mesh(p.geo, matSet[p.mat]);
    mesh.castShadow = !(p.bone === 'head' && p.mat === 'lens');
    (bones[p.bone] || hips).add(mesh);
  }
  // left-hand sleeves/arms use the same recipe; nothing else to place

  // ---- number on the back + chest logo (bent onto the torso surface)
  const rzAt = (y) => 0.108 + (y - 0.13) * 0.04;
  const numTex = numberTexture(String(def.id + 1), look.trim);
  const numMat = new THREE.MeshBasicMaterial({ map: numTex, transparent: true, depthWrite: false });
  mats.push(numMat);
  const bent = (w, h, y, sgn, circ) => {
    const g = circ ? new THREE.CircleGeometry(w / 2, 14) : new THREE.PlaneGeometry(w, h, 6, 1);
    const p = g.attributes.position;
    const rx = 0.18 * b, rz = (0.114 + (fem ? 0.012 : 0.002)) * b;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), yy = p.getY(i) + y;
      p.setZ(i, sgn * (rz * Math.sqrt(Math.max(0.0, 1 - (x / rx) * (x / rx))) + 0.004 - (fem && sgn < 0 ? 0.012 : 0)));
      p.setY(i, yy);
    }
    return g;
  };
  void rzAt;
  const back = new THREE.Mesh(bent(0.17, 0.17, 0.3, 1), numMat);
  back.scale.x = def.handed === 'L' ? -1 : 1; spine.add(back);
  const logoMat = new THREE.MeshStandardMaterial({ color: look.trim, roughness: 0.7, side: THREE.DoubleSide }); mats.push(logoMat);
  const logo = new THREE.Mesh(bent(0.045, 0.045, 0.37, -1, true), logoMat);
  logo.position.x = 0.07 * b; spine.add(logo);

  // ---- face (dynamic parts)
  const eyes = [], lids = [], brows = [];
  for (const sx of [-1, 1]) {
    const eg = new THREE.Group(); eg.position.set(sx * F.eyeX, F.eyeY, F.eyeZ + 0.0045); eg.rotation.order = 'YXZ'; head.add(eg);
    if (Q.detail) {
      eg.add(new THREE.Mesh(new THREE.SphereGeometry(0.0115, 10, 8), white));
      const ir = new THREE.Mesh(new THREE.SphereGeometry(0.0117, 10, 4, 0, Math.PI * 2, 0, 0.62), iris); ir.rotation.x = -Math.PI / 2; eg.add(ir);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.0119, 8, 3, 0, Math.PI * 2, 0, 0.27), dark); pu.rotation.x = -Math.PI / 2; eg.add(pu);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0128, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), lidMat);
      lid.position.copy(eg.position); head.add(lid); lids.push(lid);
    } else {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.0105, 6, 5), dark); e.scale.set(1, 0.85, 0.6); eg.add(e);
    }
    eyes.push(eg);
    const bg = new THREE.Group(); bg.position.set(sx * F.eyeX, F.browY, F.browZ + 0.006); head.add(bg);
    const bm = new THREE.Mesh(new THREE.CapsuleGeometry(0.0042, 0.034, 2, 5), browMat);
    bm.rotation.z = Math.PI / 2; bm.scale.z = 0.7; bg.add(bm);
    bg.userData.sx = sx; brows.push(bg);
  }
  const mouthG = new THREE.Group(); mouthG.position.set(0, F.mouthY, F.mouthZ + 0.003); head.add(mouthG);
  const mIn = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), mouthIn); mIn.scale.set(1, 0.5, 0.3); mIn.position.z = 0.004; mouthG.add(mIn);
  const upper = [], lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.0053, 0.024, 2, 5), lipMat);
  lower.rotation.z = Math.PI / 2; lower.scale.z = 0.8; lower.position.set(0, -0.0072, -0.001); mouthG.add(lower);
  for (const s of [-1, 1]) {
    const g = new THREE.Group(); g.position.set(s * 0.0105, 0, 0); g.userData.s = s; mouthG.add(g);
    const c = new THREE.Mesh(new THREE.CapsuleGeometry(0.0046, 0.0155, 2, 5), lipMat); c.rotation.z = Math.PI / 2; c.scale.z = 0.8; c.position.z = s * s * 0.0; g.add(c);
    c.position.z = -0.0005 - (Math.abs(s) * 0.0); upper.push(g);
  }
  head.traverse((o) => { if (o.isMesh && !o.geometry.userData.shared) o.castShadow = false; });

  // ---- ring / blob shadow
  let ring = null;
  if (def.human) {
    ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 40), new THREE.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.renderOrder = 2; root.add(ring);
    const ring2 = new THREE.Mesh(new THREE.CircleGeometry(0.42, 40), new THREE.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: 0.16, depthWrite: false }));
    ring2.rotation.x = -Math.PI / 2; ring2.position.y = 0.018; root.add(ring2);
    ring.userData.fill = ring2;
  }
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.5, 20), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.18, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.012; blob.scale.set(1, 0.8, 1); root.add(blob);

  const allMats = [...mats, ...pad.mats];
  const uniqMats = [...new Set(allMats)];

  const face = { browH: 0, browT: 0, curve: 0.3, open: 0, squint: 0, blink: 0, gyaw: 0, gpitch: 0, hyaw: 0, hpitch: 0 };
  const _v = new THREE.Vector3();

  function applyLeg(L, P, f, lift, out, mirrorSign) {
    const hipY = HIP_H - P[C.hipsDY];
    const hh = Math.max(0.15, hipY - ANK - lift);       // vertical hip -> ankle distance
    const hh3 = Math.hypot(hh, out);
    let d = Math.hypot(f, hh3);
    d = Math.min(d, L1 + L2 - 0.002);
    const beta = Math.atan2(f, hh3);
    const gam = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const kap = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
    const thigh = beta + gam;
    const knee = -(Math.PI - kap);
    L.th.rotation.set(thigh, -P[C.hipsYaw] * 0.5, mirrorSign * Math.atan2(out, hh));
    L.kn.rotation.set(knee, 0, 0);
    L.an.rotation.set(-(thigh + knee) - Math.min(0.5, lift * 3.2), 0, 0);
  }

  function setArm(A, side, P, sg) {
    const p = side === 'r' ? ['rShYaw', 'rShPitch', 'rShAbd', 'rElFlex', 'rElTwist', 'rWrX', 'rWrZ'] : ['lShYaw', 'lShPitch', 'lShAbd', 'lElFlex', 'lElTwist', 'lWrX', 'lWrZ'];
    A.sh.rotation.set(P[C[p[1]]], sg * P[C[p[0]]], sg * P[C[p[2]]]);
    A.el.rotation.set(P[C[p[3]]], sg * P[C[p[4]]], 0);
    A.wr.rotation.set(P[C[p[5]]], 0, sg * P[C[p[6]]]);
  }

  let rollPrev = 0;
  function solvePaddle(P) {
    const A = arms.r;
    _q1.setFromEuler(A.sh.rotation);
    _e.set(P[C.rElFlex], P[C.rElTwist], 0, 'XYZ'); _q2.setFromEuler(_e); _q1.multiply(_q2);
    _q3.setFromEuler(A.wr.rotation); _q1.multiply(_q3);
    const yaw = -P[C.spYaw] * 0.6 + P[C.padAim], pit = P[C.padOpen];
    _d.set(-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit));
    _q1.invert(); _d.applyQuaternion(_q1);
    const phi = Math.atan2(_d.x, _d.z);
    let dd = phi - rollPrev;
    dd = ((dd + Math.PI / 2) % Math.PI + Math.PI) % Math.PI - Math.PI / 2;
    rollPrev += dd;
    pad.group.rotation.y = rollPrev;
  }

  function apply(P, env) {
    const dt = env.dt;
    body.position.set(P[C.rootX], P[C.rootY], -P[C.rootF]);
    hips.position.y = HIP_H - P[C.hipsDY];
    hips.rotation.set(P[C.hipsPitch], P[C.hipsYaw], P[C.hipsRoll]);
    spine.rotation.set(P[C.spPitch], P[C.spYaw], P[C.spRoll]);
    setArm(arms.r, 'r', P, 1);
    setArm(arms.l, 'l', P, -1);
    solvePaddle(P);
    applyLeg(legs.r, P, P[C.rFootF], P[C.rFootL], P[C.rFootOut], 1);
    applyLeg(legs.l, P, P[C.lFootF], P[C.lFootL], P[C.lFootOut], -1);
    holdBall.visible = false;

    neck.rotation.set(P[C.hdPitch] * 0.45, P[C.hdYaw] * 0.5, P[C.hdRoll] * 0.5);
    head.rotation.set(P[C.hdPitch] * 0.55, P[C.hdYaw] * 0.5, P[C.hdRoll] * 0.5);
    let yawT = 0, pitT = 0;
    if (env.lookAt) {
      root.updateMatrixWorld(true);
      _v.copy(env.lookAt);
      head.worldToLocal(_v);
      yawT = Math.atan2(-_v.x, -_v.z);
      pitT = Math.atan2(_v.y, Math.hypot(_v.x, _v.z));
      if (_v.z > 0.3) { yawT = clamp(yawT, -2, 2); }
    }
    const k = damp(14, dt);
    const hyT = clamp(yawT * 0.62, -0.95, 0.95), hpT = clamp(pitT * 0.5, -0.5, 0.45);
    face.hyaw += (hyT - face.hyaw) * k; face.hpitch += (hpT - face.hpitch) * k;
    head.rotation.y += face.hyaw; head.rotation.x += face.hpitch;
    const gyT = clamp(yawT - face.hyaw - P[C.hdYaw] * 0.5, -0.5, 0.5), gpT = clamp(pitT - face.hpitch, -0.3, 0.3);
    face.gyaw += (gyT - face.gyaw) * damp(25, dt); face.gpitch += (gpT - face.gpitch) * damp(25, dt);

    let browH = 0, browT = 0, curve = 0.15, openT = 0, squint = 0;
    const em = env.emotion;
    if (em === 'happy') { browH = 0.6; curve = 0.8; openT = 0.15; }
    else if (em === 'sad') { browT = 0.7; browH = -0.1; curve = -0.7; squint = 0.1; }
    else if (em === 'focused') { browT = -0.8; browH = -0.4; curve = 0.0; squint = 0.35; }
    const an = env.animName;
    if (an === 'celebrate') { curve = 1.0; openT = 0.8; browH = 0.8; browT = 0; }
    else if (an === 'dejected') { curve = -0.9; browT = 0.9; openT = 0; squint = 0.15; }
    else if (an === 'smash' || an === 'serve' || an === 'drive' || an === 'lob') {
      const x = env.animT;
      if (x > 0.05 && x < 0.34) { openT = Math.max(openT, an === 'smash' ? 0.8 : 0.4); curve = 0; browT = -0.6; squint = 0.4; }
    }
    const kf = damp(12, dt);
    face.browH += (browH - face.browH) * kf; face.browT += (browT - face.browT) * kf;
    face.curve += (curve - face.curve) * kf; face.open += (openT - face.open) * kf; face.squint += (squint - face.squint) * kf;
    const per = 3.1 + (def.id % 4) * 0.55, ph = ((env.time + def.id * 1.37) % per);
    const bl = ph < 0.13 ? Math.sin((ph / 0.13) * Math.PI) : 0;
    face.blink = bl;
    eyes.forEach((eg, i) => {
      eg.rotation.set(face.gpitch, face.gyaw, 0);
      if (lids.length) lids[i].rotation.x = (1.05 - face.squint * 0.5) * (1 - bl) + (-1.5) * bl;
      else eg.scale.set(1, Math.max(0.07, (1 - face.squint * 0.45) * (1 - bl * 0.93)), 1);
    });
    for (const bg of brows) {
      bg.position.y = F.browY + face.browH * 0.007 - face.squint * 0.004 + (bg.userData.sx > 0 ? 0 : 0);
      bg.rotation.z = -bg.userData.sx * face.browT * 0.32 + bg.userData.sx * 0.06;
    }
    const cv = face.curve;
    for (const g of upper) { g.rotation.z = g.userData.s * cv * 0.32; g.position.y = cv * 0.0022 + face.open * 0.001; }
    lower.position.y = -0.0072 - face.open * 0.01;
    mIn.visible = face.open > 0.06;
    mIn.scale.set(0.8 + 0.3 * face.open, 0.1 + 0.9 * face.open, 0.3);
    mIn.position.y = -face.open * 0.005;

    if (env.ghost !== undefined && Math.abs(env.ghost - ghostNow) > 0.002) { setGhost(env.ghost); }
  }
  let ghostNow = 1;
  function setGhost(g) {
    ghostNow = g;
    const tr = g < 0.999;
    for (const m of uniqMats) {
      if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.opacity;
      const wantT = tr || m.userData.baseTransparent === true;
      if (m.transparent !== wantT) { m.transparent = wantT; m.needsUpdate = true; }
      m.opacity = m.userData.baseOpacity * g;
    }
  }
  for (const m of uniqMats) if (m.transparent) m.userData.baseTransparent = true;

  function dispose() {
    root.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
    for (const m of uniqMats) { if (m.map) m.map.dispose(); m.dispose(); }
    for (const o of [ring, ring && ring.userData.fill, blob]) if (o && o.material) o.material.dispose();   // not ghosted, so not in uniqMats
  }

  root.traverse((o) => { if (o.isMesh) o.frustumCulled = true; });
  return { root, body, J, arms, legs, apply, setGhost, dispose, ring, look, headObj: head, paddle: pad.group, paddleFace, blob, triangles: recipe.tris };
}
