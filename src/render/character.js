// Procedural realistic pickleball athlete with a real joint hierarchy (same joint / IK interface as before).
// Anatomy is built from tapered elliptical tubes (see body.js). Body, head, face parts, hands, shoes and paddle are ONE rigidly
// skinned mesh whose "bones" are the joint groups (plus the few face nodes that animate), so a character costs 2-3 draw calls
// (+1-2 in the shadow pass) instead of ~50. What used to be separate materials is stored per vertex (see mergeRigid / rigMaterial).
import * as THREE from 'three';
import { C, NCH } from './pose.js';
import { clamp, damp, canvasTexture, makeCanvas } from './util.js';
import { tube, ring, mergeRigid, mirrorX, brimGeo, skullGeo, capGeo, planarUV, weldNormals as weldN, weaveTexture } from './body.js';

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _e = new THREE.Euler(), _d = new THREE.Vector3();

const ARM_R = ['rShYaw', 'rShPitch', 'rShAbd', 'rElFlex', 'rElTwist', 'rWrX', 'rWrZ'];
const ARM_L = ['lShYaw', 'lShPitch', 'lShAbd', 'lElFlex', 'lElTwist', 'lWrX', 'lWrZ'];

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
  { sex: 'm', skin: '#e6a77c', hair: '#3a2417', hairStyle: 'short', head: 'visor', shirt: '#ff7a1f', trim: '#ffffff', shorts: '#23324d', shoe: '#f4f4f4', paddle: '#ff4a3d', paddle2: '#ffd23f', height: 1.0, build: 1.0, sleeves: true, neck: 'v', bottom: 'shorts', short: 0.27, jaw: 0.27 },
  { sex: 'f', skin: '#7d4528', hair: '#17110d', hairStyle: 'puff', head: 'band', shirt: '#ff4f6e', trim: '#ffe3ea', shorts: '#ffffff', shoe: '#ffd23f', paddle: '#ffd23f', paddle2: '#ff4f6e', height: 0.955, build: 0.95, sleeves: true, neck: 'crew', bottom: 'shorts', short: 0.17, jaw: 0.34 },
  { sex: 'f', skin: '#f0b99a', hair: '#d9a93e', hairStyle: 'ponytail', head: 'none', shirt: '#7c4dff', trim: '#d9ccff', shorts: '#2a2350', shoe: '#8fe3ff', paddle: '#7cf0c9', paddle2: '#7c4dff', height: 0.935, build: 0.92, sleeves: false, neck: 'crew', bottom: 'skirt', short: 0.15, jaw: 0.36 },
  { sex: 'm', skin: '#bf7448', hair: '#241a14', hairStyle: 'buzz', head: 'cap', glasses: true, shirt: '#f4f1ea', trim: '#7c4dff', shorts: '#4a3a8a', shoe: '#7c4dff', paddle: '#2ec4b6', paddle2: '#f4f1ea', height: 1.035, build: 1.1, sleeves: true, neck: 'crew', bottom: 'shorts', short: 0.3, jaw: 0.24 },
];

const Qs = {
  high: { seg: 10, sub: 1, hw: 42, hh: 32, hair: [28, 13], detail: true },
  medium: { seg: 10, sub: 1, hw: 36, hh: 28, hair: [26, 13], detail: true },
  low: { seg: 8, sub: 0, hw: 22, hh: 16, hair: [18, 9], detail: false },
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
  const key = 'pad' + c1 + c2;
  if (_texCache[key]) return _texCache[key];
  const c = makeCanvas(128, 160), g = c.getContext('2d');
  g.fillStyle = c1; g.fillRect(0, 0, 128, 160);
  g.fillStyle = c2;
  g.beginPath(); g.arc(64, 62, 40, 0, Math.PI * 2); g.fill();
  g.fillStyle = c1; g.beginPath(); g.arc(64, 62, 22, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)';
  for (let i = 0; i < 3; i++) g.fillRect(0, 118 + i * 12, 128, 5);
  return (_texCache[key] = canvasTexture(c));
}
function buildPaddle(put) {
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
  // ExtrudeGeometry group 0 = the two faces, group 1 = the rim
  for (const gr of geo.groups) {
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      const a = geo.attributes[name];
      part.setAttribute(name, new THREE.BufferAttribute(a.array.slice(gr.start * a.itemSize, (gr.start + gr.count) * a.itemSize), a.itemSize));
    }
    put('pad', gr.materialIndex === 0 ? 'padFace' : 'padEdge', part, { pos: [0, -0.12, 0] });
  }
  geo.dispose();
  put('pad', 'handle', new THREE.CylinderGeometry(0.02, 0.023, 0.15, 10), { pos: [0, -0.065, 0] });
}

