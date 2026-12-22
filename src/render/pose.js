// Pose channels + keyframed animation tables. Everything is written for a RIGHT-handed player;
// left-handers are rendered by mirroring the whole model (scale.x = -1), so the same poses apply.
//
// Conventions (character faces -z, its right hand is +x):
//   spPitch/hipsPitch/hdPitch : + = lean back / look up,  - = lean forward / look down
//   *ShYaw   : rotation about vertical (R arm: - = toward the right/out, + = across the body)
//   *ShPitch : 0 = arm hanging, ~1.57 = horizontal forward, ~3.1 = straight up
//   *ShAbd   : sideways abduction (+ = outward), applied before pitch
//   *ElFlex  : elbow bend (forearm swings forward/up),  *ElTwist: forearm roll
//   *WrX     : wrist flex in the swing plane (adds to arm pitch for the paddle axis)
//   *FootF/L/Out : foot target offsets (m): forward, lift, extra lateral spread — solved by leg IK
import { clamp, lerp, smoothstep } from './util.js';

export const CHANNELS = [
  'hipsDY', 'hipsPitch', 'hipsYaw', 'hipsRoll',
  'spPitch', 'spYaw', 'spRoll',
  'hdPitch', 'hdYaw', 'hdRoll',
  'rShYaw', 'rShPitch', 'rShAbd', 'rElFlex', 'rElTwist', 'rWrX', 'rWrZ',
  'lShYaw', 'lShPitch', 'lShAbd', 'lElFlex', 'lElTwist', 'lWrX', 'lWrZ',
  'rFootF', 'lFootF', 'rFootL', 'lFootL', 'rFootOut', 'lFootOut',
  'rootY', 'rootF', 'rootX', 'padOpen', 'padAim',
];
export const C = {};
CHANNELS.forEach((n, i) => { C[n] = i; });
export const NCH = CHANNELS.length;

const mk = (o, base) => { const a = new Float32Array(NCH); if (base) a.set(base); for (const k in o) { if (!(k in C)) throw new Error('bad channel ' + k); a[C[k]] = o[k]; } return a; };

export const READY = mk({
  hipsDY: 0.075, hipsPitch: -0.04, spPitch: -0.18, hdPitch: 0.2,
  rShYaw: -0.15, rShPitch: 0.7, rShAbd: 0.22, rElFlex: 1.3, rWrX: 1.0,
  lShYaw: -0.1, lShPitch: 0.7, lShAbd: 0.3, lElFlex: 1.25, lWrX: 0,
  rFootF: -0.06, lFootF: 0.1, rFootOut: 0.12, lFootOut: 0.12,
});
const IDLE = mk({
  hipsDY: 0.03, hipsPitch: -0.02, spPitch: -0.03, hdPitch: 0.04,
  rShYaw: 0, rShPitch: 0.22, rShAbd: 0.18, rElFlex: 0.5, rWrX: 0.25,
  lShYaw: 0, lShPitch: 0.05, lShAbd: 0.16, lElFlex: 0.25,
  rFootF: 0, lFootF: 0, rFootOut: 0.06, lFootOut: 0.06,
});

