// Geometry helpers for the realistic procedural athletes: tapered elliptical tubes with smooth profiles,
// elliptical rings, a deformed head ellipsoid, hat peaks, merging of all rigid parts into one skinned mesh (few draw calls).
import * as THREE from 'three';
import { clamp, canvasTexture, makeCanvas } from './util.js';

const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};

/** Resample a ring profile (array of [y, rx, rz, cx, cz]) with Catmull-Rom, `sub` extra rings between each pair. */
export function resample(prof, sub) {
  const P = prof.map((r) => [r[0], r[1], r[2], r[3] || 0, r[4] || 0]);
  if (sub <= 0 || P.length < 3) return P;
  const out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)];
    const last = i === P.length - 2;
    for (let s = 0; s <= sub + (last ? 1 : 0); s++) {
      const t = s / (sub + 1);
      out.push([0, 1, 2, 3, 4].map((k) => (k === 0 ? b[0] + (c[0] - b[0]) * t : catmull(a[k], b[k], c[k], d[k], t))));
    }
  }
  return out;
}

/**
 * Tapered elliptical tube along +y. prof rows: [y, rx, rz, cx, cz]. Closed with centre-point caps (cap0 at first row, cap1 at last).
 */
export function tube(prof, seg = 14, sub = 1, { cap0 = true, cap1 = true, uvLen = 0.03 } = {}) {
  const R = resample(prof, sub);
  const n = R.length;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < n; i++) {
    const [y, rx, rz, cx, cz] = R[i];
    const circ = Math.PI * (rx + rz);
    const nu = Math.max(1, Math.round(circ / uvLen));
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      pos.push(cx + rx * Math.cos(a), y, cz + rz * Math.sin(a));
      uv.push((j / seg) * nu, y / uvLen);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = i * seg + (j + 1) % seg, c = (i + 1) * seg + j, d = (i + 1) * seg + (j + 1) % seg;
      idx.push(a, c, b, b, c, d);
    }
  }
  if (cap0) {
    const ci = pos.length / 3; pos.push(R[0][3], R[0][0], R[0][4]); uv.push(0, 0);
    for (let j = 0; j < seg; j++) idx.push(ci, j, (j + 1) % seg);
  }
  if (cap1) {
    const ci = pos.length / 3, o = (n - 1) * seg; pos.push(R[n - 1][3], R[n - 1][0], R[n - 1][4]); uv.push(0, 0);
    for (let j = 0; j < seg; j++) idx.push(ci, o + (j + 1) % seg, o + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // outward winding check on a middle quad
  g.computeVertexNormals();
  const mid = Math.max(0, Math.floor((n - 1) / 2)) * seg;
  const P = g.attributes.position, N = g.attributes.normal;
  const rr = R[Math.floor((n - 1) / 2)];
  const dx = P.getX(mid) - rr[3], dz = P.getZ(mid) - rr[4];
  if (N.getX(mid) * dx + N.getZ(mid) * dz < 0) {
    const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    g.computeVertexNormals();
  }
  return g;
}

/** Elliptical ring (thin cloth band / trim) around the y axis. */
export function ring(rx, rz, r, y = 0, { seg = 18, rad = 5, cx = 0, cz = 0, tilt = 0 } = {}) {
  const pts = [];
  for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; pts.push(new THREE.Vector3(cx + rx * Math.cos(a), y + tilt * Math.sin(a), cz + rz * Math.sin(a))); }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
  return new THREE.TubeGeometry(curve, seg, r, rad, true);
}

/**
 * Merge rigid parts into ONE indexed geometry for a SkinnedMesh: every vertex follows exactly one bone (weight 1), and what used to be
 * a separate material is stored per vertex (colour, roughness, metalness, bump strength, texture slot, skin / unlit flags).
 * parts: [{ geo, bone: index, st: { color: THREE.Color, r, m, bump, tex, skin, unlit } }]
 */