// ------------------------------------------------------------------ face sculpt + procedural textures
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gau = (x, y, cx, cy, sx, sy, a) => a * Math.exp(-(((x - cx) / sx) ** 2) - (((y - cy) / sy) ** 2));
// per-look face character (nose size, brow ridge, cheek fullness, lip fullness, chin, eye openness)
const FACES = [
  { nose: 0.92, brow: 1.0, cheek: 0.9, lip: 0.9, chin: 1.05, jawL: 1.0 },
  { nose: 0.95, brow: 0.55, cheek: 1.25, lip: 1.3, chin: 0.9, jawL: 0.8 },
  { nose: 0.78, brow: 0.5, cheek: 1.0, lip: 1.0, chin: 0.85, jawL: 0.7 },
  { nose: 1.0, brow: 1.1, cheek: 0.8, lip: 0.95, chin: 1.2, jawL: 1.2 },
];
function sculptFn(look, lookIdx) {
  const f = FACES[lookIdx % FACES.length];
  return (x, y, z, dz) => {
    if (dz > -0.05) return 0;
    const fw = smooth(-0.05, -0.45, dz);              // front-facing weight
    const ax = Math.abs(x);
    let a = 0;
    // brow ridge + glabella + forehead
    a += gau(ax, y, 0.031, 0.043, 0.021, 0.0075, 0.0042 * f.brow);
    a += gau(ax, y, 0.0, 0.034, 0.013, 0.009, 0.0034 * f.brow);
    a += gau(ax, y, 0.0, 0.078, 0.045, 0.032, 0.0022);
    a += gau(ax, y, 0.064, 0.035, 0.016, 0.03, -0.0035);                                    // temples
    // eye sockets (floor) with upper fold and lower lid roll
    a += gau(ax, y, 0.0315, 0.0105, 0.0165, 0.0115, -0.0052);
    a += gau(ax, y, 0.0315, 0.0275, 0.017, 0.0045, -0.0018);
    a += gau(ax, y, 0.0315, -0.0085, 0.016, 0.0038, 0.0014);
    // cheekbones, cheeks, hollow under them
    a += gau(ax, y, 0.047, -0.016, 0.018, 0.014, 0.0045 * f.cheek);
    a += gau(ax, y, 0.036, -0.043, 0.021, 0.02, 0.0025 * f.cheek);
    a += gau(ax, y, 0.053, -0.05, 0.016, 0.02, -0.0018);
    // nose: bridge -> dorsum -> tip, alae, nostril wells, columella
    const n = f.nose;
    a += gau(ax, y, 0.0, 0.020, 0.0075, 0.012, 0.0030 * n);
    a += gau(ax, y, 0.0, 0.006, 0.0075, 0.010, 0.0066 * n);
    a += gau(ax, y, 0.0, -0.007, 0.0078, 0.009, 0.0108 * n);
    a += gau(ax, y, 0.0, -0.0185, 0.0092, 0.0090, 0.0097 * n);
    a += gau(ax, y, 0.0128 * n, -0.0225, 0.0064, 0.0070, 0.0060 * n);
    a += gau(ax, y, 0.0068, -0.0315, 0.0034, 0.0022, -0.0040);
    a += gau(ax, y, 0.0, -0.0375, 0.011, 0.005, -0.0028);                                    // subnasal shadow
    a += gau(ax, y, 0.0215, -0.0295, 0.007, 0.012, -0.0016);                                 // nasolabial crease
    // philtrum groove + ridges, upper lip / muzzle fullness
    a += gau(ax, y, 0.0, -0.047, 0.0036, 0.0085, -0.0016);
    a += gau(ax, y, 0.0072, -0.047, 0.0035, 0.0085, 0.0014);
    a += gau(ax, y, 0.0, -0.052, 0.028, 0.02, 0.0062 * f.lip);
    a += gau(ax, y, 0.0, -0.0705, 0.016, 0.0034, -0.0026);                                   // mentolabial groove
    a += gau(ax, y, 0.0, -0.082, 0.024, 0.016, 0.0072 * f.chin);                             // chin
    a += gau(ax, y, 0.047, -0.078, 0.02, 0.016, 0.0025 * f.jawL);                            // jaw line
    return a * fw;
  };
}

