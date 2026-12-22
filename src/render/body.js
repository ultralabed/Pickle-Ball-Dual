// Geometry helpers for the realistic procedural athletes: tapered elliptical tubes with smooth profiles,
// elliptical rings, a deformed head ellipsoid, merging of static parts per joint (few draw calls).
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

/** Merge geometries (position/normal/uv only) into one non-indexed geometry. */
export function merge(list) {
  let n = 0;
  const gs = list.map((g) => { const q = g.index ? g.toNonIndexed() : g; n += q.attributes.position.count; return q; });
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
  let o = 0;
  for (const g of gs) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3);
    N.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) U.set(g.attributes.uv.array, o * 2);
    o += c;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(P, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  m.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  return m;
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