const EASE = {
  smooth: (u) => u * u * (3 - 2 * u),
  in: (u) => u * u * (1.6 - 0.6 * u),
  out: (u) => 1 - (1 - u) * (1 - u),
  lin: (u) => u,
};
/** keys: [[time, overrides, ease?], ...] each key = base + overrides */
function keys(base, list) {
  return list.map(([t, o, e]) => ({ t, p: mk(o, base), ease: EASE[e || 'smooth'] }));
}
function evalKeys(out, ks, t) {
  if (t <= ks[0].t) { out.set(ks[0].p); return; }
  const last = ks[ks.length - 1];
  if (t >= last.t) { out.set(last.p); return; }
  let i = 0;
  while (t > ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  const u = b.ease((t - a.t) / (b.t - a.t));
  for (let j = 0; j < NCH; j++) out[j] = a.p[j] + (b.p[j] - a.p[j]) * u;
}

// ---------------------------------------------------------------- ground strokes
const PRESET = {
  drive:  { tot0: 2.6, tot: 2.85, totF: 2.9, tw: 0.11, tc: 0.18, tf: 0.30, te: 0.52, wind: 1.0, fol: 1.0, dy: 0.16, ep0: 1.35, el0: 1.1, wr0: 0.7, ep: 1.45, el: 0.35, wr: 0.35, epF: 1.7, elF: 1.2, wrF: 0.2, dyF: 0.09, step: 1, open: -0.05 },
  drop:   { tot0: 2.5, tot: 2.9, totF: 3.1, tw: 0.12, tc: 0.19, tf: 0.34, te: 0.55, wind: 0.5, fol: 0.5, dy: 0.22, ep0: 1.0, el0: 1.25, wr0: 0.9, ep: 1.15, el: 0.8, wr: 0.7, epF: 1.65, elF: 1.0, wrF: 0.8, dyF: 0.14, step: 0.8, open: 0.35 },
  dink:   { tot0: 2.5, tot: 2.9, totF: 3.2, tw: 0.11, tc: 0.18, tf: 0.32, te: 0.52, wind: 0.2, fol: 0.22, dy: 0.30, ep0: 0.95, el0: 1.3, wr0: 0.9, ep: 1.0, el: 0.95, wr: 0.8, epF: 1.3, elF: 0.9, wrF: 1.1, dyF: 0.24, step: 0.6, open: 0.4 },
  lob:    { tot0: 1.5, tot: 2.3, totF: 3.1, tw: 0.12, tc: 0.18, tf: 0.34, te: 0.56, wind: 0.5, fol: 0.5, dy: 0.26, ep0: -0.25, el0: 0.5, wr0: 0.5, ep: 0.9, el: 0.45, wr: 0.7, epF: 2.75, elF: 0.4, wrF: 0.3, dyF: -0.02, step: 0.9, open: 0.95 },
  volley: { tot0: 2.6, tot: 2.9, totF: 2.9, tw: 0.07, tc: 0.13, tf: 0.22, te: 0.38, wind: 0.18, fol: 0.3, dy: 0.10, ep0: 1.1, el0: 1.5, wr0: 0.8, ep: 1.12, el: 0.9, wr: 0.6, epF: 1.45, elF: 0.6, wrF: 0.5, dyF: 0.10, step: 0.5, open: 0.1 },
};
function stroke(side, o0, d) {
  const o = d && d.o ? { ...o0, ...d.o } : o0;
  const w = o.wind, f = o.fol, st = o.step;
  const ks = stroke0(side, o, w, f, st);
  if (d) for (const [i, name] of [[1, 'tw'], [2, 'tc'], [3, 'tf']]) { const dd = d[name]; if (dd) for (const k in dd) ks[i].p[C[k]] += dd[k]; }
  return ks;
}
function stroke0(side, o, w, f, st) {
  if (side !== 'backhand') {
    return keys(READY, [
      [0, {}],
      [o.tw, {
        spYaw: -0.8 * w, hipsYaw: -0.35 * w, hipsDY: o.dy - 0.02, spPitch: -0.18, hdPitch: 0.25,
        rShYaw: -0.95 * w - 0.1, rShPitch: o.ep0, rShAbd: 0, rElFlex: o.el0, rWrX: o.tot0 - o.ep0 - o.el0,
        lShYaw: -0.5, lShPitch: 0.9, lShAbd: 0.3, lElFlex: 0.9, lWrX: 0,
        rFootF: -0.14 * st, lFootF: 0.14 * st, rootF: -0.03 * st,
      }],
      [o.tc, {
        spYaw: 0.15 * w, hipsYaw: 0.3 * w, hipsDY: o.dy, spPitch: -0.2, hdPitch: 0.25,
        rShYaw: -0.4 * w - 0.05, rShPitch: o.ep, rShAbd: 0, rElFlex: o.el, rWrX: o.tot - o.ep - o.el,
        lShYaw: -0.7, lShPitch: 1.0, lShAbd: 0.3, lElFlex: 0.9,
        rFootF: -0.2 * st, lFootF: 0.28 * st, rootF: 0.1 * st, padOpen: o.open,
      }, 'in'],
      [o.tf, {
        spYaw: 1.0 * f, hipsYaw: 0.55 * f, hipsDY: o.dyF, spPitch: -0.12, hdPitch: 0.2,
        rShYaw: 0.55 * f - 0.15, rShPitch: o.epF, rShAbd: 0, rElFlex: o.elF, rWrX: o.totF - o.epF - o.elF,
        lShYaw: -0.9, lShPitch: 1.0, lShAbd: 0.35, lElFlex: 0.7,
        rFootF: -0.1 * st, lFootF: 0.25 * st, rootF: 0.12 * st, padOpen: o.open * 0.6,
      }, 'out'],
      [o.te, {}],
    ]);
  }
  return keys(READY, [
    [0, {}],
    [o.tw, {
      spYaw: 0.75 * w, hipsYaw: 0.3 * w, hipsDY: o.dy - 0.02, spPitch: -0.2, hdPitch: 0.25,
      rShYaw: 0.6 * w + 0.15, rShPitch: o.ep0 - 0.1, rShAbd: 0, rElFlex: o.el0 + 0.7, rWrX: o.tot0 - (o.ep0 - 0.1) - (o.el0 + 0.7),
      lShYaw: -0.8, lShPitch: 1.0, lShAbd: 0.3, lElFlex: 0.8,
      rFootF: 0.12 * st, lFootF: -0.1 * st, rootF: -0.03 * st,
    }],
    [o.tc, {
      spYaw: -0.12 * w, hipsYaw: -0.25 * w, hipsDY: o.dy, spPitch: -0.22, hdPitch: 0.25,
      rShYaw: 0.4 * w + 0.05, rShPitch: o.ep, rShAbd: 0, rElFlex: o.el * 0.7, rWrX: o.tot - o.ep - o.el * 0.7,
      lShYaw: -0.9, lShPitch: 1.2, lShAbd: 0.3, lElFlex: 0.8,
      rFootF: 0.28 * st, lFootF: -0.16 * st, rootF: 0.1 * st, padOpen: o.open,
    }, 'in'],
    [o.tf, {
      spYaw: -0.8 * f, hipsYaw: -0.45 * f, hipsDY: o.dyF, spPitch: -0.12, hdPitch: 0.2,
      rShYaw: 0.1 * f - 0.15, rShPitch: o.epF + 0.1, rShAbd: 0, rElFlex: o.elF * 0.35, rWrX: o.totF - (o.epF + 0.1) - o.elF * 0.35,
      lShYaw: -0.9, lShPitch: 1.3, lShAbd: 0.35, lElFlex: 0.7,
      rFootF: 0.25 * st, lFootF: -0.2 * st, rootF: 0.12 * st, padOpen: o.open * 0.6,
    }, 'out'],
    [o.te, {}],
  ]);
}

// ---------------------------------------------------------------- contact-height variants
// Heights mirror src/sim/constants.js (LOW_Y 0.75, HIGH_Y 1.35); the view does not import the sim.
// ANCH[name][side] = { low, mid, high }: world height (m) of the paddle face at the contact key of each pure variant. The view
// measures them on the real character at start-up (setStrokeAnchors), so the blend tracks the ball height whatever the body
// proportions are; these defaults are only used before that.
const ANCH = {};
const DEF_ANCH = { low: 0.3, mid: 1.1, high: 1.6 };
export function setStrokeAnchors(a) { for (const k in a) ANCH[k] = a[k]; }
export const getStrokeAnchors = () => ANCH;
/** Blend weights {low, mid, high} for contact height cy: piecewise linear between the variants' paddle heights, so the paddle
 *  follows the ball. */
export function heightWeights(cy, anch) {
  if (cy === undefined || cy === null || !(cy === cy)) return { low: 0, mid: 1, high: 0 };
  const a = anch || DEF_ANCH;
  const yl = a.low, ym = Math.min(1.3, Math.max(a.mid, yl + 0.2)), yh = Math.max(a.high, ym + 0.2);
  if (cy <= yl) return { low: 1, mid: 0, high: 0 };
  if (cy < ym) { const u = (cy - yl) / (ym - yl); return { low: 1 - u, mid: u, high: 0 }; }
  if (cy < yh) { const u = (cy - ym) / (yh - ym); return { low: 0, mid: 1 - u, high: u }; }
  return { low: 0, mid: 0, high: 1 };
}
export const STROKE_NAMES = ['drive', 'drop', 'dink', 'lob', 'volley'];
/** Evaluate one pure variant ('low' | 'mid' | 'high') of a stroke at pose time t (for calibration). */
export function evalVariant(out, name, side, variant, t) {
  const sd = side === 'backhand' ? 'backhand' : 'forehand';
  if (name === 'smash') { evalKeys(out, (variant === 'low' ? TSL : T)[name][sd], t); return; }
  const tab = variant === 'low' ? TL : variant === 'high' ? TH : T;
  evalKeys(out, tab[name][sd], t);
}
function lowVariant(o, side) { return LOW_D(o, side); }
function highVariant(o, side) { return HIGH_D(o, side); }
// Additive, relative channel changes on the stroke's tw (back-swing) / tc (contact) / tf (follow-through) keys, so they keep
// working when the body proportions change (snapPaddle trims the last few centimetres).
const armD = (dEp, dEl, dTot) => ({ rShPitch: dEp, rElFlex: dEl, rWrX: dTot - dEp - dEl });
const add = (...os) => { const r = {}; for (const o of os) for (const k in o) r[k] = (r[k] || 0) + o[k]; return r; };
// LOW: deep knee bend + wide base, flat (not hunched) back, short back-swing, open face, paddle head BELOW the wrist,
// follow-through scoops / brushes up.
const LOW_D = (o, side) => {
  // A lunge, not a squat: hip depth is capped (hipsDY <= ~0.34 at contact), the work is done by a long, wide stance and a hip hinge
  // with the chest kept up, so the rear knee stays well off the ground.
  const rear = side === 'backhand' ? 'lFootF' : 'rFootF';
  const deep = Math.max(0, 0.27 - o.dy);
  const deepF = Math.max(0, 0.22 - o.dyF);
  return {
    o: { wind: o.wind * 0.55, fol: o.fol * 0.8, step: Math.max(o.step, 0.9) * 1.25 },
    tw: add({ hipsDY: deep * 0.8, hipsPitch: -0.12, spPitch: -0.12, lFootOut: 0.1, rFootOut: 0.1, [rear]: -0.04 }, armD(-0.3, 0.0, -0.4)),
    tc: add({ hipsDY: deep, hipsPitch: -0.15, spPitch: -0.25, hdPitch: 0.3, padOpen: 0.35, lFootOut: 0.16, rFootOut: 0.16, lShAbd: 0.2, [rear]: -0.1 },
      armD(-0.35, -0.1, 1.3 - o.tot)),
    tf: add({ hipsDY: deepF, hipsPitch: -0.12, spPitch: -0.2, padOpen: 0.25, lFootOut: 0.1, rFootOut: 0.1, lShAbd: 0.2, [rear]: -0.06 },
      armD(0.55, 0, 2.4 - o.totF)),
  };
};
// HIGH: stand tall, elbow raised, paddle head up above the wrist, the swing travels down and forward through the ball.
const HIGH_D = (o, side) => ({
  o: { wind: o.wind * 0.8, step: o.step * 0.35 },
  tw: add({ hipsDY: -Math.max(0, o.dy - 0.06) * 0.8, spPitch: 0.1, hdPitch: 0.1, rShAbd: 0.45 }, armD(0.7, 0.5, 0)),
  tc: add({ hipsDY: -Math.max(0, o.dy - 0.05), spPitch: 0.14, hdPitch: 0.25, rShAbd: 0.3, lShPitch: 0.5, lShAbd: 0.2 },
    armD(0.45, -0.2, Math.max(0, 3.0 - o.tot))),
  tf: add({ hipsDY: -Math.max(0, o.dyF - 0.1) * 0.6, spPitch: -0.1, rShAbd: 0.1 }, armD(-0.55, 0.3, 1.9 - o.totF)),
});

const T = {};
const STROKES = ['drive', 'drop', 'dink', 'lob', 'volley'];
// Contact-height variants of every stroke: T[name][side] = mid keys, TL / TH = low / high variants (same key times, so
// POSE_CONTACT / warpSwingTime are unchanged). evalAnim blends them by the contact height `cy` (sim: anim.cy).
const TL = {}, TH = {};
for (const n of STROKES) {
  T[n] = { forehand: stroke('forehand', PRESET[n]), backhand: stroke('backhand', PRESET[n]) };
  TL[n] = { forehand: stroke('forehand', PRESET[n], lowVariant(PRESET[n], 'forehand')), backhand: stroke('backhand', PRESET[n], lowVariant(PRESET[n], 'backhand')) };
  TH[n] = { forehand: stroke('forehand', PRESET[n], highVariant(PRESET[n], 'forehand')), backhand: stroke('backhand', PRESET[n], highVariant(PRESET[n], 'backhand')) };
}
// volley is held up in front, so its base pose is a punch-ready position
// ---------------------------------------------------------------- smash (overhead + jump)
const smashKeys = keys(READY, [
  [0, {}],
  [0.07, { // load: left arm points at ball, racket cocked behind head, deep knee bend
    hipsDY: 0.30, spPitch: 0.1, hipsPitch: -0.05, hdPitch: 0.7, spYaw: -0.3, hipsYaw: -0.15,
    rShYaw: -0.15, rShPitch: 2.15, rShAbd: 0.25, rElFlex: 2.4, rWrX: 0.3,
    lShYaw: 0.1, lShPitch: 2.7, lShAbd: 0.2, lElFlex: 0.2, rFootF: -0.12, lFootF: 0.12,
  }],
  [0.13, { // launch
    hipsDY: 0.0, rootY: 0.2, spPitch: 0.22, hipsPitch: 0.04, hdPitch: 0.8, spYaw: -0.45, hipsYaw: -0.25,
    rShYaw: -0.1, rShPitch: 2.45, rShAbd: 0.3, rElFlex: 2.3, rWrX: 0.2,
    lShYaw: 0.1, lShPitch: 2.9, lShAbd: 0.2, lElFlex: 0.1, rFootF: -0.18, lFootF: 0.18, rFootL: 0.05, lFootL: 0.08,
  }, 'out'],
  [0.20, { // contact: full extension overhead, peak of jump
    hipsDY: -0.01, rootY: 0.34, padOpen: -0.9, spPitch: -0.02, hipsPitch: -0.05, hdPitch: 0.6, spYaw: 0.1, hipsYaw: 0.1,
    rShYaw: -0.05, rShPitch: 3.0, rShAbd: 0.12, rElFlex: 0.15, rWrX: 0.3,
    lShYaw: -0.4, lShPitch: 1.2, lShAbd: 0.5, lElFlex: 1.2, rFootF: -0.12, lFootF: 0.12, rFootL: 0.12, lFootL: 0.1,
  }, 'in'],
  [0.32, { // whip down across the body
    hipsDY: 0.12, rootY: 0.2, spPitch: -0.5, hipsPitch: -0.2, hdPitch: 0.1, spYaw: 0.75, hipsYaw: 0.4,
    rShYaw: 0.55, rShPitch: 1.1, rShAbd: 0, rElFlex: 0.9, rWrX: 0.3,
    lShYaw: -0.8, lShPitch: 0.9, lShAbd: 0.4, lElFlex: 0.8, rFootF: 0.05, lFootF: 0.12, rFootL: 0.08, lFootL: 0.06,
  }, 'out'],
  [0.46, { // landing absorb
    hipsDY: 0.3, rootY: 0, spPitch: -0.3, spYaw: 0.3, hipsYaw: 0.15, rShYaw: 0.2, rShPitch: 0.9, rElFlex: 1.0, rWrX: 0.6,
  }],
  [0.68, {}],
]);
T.smash = { forehand: smashKeys, backhand: smashKeys };
// Smash height variant for a lower overhead ball (~1.6-1.9 m): hardly any jump, arm less extended. The pose above is for a ball
// ~2.4 m up; evalAnim blends the two by anim.cy (weights from the measured paddle heights, see ANCH.smash).
const smashLowKeys = smashKeys.map((k, i) => {
  const p = k.p.slice();
  const add = (o) => { for (const c in o) p[C[c]] += o[c]; };
  if (i === 2) add({ rootY: -0.14, rShPitch: -0.35 });
  else if (i === 3) add({ rootY: -0.3, hipsDY: 0.12, rShPitch: -1.0, rElFlex: 0.5, rWrX: -0.2, spPitch: -0.05 });
  else if (i === 4) add({ rootY: -0.12 });
  return { t: k.t, p, ease: k.ease };
});
const TSL = { smash: { forehand: smashLowKeys, backhand: smashLowKeys } };

// ---------------------------------------------------------------- serve (underhand)
const SERVE_READY = {
  hipsDY: 0.1, hipsPitch: -0.06, spPitch: -0.08, hdPitch: 0.12, spYaw: -0.12,
  rShYaw: -0.1, rShPitch: 0.5, rShAbd: 0.14, rElFlex: 0.55, rWrX: 1.5,
  lShYaw: -0.05, lShPitch: 1.3, lShAbd: 0.15, lElFlex: 0.35, lWrX: 0.2,
  rFootF: -0.1, lFootF: 0.14, rFootOut: 0.1, lFootOut: 0.1,
};
const serveReadyBase = mk(SERVE_READY);
const serveKeys = keys(serveReadyBase, [
  [0, {}],
  [0.1, { hipsDY: 0.18, spYaw: -0.3, spPitch: -0.1, rShYaw: 0, rShPitch: -0.75, rShAbd: 0.1, rElFlex: 0.15, rWrX: 1.4, lShPitch: 1.1, lShAbd: 0.3, rootF: -0.04 }],
  [0.2, { hipsDY: 0.2, spYaw: 0.18, spPitch: -0.18, hipsYaw: 0.15, rShYaw: -0.05, rShPitch: 0.8, rShAbd: 0.1, rElFlex: 0.2, rWrX: 1.5, padOpen: 0.3, lShPitch: 0.8, lShAbd: 0.4, lElFlex: 0.5, lFootF: 0.24, rFootF: -0.14, rootF: 0.08 }, 'in'],
  [0.36, { hipsDY: 0.1, spYaw: 0.2, spPitch: -0.1, rShYaw: 0.2, rShPitch: 1.75, rShAbd: 0.1, rElFlex: 0.45, rWrX: 0.8, lShPitch: 0.6, lShAbd: 0.4, lElFlex: 0.6, lFootF: 0.22, rootF: 0.1 }, 'out'],
  [0.62, SERVE_READY],
]);
T.serve = { forehand: serveKeys, backhand: serveKeys };
T.serveReady = { forehand: keys(serveReadyBase, [[0, {}]]), backhand: keys(serveReadyBase, [[0, {}]]) };

const mkAnim = (base) => ({ forehand: keys(base, [[0, {}]]), backhand: keys(base, [[0, {}]]) });
T.ready = mkAnim(READY);
T.idle = mkAnim(IDLE);
T.run = mkAnim(mk({ hipsDY: 0.06, hipsPitch: -0.08, spPitch: -0.1, hdPitch: 0.15, rShPitch: 0.95, rShAbd: 0.25, rElFlex: 1.5, rWrX: 0.8, lShPitch: 0.75, lShAbd: 0.2, lElFlex: 1.3 }, READY));
T.celebrate = mkAnim(mk({ hipsDY: 0.08, hipsPitch: 0.02, spPitch: 0.08, hdPitch: 0.35, rShYaw: -0.1, rShPitch: 2.9, rShAbd: 0.3, rElFlex: 0.4, rWrX: 0.2, lShYaw: 0, lShPitch: 1.9, lShAbd: 0.35, lElFlex: 1.9, lWrX: 0, rFootOut: 0.12, lFootOut: 0.12, rFootF: 0, lFootF: 0 }, READY));
T.dejected = mkAnim(mk({
  hipsDY: 0.05, hipsPitch: -0.14, spPitch: -0.4, hdPitch: -0.45,
  rShYaw: 0.05, rShPitch: 0.18, rShAbd: 0.12, rElFlex: 0.35, rWrX: 0.1,
  lShYaw: 0, lShPitch: 0.12, lShAbd: 0.14, lElFlex: 0.3, rFootF: 0, lFootF: 0.02, rFootOut: 0.05, lFootOut: 0.05,
}, READY));

/** time in each keyframed swing at which the paddle meets the ball */
export const POSE_CONTACT = { drive: 0.18, drop: 0.19, dink: 0.18, lob: 0.18, volley: 0.13, smash: 0.20, serve: 0.20 };

/** Map sim swing time `t` to pose time so that the pose's contact key lands on the sim's contact time `tc`
 *  (predicted before the hit, actual afterwards). Wind-up is stretched/compressed, follow-through is untouched. */
export function warpSwingTime(name, t, tc) {
  const pc = POSE_CONTACT[name];
  if (pc === undefined || tc === undefined || tc === null || tc < 0.04) return t;
  return t < tc ? t * (pc / tc) : pc + (t - tc);
}

export const ANIM_DURATION = { drive: 0.52, drop: 0.55, dink: 0.52, lob: 0.56, volley: 0.38, smash: 0.68, serve: 0.62 };


// ---------------------------------------------------------------- stroke footwork / weight transfer (added on top of the keys)
// rear = the foot behind at contact (right foot for a forehand, left for a backhand), front = the stepping foot.
const HEEL = { drive: 0.05, drop: 0.03, dink: 0.015, lob: 0.05, volley: 0.025 };
const STROKE_X = {};
for (const n of STROKES) STROKE_X[n] = true;
const lerpKeys = (ks, t) => {
  if (t <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) if (t < ks[i][0]) { const [t0, a] = ks[i - 1], [t1, b] = ks[i]; const u = (t - t0) / (t1 - t0); return a + (b - a) * u * u * (3 - 2 * u); }
  return ks[ks.length - 1][1];
};
function strokeExtras(out, name, sd, t, lowW) {
  const P = PRESET[name], sg = sd === 'backhand' ? -1 : 1;
  const rear = sd === 'backhand' ? 'lFootL' : 'rFootL', front = sd === 'backhand' ? 'rFootL' : 'lFootL';
  // the front foot steps (lifts and lands at contact) instead of sliding forward over the court
  if (t < P.tc) out[C[front]] += 0.05 * P.step * (1 + lowW * 0.6) * Math.sin(Math.PI * t / P.tc);
  // rear heel comes up through contact and the follow-through (the toe stays down)
  const ramp = smoothstep(P.tw, P.tc + 0.02, t) * (1 - smoothstep(P.tf, P.te, t));
  out[C[rear]] += HEEL[name] * ramp * (1 - 0.5 * lowW);
  // weight transfer: hips load over the rear foot in the back-swing, then drive over the front foot (feet stay planted:
  // the whole-body offset is cancelled in the foot targets)
  const a = 0.045 * Math.min(1.2, 0.5 + P.step * 0.5);
  const dx = sg * lerpKeys([[0, 0], [P.tw, 0.6 * a], [P.tc, -a], [P.tf, -0.9 * a], [P.te, 0]], t);
  out[C.rootX] += dx; out[C.rFootOut] -= dx; out[C.lFootOut] += dx;
  // non-paddle arm balances: it reaches out at the back-swing and folds in towards the ribs through the follow-through
  const fold = smoothstep(P.tc, P.tf, t) * (1 - smoothstep(P.tf, P.te, t));
  out[C.lElFlex] += 0.5 * fold; out[C.lShAbd] += 0.1 * fold;
  // hips tilt a little toward the front foot at contact
  out[C.hipsRoll] += -sg * 0.04 * lerpKeys([[0, 0], [P.tw, -0.5], [P.tc, 1], [P.tf, 0.8], [P.te, 0]], t);
}

// ---------------------------------------------------------------- split-step (hop as the opponent hits)
/** Pose offsets for a split-step: tau = seconds since it was triggered, land = time of touch-down (the opponent's contact). */
export function splitStepPose(out, tau, land) {
  const air = Math.min(0.17, Math.max(0.09, land - 0.04)), lift = Math.max(0.02, land - air);
  if (tau < 0 || tau > land + 0.3) return false;
  const load = smoothstep(Math.max(0, lift - 0.07), lift, tau);                 // small dip before take-off
  let dip = 0.045 * load;
  let y = 0;
  if (tau >= lift && tau < land) { const u = (tau - lift) / air; y = 0.09 * Math.sin(Math.PI * u); dip = 0.045 * (1 - smoothstep(0, 0.25, u)); }
  else if (tau >= land) { const u = (tau - land) / 0.3; dip = 0.06 * Math.sin(Math.PI * Math.min(1, u) * 0.9) * (1 - u * 0.4); }
  out[C.rootY] += y;
  out[C.hipsDY] += dip;
  out[C.hipsPitch] -= 0.05 * (dip / 0.06);
  // legs open a touch on landing: wide, balanced base
  const wide = tau >= land - 0.03 ? 0.05 * (1 - smoothstep(0, 0.3, tau - land)) : 0;
  out[C.rFootOut] += wide; out[C.lFootOut] += wide;
  out[C.rShPitch] += 0.08 * (y / 0.09); out[C.lShPitch] += 0.08 * (y / 0.09);
  return true;
}

// ---------------------------------------------------------------- gait
/** Stride geometry for a ground speed `sp` (m/s) travelling in the body direction (fc forward, lc to the right).
 *  A = half stride (m) the planted foot sweeps relative to the body, sigma = fraction of the cycle a foot is on the ground,
 *  D = ground distance covered by one full cycle (2 steps) = 2A/sigma, so that the stance foot's body-relative speed equals the ground speed. */
export function gaitParams(sp, fc, lc) {
  const s = Math.min(sp, 6);
  const sigma = lerp(0.64, 0.42, smoothstep(1.2, 5, s));
  const af = Math.abs(fc), al = Math.abs(lc);
  const Af = fc < 0 ? 0.28 : 0.40, Al = 0.2;                      // reach limits: backpedal steps are shorter, a shuffle stays inside shoulder-ish width
  let A = sigma * (0.4 + 0.3 * s) / 2;
  A = Math.min(A, af > 1e-3 ? Af / af : 9, al > 1e-3 ? Al / al : 9);
  return { A: Math.max(0.05, A), sigma, D: Math.max(0.2, 2 * Math.max(0.05, A) / sigma) };
}

const tmp = new Float32Array(NCH);

/** Evaluate the upper-body/stance pose for an animation. ctx: {phase (run cycle rad), speed} */
export function evalAnim(out, name, t, side, ctx) {
  const tab = T[name] || T.ready;
  const sd = side === 'backhand' ? 'backhand' : 'forehand';
  const loco = name === 'ready' || name === 'run' || !T[name];
  const lk = loco ? smoothstep(0.5, 2.2, ctx ? ctx.speed : 0) : 0;      // 0 = ready stance, 1 = running arms / posture
  if (loco) {
    // ready <-> run is one continuous blend driven by the real ground speed (the sim's run/ready name flips at a threshold)
    evalKeys(out, T.ready.forehand, 0);
    if (lk > 1e-3) { evalKeys(tmp, T.run.forehand, 0); for (let j = 0; j < NCH; j++) out[j] += (tmp[j] - out[j]) * lk; }
  } else evalKeys(out, tab[sd], Math.max(0, t));
  if (name === 'smash' && ctx && ctx.cy !== undefined) {
    const a = ANCH.smash && ANCH.smash[sd], lo = a ? a.low : 1.7, hi = a ? Math.max(a.mid, lo + 0.2) : 2.5;
    const w = clamp((hi - ctx.cy) / (hi - lo), 0, 1);       // 1 = the lower-ball variant
    if (w > 1e-3) { evalKeys(tmp, TSL.smash[sd], Math.max(0, t)); for (let j = 0; j < NCH; j++) out[j] += (tmp[j] - out[j]) * w; }
  } else if (TL[name] && ctx && ctx.cy !== undefined) {
    // blend the low / high variants over the mid pose by contact height
    const w = heightWeights(ctx.cy, ANCH[name] && ANCH[name][sd]), tt = Math.max(0, t);
    if (w.low > 1e-3) { evalKeys(tmp, TL[name][sd], tt); const k = w.low; for (let j = 0; j < NCH; j++) out[j] += (tmp[j] - out[j]) * k; }
    if (w.high > 1e-3) { evalKeys(tmp, TH[name][sd], tt); const k = w.high; for (let j = 0; j < NCH; j++) out[j] += (tmp[j] - out[j]) * k; }
  }
  if (TL[name] && STROKE_X[name]) strokeExtras(out, name, sd, Math.max(0, t), ctx && ctx.cy !== undefined ? heightWeights(ctx.cy, ANCH[name] && ANCH[name][sd]).low : 0);
  const sn = Math.sin, cs = Math.cos;
  if (loco) {
    const q = 1 - lk;
    // quiet athletic ready: tiny knee bob / arm sway, nothing that lifts the feet off the ground
    out[C.hipsDY] += q * (0.008 + 0.012 * sn(t * 5.0));
    out[C.rShPitch] += q * 0.03 * sn(t * 2.3);
    out[C.lShPitch] += q * 0.03 * sn(t * 2.0 + 1);
    out[C.spYaw] += q * 0.04 * sn(t * 1.3);
    if (lk > 1e-3) {
      // running arms follow the leg cycle: opposite arm forward with the opposite leg (cycle phase 0 = right foot furthest forward)
      const ph = ctx.phase, k = clamp(ctx.speed / 4, 0.2, 1) * Math.abs(ctx.fc === undefined ? 1 : ctx.fc) * 0.8 + 0.2 * clamp(ctx.speed / 4, 0.2, 1);
      out[C.rShPitch] += -0.16 * k * Math.cos(ph) * lk;
      out[C.lShPitch] += 0.7 * k * Math.cos(ph) * lk;
      out[C.spYaw] += -0.18 * k * Math.cos(ph) * lk;
      out[C.hipsYaw] += 0.1 * k * Math.cos(ph) * lk;
    }
  } else if (name === 'idle') {
    out[C.hipsDY] += 0.006 * sn(t * 1.8);
    out[C.spPitch] += 0.012 * sn(t * 1.8);
    out[C.rShPitch] += 0.02 * sn(t * 1.8 + 0.5);
    out[C.lShPitch] += 0.02 * sn(t * 1.8 + 0.7);
    out[C.spYaw] += 0.03 * sn(t * 0.7);
  } else if (name === 'serveReady') {
    out[C.hipsDY] += 0.01 * sn(t * 2.5);
    out[C.lShPitch] += 0.03 * sn(t * 2.2);
  } else if (name === 'celebrate') {
    const w = 8.2, s = sn(t * w), a = Math.abs(s);
    const settle = smoothstep(0, 0.12, t);
    out[C.rootY] += 0.2 * a * settle;
    out[C.hipsDY] += 0.1 * (1 - a) * settle;
    out[C.rShPitch] += 0.28 * s * settle;
    out[C.lShPitch] += 0.35 * sn(t * w + 1.6) * settle;
    out[C.lElFlex] += 0.5 * sn(t * w + 1.6);
    out[C.spYaw] += 0.18 * sn(t * w * 0.5);
    out[C.hdYaw] += 0.2 * sn(t * w * 0.5);
    out[C.lFootL] += 0.08 * a * settle;
    out[C.rFootL] += 0.08 * a * settle;
  } else if (name === 'dejected') {
    const s = smoothstep(0, 0.45, t);
    out[C.hdYaw] += 0.3 * s * sn(t * 3.0) * Math.exp(-t * 0.35);
    out[C.spPitch] += 0.03 * sn(t * 1.4);
    out[C.hipsDY] += 0.01 * sn(t * 1.4);
    out[C.rShPitch] += 0.04 * sn(t * 1.4);
    // slump in smoothly (start from ready)
    const r = 1 - s;
    for (const k of [C.spPitch, C.hdPitch, C.rShPitch, C.rElFlex, C.rWrX, C.lShPitch, C.lElFlex]) out[k] = lerp(out[k], READY[k], r * 0.7);
  } else if (name === 'serve' || name === 'smash') {
    /* keyframed only */
  }
}

/** Replace legs by a planted-foot gait cycle. weight 0..1 blends over the pose's own stance.
 *  ctx: {phase (cycle angle, 0 = right foot furthest forward, advanced by ground distance / gait D), speed, fc, lc, sigma, A} */
export function applyLegCycle(P, ctx, weight) {
  if (weight <= 0.001) return;
  const sp = ctx.speed;
  const g = gaitParams(sp, ctx.fc, ctx.lc);
  const w = weight, sg = g.sigma, A = g.A;
  const af = Math.abs(ctx.fc), al = Math.abs(ctx.lc);
  const phi = ctx.phase / (Math.PI * 2);
  const H = Math.min(0.2, 0.05 + 0.022 * sp) * (0.35 + 0.65 * af) + 0.04 * al;      // swing-foot clearance
  const foot = (off) => {
    const q = (((phi + off) % 1) + 1) % 1;
    if (q < sg) { const u = q / sg; return { s: A * (1 - 2 * u), lift: 0, u }; }       // stance: foot fixed on the ground, body passes over it
    const u = (q - sg) / (1 - sg), e = u * u * (3 - 2 * u);
    return { s: -A + 2 * A * e, lift: H * Math.sin(Math.PI * u) * (0.6 + 0.4 * Math.sin(Math.PI * u)), u };
  };
  const r = foot(0), l = foot(0.5);
  const fc = ctx.fc, lc = ctx.lc;
  // lateral base widens with sideways speed so the trailing foot never has to cross the lead foot
  const baseOut = 0.12 + 0.06 * al * Math.min(1, sp / 2);
  const minOut = -0.05;
  P[C.rFootF] = lerp(P[C.rFootF], r.s * fc, w);
  P[C.lFootF] = lerp(P[C.lFootF], l.s * fc, w);
  P[C.rFootL] = lerp(P[C.rFootL], r.lift, w);
  P[C.lFootL] = lerp(P[C.lFootL], l.lift, w);
  P[C.rFootOut] = lerp(P[C.rFootOut], Math.max(minOut, baseOut + r.s * lc), w);
  P[C.lFootOut] = lerp(P[C.lFootOut], Math.max(minOut, baseOut - l.s * lc), w);
  // hips: lowest at mid-stance, a touch of drive lean when sprinting forward, chest stays over the feet when backpedalling
  const ph2 = 4 * Math.PI * (phi - sg / 2);
  const sc = Math.min(1, sp / 4);
  P[C.hipsDY] += w * (0.03 + 0.02 * sp * 0.5 + 0.012 * sc * Math.cos(ph2) + 0.03 * al * sc);
  P[C.hipsPitch] -= w * Math.min(0.08, 0.015 * sp) * Math.max(0, fc);       // (pelvis pitch tilts the feet: lean mostly with the spine)
  P[C.spPitch] -= w * (Math.min(0.3, 0.06 * sp) * Math.max(0, fc) + (fc < 0 ? 0.04 + 0.03 * Math.min(sp, 3) : 0) * -fc);
  P[C.spRoll] += -w * 0.1 * lc * Math.min(1, sp / 3);                       // lean into a side shuffle
  P[C.hipsYaw] += w * 0.06 * Math.sin(2 * Math.PI * phi) * sc * af;
}