let _texCache = {};
function skinTexture(fem, hi) {
  const key = (fem ? 'f' : 'm') + (hi ? 'h' : 'l');
  if (_texCache[key]) return _texCache[key];
  const N = hi ? 256 : 128, c = makeCanvas(N, N), g = c.getContext('2d');
  const X = (x) => ((x + 0.1) / 0.2) * N, Y = (y) => (1 - (y + 0.14) / 0.28) * N, R = (r) => (r / 0.2) * N;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N);
  const blob = (x, y, rx, ry, rgba, a) => {
    g.save(); g.translate(X(x), Y(y)); g.scale(1, ry / rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, R(rx)); gr.addColorStop(0, rgba.replace('A', a)); gr.addColorStop(1, rgba.replace('A', 0));
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, R(rx), 0, Math.PI * 2); g.fill(); g.restore();
  };
  for (const s of [-1, 1]) {
    blob(s * 0.042, -0.03, 0.03, 0.026, 'rgba(255,128,118,A)', fem ? 0.34 : 0.22);          // cheeks
    blob(s * 0.0315, 0.012, 0.022, 0.015, 'rgba(150,110,125,A)', 0.34);                    // eye sockets
    blob(s * 0.0315, 0.0, 0.018, 0.012, 'rgba(235,150,150,A)', 0.2);                        // lid flush
    blob(s * 0.013, -0.024, 0.009, 0.008, 'rgba(255,125,115,A)', 0.2);                    // alae
    blob(s * 0.02, 0.07, 0.05, 0.03, 'rgba(255,215,200,A)', 0.0);
    blob(s * 0.052, -0.07, 0.025, 0.02, 'rgba(120,90,80,A)', 0.0);
  }
  blob(0, -0.019, 0.013, 0.011, 'rgba(255,125,115,A)', 0.26);                                // nose tip
  blob(0, 0.0, 0.012, 0.03, 'rgba(255,170,160,A)', 0.14);                                   // bridge
  blob(0, 0.085, 0.06, 0.028, 'rgba(255,235,225,A)', 0.4);                                  // forehead highlight area
  blob(0, -0.082, 0.02, 0.014, 'rgba(255,140,130,A)', 0.14);                                // chin
  blob(0, -0.052, 0.024, 0.014, 'rgba(255,150,140,A)', 0.22);                               // lip surround
  g.fillStyle = 'rgba(38,14,12,0.92)';                                                        // nostrils
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(X(s * 0.0066), Y(-0.0318), R(0.0033), R(0.0022), s * -0.4, 0, Math.PI * 2); g.fill(); }
  // freckle-like pore noise
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < (hi ? 1400 : 300); i++) { g.fillStyle = `rgba(150,90,80,${0.02 + rnd() * 0.04})`; g.fillRect(rnd() * N, rnd() * N, 1, 1); }
  return (_texCache[key] = canvasTexture(c, { aniso: 4 }));
}
function hairTexture() {
  if (_texCache.hair) return _texCache.hair;
  const c = makeCanvas(256, 128), g = c.getContext('2d');
  g.fillStyle = '#b4b4b4'; g.fillRect(0, 0, 256, 128);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 420; i++) {
    const x = rnd() * 256, l = 128, v = 120 + rnd() * 135;
    g.strokeStyle = `rgba(${v | 0},${v | 0},${v | 0},0.4)`; g.lineWidth = 0.6 + rnd() * 1.6;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (rnd() - 0.5) * 5, l); g.stroke();
  }
  return (_texCache.hair = canvasTexture(c, { srgb: true, repeat: true, aniso: 4 }));
}
function irisTexture(col) {
  const key = 'iris' + col;
  if (_texCache[key]) return _texCache[key];
  const c = makeCanvas(128, 64), g = c.getContext('2d');
  const base = new THREE.Color(col), hi = base.clone().lerp(new THREE.Color('#e8d2a0'), 0.35), dk = base.clone().multiplyScalar(0.45);
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, '#050505'); grd.addColorStop(0.3, '#050505'); grd.addColorStop(0.34, '#' + hi.getHexString());
  grd.addColorStop(0.55, '#' + base.getHexString()); grd.addColorStop(0.86, '#' + dk.getHexString()); grd.addColorStop(0.97, '#1a1210'); grd.addColorStop(1, '#2a2220');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 64);
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) { const x = rnd() * 128; g.strokeStyle = rnd() < 0.5 ? 'rgba(255,230,190,0.16)' : 'rgba(0,0,0,0.2)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 22); g.lineTo(x + (rnd() - 0.5) * 2, 56); g.stroke(); }
  return (_texCache[key] = canvasTexture(c, { aniso: 2 }));
}