export function mergeRigid(parts) {
  let nv = 0, ni = 0;
  for (const { geo } of parts) { const n = geo.attributes.position.count; nv += n; ni += geo.index ? geo.index.count : n; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), Cl = new Uint16Array(nv * 3);
  const pbr = new Float32Array(nv * 4), misc = new Float32Array(nv * 3), si = new Uint8Array(nv * 4), sw = new Uint8Array(nv * 4);
  const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let o = 0, io = 0;
  for (const { geo, bone, st } of parts) {
    const c = geo.attributes.position.count;
    P.set(geo.attributes.position.array, o * 3);
    N.set(geo.attributes.normal.array, o * 3);
    if (geo.attributes.uv) U.set(geo.attributes.uv.array, o * 2);
    for (let i = o; i < o + c; i++) {
      Cl[i * 3] = Math.round(st.color.r * 65535); Cl[i * 3 + 1] = Math.round(st.color.g * 65535); Cl[i * 3 + 2] = Math.round(st.color.b * 65535);
      pbr[i * 4] = st.r; pbr[i * 4 + 1] = st.m || 0; pbr[i * 4 + 2] = st.bump || 0;
      misc[i * 3] = st.tex || 0; misc[i * 3 + 1] = st.skin || 0; misc[i * 3 + 2] = st.unlit || 0;
      si[i * 4] = bone; sw[i * 4] = 255;
    }
    if (geo.index) for (let i = 0; i < geo.index.count; i++) I[io++] = geo.index.getX(i) + o; else for (let i = 0; i < c; i++) I[io++] = o + i;
    o += c;
  }
  const g = new THREE.BufferGeometry();
  const at = (name, arr, size, norm = false) => g.setAttribute(name, new THREE.BufferAttribute(arr, size, norm));
  at('position', P, 3); at('normal', N, 3); at('uv', U, 2); at('color', Cl, 3, true);
  at('aPbr', pbr, 4); at('aMisc', misc, 3); at('skinIndex', si, 4); at('skinWeight', sw, 4, true);
  g.setIndex(new THREE.BufferAttribute(I, 1));
  return g;
}

/** Mirror a geometry in x (baked replacement for a node with scale.x = -1; keeps the triangles facing outwards). */
export function mirrorX(src) {
  const g = src.clone(), p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); }
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  return g;
}

/**
 * Curved, solid hat peak around the head's y axis (front = -z): inner radius r0, outer r1, `arc` wide. It droops towards the front
 * and (quadratically) towards the sides, the corners are rounded off, and it has a real thickness with a rounded lip.
 */
export function brimGeo({ r0, r1, arc, droop, side, th = 0.007, seg = 20 }) {
  const V = [0, 0.34, 0.68, 1], prof = [];   // closed cross-section: [radial 0..1, extra radius, height offset]
  for (const v of V) prof.push([v, 0, 0]);
  prof.push([1, th * 0.45, -th * 0.5]);
  for (let i = V.length - 1; i >= 0; i--) prof.push([V[i], 0, -th]);
  const n = prof.length, pos = [], uv = [], idx = [];
  const xMax = r1 * Math.sin(arc / 2);
  for (let i = 0; i <= seg; i++) {
    const u = (i / seg) * 2 - 1, a = u * arc / 2, out = r0 + (r1 - r0) * (1 - 0.5 * u * u * u * u);
    for (const [v, dr, dy] of prof) {
      const r = r0 + (out - r0) * v + dr, x = r * Math.sin(a), z = -r * Math.cos(a);
      pos.push(x, z * droop * 0.35 - side * (x / xMax) ** 2 - 0.004 * v * v + dy, z);
      uv.push(x / 0.24, z / 0.24);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = a + n, d = b + n;
    idx.push(a, b, c, b, d, c);
  }
  for (const [i, flip] of [[0, true], [seg, false]]) {   // close both ends
    const base = pos.length / 3;
    for (let j = 0; j < n; j++) { const k = i * n + j; pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); uv.push(0, 0); }
    for (let j = 1; j < n - 1; j++) idx.push(base, base + (flip ? j + 1 : j), base + (flip ? j : j + 1));
  }
  let vol = 0;   // signed volume decides the winding
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) { A.fromArray(pos, idx[i] * 3); B.fromArray(pos, idx[i + 1] * 3); C.fromArray(pos, idx[i + 2] * 3); vol += A.dot(B.cross(C)); }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Average normals of coincident vertices (hides the UV seam / poles of sphere-based geometry). */
export function weldNormals(g) {
  g.computeVertexNormals();
  const P = g.attributes.position, N = g.attributes.normal, map = new Map();
  const key = (i) => `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`;
  for (let i = 0; i < P.count; i++) {
    const k = key(i); let e = map.get(k); if (!e) { e = [0, 0, 0]; map.set(k, e); }
    e[0] += N.getX(i); e[1] += N.getY(i); e[2] += N.getZ(i);
  }
  for (let i = 0; i < P.count; i++) {
    const e = map.get(key(i)); const l = Math.hypot(e[0], e[1], e[2]) || 1;
    N.setXYZ(i, e[0] / l, e[1] / l, e[2] / l);
  }
  return g;
}

