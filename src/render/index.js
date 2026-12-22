// View: Three.js renderer for the pickleball sim. Reads state + events, never mutates them.
import * as THREE from 'three';
import { buildCourt, SUN_DIR, SKY } from './court.js';
import { createCharacter, setCharacterQuality, HIP_H, ANK } from './character.js';
import { createEffects } from './effects.js';
import { createRigState, reachBody, plantFeet, reachArm } from './rig.js';
import { evalAnim, applyLegCycle, splitStepPose, gaitParams, heightWeights, warpSwingTime, NCH, ANIM_DURATION, C, STROKE_NAMES, POSE_CONTACT, evalVariant, setStrokeAnchors, getStrokeAnchors } from './pose.js';
import { clamp, damp, lerp, smoothstep, angleDiff } from './util.js';

// low = genuinely cheap (phones): 512 px shadow map with plain PCF, ~15 % of the crowd (animated at a lower rate), small particle pool,
// pixel ratio 1 and (decided at context creation, see opts.antialias) no multisampling.
const QUALITY = {
  high: { shadow: 2048, pr: 1.5, crowd: 'high', shadowType: THREE.PCFSoftShadowMap, shadowEvery: 1 },
  medium: { shadow: 1024, pr: 1.25, crowd: 'medium', shadowType: THREE.PCFSoftShadowMap, shadowEvery: 1 },
  low: { shadow: 512, pr: 1, crowd: 'low', shadowType: THREE.PCFShadowMap, shadowEvery: 2 },   // shadowEvery: the shadow map is redrawn every Nth frame (players move slowly relative to 60 fps)
};
const SHADOW_INTENSITY = 0.82;   // a little sky light stays visible inside the shadows
const ENV_INTENSITY = 0.4;