// Lip / brow patches that hug the sculpted face (probe(x, y) -> surface z)
function lipGeo(probe, my, half, upper, X, bump, nx = 10, ny = 4) {
  const pos = [], idx = [];
  const topY = (x) => { const c = Math.cos(Math.PI / 2 * x / X); return 0.0078 * Math.pow(c, 0.85) - 0.0014 * Math.exp(-((x / 0.0034) ** 2)) + 0.0004; };
  const botY = (x) => -0.0112 * Math.pow(Math.cos(Math.PI / 2 * x / X), 0.7);
  const sag = (x) => -0.0013 * (x / X) ** 2;
  const x0 = half ? 0 : -X, x1 = X;
  for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, ax = Math.abs(x);
    const yt = upper ? topY(ax) + sag(ax) : sag(ax) - 0.0002, yb = upper ? sag(ax) + 0.0002 : botY(ax) + sag(ax);
    for (let j = 0; j <= ny; j++) {
      const v = j / ny, y = yt + (yb - yt) * v;
      const prof = Math.pow(Math.sin(Math.PI * v), 0.75) * Math.pow(Math.cos(Math.PI / 2 * ax / X), 0.5);
      pos.push(x, y, probe(x, my + y) - 0.0003 - bump * prof);
    }
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const a = i * (ny + 1) + j, b = a + 1, c = a + ny + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  const N = g.attributes.normal, P = g.attributes.position; let d = 0; for (let i = 0; i < P.count; i++) d += N.getZ(i); if (d > 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(P.count * 2), 2));
  return g;
}
function browGeo(probe, eyeX, browY, fem, strength) {
  const pos = [], idx = [], N = 10, cols = 3;
  for (let i = 0; i <= N; i++) {
    const t = i / N, xa = 0.0105 + t * 0.0555 * (fem ? 0.96 : 1);
    const arch = 0.0052 * Math.sin(Math.PI * (0.06 + 0.78 * t) ) - 0.0042 * t * t - (fem ? 0 : 0.0006) + (fem ? 0.0016 * Math.sin(Math.PI * t) : 0);
    const hgt = (fem ? 0.0036 : 0.0052) * strength * (1 - 0.62 * Math.pow(t, 1.4)) + 0.0007;
    for (let j = 0; j < cols; j++) {
      const v = j / (cols - 1), y = arch + hgt * (0.5 - v), x = xa + (v - 0.5) * 0.0004;
      const z = probe(x, browY + y);
      pos.push(x - eyeX, y, z - 0.0005 - (j === 1 ? 0.0012 : 0));
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  const Nm = g.attributes.normal; let d = 0; for (let i = 0; i < Nm.count; i++) d += Nm.getZ(i); if (d > 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}

// ------------------------------------------------------------------ one material for the whole rig
/** Patch a Standard / Physical material so it reads roughness, metalness, bump, texture slot, skin and unlit flags per vertex. */
function rigMaterial(m, tex) {
  m.vertexColors = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tSkin = { value: tex.skin }; sh.uniforms.tHair = { value: tex.hair }; sh.uniforms.tPad = { value: tex.pad }; sh.uniforms.tIris = { value: tex.iris };
    const vary = 'varying vec4 vPbr; varying vec3 vMisc; varying vec2 vAUv;';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aPbr; attribute vec3 aMisc; ${vary}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = aPbr; vMisc = aMisc; vAUv = uv;')
      // every vertex has exactly one bone: skip the other three matrix fetches
      .replace('#include <skinbase_vertex>', 'mat4 boneMatX = getBoneMatrix( skinIndex.x ); mat4 boneMatY = mat4( 0.0 ), boneMatZ = mat4( 0.0 ), boneMatW = mat4( 0.0 );');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${vary} uniform sampler2D tSkin, tHair, tPad, tIris;`)
      .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment.replaceAll('bumpScale *', 'bumpScale * vPbr.z *'))
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 aDx = dFdx( vAUv ), aDy = dFdy( vAUv );
        if ( vMisc.x > 0.5 ) {
          if ( vMisc.x < 1.5 ) diffuseColor.rgb *= textureGrad( tSkin, vAUv, aDx, aDy ).rgb;
          else if ( vMisc.x < 2.5 ) diffuseColor.rgb *= textureGrad( tHair, vAUv, aDx, aDy ).rgb;
          else if ( vMisc.x < 3.5 ) diffuseColor.rgb *= textureGrad( tPad, vAUv, aDx, aDy ).rgb;
          else diffuseColor.rgb *= textureGrad( tIris, vAUv, aDx, aDy ).rgb;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance = totalEmissiveRadiance * vMisc.y + diffuseColor.rgb * vMisc.z;
        diffuseColor.rgb *= 1.0 - vMisc.z;`);
  };
  m.customProgramCacheKey = () => 'rig';
  return m;
}
const IRIS = ['#5a3c24', '#3a2616', '#4f7f96', '#4a3220'];

/** What used to be one material each. `skinned` marks skin (emissive warmth; its own physical material at high quality). */
function styles(look, qn) {
  const sk = new THREE.Color(look.skin), hairC = new THREE.Color(look.hair);
  const st = (color, r, o = {}) => ({ color: new THREE.Color(color), r, ...o });
  const skin = st(sk, qn === 'high' ? 0.46 : 0.5, { skin: 1 });
  const cloth = (c, r = 0.82) => st(c, r, { bump: 1 });
  return {
    skin, skinH: { ...skin, tex: 1 }, lid: { ...skin, tex: 1 },
    shirt: cloth(look.shirt, 0.8), trim: cloth(look.trim, 0.8), shorts: cloth(look.shorts, 0.85), sock: cloth('#f6f6f6', 0.95),
    shoe: st(look.shoe, 0.55), sole: st(new THREE.Color(look.shoe).lerp(new THREE.Color('#ffffff'), 0.75).getStyle(), 0.75),
    laces: st('#ffffff', 0.6), logo: st(look.trim, 0.7),
    hair: st(hairC, 0.58, qn !== 'low' ? { tex: 2 } : {}), lens: st('#14161b', 0.12, { m: 0.4 }),
    lip: st(sk.clone().lerp(new THREE.Color(sk.getHSL({}).l > 0.5 ? '#c0505a' : '#7a2e30'), 0.5).getStyle(), 0.4),
    white: st('#ece6df', 0.28), iris: st('#ffffff', 0.22, { tex: 4 }), dark: st('#0b0a0a', 0.25), lash: st('#1a1210', 0.8),
    catch: st('#ffffff', 1, { unlit: 1 }), mouthIn: st('#2a0d0f', 0.7),
    brow: st(hairC.clone().lerp(new THREE.Color('#2a1a10'), hairC.getHSL({}).l > 0.4 ? 0.62 : 0.25).getStyle(), 0.85),
    padFace: st('#ffffff', 0.45, { m: 0.05, tex: 3 }), padEdge: st('#202225', 0.6), handle: st('#2b2d31', 0.8),
  };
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
  const nk = fem ? 0.04 : 0.048;
  put('neck', 'skin', T([[-0.09, nk * 1.12, nk * 1.15, 0, 0.004], [0.0, nk * 1.05, nk * 1.1, 0, 0.004], [0.07, nk * 0.95, nk * 1.0, 0, 0.0], [0.17, nk * 0.78, nk * 0.84, 0, 0.0]], 12));
  if (look.neck === 'v') {   // skin V under the collar
    const vg = new THREE.BufferGeometry();
    const v = new Float32Array([-0.05, 0.003, -0.07, 0.05, 0.003, -0.07, 0, -0.07, -0.1]);
    vg.setAttribute('position', new THREE.BufferAttribute(v, 3)); vg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]), 3));
    vg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    put('neck', 'skin', vg);
  }

  // ---- head (sculpted skull, features blended into the mesh)
  const HP = { ...HEAD, jaw: look.jaw };
  const skull = skullGeo(HP, { w: Q.hw, h: Q.hh, sculpt: sculptFn(look, lookIdx) });
  const raw = skull.clone();
  put('head', 'skinH', skull);
  // surface probe for facial features
  const probe = new THREE.Mesh(raw, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  probe.updateMatrixWorld(true);
  const rc = new THREE.Raycaster();
  const faceZ = (x, y) => { rc.set(new THREE.Vector3(x, y, -1), new THREE.Vector3(0, 0, 1)); const h = rc.intersectObject(probe, false)[0]; return h ? h.point.z : -0.09; };
  const sideX = (y, z) => { rc.set(new THREE.Vector3(1, y, z), new THREE.Vector3(-1, 0, 0)); const h = rc.intersectObject(probe, false)[0]; return h ? h.point.x : 0.077; };
  const F = { eyeX: fem ? 0.0305 : 0.0315, eyeY: 0.0105, browY: 0.0345, mouthY: -0.0565 };
  F.eyeZ = faceZ(F.eyeX, F.eyeY); F.browZ = faceZ(F.eyeX, F.browY); F.mouthZ = faceZ(0, F.mouthY);
  const fc = FACES[lookIdx % FACES.length];
  const brow = browGeo(faceZ, F.eyeX, F.browY, fem, Math.max(0.95, fc.brow + 0.35));
  const lipX = fem ? 0.0235 : 0.0255;
  const lipUp = lipGeo(faceZ, F.mouthY, true, true, lipX, 0.0027 * fc.lip);
  const lipLo = lipGeo(faceZ, F.mouthY, false, false, lipX * 0.92, 0.0033 * fc.lip);
  // ears: flat shell tucked against the head, flared slightly at the top
  for (const s of [-1, 1]) {
    const ey = -0.012, ez = 0.017, ex = s * (sideX(ey, ez) - 0.004);
    const ear = new THREE.SphereGeometry(0.02, Q.detail ? 10 : 6, Q.detail ? 7 : 5);
    put('head', 'skinH', ear, { pos: [ex, ey, ez], scale: [0.34, 1.25, 0.8], rot: [0.0, s * -0.2, s * -0.2] });
  }
  // hair: smooth caps with a natural, slightly irregular hairline
  const lenJ = (side, fh = 0) => (ps, l) => l * (1 + 0.022 * Math.sin(5 * ps + 1.2) + 0.016 * Math.sin(9 * ps + 0.4)) + side * Math.pow(Math.cos(ps), 2) * 0.12 + fh * Math.max(0, Math.sin(ps)) ** 3;
  const hairCap = (len, tilt, grow, side = 0.0, fh = 0) => put('head', 'hair', capGeo(HP, { tau: tilt, len, grow, lenFn: lenJ(side, fh), edge: 0.5, w: Q.hair[0], h: Q.hair[1] }));
  const lumpy = (g, amp, f) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, y, z) || 1;
      const k = 1 + amp * (Math.sin(f * x / r * 3.1 + 1) * Math.sin(f * y / r * 2.7 + 2) + 0.7 * Math.sin(f * z / r * 3.7 + 0.5) * Math.sin(f * x / r * 5.3));
      p.setXYZ(i, x * k, y * k, z * k);
    }
    return weldN(g);
  };
  switch (look.hairStyle) {
    case 'short': hairCap(1.6, 0.48, 1.06, 0.1); break;
    case 'buzz': hairCap(1.58, 0.4, 1.028, 0.05); break;
    case 'puff': {
      hairCap(1.62, 0.5, 1.045, 0.1);
      put('head', 'hair', lumpy(new THREE.SphereGeometry(0.1, Q.hair[0], Math.round(Q.hair[1] * 0.9)), 0.05, 2.2), { pos: [0, 0.074, 0.036], scale: [1.1, 0.82, 1.02] });
      break;
    }
    case 'ponytail': {
      hairCap(1.7, 0.75, 1.055, 0.08);
      put('head', 'hair', lumpy(new THREE.SphereGeometry(0.034, 12, 9), 0.05, 2), { pos: [0, 0.056, 0.1], scale: [1.05, 0.95, 1.05] });
      put('head', 'trim', ring(0.0215, 0.0215, 0.0062, 0, { seg: 12, rad: 4 }), { pos: [0, 0.052, 0.116], rot: [Math.PI / 2 - 0.4, 0, 0] });
      const tailRows = (k, dx) => [[0.0, 0.025 * k, 0.025 * k, 0, 0], [-0.04, 0.032 * k, 0.03 * k, 0.003 * dx, 0.004], [-0.09, 0.034 * k, 0.03 * k, -0.004 * dx, 0.01], [-0.15, 0.03 * k, 0.026 * k, 0.005 * dx, 0.012], [-0.205, 0.02 * k, 0.017 * k, -0.003 * dx, 0.008], [-0.245, 0.008 * k, 0.007 * k, 0.002 * dx, 0.004], [-0.262, 0.001, 0.001, 0.003 * dx, 0.003]];
      put('head', 'hair', tube(tailRows(1, 1), Q.detail ? 12 : 8, 1), { pos: [0, 0.05, 0.12], rot: [-0.45, 0, 0] });
      if (Q.detail) put('head', 'hair', tube(tailRows(0.5, -1), 8, 1), { pos: [0.012, 0.047, 0.125], rot: [-0.5, 0.05, 0.1] });
      break;
    }
    default: break;
  }
  // headwear
  if (look.head === 'visor') {
    put('head', 'trim', tube([[0.058, 0.0835, 0.1035], [0.092, 0.0795, 0.0985]], Q.seg + 6, 0, { cap0: false, cap1: false }), { rot: [-0.1, 0, 0] });
    put('head', 'shirt', brimGeo({ r0: 0.066, r1: 0.122, arc: 1.85, droop: 0.3, side: 0.022 }), { pos: [0, 0.064, 0] });
  } else if (look.head === 'band') {
    put('head', 'trim', tube([[0.056, 0.0835, 0.1035], [0.088, 0.079, 0.099]], Q.seg + 6, 0, { cap0: false, cap1: false }), { rot: [-0.12, 0, 0] });
  } else if (look.head === 'cap') {
    put('head', 'trim', capGeo(HP, { tau: 0.2, len: 1.5, grow: 1.075, edge: 1, w: Q.hair[0], h: Q.hair[1] }), { pos: [0, 0.004, 0.0] });
    put('head', 'shirt', ball(0.009, 6, 4), { pos: [0, 0.136, 0.022] });
    put('head', 'shirt', brimGeo({ r0: 0.09, r1: 0.152, arc: 1.85, droop: 0.35, side: 0.03 }), { pos: [0, 0.083, 0] });
  }
  if (look.glasses) {
    const gz = F.eyeZ - 0.0155;
    for (const s of [-1, 1]) {
      const lens = new THREE.CylinderGeometry(0.021, 0.021, 0.004, Q.detail ? 14 : 8); lens.scale(1.22, 1, 0.92);
      put('head', 'lens', lens, { pos: [s * F.eyeX, F.eyeY - 0.002, gz], rot: [Math.PI / 2, 0, 0] });
      put('head', 'trim', ring(0.0255, 0.0195, 0.0022, 0, { seg: 14, rad: 4 }), { pos: [s * F.eyeX, F.eyeY - 0.002, gz + 0.0005], rot: [Math.PI / 2, 0, 0] });
      put('head', 'trim', new THREE.BoxGeometry(0.003, 0.004, 0.09), { pos: [s * (HEAD.hx * 0.96), F.eyeY + 0.006, gz + 0.047] });
    }
    put('head', 'trim', new THREE.BoxGeometry(0.02, 0.004, 0.004), { pos: [0, F.eyeY + 0.006, gz] });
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

  // ---- chest logo (bent onto the torso surface; faces -z)
  const logo = bentPatch(look, 0.045, 0.045, 0.37, -1, true);
  { const ix = logo.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    const n = logo.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 0, -1); }
  put('spine', 'logo', logo, { pos: [0.07 * b, 0, 0] });

  // ---- face (dynamic parts): eyes in the sculpted sockets, lids, brows and lips that hug the face.
  // Each moving piece hangs on its own node ("bone"), everything else is baked into the node it follows.
  const ER = 0.0118, ezc = F.eyeZ + 0.0078;
  F.eyePosZ = Q.detail ? ezc : F.eyeZ + 0.0012;
  for (const [N, sx] of [['L', -1], ['R', 1]]) {
    const ex = sx * F.eyeX, at = [ex, F.eyeY, ezc];
    if (Q.detail) {
      put('eye' + N, 'white', new THREE.SphereGeometry(ER, 10, 7, Math.PI, Math.PI));
      put('eye' + N, 'iris', new THREE.SphereGeometry(ER * 1.003, 12, 3, 0, Math.PI * 2, 0, 0.5), { rot: [-Math.PI / 2, 0, 0] });
      const half = (th0, th1) => planarUV(new THREE.SphereGeometry(ER * 1.15, 10, 3, Math.PI, Math.PI, th0, th1), ex, F.eyeY);
      put('lid' + N, 'lid', half(0, Math.PI / 2));
      put('lid' + N, 'lash', new THREE.TorusGeometry(ER * 1.15, 0.0008, 3, 14, Math.PI).rotateX(-Math.PI / 2));
      put('head', 'lid', half(Math.PI / 2, Math.PI / 2), { pos: at, rot: [-0.3, 0, 0] });
      // fixed catch-light (does not follow the gaze, like a real reflection)
      const d2 = ER * ER - 0.0032 * 0.0032 - 0.0042 * 0.0042;
      put('head', 'catch', new THREE.CircleGeometry(0.0011, 6), { pos: [ex + 0.0032, F.eyeY + 0.0042, ezc - Math.sqrt(Math.max(0, d2)) - 0.0004], rot: [0, Math.PI, 0] });
    } else {
      put('eye' + N, 'white', new THREE.SphereGeometry(0.0105, 7, 5), { scale: [1.05, 0.55, 0.45] });
      put('eye' + N, 'dark', new THREE.SphereGeometry(0.0055, 6, 4), { pos: [0, 0, -0.0032], scale: [1, 1, 0.6] });
    }
    put('brow' + N, 'brow', sx < 0 ? mirrorX(brow) : brow.clone());
    put('lip' + N, 'lip', sx < 0 ? mirrorX(lipUp) : lipUp.clone());
  }
  put('lower', 'lip', lipLo);
  put('mouthIn', 'mouthIn', new THREE.SphereGeometry(0.018, 10, 6));
  buildPaddle(put);
  brow.dispose(); lipUp.dispose();

  // merge everything: one geometry (at high quality the skin is a second one, it has its own physical material)
  const ST = styles(look, qn);
  const bones = [], boneIdx = new Map(), buckets = { body: [], skin: [] };
  for (const p of parts) {
    if (p.geo.attributes.position.count < 4) continue;
    if (p.mat === 'skinH') planarUV(p.geo);
    let bi = boneIdx.get(p.bone);
    if (bi === undefined) { bi = bones.length; bones.push(p.bone); boneIdx.set(p.bone, bi); }
    const st = ST[p.mat];
    buckets[qn === 'high' && st.skin ? 'skin' : 'body'].push({ geo: p.geo, bone: bi, st });
  }
  const merged = [];
  let tris = 0;
  for (const name of ['body', 'skin']) {
    if (!buckets[name].length) continue;
    const geo = mergeRigid(buckets[name]);
    geo.userData.shared = true;
    tris += geo.index.count / 3;
    merged.push({ name, geo });
    for (const x of buckets[name]) x.geo.dispose();
  }
  raw.dispose(); probe.material.dispose();
  return { merged, bones, F, tris };
}