/** Base head shape: unit direction (faces -z) -> point on the deformed ellipsoid (jaw taper, cheekbones, tucked nape). */
export function shapePt(P, dx, dy, dz) {
  let x = dx * P.hx, y = dy * P.hy, z = dz * P.hz;
  const t = clamp(-dy, 0, 1), jt = Math.pow(t, 1.25);
  x *= 1 - P.jaw * jt + 0.12 * Math.pow(clamp((t - 0.5) / 0.5, 0, 1), 1.3);   // jaw taper, squared off at the chin
  { const u = (dy + 0.12) / 0.3; x *= 1 + 0.05 * Math.exp(-u * u); if (dz < 0) z *= 1 - 0.02 * Math.exp(-u * u); }   // cheekbones
  if (dz > 0) z *= 1 - 0.30 * t; else z *= 1 - 0.07 * t;      // nape tucks in, face stays forward
  if (dz < 0 && dy > 0.25) z *= 1 - 0.05 * (dy - 0.25);      // forehead
  if (dy < -0.55 && dz < 0) y += 0.004 * (-dy - 0.55) * 6;   // chin slightly up-forward
  if (dy < -0.4) { const k = (-dy - 0.4) / 0.6, r = clamp((dz + 0.2) / 0.8, 0, 1); y += 0.02 * k * r * r * (3 - 2 * r); }   // underside rises behind the jaw
  return [x, y, z];
}

function fixWinding(g) {
  g.computeVertexNormals();
  const P = g.attributes.position, N = g.attributes.normal;
  let d = 0;
  for (let i = 0; i < P.count; i++) d += N.getX(i) * P.getX(i) + N.getY(i) * P.getY(i) + N.getZ(i) * P.getZ(i);
  if (d < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  return g;
}

/** Planar front projection UVs (head space metres -> 0..1) used by the skin colour texture. */
export function planarUV(g, ox = 0, oy = 0) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = clamp((p.getX(i) + ox + 0.1) / 0.2, 0, 1); uv[i * 2 + 1] = clamp((p.getY(i) + oy + 0.14) / 0.28, 0, 1); }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/**
 * Sculpted skull. The grid is polar around the face axis (-z), so vertex density is highest where the features are.
 * `sculpt(x, y, z)` returns a displacement (m) applied along the base surface normal. Smooth-shaded, no seams.
 */
export function skullGeo(P, { w = 48, h = 36, pw = 1.45, sculpt = null } = {}) {
  const pos = [], idx = [];
  const put = (dx, dy, dz) => {
    const q = shapePt(P, dx, dy, dz);
    if (sculpt) {
      let nx = dx / P.hx, ny = dy / P.hy, nz = dz / P.hz; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const a = sculpt(q[0], q[1], q[2], dz);
      q[0] += nx * a; q[1] += ny * a; q[2] += nz * a;
    }
    pos.push(q[0], q[1], q[2]);
  };
  put(0, 0, -1);
  for (let i = 1; i < h; i++) {
    const a = Math.PI * Math.pow(i / h, pw);
    for (let j = 0; j < w; j++) { const ps = (j / w) * Math.PI * 2; put(Math.sin(a) * Math.cos(ps), Math.sin(a) * Math.sin(ps), -Math.cos(a)); }
  }
  put(0, 0, 1);
  const r0 = (i) => 1 + (i - 1) * w, back = 1 + (h - 1) * w;
  for (let j = 0; j < w; j++) idx.push(0, r0(1) + j, r0(1) + (j + 1) % w);
  for (let i = 1; i < h - 1; i++) for (let j = 0; j < w; j++) {
    const a = r0(i) + j, b = r0(i) + (j + 1) % w, c = r0(i + 1) + j, d = r0(i + 1) + (j + 1) % w;
    idx.push(a, c, b, b, c, d);
  }
  for (let j = 0; j < w; j++) idx.push(back, r0(h - 1) + (j + 1) % w, r0(h - 1) + j);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  fixWinding(g);
  return planarUV(g);
}