/** image-based light from a tiny procedural sky (gradient, lawn-coloured ground, sun): gives skin, paddles and the court believable reflections */
function buildEnvironment(renderer) {
  const env = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(SKY.top) }, hor: { value: new THREE.Color(SKY.hor) }, gnd: { value: new THREE.Color('#6d7a5c') }, sun: { value: SUN_DIR } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD; uniform vec3 top; uniform vec3 hor; uniform vec3 gnd; uniform vec3 sun;
      void main(){ vec3 d = normalize(vD);
        vec3 c = d.y > 0.0 ? mix(hor, top, smoothstep(0.0, 0.7, d.y)) : mix(hor, gnd, smoothstep(0.0, 0.25, -d.y));
        c += vec3(1.0, 0.9, 0.7) * (pow(max(dot(d, sun), 0.0), 200.0) * 6.0);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const geo = new THREE.SphereGeometry(10, 24, 16);
  env.add(new THREE.Mesh(geo, mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.02);
  pm.dispose(); geo.dispose(); mat.dispose();
  return rt;
}
const FAULT_TEXT = { out: 'OUT!', net: 'NET!', doubleBounce: '2 BOUNCES!', kitchen: 'KITCHEN!', twoBounceRule: 'TWO-BOUNCE!', serveShort: 'SHORT!', serveWrongCourt: 'WRONG COURT!', bodyHit: 'BODY HIT!' };
const SWING_LEG_MIX = { drive: 0.4, drop: 0.35, dink: 0.3, lob: 0.35, volley: 0.45, smash: 0.12, serve: 0.15, serveReady: 0.3, celebrate: 0.1, dejected: 0.25, ready: 1, run: 1, idle: 1 };

const PORTRAIT = { up: 4.2, back: 8.5, aim: 2.2, hTan: 0.27 };   // play-camera offsets at full portrait (aspect <= 0.5)

export function createView(canvas, opts = {}) {
  let quality = QUALITY[opts.quality] ? opts.quality : 'high';
  setCharacterQuality(quality);   // body detail follows the graphics setting (applies to characters built after this)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.antialias !== false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserveDrawingBuffer });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = QUALITY[quality].shadowType;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(SKY.hor, 45, 180);
  scene.environmentIntensity = ENV_INTENSITY;
  const camera = new THREE.PerspectiveCamera(40, 16 / 10, 0.1, 600);

  const court = buildCourt(scene, QUALITY[quality].crowd);
  court.setLowPower(quality === 'low');
  const fx = createEffects(scene, quality);
  let envRT = null;   // built once, on the first medium / high use; low never samples it
  function applyEnvironment() {
    const on = quality !== 'low';
    if (on && !envRT) envRT = buildEnvironment(renderer);
    scene.environment = on ? envRT.texture : null;
    court.setEnvLit(on);
  }
  applyEnvironment();
  court.sun.shadow.intensity = SHADOW_INTENSITY;
  court.sun.shadow.mapSize.set(QUALITY[quality].shadow, QUALITY[quality].shadow);
  // Adaptive-quality knobs driven by the frame-time governor (src/render/governor.js): pr scales the pixel ratio, shadow is 'full' | 'half' | 'off'.
  const adapt = { pr: 1, shadow: 'full' };
  let shadowFrame = 0, shadowOn = true;
  const PR_FLOOR = 0.5;
  function shadowEvery() { const e = QUALITY[quality].shadowEvery; return adapt.shadow === 'off' ? 0 : adapt.shadow === 'half' ? Math.min(4, e * 2) : e; }

  const players = new Map(); // id -> record
  let config = null;
  let camMode = 'play', camSwitchT = 10, camOverride = null;
  const camPos = new THREE.Vector3(0, 7, 13), camTarget = new THREE.Vector3(0, 0, -1);
  const wantPos = new THREE.Vector3(), wantTarget = new THREE.Vector3();
  let shake = 0, clockT = 0, lastState = null, lastBallPos = new THREE.Vector3(0, 1, 0);
  let camInit = false, replaySide = 1, cue = 0;

  // ------------------------------------------------------------ players
  function ensurePlayers(list) {
    const ids = new Set(list.map((p) => p.id));
    let same = players.size === list.length;
    for (const id of ids) if (!players.has(id)) same = false;
    if (same) {
      for (const p of list) { const r = players.get(p.id); if (r.handed !== p.handed || r.human !== (p.controller === 'human') || r.team !== p.team || r.q !== quality) same = false; }
    }
    if (same) return;
    for (const r of players.values()) { scene.remove(r.ch.root); r.ch.dispose(); }
    players.clear();
    for (const p of list) {
      const humanRing = p.controller === 'human';
      const ch = createCharacter({ id: p.id, team: p.team, handed: p.handed || 'R', human: humanRing, look: p.team === 1 && p.id < 2 ? 2 : p.id });
      scene.add(ch.root);
      if (!anchorsDone) calibrateAnchors(ch);
      players.set(p.id, {
        id: p.id, ch, q: quality, handed: p.handed, human: humanRing, team: p.team, P: new Float32Array(NCH), last: new Float32Array(NCH), from: null,
        rig: createRigState(), fromBuf: new Float32Array(NCH), oppName: [], oppT: [], lastX: null, lastZ: 0, name: null, lastT: 0, blendBase: 0, blendDur: 0.2, phase: 0, speed: 0, fc: 0, lc: 0, facing: 0, ghost: 1, ghostT: 1, first: true,
      });
    }
  }

  // Measure, on the real character, where the paddle face is at the contact key of every low / mid / high stroke variant, so the
  // height blend (pose.js heightWeights) puts the paddle at the ball whatever the body proportions are.
  let anchorsDone = false, anchorH = 1;
  const contactPos = {};
  const DEF_AT = [0.45, 1.0, -0.45];
  /** paddle-face position of the contact pose for this player and swing, relative to the root (player facing -z) */
  function anchor(r, a, out) {
    const h = (r.ch.look && r.ch.look.height) || 1, mir = r.handed === 'L' ? -1 : 1;
    const t = contactPos[a.name] && contactPos[a.name][a.side === 'backhand' ? 'backhand' : 'forehand'];
    if (!t) return out.set(DEF_AT[0] * mir * h, DEF_AT[1] * h, DEF_AT[2] * h);
    const an = getStrokeAnchors()[a.name];
    const w = heightWeights(r.cyS === undefined ? undefined : r.cyS * anchorH / h, an && an[a.side === 'backhand' ? 'backhand' : 'forehand']);
    const lo = t.low, md = t.mid, hi = t.high;
    out.x = (lo[0] * w.low + md[0] * w.mid + hi[0] * w.high) * mir * h;
    out.y = (lo[1] * w.low + md[1] * w.mid + hi[1] * w.high) * h;
    out.z = (lo[2] * w.low + md[2] * w.mid + hi[2] * w.high) * h;
    return out;
  }
  function calibrateAnchors(ch) {
    anchorsDone = true; anchorH = (ch.look && ch.look.height) || 1;
    try {
      const P = new Float32Array(NCH), anch = {}, env = { lookAt: null, time: 0, dt: 0, emotion: 'neutral', animName: 'ready', animT: 0, ghost: 1 };
      const y = new THREE.Vector3(), mir = ch.body.scale.x < 0 ? -1 : 1;
      ch.root.position.set(0, 0, 0); ch.root.rotation.y = 0;
      for (const n of [...STROKE_NAMES, 'smash', 'serve']) {
        anch[n] = {}; contactPos[n] = {};
        for (const sd of ['forehand', 'backhand']) {
          const o = {}, at = contactPos[n][sd] = {};
          for (const v of ['low', 'mid', 'high']) {
            evalVariant(P, n, sd, v, POSE_CONTACT[n]);
            ch.apply(P, env); ch.root.updateMatrixWorld(true);
            ch.paddleFace.getWorldPosition(y); o[v] = y.y;
            at[v] = [mir * y.x / anchorH, y.y / anchorH, y.z / anchorH];      // right-handed, height 1
          }
          anch[n][sd] = o;
        }
      }
      setStrokeAnchors(anch);
    } catch (e) { /* keep the defaults */ }
  }

  // Split-step: when an opponent starts a swing (or serve) this player, if not busy, does a small hop that lands as the ball is struck.
  const SWING_ANIMS = new Set(['drive', 'drop', 'dink', 'lob', 'volley', 'smash', 'serve']);
  function splitStep(r, st, a, dt, state) {
    if (state && !r.first && dt < 0.2 && r.speed < 2.2 && (a.name === 'ready' || a.name === 'run' || a.name === 'idle')) {
      for (const o of state.players) {
        if (o.team === st.team) continue;
        const oa = o.anim, prev = r.oppName[o.id];
        const sw = oa && SWING_ANIMS.has(oa.name);
        if (sw && (prev !== oa.name || oa.t < r.oppT[o.id] - 1e-4) && oa.t < 0.12 && !(r.split && clockT - r.split.t0 < 0.5)) {
          const rem = oa.tc !== undefined ? oa.tc - oa.t : (oa.name === 'serve' ? 0.2 : 0.18) - oa.t;
          r.split = { t0: clockT, land: clamp(rem + 0.01, 0.1, 0.45) };
        }
        r.oppName[o.id] = sw ? oa.name : null; r.oppT[o.id] = sw ? oa.t : 0;
      }
    }
    if (r.split && !(a.name === 'ready' || a.name === 'run' || a.name === 'idle')) r.split = null;
    if (r.split) {
      const tau = clockT - r.split.t0;
      if (!splitStepPose(r.P, tau, r.split.land)) r.split = null;
    }
  }

  // The legs hang from the pelvis, so a pelvis pitch would swing the feet. Foot targets are authored in the upright frame (where the foot
  // really stands): convert them into the tilted pelvis frame before the leg IK sees them.
  const _Pc = new Float32Array(NCH);
  function applyPose(ch, P, env) {
    _Pc.set(P);
    const tp = P[C.hipsPitch], ty = P[C.hipsYaw] * 0.5, tr = P[C.hipsRoll];     // (the leg already cancels half of the pelvis yaw)
    if (tp || ty || tr) {
      const hipY = HIP_H - P[C.hipsDY] - ANK;
      const cy = Math.cos(ty), sy = Math.sin(ty), cp = Math.cos(tp), sp = Math.sin(tp), cr = Math.cos(tr), sr = Math.sin(tr);
      tiltFoot(P, C.rFootF, C.rFootL, C.rFootOut, 1, hipY, cy, sy, cp, sp, cr, sr);
      tiltFoot(P, C.lFootF, C.lFootL, C.lFootOut, -1, hipY, cy, sy, cp, sp, cr, sr);
    }
    ch.apply(_Pc, env);
  }
  function tiltFoot(P, F, L, O, sx, hipY, cy, sy, cp, sp, cr, sr) {
    let X = sx * (0.088 + P[O]), Y = -(hipY - P[L]), Z = -P[F];
    let x = X * cy - Z * sy, z = X * sy + Z * cy; X = x; Z = z;            // undo yaw
    let y = Y * cp + Z * sp; z = -Y * sp + Z * cp; Y = y; Z = z;           // undo pitch
    x = X * cr + Y * sr; y = -X * sr + Y * cr; X = x; Y = y;               // undo roll
    _Pc[F] = -Z; _Pc[L] = hipY + Y; _Pc[O] = sx * X - 0.088;
  }

  const LOCO = (n) => n === 'ready' || n === 'run';
  const _actx = {}, _gctx = {};
  function poseOne(r, st, dt, state) {
    const a = st.anim || { name: 'ready', t: 0, side: 'forehand' };
    const ch = r.ch;
    const vx = st.vel ? st.vel.x : 0, vz = st.vel ? st.vel.z : 0;
    const f = st.facing || 0;
    // smooth facing (snap when first seen / big jumps)
    const dF = angleDiff(r.facing, f);
    r.facing = r.first || Math.abs(dF) > 2.2 || dt > 0.2 ? f : r.facing + dF * damp(22, dt);
    const sp = Math.hypot(vx, vz);
    const fx_ = Math.sin(f), fz_ = -Math.cos(f), rx = Math.cos(f), rz = Math.sin(f);
    const k = r.first ? 1 : damp(16, dt);
    r.speed += (sp - r.speed) * k;
    const kd = r.first ? 1 : damp(40, dt);
    if (sp > 0.25) {
      const fc = (vx * fx_ + vz * fz_) / sp, lc = (vx * rx + vz * rz) / sp;
      r.fc += (fc - r.fc) * kd; r.lc += (lc - r.lc) * kd;
    } else { r.fc *= 1 - k; r.lc *= 1 - k; }
    r.gs = sp;       // raw ground speed drives the stride geometry (the foot must sweep back at exactly this speed)
    // gait phase advances with the ground distance actually covered (cycle length D from the gait geometry), so the planted
    // foot's world position stays put: no skating whatever the speed or direction
    let ds = r.lastX !== null ? Math.hypot(st.pos.x - r.lastX, st.pos.z - r.lastZ) : 0;
    if (ds > 0.6 || dt > 0.2) ds = 0;
    r.lastX = st.pos.x; r.lastZ = st.pos.z;
    r.phase += Math.PI * 2 * ds / gaitParams(Math.max(r.gs, 0.3), r.fc, r.lc).D;

    const P = r.P;
    // key the contact pose to the sim's (predicted / actual) contact time so the paddle meets the ball
    const pt = warpSwingTime(a.name, a.t, a.tc);
    // contact height (sim anim.cy: predicted before the hit, actual after) -> low / mid / high stroke variants. Smoothed so a
    // changing prediction never pops, snapped when a new swing starts.
    if (a.cy === undefined) r.cyS = undefined;
    else if (r.cyS === undefined || a.t < r.lastT - 1e-4 || r.first || dt > 0.2) r.cyS = a.cy;
    else r.cyS += (a.cy - r.cyS) * damp(24, dt);
    _actx.phase = r.phase; _actx.speed = Math.max(r.speed, 0.5); _actx.fc = r.fc; _actx.lc = r.lc;
    _actx.cy = r.cyS === undefined ? undefined : r.cyS * anchorH / ((r.ch.look && r.ch.look.height) || 1);
    evalAnim(P, a.name, pt, a.side, _actx);
    const weight = smoothstep(0.2, 1.5, r.speed) * (SWING_LEG_MIX[a.name] ?? 1);
    _gctx.phase = r.phase; _gctx.speed = Math.max(r.gs, 0.3); _gctx.fc = r.fc; _gctx.lc = r.lc;
    applyLegCycle(P, _gctx, weight);                   // body motion of the gait; the feet themselves are stepped by rig.plantFeet
    splitStep(r, st, a, dt, state);

    // crossfade from the previous final pose when the animation changes (or restarts)
    if (r.name !== a.name || a.t < r.lastT - 1e-4) {
      // a ready <-> run flip in the middle of a blend must not restart it (anim.t starts again at 0)
      if (!r.first && LOCO(r.name) && LOCO(a.name)) r.blendBase += r.lastT;
      else r.blendBase = 0;
      if (!r.first && !(LOCO(r.name) && LOCO(a.name))) { r.fromBuf.set(r.last); r.from = r.fromBuf; }   // ready <-> run is one continuous blend
      r.blendDur = (a.name === 'ready' || a.name === 'run' || a.name === 'idle') ? 0.2 : (a.name === 'celebrate' || a.name === 'dejected') ? 0.24 : a.name === 'serveReady' ? 0.3 : 0.1;
    }
    r.name = a.name; r.lastT = a.t;
    if (r.from) {
      const u = (r.blendBase + a.t) / r.blendDur;
      if (u >= 1) r.from = null;
      else { const w = u * u * (3 - 2 * u); for (let i = 0; i < NCH; i++) P[i] = r.from[i] + (P[i] - r.from[i]) * w; }
    }
    r.last.set(P);
    return a;
  }

  // ------------------------------------------------------------ cameras
  // Portrait / narrow screens: `pp` (0 = landscape or desktop, 1 = tall phone) pulls the cameras back and up and lets the horizontal
  // field of view shrink, so the whole court width (and the human) stays in frame without a 100-degree vertical FOV.
  function portraitAmount() {
    const a = camera.aspect, k = clamp((1.5 - a) / (1.5 - 0.5), 0, 1);
    return k * k * (3 - 2 * k);
  }
  function fovFor(base, pp = 0, hTanPortrait = 0.27) {
    const aspect = camera.aspect, ref = 1.6;
    if (aspect >= ref) return base;
    const t0 = Math.tan(THREE.MathUtils.degToRad(base) / 2);
    const hTan = lerp(t0 * ref, hTanPortrait, pp);        // horizontal half-tangent that must stay visible
    return THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(t0, hTan / aspect)));
  }
  function computeCamera(st, dt) {
    const ball = st && st.ball && st.ball.visible !== false ? st.ball.pos : null;
    let human = null;
    if (st) for (const p of st.players) if (p.controller === 'human') human = p;
    const bx = ball ? ball.x : 0, bz = ball ? ball.z : 0;
    let fov = 40;
    const pp = portraitAmount();
    if (camMode === 'play') {
      // low, close, behind the human's team (mobile-tennis style); pulls back when the human is deep and
      // moves up when they are at the kitchen so the near baseline + a serving human always stay in frame.
      const hx = human ? human.pos.x : 0, hz = human ? human.pos.z : 5;
      const cx = clamp(hx * 0.3 + bx * 0.08, -1.7, 1.7);
      const dz = clamp((hz - 5) * 0.4, -1.4, 1.3);
      wantPos.set(cx, 5.0 + clamp((hz - 5) * 0.15, -0.4, 0.4) + PORTRAIT.up * pp, 13.8 + dz + PORTRAIT.back * pp);
      wantTarget.set(cx * 0.35 + bx * 0.05, 0.2, -0.8 - dz * 0.2 + clamp(bz, -7, 7) * 0.02 + PORTRAIT.aim * pp);
      fov = fovFor(42, pp, PORTRAIT.hTan);
    } else if (camMode === 'replay') {
      const t = clockT;
      const side = replaySide;
      const bxs = clamp(bx, -4, 4), bzs = clamp(bz, -7, 7);
      wantTarget.set(bxs * 0.5, 0.9, bzs * 0.85);
      const ang = 0.18 * Math.sin(t * 0.35);
      wantPos.set(side * (7.4 + Math.cos(ang) * 0.5), 2.6 + 0.5 * Math.sin(t * 0.3), bzs * 0.55 + 4.8 * Math.sin(ang) + 1.5);
      // Portrait: do NOT pull the camera outward (it would end up behind the side stand and show nothing); raise it a little and
      // let the narrow view follow the ball instead.
      if (pp > 0) { wantPos.y += 0.9 * pp; wantTarget.y += 0.2 * pp; }
      fov = fovFor(46, pp, 0.42);
    } else { // menu
      const a = clockT * 0.11 + 0.6;
      wantPos.set(Math.sin(a) * 15.5, 9.2 + Math.sin(clockT * 0.17) * 0.8, Math.cos(a) * 15.5);
      wantTarget.set(0, 0.6, 0);
      if (pp > 0) { wantPos.multiplyScalar(1 + 0.45 * pp); }
      fov = fovFor(46, pp, 0.3);
    }
    return fov;
  }
  let curFov = 40;
  function updateCamera(st, dt) {
    if (camOverride) {
      camera.position.fromArray(camOverride.position); camera.lookAt(new THREE.Vector3().fromArray(camOverride.target));
      curFov = camOverride.fov || 35; camera.fov = curFov; camera.updateProjectionMatrix(); return;
    }
    const fov = computeCamera(st, dt);
    court.hideFenceSide(camMode === 'replay' ? replaySide : 0);
    court.hideNearFence(camMode === 'play');
    camSwitchT += dt;
    const sw = smoothstep(0, 1.4, camSwitchT);
    const rate = lerp(1.6, camMode === 'replay' ? 3.2 : 4.2, sw);
    if (!camInit || dt > 0.5) { camPos.copy(wantPos); camTarget.copy(wantTarget); camInit = true; curFov = fov; }
    else {
      const k = damp(rate, dt);
      camPos.lerp(wantPos, k); camTarget.lerp(wantTarget, camMode === 'replay' ? damp(5, dt) : k);
      curFov += (fov - curFov) * damp(4, dt);
    }
    camera.position.copy(camPos);
    if (shake > 0.001) {
      const s = shake;
      camera.position.x += Math.sin(clockT * 71) * 0.06 * s + Math.sin(clockT * 133) * 0.03 * s;
      camera.position.y += Math.sin(clockT * 63 + 1) * 0.05 * s;
      camera.position.z += Math.sin(clockT * 97 + 2) * 0.03 * s;
    }
    camera.lookAt(camTarget);
    if (Math.abs(camera.fov - curFov) > 0.01) { camera.fov = curFov; camera.updateProjectionMatrix(); }
  }

  // ------------------------------------------------------------ API
  const _pt = new THREE.Vector3(), _look = new THREE.Vector3(), _lk = new THREE.Vector3();
  const _env = {};
  const _hd = new THREE.Vector3(), _ft = new THREE.Vector3(), _sd = new THREE.Vector3(), _c0 = new THREE.Vector3(), _bp = new THREE.Vector3();
  const view = {
    renderer, scene, camera, _players: players,
    setup(cfg) {
      config = cfg;
      if (cfg && cfg.players) ensurePlayers(cfg.players.map((p) => ({ ...p })));
      fx.clear();
    },
    update(state, dt = 1 / 60, o = {}) {
      dt = clamp(dt || 0, 0, 0.5);
      clockT += dt;
      lastState = state;
      if (!state) return;
      ensurePlayers(state.players);
      const ball = state.ball;
      const ballVisible = ball && ball.visible !== false;
      if (ballVisible) _look.set(ball.pos.x, ball.pos.y, ball.pos.z);
      for (const st of state.players) {
        const r = players.get(st.id);
        if (!r) continue;
        const a = poseOne(r, st, dt, state);
        const ch = r.ch;
        ch.root.position.set(st.pos.x, 0, st.pos.z);
        ch.root.rotation.y = -r.facing;
        // ghost when this player hides the ball from the camera
        let gt = 1;
        if (ballVisible && !camOverride) {
          _pt.set(st.pos.x, 0.9, st.pos.z);
          const dP = camera.position.distanceTo(_pt), dB = camera.position.distanceTo(_look);
          if (dP < dB - 0.3) {
            const hd = _hd.set(st.pos.x, 1.85, st.pos.z).project(camera), ft = _ft.set(st.pos.x, 0, st.pos.z).project(camera);
            const sd = _sd.set(st.pos.x + 0.55, 1, st.pos.z).project(camera), c0 = _c0.set(st.pos.x, 1, st.pos.z).project(camera);
            const bp = _bp.copy(_look).project(camera);
            const hw = Math.abs(sd.x - c0.x) + 0.02;
            if (Math.abs(bp.x - c0.x) < hw && bp.y > ft.y - 0.04 && bp.y < hd.y + 0.04) gt = 0.32;
          }
        }
        r.ghostT = gt; r.ghost += (gt - r.ghost) * damp(12, dt);
        if (r.ghost > 0.995) r.ghost = 1;
        // eyes: lead the ball slightly (cancels the head's smoothing lag); right at the player's own contact keep looking at the
        // contact point for a moment instead of whipping after the ball
        let lookAt = null;
        if (ballVisible) {
          lookAt = _lk.copy(_look);
          const bv = ball.vel;
          if (bv && !(a.hit && a.t - a.tc < 0.16 && r.contactPos)) lookAt.set(_look.x + bv.x * 0.04, _look.y + bv.y * 0.04, _look.z + bv.z * 0.04);
          else if (r.contactPos && a.hit && a.t - a.tc < 0.16) lookAt.copy(r.contactPos);
        }
        const env = _env;
        env.lookAt = lookAt; env.time = state.time || 0; env.dt = dt; env.emotion = st.emotion; env.animName = a.name; env.animT = a.t; env.ghost = r.ghost;
        applyPose(ch, r.P, env);
        // contact reach: the sim lets the ball be struck anywhere inside the player's reach, the keyed poses only know one paddle
        // position -> turn / lunge the body, keep the feet planted, then solve the paddle arm onto the ball (rig.js)
        if (reachBody(r, st, a, ball, state, dt, anchor)) { env.dt = 0; applyPose(ch, r.P, env); }
        plantFeet(r, dt);
        reachArm(r, a, dt);
        if (ch.ring) {
          // timing cue: 0 idle (yellow) · 1 ball approaching (amber, wider) · 2 swing NOW (green, pulsing) · 3 swing would be a fault (red)
          let p = 1 + 0.06 * Math.sin(clockT * 5), col = 0xffe14a, op = 0.9, fop = 0.16;
          if (cue === 1) { p = 1.2 + 0.05 * Math.sin(clockT * 8); col = 0xffb020; fop = 0.22; }
          else if (cue === 2) { p = 1.45 + 0.12 * Math.sin(clockT * 20); col = 0x45ff7a; op = 1; fop = 0.5; }
          else if (cue === 3) { p = 1.3; col = 0xff4d4d; fop = 0.35; }
          else if (cue === 4) { p = 1.7 + 0.15 * Math.sin(clockT * 26); col = 0xc8ff3a; op = 1; fop = 0.65; }
          ch.ring.material.color.setHex(col); ch.ring.material.opacity = op; ch.ring.scale.setScalar(p);
          const f = ch.ring.userData.fill; f.material.color.setHex(col); f.material.opacity = fop; f.scale.setScalar(p);
        }
        ch.blob.visible = r.ghost > 0.5;
        r.first = false;
      }
      fx.setBall(ball, dt, camera);
      if (ballVisible) lastBallPos.copy(_look);
      court.fitShadow(state.players);
      court.update(dt, clockT);
      fx.update(dt, camera);
      shake *= Math.exp(-7 * dt);
      if (o.replay) replaySide = replaySide || 1;
      updateCamera(state, dt);
    },
    onEvents(events) {
      if (!events) return;
      for (const e of events) {
        switch (e.type) {
          case 'hit': {
            const p = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
            const pr = players.get(e.playerId);
            if (pr) { pr.contactPos = p.clone(); pr.contactTick = e.tick; }
            const smash = e.shot === 'smash';
            fx.spark(p, e.power || 0.5, smash || (e.power || 0) > 0.8);
            if (smash) { fx.text('SMASH!', p.clone().add(new THREE.Vector3(0, 0.8, 0)), '#ff9a2e', 1.15); shake = Math.max(shake, 1.0); court.cheer(0.15); }
            else if ((e.speed || 0) > 16) shake = Math.max(shake, 0.18);
            if (e.atp) fx.text('ATP!', p.clone().add(new THREE.Vector3(0, 0.9, 0)), '#5ee7ff', 1.15);
            break;
          }
          case 'bounce':
            fx.dust(e.pos.x, e.pos.z, e.speed || 5);
            break;
          case 'netTouch':
            court.netWobble = 1;
            if (e.pos) fx.spark(new THREE.Vector3(e.pos.x, e.pos.y ?? 0.9, e.pos.z ?? 0), 0.2, false);
            break;
          case 'fault': {
            const pr = e.playerId != null ? players.get(e.playerId) : null;
            const at = pr ? pr.ch.root.position.clone().add(new THREE.Vector3(0, 2.1, 0)) : lastBallPos.clone().add(new THREE.Vector3(0, 0.6, 0));
            fx.text(FAULT_TEXT[e.reason] || 'FAULT!', at, '#ff5a5a', 1.0);
            break;
          }
          case 'rallyEnd':
            court.cheer(e.highlight ? 1.4 : 0.55);
            if (e.highlight) fx.confetti(lastBallPos.clone().setY(2.5), 46);
            break;
          case 'gameOver':
            court.cheer(1.5); fx.confetti(new THREE.Vector3(0, 3, 2), 90);
            break;
          default: break;
        }
      }
    },
    /** swing-timing cue for the human's ground ring: 0 none, 1 approaching, 2 swing now, 3 would be a fault, 4 swing NOW at the sweet spot */
    setCue(c) { cue = c | 0; },
    /** the GPU-only environment map does not survive a WebGL context loss: rebuild it */
    onContextRestored() { if (envRT) { envRT.dispose(); envRT = null; } applyEnvironment(); },
    setCamera(mode) {
      if (mode !== 'play' && mode !== 'replay' && mode !== 'menu') return;
      // a replay starts in the past: contact points remembered from live play would aim the arm / eyes at the wrong shot
      if (mode === 'replay' && camMode !== 'replay') for (const r of players.values()) { r.contactPos = null; r.contactTick = -1e9; }
      if (mode !== camMode) { camMode = mode; camSwitchT = 0; }
      if (mode === 'replay' && lastState) {
        // pick the side that is not blocked: the side the human's team is nearer to
        replaySide = (lastState.ball && lastState.ball.pos.x > 0) ? -1 : 1;
      }
    },
    /** debug / demo extension: {position:[x,y,z], target:[x,y,z], fov} or null */
    setCameraOverride(o) { camOverride = o; if (!o) camInit = false; },
    setQuality(q) {
      if (!QUALITY[q]) return;
      quality = q; setCharacterQuality(q); if (lastState && lastState.players) ensurePlayers(lastState.players); court.setShadowSize(QUALITY[q].shadow); court.rebuildCrowd(QUALITY[q].crowd); court.setLowPower(q === 'low'); fx.setQuality(q); applyEnvironment();
      if (renderer.shadowMap.type !== QUALITY[q].shadowType) {
        renderer.shadowMap.type = QUALITY[q].shadowType;
        scene.traverse((o) => { const m = o.material; if (m) for (const x of [].concat(m)) x.needsUpdate = true; });   // shadow shaders differ per filter
      }
      view.resize();
    },
    resize() {
      const w = Math.max(2, canvas.clientWidth || canvas.width), h = Math.max(2, canvas.clientHeight || canvas.height);
      renderer.setPixelRatio(Math.max(PR_FLOOR, Math.min(window.devicePixelRatio || 1, QUALITY[quality].pr) * adapt.pr));
      renderer.setSize(w, h, false); fx.viewH = h;
      camera.aspect = w / h; camera.updateProjectionMatrix();
    },
    render() {
      // shadow map: redrawn every Nth frame (or never when the governor switched shadows off: intensity 0 keeps the shader, so no recompile)
      const e = shadowEvery(), sh = renderer.shadowMap, sun = court.sun;
      if (e === 0) { if (shadowOn) { shadowOn = false; sun.shadow.intensity = 0; sh.autoUpdate = false; } }
      else {
        if (!shadowOn) { shadowOn = true; sun.shadow.intensity = SHADOW_INTENSITY; shadowFrame = 0; }
        if (e === 1) sh.autoUpdate = true;
        else { sh.autoUpdate = false; if (shadowFrame++ % e === 0 || !sun.shadow.map) sh.needsUpdate = true; }
      }
      renderer.render(scene, camera);
    },
    /** frame-time governor hook: pr = pixel-ratio multiplier (<= 1), shadow = 'full' | 'half' | 'off'. Only resizes when pr actually changes. */
    setAdapt(a = {}) {
      const pr = a.pr === undefined ? adapt.pr : clamp(a.pr, 0.3, 1), sh = a.shadow || adapt.shadow;
      const resize = Math.abs(pr - adapt.pr) > 1e-3;
      adapt.pr = pr; adapt.shadow = sh;
      if (resize) view.resize();
    },
    adaptState() { return { pr: adapt.pr, shadow: adapt.shadow, quality, pixelRatio: renderer.getPixelRatio(), canvas: [renderer.domElement.width, renderer.domElement.height], shadowEvery: shadowEvery(), shadowBox: court.shadowBox, info: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs ? renderer.info.programs.length : 0 } }; },
    dispose() {
      for (const r of players.values()) r.ch.dispose();
      players.clear(); if (envRT) envRT.dispose(); renderer.dispose();
    },
  };
  view.resize();
  return view;
}