/** Flat patch (number / logo) bent onto the torso surface; sgn = +1 back, -1 chest. */
function bentPatch(look, w, h, y, sgn, circ) {
  const fem = look.sex === 'f', b = look.build;
  const g = circ ? new THREE.CircleGeometry(w / 2, 14) : new THREE.PlaneGeometry(w, h, 6, 1);
  const p = g.attributes.position;
  const rx = 0.18 * b, rz = (0.114 + (fem ? 0.012 : 0.002)) * b;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), yy = p.getY(i) + y;
    p.setZ(i, sgn * (rz * Math.sqrt(Math.max(0.0, 1 - (x / rx) * (x / rx))) + 0.004 - (fem && sgn < 0 ? 0.012 : 0)));
    p.setY(i, yy);
  }
  return g;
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
    const t = new THREE.TorusGeometry(0.0305, r, Q.detail ? 4 : 4, Q.detail ? 8 : 6, arc);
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
  const up = tube(prof, Q.detail ? 10 : 8, Q.detail ? 1 : 0);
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
  const key = lookIdx + qn;
  let recipe = RECIPES.get(key);
  if (!recipe) { recipe = buildRecipe(look, lookIdx, qn); RECIPES.set(key, recipe); }
  const F = recipe.F;

  const sk = new THREE.Color(look.skin);
  const emissive = sk.clone().lerp(new THREE.Color('#ff3a1a'), 0.5);
  const tex = {
    skin: skinTexture(look.sex === 'f', qn !== 'low'), hair: qn !== 'low' ? hairTexture() : null,
    pad: paddleTexture(look.paddle, look.paddle2), iris: Q.detail ? irisTexture(IRIS[lookIdx % 4]) : null,
  };
  const mats = [];
  const weave = qn === 'low' ? null : weaveTexture();
  const rigMats = {
    body: rigMaterial(new THREE.MeshStandardMaterial({
      ...(weave ? { bumpMap: weave, bumpScale: 0.35 } : {}), ...(qn !== 'high' ? { emissive, emissiveIntensity: 0.07 } : {}),
    }), tex),
  };
  if (qn === 'high') {
    rigMats.skin = rigMaterial(new THREE.MeshPhysicalMaterial({
      sheen: 0.7, sheenRoughness: 0.45, sheenColor: sk.clone().lerp(new THREE.Color('#ff7a60'), 0.5), clearcoat: 0.05, clearcoatRoughness: 0.55,
      emissive, emissiveIntensity: 0.06,
    }), tex);
  }
  for (const m in rigMats) mats.push(rigMats[m]);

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
  const pad = bones.pad = new THREE.Group();
  pad.position.y = -0.04; arms.r.wr.add(pad);
  const fist = new THREE.Group(); fist.position.y = 0.04; pad.add(fist); bones.fist = fist;
  const paddleFace = new THREE.Object3D(); paddleFace.position.y = -0.255; pad.add(paddleFace);   // sweet spot (contact point)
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
  for (const k in bones) bones[k].name = k;

  // ---- face nodes that animate (their geometry is part of the skinned mesh)
  const node = (name, parent) => { const o = bones[name] = new THREE.Object3D(); o.name = name; parent.add(o); return o; };
  const eyes = [], lids = [], brows = [], upper = [];
  const mouthG = new THREE.Group(); mouthG.position.set(0, F.mouthY, 0); head.add(mouthG);
  for (const [N, sx] of [['L', -1], ['R', 1]]) {
    const eg = node('eye' + N, head); eg.position.set(sx * F.eyeX, F.eyeY, F.eyePosZ); eg.rotation.order = 'YXZ'; eyes.push(eg);
    if (Q.detail) { const lid = node('lid' + N, head); lid.position.copy(eg.position); lids.push(lid); }
    const bg = node('brow' + N, head); bg.position.set(sx * F.eyeX, F.browY, 0); bg.userData.sx = sx; brows.push(bg);
    const lip = node('lip' + N, mouthG); lip.userData.s = sx; upper.push(lip);
  }
  const mIn = node('mouthIn', mouthG); mIn.scale.set(1, 0.5, 0.3); mIn.position.z = F.mouthZ + 0.0035;
  const lower = node('lower', mouthG);

  // ---- the skinned mesh(es): vertices are in joint space, so bind matrix and bone inverses are identity
  const skeleton = new THREE.Skeleton(recipe.bones.map((n) => bones[n]), recipe.bones.map(() => new THREE.Matrix4()));
  const bounds = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0), 2.2);   // fixed, generous (covers every pose): no per-frame recompute
  for (const part of recipe.merged) {
    const mesh = new THREE.SkinnedMesh(part.geo, rigMats[part.name]);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.boundingSphere = bounds;
    mesh.castShadow = true;
    body.add(mesh);
  }

  // ---- number on the back (bent onto the torso surface)
  const numTex = numberTexture(String(def.id + 1), look.trim);
  const numMat = new THREE.MeshBasicMaterial({ map: numTex, transparent: true, depthWrite: false });
  mats.push(numMat);
  const back = new THREE.Mesh(bentPatch(look, 0.17, 0.17, 0.3, 1), numMat);
  back.scale.x = def.handed === 'L' ? -1 : 1; back.renderOrder = 1; spine.add(back);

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

  const uniqMats = mats;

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
    const p = side === 'r' ? ARM_R : ARM_L;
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
    pad.rotation.y = rollPrev;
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
    for (let i = 0; i < eyes.length; i++) {
      const eg = eyes[i];
      eg.rotation.set(face.gpitch, face.gyaw, 0);
      if (lids.length) lids[i].rotation.x = (0.27 - face.squint * 0.2) * (1 - bl) + (-0.5) * bl;
      else eg.scale.set(1, Math.max(0.07, (1 - face.squint * 0.45) * (1 - bl * 0.93)), 1);
    }
    for (let i = 0; i < brows.length; i++) {
      const bg = brows[i];
      bg.position.y = F.browY + face.browH * 0.007 - face.squint * 0.004;
      bg.rotation.z = -bg.userData.sx * face.browT * 0.32 + bg.userData.sx * 0.06;
    }
    const cv = face.curve;
    for (let i = 0; i < upper.length; i++) { const g = upper[i]; g.rotation.z = g.userData.s * cv * 0.32; g.position.y = cv * 0.0022 + face.open * 0.001; }
    lower.position.y = -face.open * 0.0115;
    mIn.scale.set(0.8 + 0.3 * face.open, 0.07 + 0.9 * face.open, 0.3);
    mIn.position.y = -face.open * 0.005 - 0.0004;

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
    skeleton.dispose();   // bone texture
    numTex.dispose();     // the other textures are cached and reused by the next build
    for (const m of uniqMats) m.dispose();
    for (const o of [ring, ring && ring.userData.fill, blob]) if (o && o.material) o.material.dispose();   // not ghosted, so not in uniqMats
  }

  return { root, body, J, arms, legs, apply, setGhost, dispose, ring, look, headObj: head, paddle: pad, paddleFace, blob, triangles: recipe.tris };
}
