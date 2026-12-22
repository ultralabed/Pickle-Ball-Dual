// Post-pose corrections on the real joint hierarchy, run after the keyframed pose has been applied:
//   1. reachBody  – turn / lunge / crouch the body so the contact pose can get to the ball,
//   2. plantFeet  – step planner + leg IK: a foot on the ground stays where it was put, moves only by stepping,
//   3. reachArm   – paddle-arm IK (wrist / elbow / shoulder, then a spine lean) that puts the paddle face on the ball.
// Everything works through the joint groups (hips, spine, arms.r, legs), so it is independent of the body meshes and
// mirrors correctly for left-handers. Scratch objects are reused: no per-frame allocations.
import * as THREE from 'three';
import { ANK } from './character.js';
import { C } from './pose.js';
import { clamp, damp, smoothstep, angleDiff } from './util.js';

const REACH_ANIMS = new Set(['drive', 'drop', 'dink', 'lob', 'volley', 'smash', 'serve']);
const _v = new THREE.Vector3(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _t = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _h = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0);

const foot = () => ({ x: 0, z: 0, fx: 0, fz: 0, tx: 0, tz: 0, u: 1, dur: 0.2, lift: 0, hx: 0, hz: 0, hy: 0, gx: 0, gy: 0, gz: 0 });
/** per-player state of the corrections */
export function createRigState() {
  return {
    r: foot(), l: foot(), init: false, lx: 0, lz: 0, vx: 0, vz: 0, ox: 0, oz: 0, oyaw: 0, w: 0, tx: 0, ty: 0, tz: 0, has: false,
    // the arm / trunk correction currently applied on top of the pose (so it can ease in and out instead of jumping)
    sh: new THREE.Quaternion(), sp: new THREE.Quaternion(), el: 0, wr: 0, bx: 0, by: 0, bz: 0,
  };
}

// ---------------------------------------------------------------- 1. body reach
/**
 * Choose the contact target and move the whole body towards it. `anchor(name, side, cy, out)` gives the paddle-face position of the
 * contact pose relative to the root (player facing the net, root at the origin). Mutates r.P (crouch / rise) and the root transform.
 * Returns true when r.P changed (the pose must be applied again).
 */
