// Court, net, surround, fence, stands + crowd, sky, props, lights.
//
// Draw-call budget (see dev/playtest/perf.mjs): everything static and plain-coloured is baked into a few vertex-coloured meshes (bakeColored), the crowd is
// two InstancedMeshes sharing one matrix buffer, trees are two instanced meshes, and only the net + net posts cast shadows. All textures are small canvases
// generated once. Low power swaps the big floor surfaces to Lambert (no PBR per pixel) and hides the small props.
import * as THREE from 'three';
import { canvasTexture, makeCanvas, rng } from './util.js';
import { bakeColored } from './merge.js';

export const COURT = { W: 6.10, L: 13.41, KITCHEN: 2.134, POST: 3.355, NET_POST: 0.914, NET_MID: 0.864 };
/** direction towards the sun: key light, sky glow and environment map all agree on it */
export const SUN_DIR = new THREE.Vector3(-7, 15, 8).normalize();
export const SKY = { top: '#2c6fd0', mid: '#79b4ee', hor: '#d6e8f6' };
const SUR_W = 9.14, SUR_L = 18.29;
// the sim lets players roam |x| <= 7.5, |z| <= 10.5: the fence, props and stands all stay outside that
const FX = 8.3, FZ = 11.2;
const SURF = { apron: '#2a5c8f', court: '#3b7fe0', kitchen: '#2db07c' };

