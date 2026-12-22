// Static-geometry merging: bakes every plain Mesh under `root` into one mesh per (material, castShadow, receiveShadow) bucket.
// Used once at build time for court furniture (stands, poles, lamps, fence posts) so they cost a handful of draw calls instead of hundreds.
import * as THREE from 'three';

const _inv = new THREE.Matrix4(), _m = new THREE.Matrix4(), _n = new THREE.Matrix3();

/** merge all static meshes below `root` (keeps `root` itself, replaces its mesh descendants). Returns the merged meshes. */
export function mergeStatic(root, { keep = null } = {}) {
  root.updateMatrixWorld(true);
  _inv.copy(root.matrixWorld).invert();
  const buckets = new Map(), victims = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || (keep && keep(o)) || o.userData.noMerge) return;
    const g = o.geometry;
    if (!g || !g.attributes.position || Array.isArray(o.material)) return;
    const key = `${o.material.uuid}|${+o.castShadow}${+o.receiveShadow}|${g.attributes.normal ? 'n' : '-'}${g.attributes.uv ? 'u' : '-'}|${o.renderOrder}`;
    let b = buckets.get(key); if (!b) buckets.set(key, b = { mat: o.material, list: [], cast: o.castShadow, recv: o.receiveShadow, ro: o.renderOrder });
    b.list.push(o); victims.push(o);
  });
  const out = [], geos = new Set();
  for (const b of buckets.values()) {
    if (b.list.length < 2) continue;
    let nv = 0, ni = 0;
    for (const o of b.list) { const g = o.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const hasN = !!b.list[0].geometry.attributes.normal, hasUV = !!b.list[0].geometry.attributes.uv;
    const pos = new Float32Array(nv * 3), nor = hasN ? new Float32Array(nv * 3) : null, uv = hasUV ? new Float32Array(nv * 2) : null;
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let vo = 0, io = 0;
    for (const o of b.list) {
      const g = o.geometry; o.updateMatrixWorld(true);
      _m.multiplyMatrices(_inv, o.matrixWorld); _n.getNormalMatrix(_m);
      const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(_m); pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z;
        if (nor) { v.fromBufferAttribute(n, i).applyMatrix3(_n).normalize(); nor[(vo + i) * 3] = v.x; nor[(vo + i) * 3 + 1] = v.y; nor[(vo + i) * 3 + 2] = v.z; }
        if (uv) { uv[(vo + i) * 2] = t.getX(i); uv[(vo + i) * 2 + 1] = t.getY(i); }
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.getX(i) + vo; else for (let i = 0; i < p.count; i++) idx[io++] = vo + i;
      vo += p.count; geos.add(g);
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (nor) mg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) mg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    mg.setIndex(new THREE.BufferAttribute(idx, 1)); mg.computeBoundingSphere(); mg.computeBoundingBox();
    const mesh = new THREE.Mesh(mg, b.mat); mesh.castShadow = b.cast; mesh.receiveShadow = b.recv; mesh.renderOrder = b.ro; mesh.matrixAutoUpdate = false;
    root.add(mesh); out.push(mesh);
    for (const o of b.list) o.removeFromParent();
  }
  for (const g of geos) g.dispose();
  return out;
}

/** Bake many static primitives into ONE vertex-coloured geometry (position + normal + color): every prop sharing a material becomes a single
 *  draw call whatever its colour. `parts`: [{ g: BufferGeometry, m: Matrix4 | null, c: Color }]. The source geometries are never uploaded. */
export function bakeColored(parts) {
  let nv = 0, ni = 0;
  for (const { g } of parts) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const v = new THREE.Vector3(), n = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const { g, m, c } of parts) {
    const p = g.attributes.position, nn = g.attributes.normal;
    if (m) n.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); if (m) v.applyMatrix4(m); v.toArray(pos, (vo + i) * 3);
      v.fromBufferAttribute(nn, i); if (m) v.applyMatrix3(n).normalize(); v.toArray(nor, (vo + i) * 3);
      c.toArray(col, (vo + i) * 3);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.getX(i) + vo; else for (let i = 0; i < p.count; i++) idx[io++] = vo + i;
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1)); out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}