export function reachBody(r, st, a, ball, state, dt, anchor) {
  const g = r.rig, root = r.ch.root;
  g.w = 0;
  let wx = 0, wz = 0, wyaw = 0, changed = false;
  if (REACH_ANIMS.has(a.name) && a.tc !== undefined && ball && ball.visible !== false) {
    const x = a.t - a.tc;
    const wArm = x < 0 ? smoothstep(-0.14, -0.012, x) : 1 - smoothstep(0.012, 0.17, x);
    const wBody = x < 0 ? smoothstep(-0.22, -0.02, x) : 1 - smoothstep(0.03, 0.22, x);
    const tick0 = (state.tick || 0) - Math.round(a.t * 120);
    const cp = r.contactPos && r.contactTick >= tick0 - 2 ? r.contactPos : null;
    if (a.hit) {
      if (cp) { g.tx = cp.x; g.ty = cp.y; g.tz = cp.z; g.has = true; }
      else if (!g.has || Math.abs(x) < 0.02) { g.tx = ball.pos.x; g.ty = ball.pos.y; g.tz = ball.pos.z; g.has = true; }   // event missed (replay seek)
    } else {
      // where the ball will be at the predicted contact
      const rem = clamp(a.tc - a.t, 0, 0.35), v = ball.vel;
      g.tx = ball.pos.x + (v ? v.x * rem : 0); g.tz = ball.pos.z + (v ? v.z * rem : 0);
      g.ty = a.cy !== undefined && a.name !== 'serve' ? a.cy : ball.pos.y;
      g.has = true;
    }
    const dist = Math.hypot(g.tx - st.pos.x, g.tz - st.pos.z);
    const near = 1 - smoothstep(1.9, 2.6, dist);                 // a ball this far away is not going to be hit: no reaching
    if (g.has && near > 0 && (wArm > 0.001 || wBody > 0.001)) {
      g.w = wArm * near;
      const k = wBody * near;
      anchor(r, a, _a);                                          // contact-pose paddle, root space, player facing -z
      const cs = Math.cos(r.facing), sn = Math.sin(r.facing);    // root.rotation.y = -facing
      let px = _a.x * cs - _a.z * sn, pz = _a.x * sn + _a.z * cs;
      const bx = g.tx - st.pos.x, bz = g.tz - st.pos.z;
      const miss = Math.hypot(bx - px, bz - pz);
      // a ball well off the contact point: turn the body towards it first (natural, and it shortens the lunge)
      if (miss > 0.3 && a.name !== 'serve') {
        const turn = clamp(angleDiff(Math.atan2(px, -pz), Math.atan2(bx, -bz)), -1.1, 1.1) * smoothstep(0.3, 0.9, miss);
        wyaw = turn * k;
        const c2 = Math.cos(turn), s2 = Math.sin(turn), qx = px * c2 - pz * s2;
        pz = px * s2 + pz * c2; px = qx;
      }
      const dx = bx - px, dz = bz - pz, d = Math.hypot(dx, dz);
      const share = d > 0.16 ? (d - 0.16) / d : 0;               // the arm takes the last 16 cm
      wx = dx * share * k; wz = dz * share * k;
      // vertical: crouch for a low ball / rise for a high one, the arm does the rest
      const dy = g.ty - _a.y, full = a.name === 'smash' || a.name === 'serve';
      if (dy < -0.08) {
        const want = Math.min(full ? 0.3 : 0.16, (-dy - 0.08) * 0.55) * k;
        const c = Math.min(want, Math.max(0, 0.34 - r.P[C.hipsDY]));
        r.P[C.hipsDY] += c;
        const h = Math.min(0.5, (-dy - 0.08) * 0.9) * k;
        r.P[C.spPitch] -= h; r.P[C.hdPitch] += h * 0.7;
        changed = true;
      } else if (dy > 0.12) { r.P[C.rootY] += Math.min(full ? 0.35 : 0.16, (dy - 0.12) * 0.7) * k; changed = true; }
    }
  } else g.has = false;

  // the offset follows its target at a bounded speed (a lunge, not a teleport) and eases back after the swing
  if (r.first || dt > 0.2) { g.ox = wx; g.oz = wz; g.oyaw = wyaw; }
  else {
    const reaching = g.w > 0.001;
    const ex = wx - g.ox, ez = wz - g.oz, e = Math.hypot(ex, ez), max = (reaching ? 11 : 3.5) * dt;
    const s = e > max && e > 0 ? max / e : reaching ? 1 : damp(14, dt);
    g.ox += ex * s; g.oz += ez * s;
    g.oyaw += clamp(wyaw - g.oyaw, -14 * dt, 14 * dt) * (reaching ? 1 : damp(14, dt));
  }
  root.position.x += g.ox; root.position.z += g.oz;
  root.rotation.y -= g.oyaw;
  return changed;
}

// ---------------------------------------------------------------- 2. feet
/**
 * Call after the pose has been applied: the ankle positions of the pose are the "home" spots (where the feet want to be).
 * A planted foot keeps its world position; it moves only by stepping (quick step in place for tiny moves, alternating strides
 * when travelling, with the landing spot led by the velocity).
 */