/** speckled acrylic: `n` light / dark grains scattered over a w x h canvas */
function speckle(g, w, h, n, size, seed, a = 0.06) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,10,30,${a * 1.2})`;
    const s = size * (0.6 + r());
    g.fillRect(r() * w, r() * h, s, s);
  }
}

function courtTexture() {
  const PX = 112;
  const c = makeCanvas(Math.round(SUR_W * PX), Math.round(SUR_L * PX));
  const g = c.getContext('2d');
  g.scale(PX, PX);
  g.translate(SUR_W / 2, SUR_L / 2);
  const hw = COURT.W / 2, hl = COURT.L / 2, k = COURT.KITCHEN;
  g.fillStyle = SURF.apron; g.fillRect(-SUR_W / 2, -SUR_L / 2, SUR_W, SUR_L);
  g.fillStyle = SURF.court; g.fillRect(-hw, -hl, COURT.W, COURT.L);
  g.fillStyle = SURF.kitchen; g.fillRect(-hw, -k, COURT.W, 2 * k);
  // wear: faint scuffed patches where players actually stand (behind the baselines, along the kitchen lines)
  const r = rng(7);
  const scuff = (x, y, rx, ry, a) => {
    g.save(); g.translate(x, y); g.scale(rx, ry);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, `rgba(214,230,255,${a})`); gr.addColorStop(1, 'rgba(214,230,255,0)');
    g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore();
  };
  for (const s of [-1, 1]) {
    for (let i = 0; i < 14; i++) scuff((r() - 0.5) * COURT.W * 0.9, s * (hl - 0.1 + (r() - 0.5) * 0.9), 0.3 + r() * 0.7, 0.12 + r() * 0.3, 0.025 + r() * 0.025);
    for (let i = 0; i < 10; i++) scuff((r() - 0.5) * COURT.W * 0.9, s * (k + 0.25 + (r() - 0.5) * 0.5), 0.2 + r() * 0.5, 0.1 + r() * 0.2, 0.02 + r() * 0.025);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  speckle(g, c.width, c.height, 52000, 1.6, 9, 0.055);
  // painted lines: a soft darker edge under each stripe gives the paint a little thickness
  g.scale(PX, PX); g.translate(SUR_W / 2, SUR_L / 2);
  const lines = () => {
    g.beginPath();
    g.rect(-hw, -hl, COURT.W, COURT.L);
    g.moveTo(-hw, -k); g.lineTo(hw, -k); g.moveTo(-hw, k); g.lineTo(hw, k);
    g.moveTo(0, -hl); g.lineTo(0, -k); g.moveTo(0, k); g.lineTo(0, hl);
    g.stroke();
  };
  g.lineCap = 'butt';
  g.strokeStyle = 'rgba(8,30,70,0.35)'; g.lineWidth = 0.078; lines();
  g.strokeStyle = '#fbfbf5'; g.lineWidth = 0.056; lines();
  return canvasTexture(c, { aniso: 8 });
}

/** small tiling grain (colour) for the run-off and the lawn */
function grainTexture(base, seed, a) {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  speckle(g, 128, 128, 900, 2, seed, a);
  return canvasTexture(c, { repeat: true, aniso: 4 });
}
/** tiling roughness variation (data texture, not sRGB): glossy patches and a fine tooth on the acrylic */
function roughTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.fillStyle = '#e4e4e4'; g.fillRect(0, 0, 128, 128);
  const r = rng(21);
  for (let i = 0; i < 1400; i++) { const v = 170 + Math.floor(r() * 85); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * 128, r() * 128, 1 + r() * 3, 1 + r() * 3); }
  const t = canvasTexture(c, { srgb: false, repeat: true, aniso: 2 });
  t.repeat.set(6, 12);
  return t;
}

function netTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.fillStyle = 'rgba(20,26,36,0.16)'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(14,18,26,0.95)'; g.lineWidth = 3;
  for (let i = 0; i <= 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
  return canvasTexture(c, { repeat: true, aniso: 8 });
}

function fenceTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.strokeStyle = 'rgba(52,70,66,0.95)'; g.lineWidth = 3.2;
  for (let i = -128; i < 256; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.stroke(); g.beginPath(); g.moveTo(i + 128, 0); g.lineTo(i, 128); g.stroke(); }
  return canvasTexture(c, { repeat: true, aniso: 4 });
}

/** sponsor-free windscreen banner: tiles horizontally */
function bannerTexture() {
  const c = makeCanvas(1024, 128), g = c.getContext('2d');
  g.fillStyle = '#163a5c'; g.fillRect(0, 0, 1024, 128);
  g.fillStyle = '#1d4b74'; for (let x = -128; x < 1024; x += 256) { g.beginPath(); g.moveTo(x, 128); g.lineTo(x + 90, 0); g.lineTo(x + 170, 0); g.lineTo(x + 80, 128); g.fill(); }
  g.fillStyle = '#d9ec3c'; g.fillRect(0, 10, 1024, 6); g.fillStyle = '#ff8a3d'; g.fillRect(0, 112, 1024, 6);
  g.font = '900 54px system-ui, "Arial Black", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#eef6ff'; g.fillText('PICKLEBALL', 300, 66);
  g.fillStyle = '#d9ec3c'; g.beginPath(); g.arc(768, 64, 34, 0, 7); g.fill();
  g.fillStyle = '#163a5c'; for (const [dx, dy] of [[0, 0], [-17, -10], [17, -10], [-17, 12], [17, 12], [0, -20], [0, 21]]) { g.beginPath(); g.arc(768 + dx, 64 + dy, 5, 0, 7); g.fill(); }
  return canvasTexture(c, { repeat: true, aniso: 8 });
}

/** soft cumulus painted once into an azimuth x elevation strip (the sky shader samples its alpha: one fetch per pixel) */
function cloudTexture() {
  const W = 1024, H = 256, c = makeCanvas(W, H), g = c.getContext('2d');
  const r = rng(3);
  const puff = (x, y, rx, a) => {
    for (const ox of [-W, 0, W]) {
      g.save(); g.translate(x + ox, y); g.scale(1, 0.55);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
      gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(-rx, -rx, 2 * rx, 2 * rx); g.restore();
    }
  };
  for (let i = 0; i < 22; i++) {
    const cx = (i / 22) * W + r() * 40, cy = H * (0.3 + r() * 0.6), s = 0.55 + r() * 0.8;
    for (let j = 0; j < 16; j++) {
      const u = r() - 0.5;
      puff(cx + u * 150 * s, cy + (r() - 0.7) * 30 * s * (1 - Math.abs(u)), (14 + r() * 26) * s * (1 - Math.abs(u) * 0.8), 0.5);
    }
  }
  const t = canvasTexture(c, { srgb: false });
  t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;   // (no mips: atan() wraps, mip selection would draw a seam)
  return t;
}

function skyMesh() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(SKY.top) }, mid: { value: new THREE.Color(SKY.mid) }, hor: { value: new THREE.Color(SKY.hor) }, sun: { value: SUN_DIR }, clouds: { value: cloudTexture() } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD; uniform vec3 top; uniform vec3 mid; uniform vec3 hor; uniform vec3 sun; uniform sampler2D clouds;
      void main(){ vec3 d = normalize(vD); float h = clamp(d.y,0.0,1.0);
        vec3 c = mix(hor, mid, smoothstep(0.0,0.16,h)); c = mix(c, top, smoothstep(0.12,0.7,h));
        float s = max(dot(d, sun),0.0);
        float cl = texture2D(clouds, vec2(atan(d.z, d.x) * 0.159155 + 0.5, d.y / 0.55)).a * smoothstep(0.0,0.06,h) * (1.0 - smoothstep(0.42,0.55,h));
        c = mix(c, vec3(1.0, 0.98, 0.96) * (1.05 + 0.5 * pow(s, 8.0)), cl * 0.9);
        c += vec3(1.0,0.9,0.68) * (pow(s,900.0)*3.0 + pow(s,40.0)*0.35 + pow(s,6.0)*0.1);
        if (d.y<0.0) c = hor;
        gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 16), mat);
  m.renderOrder = 100; m.frustumCulled = false;   // after every opaque object: only the sky pixels that are really visible get shaded
  return m;
}

// ---- tiny helpers for the baked props
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
const COLS = new Map();
const colorOf = (h) => { let c = COLS.get(h); if (!c) COLS.set(h, c = new THREE.Color(h)); return c; };
const xform = (x, y, z, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _one);
const box = (list, w, h, d, x, y, z, color, ry = 0, rx = 0) => list.push({ g: new THREE.BoxGeometry(w, h, d), m: xform(x, y, z, rx, ry), c: colorOf(color) });
const cyl = (list, rt, rb, h, seg, x, y, z, color, rz = 0, ry = 0, rx = 0) => list.push({ g: new THREE.CylinderGeometry(rt, rb, h, seg), m: xform(x, y, z, rx, ry, rz), c: colorOf(color) });

/** one instanced tree: trunk + foliage blobs with soft (radial) normals and a lighter top, all vertex-coloured */
function treeGeometry(conifer) {
  const parts = [];
  cyl(parts, 0.14, 0.26, 2.2, 5, 0, 1.1, 0, '#6b4a35');
  if (conifer) {
    for (let i = 0; i < 3; i++) parts.push({ g: new THREE.ConeGeometry(1.5 - i * 0.35, 2.0, 8), m: xform(0, 2.4 + i * 1.05, 0, 0, i * 0.4), c: colorOf(['#2f6b45', '#397a4c', '#478b55'][i]) });
  } else {
    const blobs = [[0, 3.4, 0, 1.55, 1, '#4c9446'], [1.0, 2.9, 0.35, 1.05, 0, '#3d7f40'], [-0.85, 3.05, -0.4, 1.1, 0, '#458a42'], [0.15, 4.5, -0.1, 1.0, 0, '#66ab4f']];
    for (const [x, y, z, r, detail, c] of blobs) {
      const g = new THREE.IcosahedronGeometry(r, detail);
      const p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) { _p.fromBufferAttribute(p, i).normalize(); n.setXYZ(i, _p.x, _p.y, _p.z); }
      parts.push({ g, m: xform(x, y, z), c: colorOf(c) });
    }
  }
  return bakeColored(parts);
}

/** distant tree line: one jagged ring that the fog fades into the horizon */
function treeLine() {
  const N = 160, R = 105, r = rng(17);
  const pos = [], col = [], idx = [];
  const lo = colorOf('#3f7a4e'), hi = colorOf('#639b60');
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, h = i === N ? pos[1 * 3 + 1] : 3.2 + r() * 3.2 + (i % 2) * 1.4;
    const x = Math.cos(a) * R, z = Math.sin(a) * R;
    pos.push(x, 0, z, x, h, z); col.push(lo.r, lo.g, lo.b, hi.r, hi.g, hi.b);
    if (i < N) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

// shadow camera: floor rectangle that must receive shadows. It normally hugs the court (all texels spent on the players) and grows in 1 m steps only
// while a player is out wide or deep, then shrinks back. Casters: anything above it up to h metres.
const SHADOW_BASE = { x: 4.7, z: 9.2, h: 9 };

export function buildCourt(scene, quality) {
  const group = new THREE.Group(); scene.add(group);
  const stuff = { group, cheerT: 0, cheerAmp: 0, netWobble: 0 };
  const QD = { low: 0.15, medium: 0.65, high: 1 }[quality] ?? 1;
  const swappable = [];   // [mesh, full, lowPower]
  const floorMesh = (mesh, stdOpts, lamOpts) => {
    const full = new THREE.MeshStandardMaterial(stdOpts);
    swappable.push([mesh, full, new THREE.MeshLambertMaterial(lamOpts)]); mesh.material = full; return mesh;
  };
  const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const baked = (parts, parent, { cast = false, recv = false, mat = propMat } = {}) => {
    const m = new THREE.Mesh(bakeColored(parts), mat); m.castShadow = cast; m.receiveShadow = recv; m.matrixAutoUpdate = false; parent.add(m); return m;
  };
  const flat = (w, l, mat, y, parent = group) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat); m.rotation.x = -Math.PI / 2; m.position.y = y; parent.add(m); return m;
  };

  // ---- ground: lawn, paving around the fence, coated run-off inside it, court surface
  const grass = grainTexture('#5f9e4c', 4, 0.07); grass.repeat.set(130, 130);
  flat(400, 400, new THREE.MeshLambertMaterial({ map: grass }), -0.03).renderOrder = 3;   // (drawn after the court: early-z skips the covered part)
  const paving = grainTexture('#9c9d94', 5, 0.05); paving.repeat.set(14, 18);
  flat(28, 33, new THREE.MeshLambertMaterial({ map: paving }), -0.015).renderOrder = 2;
  {
    const rect = (P, hw, hl) => { P.moveTo(-hw, -hl); P.lineTo(hw, -hl); P.lineTo(hw, hl); P.lineTo(-hw, hl); P.closePath(); return P; };
    const shape = rect(new THREE.Shape(), FX + 0.15, FZ + 0.15);
    shape.holes.push(rect(new THREE.Path(), SUR_W / 2, SUR_L / 2));
    const runTex = grainTexture('#2f6a78', 6, 0.05); runTex.repeat.set(0.5, 0.5);   // (ShapeGeometry uv = metres)
    const run = new THREE.Mesh(new THREE.ShapeGeometry(shape), null);
    floorMesh(run, { map: runTex, roughness: 0.75 }, { map: runTex });
    run.rotation.x = -Math.PI / 2; run.position.y = -0.001; run.receiveShadow = true; group.add(run);
  }
  const ct = courtTexture();
  const court = new THREE.Mesh(new THREE.PlaneGeometry(SUR_W, SUR_L), null);
  floorMesh(court, { map: ct, roughness: 0.68, roughnessMap: roughTexture() }, { map: ct });
  court.rotation.x = -Math.PI / 2; court.receiveShadow = true; court.renderOrder = -1; group.add(court);

  // ---- net
  const net = new THREE.Group(); group.add(net); stuff.net = net;
  const nx = COURT.POST, SEG = 32;
  const topY = (x) => COURT.NET_MID + (COURT.NET_POST - COURT.NET_MID) * (x / nx) * (x / nx);
  const ribbon = (y0, y1, uvScale) => {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= SEG; i++) {
      const x = -nx + (2 * nx * i) / SEG, a = y0(x), b = y1(x);
      pos.push(x, a, 0, x, b, 0);
      if (uvScale) uv.push(x * uvScale, a * uvScale, x * uvScale, b * uvScale);
      if (i < SEG) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uvScale) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const netMesh = new THREE.Mesh(ribbon(() => 0.02, (x) => topY(x) - 0.04, 3.2),
    new THREE.MeshLambertMaterial({ map: netTexture(), transparent: true, alphaTest: 0.05, side: THREE.DoubleSide, depthWrite: false }));
  netMesh.castShadow = true; net.add(netMesh);
  // white tape band (follows the sag), centre strap, bottom binding
  const tape = new THREE.Mesh(ribbon((x) => topY(x) - 0.062, (x) => topY(x) + 0.008), new THREE.MeshLambertMaterial({ color: '#fdfdf8', emissive: '#4a4a46', side: THREE.DoubleSide }));
  tape.castShadow = true; net.add(tape);
  {
    const parts = [];
    box(parts, 0.052, COURT.NET_MID, 0.014, 0, COURT.NET_MID / 2, 0, '#f4f4ee');
    box(parts, 0.1, 0.02, 0.05, 0, 0.012, 0, '#20242c');
    box(parts, 2 * nx, 0.022, 0.016, 0, 0.03, 0, '#20242c');
    baked(parts, net);
  }
  {
    const parts = [];
    for (const sx of [-1, 1]) {
      cyl(parts, 0.04, 0.045, 1.02, 10, sx * nx, 0.51, 0, '#3a414d');
      cyl(parts, 0.052, 0.052, 0.05, 10, sx * nx, 1.035, 0, '#ffd23f');
      parts.push({ g: new THREE.SphereGeometry(0.045, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), m: xform(sx * nx, 1.06, 0), c: colorOf('#ffd23f') });
      cyl(parts, 0.11, 0.14, 0.05, 12, sx * nx, 0.025, 0, '#20252d');
    }
    baked(parts, group, { cast: true });
  }

  // ---- fence (see-through chain link + rails + posts) with sponsor-free windscreens. High at the far end, low at the sides so it never hides play.
  const fenceMat = new THREE.MeshBasicMaterial({ map: fenceTexture(), transparent: true, opacity: 0.8, alphaTest: 0.3, side: THREE.DoubleSide });
  const banner = bannerTexture();
  const bannerMat = new THREE.MeshLambertMaterial({ map: banner, emissive: '#ffffff', emissiveMap: banner, emissiveIntensity: 0.18 });
  const mkFence = (len, x, z, ry, h, screenH, nPosts) => {
    const f = new THREE.Group(); f.position.set(x, 0, z); f.rotation.y = ry; group.add(f);
    const geo = new THREE.PlaneGeometry(len, h);
    const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / 0.6, uv.getY(i) * h / 0.6);   // tile in the geometry so every panel shares one material
    const p = new THREE.Mesh(geo, fenceMat); p.position.y = h / 2; f.add(p);
    const sg = new THREE.PlaneGeometry(len, screenH);
    const suv = sg.attributes.uv; for (let i = 0; i < suv.count; i++) suv.setX(i, suv.getX(i) * len / (screenH * 8));
    const s = new THREE.Mesh(sg, bannerMat); s.position.set(0, screenH / 2 + 0.04, 0.02); f.add(s);
    const parts = [];
    parts.push({ g: new THREE.PlaneGeometry(len, screenH), m: xform(0, screenH / 2 + 0.04, 0.012, 0, Math.PI), c: colorOf('#163a5c') });   // plain back: no mirrored lettering from outside
    box(parts, len, 0.05, 0.05, 0, h, 0, '#35584a');
    for (let i = 0; i <= nPosts; i++) {
      const px = -len / 2 + (len * i) / nPosts;
      cyl(parts, 0.04, 0.045, h, 6, px, h / 2, 0, '#35584a');
      cyl(parts, 0.055, 0.055, 0.04, 6, px, h + 0.02, 0, '#d9e2dd');
    }
    baked(parts, f);
    return f;
  };
  const fenceFar = mkFence(2 * FX, 0, -FZ, 0, 2.5, 1.05, 6);
  const fenceNear = mkFence(2 * FX, 0, FZ, Math.PI, 1.3, 0.7, 6);   // end fence behind the human's baseline (hidden by the play camera)
  const fenceSide = { '-1': mkFence(2 * FZ, -FX, 0, Math.PI / 2, 1.3, 0.7, 8), '1': mkFence(2 * FZ, FX, 0, -Math.PI / 2, 1.3, 0.7, 8) };
  stuff.hideNearFence = (v) => { fenceNear.visible = !v; };
  stuff.hideFenceSide = (s) => { fenceSide['-1'].visible = s !== -1; fenceSide['1'].visible = s !== 1; };

  // ---- stands (all baked into one mesh, detail rows / railings into a second one that low power hides). Nothing here casts or receives shadows.
  const standParts = [], detailParts = [];
  const tiers = [];
  const addStand = (cx, cz, w, d, n, rotY, roof) => {
    const base = xform(cx, 0, cz, 0, rotY);
    const put = (list, bw, bh, bd, x, y, z, color, rx = 0) => list.push({ g: new THREE.BoxGeometry(bw, bh, bd), m: base.clone().multiply(xform(x, y, z, rx)), c: colorOf(color) });
    const step = d / n, topH = 0.55 * n;
    for (let i = 0; i < n; i++) {
      const h = 0.55 * (i + 1), z = -(i + 0.5) * step, shade = roof && i >= n - 3;   // back rows sit in the roof's shadow (baked)
      put(standParts, w, h, step, 0, h / 2, z, shade ? (i % 2 ? '#7c8697' : '#727c8d') : (i % 2 ? '#c3c9d2' : '#b4bbc6'));
      put(detailParts, w - 0.3, 0.07, 0.3, 0, h + 0.035, z + 0.05, shade ? ['#2a5f8c', '#93502c'][i % 2] : ['#3d8fd1', '#e0793f'][i % 2]);   // seat row
      tiers.push({ w, y: h, z: z - 0.08, rotY, cx, cz });
    }
    const wallH = topH + 1.5;
    put(standParts, w, wallH, 0.2, 0, wallH / 2, -d - 0.1, '#6f7f96');
    put(standParts, w + 0.1, 0.18, 0.26, 0, wallH + 0.09, -d - 0.1, '#e8eef5');
    put(standParts, w, 0.14, 0.04, 0, wallH - 0.5, -d + 0.02, '#d9ec3c');
    for (const sx of [-1, 1]) for (let i = 0; i < n; i++) put(standParts, 0.14, 0.55 * (i + 1) + 0.5, step, sx * (w / 2 + 0.07), (0.55 * (i + 1) + 0.5) / 2, -(i + 0.5) * step, '#55637a');
    // front railing
    put(detailParts, w, 0.05, 0.05, 0, 0.98, 0.06, '#eef2f6');
    for (let i = 0; i <= 12; i++) put(detailParts, 0.045, 0.98, 0.045, -w / 2 + (w * i) / 12, 0.49, 0.06, '#aab4c0');
    if (roof) {
      const ry = wallH + 0.75;
      put(standParts, w + 0.6, 0.16, d * 0.62, 0, ry, -d * 0.72, '#dfe6ee', -0.07);
      put(standParts, w + 0.6, 0.3, 0.08, 0, ry - 0.11, -d * 0.41, '#ff8a3d');
      for (let i = 0; i <= 4; i++) put(standParts, 0.12, ry, 0.12, -w / 2 + (w * i) / 4, ry / 2, -d - 0.25, '#8b97a8');
    }
  };
  addStand(0, -12.6, 20, 5.0, 5, 0, true);
  addStand(-9.6, -0.5, 18, 4.0, 4, Math.PI / 2, false);
  addStand(9.6, -0.5, 18, 4.0, 4, -Math.PI / 2, false);
  baked(standParts, group);
  const standDetail = baked(detailParts, group);
  stuff.tiers = tiers;

  // ---- courtside props (all outside the players' range): benches, umpire chair, ball basket, water cooler, scoreboard frame
  const props = [];
  for (const [bx, bz] of [[-7.95, -3.4], [-7.95, 3.4], [7.95, -3.4], [7.95, 3.4]]) {
    box(props, 0.42, 0.07, 1.7, bx, 0.45, bz, '#c98b4f');
    box(props, 0.07, 0.34, 1.7, bx + Math.sign(bx) * 0.19, 0.72, bz, '#c98b4f');
    for (const dz of [-0.7, 0.7]) { box(props, 0.36, 0.42, 0.06, bx, 0.21, bz + dz, '#2a2f38'); }
    box(props, 0.2, 0.09, 0.5, bx, 0.53, bz + 0.4, bz > 0 ? '#f43f5e' : '#14b8a6');   // towel
  }
  {   // umpire chair at the net
    const x = -7.98;
    for (const dx of [-0.24, 0.24]) for (const dz of [-0.24, 0.24]) cyl(props, 0.025, 0.035, 1.5, 6, x + dx, 0.75, dz, '#e8eef5');
    box(props, 0.6, 0.08, 0.6, x, 1.52, 0, '#1f6f78'); box(props, 0.08, 0.55, 0.6, x - 0.27, 1.82, 0, '#1f6f78');
    for (const y of [0.45, 0.95]) box(props, 0.04, 0.05, 0.56, x + 0.27, y, 0, '#e8eef5');
  }
  // water cooler on a small table
  box(props, 0.45, 0.6, 0.55, 7.98, 0.3, 1.0, '#8b97a8');
  cyl(props, 0.17, 0.17, 0.42, 10, 7.98, 0.81, 1.0, '#ff7a1f'); cyl(props, 0.18, 0.18, 0.06, 10, 7.98, 1.05, 1.0, '#f4f4ee');
  // ball basket full of balls
  cyl(props, 0.24, 0.19, 0.3, 10, 7.9, 0.72, -1.1, '#3a414d');
  for (const dz of [-0.14, 0.14]) box(props, 0.03, 0.6, 0.03, 7.9, 0.3, -1.1 + dz, '#3a414d');
  { const r = rng(8); for (let i = 0; i < 12; i++) props.push({ g: new THREE.IcosahedronGeometry(0.055, 0), m: xform(7.9 + (r() - 0.5) * 0.3, 0.86 + r() * 0.05, -1.1 + (r() - 0.5) * 0.3), c: colorOf('#d9ec3c') }); }
  const courtside = baked(props, group);
  {   // scoreboard-style sign in the far corner
    const parts = [];
    for (const dx of [-1.5, 1.5]) cyl(parts, 0.09, 0.11, 4.4, 6, 12.6 + dx, 2.2, -13.6, '#59606c');
    box(parts, 4.4, 1.7, 0.18, 12.6, 4.9, -13.6, '#1b2430');
    baked(parts, group);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(4.1, 1.03), bannerMat);
    const uv = s.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 0.04 + uv.getX(i) * 0.5);
    s.position.set(12.6, 4.9, -13.49); group.add(s);
  }

  // crowd: bodies + heads share ONE instance-matrix buffer (half the CPU compose + upload work), cheap Lambert shading
  const crowd = { bodies: null, heads: null, data: [] };
  const CROWD_DETAIL = { low: [6, 6, 5], medium: [7, 8, 6], high: [8, 9, 7] };   // body segments, head width / height segments
  const mkCrowd = (dens, qn) => {
    const r = rng(11);
    const spots = [];
    const yAxis = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3();
    for (const t of tiers) {
      const per = Math.floor(t.w / 0.62);
      for (let i = 0; i < per; i++) {
        if (r() > dens) continue;
        const lx = -t.w / 2 + 0.31 + i * 0.62 + (r() - 0.5) * 0.12;
        v.set(lx, t.y, t.z);
        v.applyAxisAngle(yAxis, t.rotY); v.x += t.cx; v.z += t.cz;
        spots.push({ x: v.x, y: v.y, z: v.z, ph: r() * 6.28, rot: t.rotY + (r() - 0.5) * 0.5, sw: 0.88 + r() * 0.3, sh: 0.85 + r() * 0.32 });
      }
    }
    const n = spots.length;
    const [cr, ss, sr] = CROWD_DETAIL[qn] || CROWD_DETAIL.high;
    const bg = new THREE.LatheGeometry([[0.001, 0.06], [0.16, 0.08], [0.135, 0.28], [0.175, 0.45], [0.11, 0.55], [0.001, 0.58]].map(([x, y]) => new THREE.Vector2(x, y)), cr);
    const hg = new THREE.SphereGeometry(0.11, ss, sr);
    {   // hair: darken the top / back of every head with vertex colours (instance colour = skin tone)
      const p = hg.attributes.position, col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) col.fill(p.getY(i) > 0.045 || (p.getZ(i) < -0.05 && p.getY(i) > -0.05) ? 0.22 : 1, i * 3, i * 3 + 3);
      hg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    hg.translate(0, 0.68, 0);
    const bodies = new THREE.InstancedMesh(bg, new THREE.MeshLambertMaterial(), Math.max(1, n));
    const heads = new THREE.InstancedMesh(hg, new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, n));
    heads.instanceMatrix = bodies.instanceMatrix;
    const pal = ['#ff7a1f', '#3b82f6', '#f43f5e', '#10b981', '#f5f5f4', '#a855f7', '#facc15', '#14b8a6', '#fb7185', '#e5e7eb', '#334155', '#7dd3fc'];
    const skins = ['#f1c8a5', '#d9a273', '#8d5a3b', '#5b3a26', '#fbd5c0'];
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      bodies.setColorAt(i, col.set(pal[Math.floor(r() * pal.length)]));
      heads.setColorAt(i, col.set(skins[Math.floor(r() * skins.length)]));
    }
    bodies.count = heads.count = n;
    bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(bodies); group.add(heads);
    crowd.bodies = bodies; crowd.heads = heads; crowd.data = spots;
    writeCrowd(0, 0);
    bodies.computeBoundingSphere(); heads.boundingSphere = bodies.boundingSphere;
  };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function writeCrowd(time, cheer) {
    const d = crowd.data, arr = crowd.bodies.instanceMatrix.array;
    // only the translation changes (every spectator keeps its yaw and size): write it straight into the matrix buffer, no compose per frame
    for (let i = 0; i < d.length; i++) {
      const s = d[i];
      const hop = cheer > 0.01 ? Math.max(0, Math.sin(time * 9 + s.ph)) * 0.24 * cheer : 0.0;
      const sway = 0.025 * Math.sin(time * 0.9 + s.ph * 2);
      const o = i * 16;
      if (!s.m) { s.m = true; q.setFromAxisAngle(up, s.rot); m4.compose(pv.set(s.x, s.y, s.z), q, sv.set(s.sw, s.sh, s.sw)); m4.toArray(arr, o); s.cx = Math.cos(s.rot); s.cz = -Math.sin(s.rot); }
      arr[o + 12] = s.x + s.cx * sway;
      arr[o + 13] = s.y + hop + 0.015 * Math.sin(time * 1.3 + s.ph);
      arr[o + 14] = s.z + s.cz * sway;
    }
    crowd.bodies.instanceMatrix.needsUpdate = true;
  }
  stuff.rebuildCrowd = (q2) => {
    if (crowd.bodies) { group.remove(crowd.bodies, crowd.heads); crowd.bodies.geometry.dispose(); crowd.heads.geometry.dispose(); crowd.bodies.material.dispose(); crowd.heads.material.dispose(); crowd.bodies.dispose(); crowd.heads.dispose(); }
    mkCrowd({ low: 0.15, medium: 0.65, high: 1 }[q2] ?? 1, q2);
  };

  // ---- trees (broadleaf + conifer, instanced), distant tree line, floodlight poles
  const treeN = 26, pineN = 16;
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const trees = new THREE.InstancedMesh(treeGeometry(false), treeMat, treeN);
  const pines = new THREE.InstancedMesh(treeGeometry(true), treeMat, pineN);
  {
    const r = rng(5); const col = new THREE.Color();
    const place = (mesh, n, off, r0) => {
      for (let i = 0; i < n; i++) {
        const a = ((((i * 7) % n) + off) / n) * Math.PI * 2 + r() * 0.3, rad = r0 + r() * 12;
        const s = 0.85 + r() * 0.75;
        m4.compose(pv.set(Math.cos(a) * rad, 0, Math.sin(a) * rad * 0.85), q.setFromAxisAngle(up, r() * 6.28), sv.set(s, s * (0.85 + r() * 0.35), s));
        mesh.setMatrixAt(i, m4);
        mesh.setColorAt(i, col.setRGB(0.85 + r() * 0.4, 0.9 + r() * 0.25, 0.8 + r() * 0.3));
      }
    };
    place(trees, treeN, 0, 29); place(pines, pineN, 0.5, 37);
  }
  group.add(trees, pines, treeLine());
  const poleParts = [], lampParts = [];
  for (const [px, pz] of [[-12, -13.8], [12, -12], [-12, 14], [12, 14]]) {
    cyl(poleParts, 0.07, 0.12, 9, 6, px, 4.5, pz, '#8b95a5');
    cyl(poleParts, 0.2, 0.24, 0.25, 8, px, 0.12, pz, '#59606c');
    const ry = Math.atan2(-px, -pz);   // lamp bar faces the court
    box(poleParts, 1.6, 0.42, 0.22, px, 9.1, pz, '#3a414d', ry);
    for (let i = 0; i < 4; i++) box(lampParts, 0.3, 0.28, 0.06, px + Math.cos(ry) * (i * 0.38 - 0.57) + Math.sin(ry) * 0.13, 9.1, pz - Math.sin(ry) * (i * 0.38 - 0.57) + Math.cos(ry) * 0.13, '#fff6d8', ry);
  }
  baked(poleParts, group);
  baked(lampParts, group, { mat: new THREE.MeshBasicMaterial({ vertexColors: true }) });
  group.add(skyMesh());

  // ---- lights: warm key + sky / ground fill (the environment map adds to the fill at medium / high, see setEnvLit)
  const hemi = new THREE.HemisphereLight('#cfe4ff', '#9c9178', 1.5); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffedcc', 2.5);
  sun.position.copy(SUN_DIR).multiplyScalar(18.4); sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;   // (PCFSoftShadowMap ignores shadow.radius)
  scene.add(sun, sun.target);
  // Fit the shadow camera: project the receiving floor rectangle into light space, extend the depth range up to the tallest caster (lob apex)
  // and spend every shadow texel inside that box.
  const box0 = { l: SHADOW_BASE.x, r: SHADOW_BASE.x, f: SHADOW_BASE.z, n: SHADOW_BASE.z };
  const cur = { ...box0 };
  const lightInv = new THREE.Matrix4().lookAt(sun.position, sun.target.position, new THREE.Vector3(0, 1, 0)).setPosition(sun.position).invert();
  const c3 = new THREE.Vector3();
  function applyShadowBox() {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    // x / y: only the FLOOR rectangle matters (a caster's shadow must land on it); depth: floor up to the tallest caster
    for (let i = 0; i < 8; i++) {
      const h = i & 4 ? SHADOW_BASE.h : 0;
      c3.set(i & 1 ? cur.r : -cur.l, h, i & 2 ? cur.n : -cur.f).applyMatrix4(lightInv);
      if (!h) { x0 = Math.min(x0, c3.x); x1 = Math.max(x1, c3.x); y0 = Math.min(y0, c3.y); y1 = Math.max(y1, c3.y); }
      z0 = Math.min(z0, c3.z); z1 = Math.max(z1, c3.z);
    }
    const sc = sun.shadow.camera;
    sc.left = x0; sc.right = x1; sc.bottom = y0; sc.top = y1; sc.near = Math.max(0.5, -z1 - 1); sc.far = -z0 + 2; sc.updateProjectionMatrix();
    stuff.shadowBox = { w: x1 - x0, h: y1 - y0, near: sc.near, far: sc.far };
  }
  applyShadowBox();
  const need = { l: 0, r: 0, f: 0, n: 0 };
  /** keep every player's shadow inside the shadow camera (shadows stretch towards +x / -z, away from the sun) */
  stuff.fitShadow = (players) => {
    need.l = box0.l; need.r = box0.r; need.f = box0.f; need.n = box0.n;
    for (const p of players) {
      const { x, z } = p.pos;
      need.l = Math.max(need.l, -x + 0.7); need.r = Math.max(need.r, x + 1.5); need.f = Math.max(need.f, -z + 1.6); need.n = Math.max(need.n, z + 0.7);
    }
    let changed = false;
    for (const k in need) {
      const want = box0[k] + Math.ceil(Math.max(0, need[k] - box0[k]));
      if (want > cur[k] || want < cur[k] - 1) { cur[k] = want; changed = true; }   // grow at once, shrink with 1 m of hysteresis
    }
    if (changed) applyShadowBox();
  };
  stuff.sun = sun; stuff.hemi = hemi;
  stuff.setEnvLit = (on) => { hemi.intensity = on ? 1.15 : 1.6; };

  stuff.update = (dt, time) => {
    stuff.cheerAmp = Math.max(0, stuff.cheerAmp - dt * 0.55);
    stuff._ct = (stuff._ct || 0) + dt;
    // a calm crowd only sways a little: refresh it slowly. A cheering one hops, so it needs the faster rate.
    const calm = stuff.cheerAmp <= 0.01;
    if (stuff._ct > (stuff.lowPower ? (calm ? 1 / 6 : 1 / 12) : (calm ? 1 / 12 : 1 / 24))) { stuff._ct = 0; writeCrowd(time, Math.min(1, stuff.cheerAmp)); }
    stuff.netWobble = Math.max(0, stuff.netWobble - dt * 1.6);
    net.rotation.x = Math.sin(time * 38) * 0.02 * stuff.netWobble;
  };
  stuff.cheer = (a) => { stuff.cheerAmp = Math.min(1.5, stuff.cheerAmp + a); };
  stuff.setShadowSize = (s) => { sun.shadow.mapSize.set(s, s); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } };
  stuff.court = court;
  stuff.lowPower = false;
  stuff.setLowPower = (on) => {
    on = !!on; stuff.lowPower = on;
    netMesh.castShadow = !on;   // (alpha-tested shadow caster; the net's shadow is barely visible)
    for (const [mesh, s, l] of swappable) mesh.material = on ? l : s;
    standDetail.visible = courtside.visible = !on;
    trees.count = on ? 18 : treeN; pines.visible = !on;
  };
  stuff.setCrowdVisible = (v) => { if (crowd.bodies) crowd.bodies.visible = crowd.heads.visible = !!v; };
  // census for the perf tooling
  stuff.stats = () => { let meshes = 0; group.traverse((o) => { if (o.isMesh) meshes++; }); return { meshes, crowd: crowd.data.length }; };
  mkCrowd(QD, quality);
  return stuff;
}