/**
 * Smooth cap (hair / hat shell) over the head: polar grid around an axis tilted back by `tau`; the rim is a clean closed curve
 * (angle `len`, modulated by `lenFn(psi)`), thinning towards the rim so it blends into the skull. psi = pi/2 is the forehead.
 */
export function capGeo(P, { tau = 0.48, len = 1.6, lenFn = null, grow = 1.05, edge = 0.45, w = 36, h = 18 } = {}) {
  const ax = new THREE.Vector3(0, Math.cos(tau), Math.sin(tau)), u1 = new THREE.Vector3(1, 0, 0), u2 = new THREE.Vector3(0, Math.sin(tau), -Math.cos(tau));
  const pos = [], uv = [], idx = [];
  const put = (al, ps, lm) => {
    const s = Math.sin(al), c = Math.cos(al), cp = Math.cos(ps), sp = Math.sin(ps);
    const dx = c * ax.x + s * (cp * u1.x + sp * u2.x), dy = c * ax.y + s * (cp * u1.y + sp * u2.y), dz = c * ax.z + s * (cp * u1.z + sp * u2.z);
    const q = shapePt(P, dx, dy, dz);
    const f = al / lm, k = 1 + (grow - 1) * (edge + (1 - edge) * (1 - Math.pow(clamp((f - 0.72) / 0.28, 0, 1), 1.5)));
    pos.push(q[0] * k, q[1] * k, q[2] * k); uv.push(ps / (Math.PI * 2), 1 - f);
  };
  put(0, 0, 1);
  for (let i = 1; i <= h; i++) for (let j = 0; j < w; j++) { const ps = (j / w) * Math.PI * 2, lm = lenFn ? lenFn(ps, len) : len; put(lm * (i / h), ps, lm); }
  const r0 = (i) => 1 + (i - 1) * w;
  for (let j = 0; j < w; j++) idx.push(0, r0(1) + j, r0(1) + (j + 1) % w);
  for (let i = 1; i < h; i++) for (let j = 0; j < w; j++) {
    const a = r0(i) + j, b = r0(i) + (j + 1) % w, c = r0(i + 1) + j, d = r0(i + 1) + (j + 1) % w;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return fixWinding(g);
}

/** Old API (kept): deformed ellipsoid with optional cut. */
export function headGeo(P, { w = 28, h = 20, thetaLen = Math.PI, grow = 1, cut = null } = {}) {
  const g = new THREE.SphereGeometry(1, w, h, 0, Math.PI * 2, 0, thetaLen);
  if (cut) {
    const ax = new THREE.Vector3(0, Math.cos(cut.tau), Math.sin(cut.tau)), p = g.attributes.position, ix = g.index.array, keep = [];
    const ok = (i) => Math.acos(clamp(ax.x * p.getX(i) + ax.y * p.getY(i) + ax.z * p.getZ(i), -1, 1)) <= cut.len;
    for (let i = 0; i < ix.length; i += 3) if (ok(ix[i]) && ok(ix[i + 1]) && ok(ix[i + 2])) keep.push(ix[i], ix[i + 1], ix[i + 2]);
    g.setIndex(keep);
  }
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const q = shapePt(P, pos.getX(i), pos.getY(i), pos.getZ(i));
    pos.setXYZ(i, q[0] * grow, q[1] * grow, q[2] * grow);
  }
  return weldNormals(g);
}

// ---------------------------------------------------------------- small shared textures
let _weave = null;
export function weaveTexture() {
  if (_weave) return _weave;
  const c = makeCanvas(32, 32), g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, 32, 32);
  for (let y = 0; y < 32; y += 4) for (let x = 0; x < 32; x += 4) {
    const odd = ((x + y) / 4) % 2 === 0;
    g.fillStyle = odd ? '#b8b8b8' : '#505050';
    g.fillRect(x, y, 4, 2); g.fillStyle = odd ? '#505050' : '#b8b8b8'; g.fillRect(x, y + 2, 4, 2);
  }
  _weave = canvasTexture(c, { srgb: false, repeat: true, aniso: 2 });
  return _weave;
}