export function plantFeet(r, dt) {
  const g = r.rig, ch = r.ch, root = ch.root;
  root.updateMatrixWorld(true);
  const h = (ch.look && ch.look.height) || 1, ground = ANK * h;
  const rx = root.position.x, rz = root.position.z;
  const reset = !g.init || r.first || dt > 0.2 || Math.hypot(rx - g.lx, rz - g.lz) > 0.9;
  if (dt > 1e-3 && !reset) {
    const k = damp(30, dt);
    g.vx += (clamp((rx - g.lx) / dt, -6, 6) - g.vx) * k;
    g.vz += (clamp((rz - g.lz) / dt, -6, 6) - g.vz) * k;
  } else if (reset) { g.vx = 0; g.vz = 0; }
  if (dt > 1e-3 || reset) { g.lx = rx; g.lz = rz; }
  g.init = true;
  const speed = Math.hypot(g.vx, g.vz);
  const dur = speed < 0.5 ? 0.15 : Math.max(0.16, 0.22 - 0.012 * speed);
  const stance = Math.min(dur, 0.62 / Math.max(speed, 0.1));
  const air = ch.body.position.y > 0.035;

  for (let i = 0; i < 2; i++) {
    const f = i ? g.l : g.r, L = i ? ch.legs.l : ch.legs.r;
    L.an.getWorldPosition(_v);
    f.hx = _v.x; f.hy = _v.y; f.hz = _v.z;
    if (reset) { f.x = _v.x; f.z = _v.z; f.u = 1; }
    else if (air) { const k = damp(18, dt); f.x += (_v.x - f.x) * k; f.z += (_v.z - f.z) * k; f.u = 1; }      // off the ground: go with the pose
  }
  if (!reset && !air && dt > 0) {
    // start at most one new step per frame: the foot that is furthest from home
    let pick = null, worst = 0;
    for (let i = 0; i < 2; i++) {
      const f = i ? g.l : g.r, other = i ? g.r : g.l;
      if (f.u < 1) continue;
      const dx = f.hx - f.x, dz = f.hz - f.z, err = Math.hypot(dx, dz);
      let want;
      if (speed < 0.5) want = err > 0.13;
      else want = (dx * g.vx + dz * g.vz) / speed > speed * stance * 0.5 || err > Math.max(0.2, speed * stance * 0.5 + 0.12);
      const free = other.u >= (speed > 2.4 ? 0.5 : speed > 1.2 ? 0.75 : 1);
      if (want && (free || err > 0.75) && err > worst) { worst = err; pick = f; }
    }
    if (pick) { pick.u = 0; pick.dur = dur; pick.fx = pick.x; pick.fz = pick.z; pick.lift = clamp(0.045 + 0.022 * speed, 0.045, 0.12); }
  }
  const cs = Math.cos(root.rotation.y), sn = Math.sin(root.rotation.y);
  const mir = ch.body.scale.x < 0 ? -1 : 1;
  for (let i = 0; i < 2; i++) {
    const f = i ? g.l : g.r;
    let y = clamp(f.hy, ground, ground + 0.05);      // planted: the pose may raise the heel a little
    if (air) y = Math.max(ground, f.hy);
    else if (f.u < 1) {
      f.u = Math.min(1, f.u + dt / f.dur);
      // landing spot: home at touch-down, led by half a stance so the body passes over it
      const lead = (1 - f.u) * f.dur + stance * 0.5;
      let ax = g.vx * lead, az = g.vz * lead;
      const al = Math.hypot(ax, az);
      if (al > 0.55) { ax *= 0.55 / al; az *= 0.55 / al; }
      // keep it on its own side of the body (no crossed legs)
      const wx = f.hx + ax - rx, wz = f.hz + az - rz;
      let lat = wx * cs - wz * sn;
      const fwd = wx * sn + wz * cs, side = (i ? -1 : 1) * mir;
      if (lat * side < 0.05) lat = 0.05 * side;
      const tx = rx + lat * cs + fwd * sn, tz = rz - lat * sn + fwd * cs;
      if (f.u < 0.85) { f.tx = tx; f.tz = tz; }
      const e = f.u * f.u * (3 - 2 * f.u);
      f.x = f.fx + (f.tx - f.fx) * e; f.z = f.fz + (f.tz - f.fz) * e;
      y = ground + f.lift * Math.pow(Math.max(0, Math.sin(Math.PI * f.u)), 0.6);
    }
    f.gx = f.x; f.gy = y; f.gz = f.z;
  }
  solveLegs(r, ground);
}

/** hips low enough for both feet, then two-bone IK for each leg */
export function solveLegs(r, ground = ANK * ((r.ch.look && r.ch.look.height) || 1)) {
  const g = r.rig, ch = r.ch, hips = ch.J.hips, sc = Math.abs(ch.body.scale.y) || 1;
  let drop = 0;
  for (let i = 0; i < 2; i++) {
    const f = i ? g.l : g.r, L = i ? ch.legs.l : ch.legs.r;
    L.th.getWorldPosition(_h);
    const len = (-L.kn.position.y - L.an.position.y) * sc * 0.995;
    const hd = Math.min(Math.hypot(f.gx - _h.x, f.gz - _h.z), len * 0.85);
    const need = (_h.y - f.gy) - Math.sqrt(len * len - hd * hd);
    if (need > drop) drop = need;
  }
  if (drop > 0) ch.body.position.y -= Math.min(drop, 0.24);
  hips.updateWorldMatrix(true, false);
  for (let i = 0; i < 2; i++) {
    const f = i ? g.l : g.r, L = i ? ch.legs.l : ch.legs.r;
    _t.set(f.gx, f.gy, f.gz); hips.worldToLocal(_t).sub(L.th.position);
    solveLeg(L, _t, hips, Math.max(0, f.gy - ground));
  }
}

function solveLeg(L, d, hips, lift) {
  const l1 = -L.kn.position.y, l2 = -L.an.position.y;
  const len = clamp(d.length(), 0.3, l1 + l2 - 0.002);
  d.setLength(len);
  const kn = -(Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - len * len) / (2 * l1 * l2), -1, 1)));
  const yaw = L.th.rotation.y;
  // thigh + bent shin in the thigh frame (before pitch / roll)
  const vz0 = -l2 * Math.sin(kn), vy = -l1 - l2 * Math.cos(kn);
  const vx = Math.sin(yaw) * vz0, vz = Math.cos(yaw) * vz0;
  const y1 = -Math.sqrt(Math.max(0, len * len - vx * vx - d.z * d.z));
  const pitch = Math.atan2(d.z, y1) - Math.atan2(vz, vy);
  const roll = Math.atan2(d.y, d.x) - Math.atan2(y1, vx);
  L.th.rotation.set(angleDiff(0, pitch), yaw, angleDiff(0, roll));      // wrap to +-pi
  L.kn.rotation.set(kn, 0, 0);
  // sole flat on the court (toe down a little while the heel is up)
  _q.copy(hips.quaternion).multiply(L.th.quaternion).multiply(L.kn.quaternion).invert();
  _q2.setFromAxisAngle(X_AXIS, -Math.min(0.5, lift * 3.2));
  L.an.quaternion.copy(_q).multiply(_q2);
}

// ---------------------------------------------------------------- 3. paddle arm
let e0 = 0, w0 = 0;
function setReach(A, u) {
  if (u >= 0) { A.el.rotation.x = e0 + (0.04 - e0) * u; A.wr.rotation.x = w0 + (0.1 - w0) * u; }
  else { A.el.rotation.x = e0 + (Math.max(e0, 2.4) - e0) * -u; A.wr.rotation.x = w0; }
}
function faceDist(ch, A, u) { setReach(A, u); ch.paddleFace.getWorldPosition(_p); return _p.distanceTo(_s); }

/** elbow / wrist for the distance, shoulder swing for the direction: puts the paddle face on `target` (world) when reachable */
function solveArm(ch, target) {
  const A = ch.arms.r, spine = ch.J.spine;
  e0 = A.el.rotation.x; w0 = A.wr.rotation.x;
  A.sh.getWorldPosition(_s);
  const want = target.distanceTo(_s), d0 = faceDist(ch, A, 0);
  const end = want > d0 ? 1 : -1;
  let lo = 0, hi = end;
  if ((faceDist(ch, A, end) - want) * end > 0) {
    for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if ((faceDist(ch, A, m) - want) * end > 0) hi = m; else lo = m; }
  }
  setReach(A, hi);
  ch.paddleFace.getWorldPosition(_p);
  spine.updateWorldMatrix(true, false);
  spine.worldToLocal(_a.copy(_p)).sub(A.sh.position).normalize();
  spine.worldToLocal(_b.copy(target)).sub(A.sh.position).normalize();
  _q.setFromUnitVectors(_a, _b);
  const ang = 2 * Math.acos(Math.min(1, Math.abs(_q.w)));
  if (ang > 1.8) _q.slerp(_qi.identity(), 1 - 1.8 / ang);
  A.sh.quaternion.premultiply(_q);
}

const _tg = new THREE.Vector3(), _wp = new THREE.Vector3();
function ease(q, to, exact, k, max) {
  const d = q.angleTo(to);
  if (exact || d < 1e-5) q.copy(to); else q.slerp(to, Math.min(k, max / d));
}
const _psh = new THREE.Quaternion(), _psp = new THREE.Quaternion(), _nsh = new THREE.Quaternion(), _nsp = new THREE.Quaternion();
/** blend the paddle face onto the contact target (weight g.w from reachBody); eases the correction out after the swing */
export function reachArm(r, a, dt) {
  const g = r.rig, ch = r.ch;
  const spine = ch.J.spine, A = ch.arms.r;
  _psh.copy(A.sh.quaternion); _psp.copy(spine.quaternion);
  const pel = A.el.rotation.x, pwr = A.wr.rotation.x, px = ch.body.position.x, py = ch.body.position.y, pz = ch.body.position.z;
  const solving = g.w > 0.001;
  if (solving) solve(r);
  // the correction that the solve wants on top of the posed joints
  _nsh.copy(_psh).invert().premultiply(A.sh.quaternion);
  _nsp.copy(_psp).invert().premultiply(spine.quaternion);
  const nel = A.el.rotation.x - pel, nwr = A.wr.rotation.x - pwr, nx = ch.body.position.x - px, ny = ch.body.position.y - py, nz = ch.body.position.z - pz;
  // follow it at a bounded speed; exact around the contact itself
  const exact = r.first || dt > 0.2 || (solving && Math.abs(a.t - a.tc) < 0.03);
  const k = exact ? 1 : damp(solving ? 40 : 16, dt), max = 26 * dt;
  ease(g.sh, _nsh, exact, k, max); ease(g.sp, _nsp, exact, k, max);
  g.el += (nel - g.el) * k; g.wr += (nwr - g.wr) * k; g.bx += (nx - g.bx) * k; g.by += (ny - g.by) * k; g.bz += (nz - g.bz) * k;
  A.sh.quaternion.copy(_psh).premultiply(g.sh); spine.quaternion.copy(_psp).premultiply(g.sp);
  A.el.rotation.x = pel + g.el; A.wr.rotation.x = pwr + g.wr;
  if (Math.abs(px + g.bx - ch.body.position.x) + Math.abs(py + g.by - ch.body.position.y) + Math.abs(pz + g.bz - ch.body.position.z) > 0.004) {
    ch.body.position.set(px + g.bx, py + g.by, pz + g.bz);
    solveLegs(r);
  }
}

function solve(r) {
  const g = r.rig, ch = r.ch, spine = ch.J.spine, hips = ch.J.hips, A = ch.arms.r;
  ch.paddleFace.getWorldPosition(_p);
  _tg.set(g.tx, g.ty, g.tz);
  r.gap = _p.distanceTo(_tg);      // error left for the arm (debug / playtests)
  _tg.sub(_p).multiplyScalar(g.w).add(_p);
  // 1. lean / twist the trunk towards the ball for part of a long reach
  A.sh.getWorldPosition(_s);
  const far = smoothstep(0.55, 1.0, _tg.distanceTo(_s));
  if (far > 0) {
    hips.updateWorldMatrix(true, false);
    hips.worldToLocal(_a.copy(_p)).sub(spine.position).normalize();
    hips.worldToLocal(_b.copy(_tg)).sub(spine.position).normalize();
    _q.setFromUnitVectors(_a, _b);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(_q.w))), max = 0.5 * far * g.w;
    if (ang > max) _q.slerp(_qi.identity(), 1 - max / Math.max(ang, 1e-4));
    spine.quaternion.premultiply(_q);
  }
  // 2. arm
  solveArm(ch, _tg);
  // 3. whatever is left: move the body (feet stay where they are, the legs are solved again)
  ch.paddleFace.getWorldPosition(_p);
  _wp.copy(_tg).sub(_p);
  const rest = _wp.length();
  if (rest > 0.015) {
    if (rest > 0.6) _wp.multiplyScalar(0.6 / rest);
    const c = Math.cos(ch.root.rotation.y), s = Math.sin(ch.root.rotation.y);
    ch.body.position.x += _wp.x * c - _wp.z * s;
    ch.body.position.z += _wp.x * s + _wp.z * c;
    ch.body.position.y += clamp(_wp.y, -0.3, 0.35);
    solveLegs(r);
  }
}

