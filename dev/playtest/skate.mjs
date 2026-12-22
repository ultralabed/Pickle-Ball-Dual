// Foot-skating metric on a deterministic autoplay rally (60 fps view steps, no rendering).
//   node dev/playtest/skate.mjs [seconds] [seed]
// For each frame where a foot is planted (ankle within 1.2 cm of its lowest height) and the body moves, the foot's horizontal world speed should be ~0.
import { launch } from './lib.mjs';
const secs = Number(process.argv[2] || 40), seed = Number(process.argv[3] || 7);
const t = await launch({ width: 640, height: 400, log: false });
const { page } = t;
const rec = await page.evaluate(({ secs, seed }) => {
  const g = __game, v = g.view;
  g.startMatch({ mode: 'singles', scoring: 'rally', opp: 4, seed, autoplay: true }); g.setReplayEnabled(false); g.freeze(true); g.setRender(false);
  const wp = (o) => { const e = o.matrixWorld.elements; return [e[12], e[13], e[14]]; };
  const out = [];
  for (let f = 0; f < secs * 60; f++) {
    g.stepTicks(2, false);
    const st = g.getState();
    v.update(st, 1 / 60);
    for (const [id, r] of v._players) {
      r.ch.root.updateMatrixWorld(true);
      const p = st.players[id];
      out.push([f, id, p.anim.name, Math.hypot(p.vel.x, p.vel.z), ...wp(r.ch.legs.r.an), ...wp(r.ch.legs.l.an), r.fc, r.lc]);
    }
  }
  return out;
}, { secs, seed });
const last = {}; const stats = {}; const prev2 = {};
const ys = rec.flatMap((r) => [r[5], r[8]]).sort((a, b) => a - b); const ymin = ys[Math.floor(ys.length * 0.03)];
for (const r of rec) {
  const [f, id, anim, sp, rx, ry, rz, lx, ly, lz, fc, lc] = r;
  const L = last[id];
  if (L && L.f === f - 1 && L.p2) {
    for (const [nm, x, y, z, px, py, pz] of [['R', rx, ry, rz, L.rx, L.ry, L.rz], ['L', lx, ly, lz, L.lx, L.ly, L.lz]]) {
      const p2y = nm === 'R' ? L.p2.ry : L.p2.ly;
      if (y < ymin + 0.012 && py < ymin + 0.012 && p2y < ymin + 0.012 && sp > 0.8 && (anim === 'run' || anim === 'ready')) {
        const v = Math.hypot(x - px, z - pz) * 60;
        const cls = Math.abs(lc) > 0.6 ? 'lat' : fc < -0.5 ? 'back' : fc > 0.5 ? 'fwd' : 'diag'; const s = stats[id + cls] ??= { n: 0, sum: 0, big: 0, sp: 0 };
        s.n++; (s.vs ??= []).push(v); s.sum += v; s.sp += sp; if (v > 0.5) s.big++;
      }
    }
  }
  last[id] = { f, rx, ry, rz, lx, ly, lz, p2: L && L.f === f - 1 ? L : null };
}
for (const id in stats) { const s = stats[id]; s.vs.sort((a, b) => a - b); const med = s.vs[s.vs.length >> 1], p75 = s.vs[Math.floor(s.vs.length * 0.75)];
  console.log(`player ${id}: median ${med.toFixed(2)} p75 ${p75.toFixed(2)}; planted+moving frames ${s.n}, mean foot slide ${(s.sum / s.n).toFixed(2)} m/s (body ${(s.sp / s.n).toFixed(2)}), >0.5 m/s in ${(100 * s.big / s.n).toFixed(0)}%`); }
const all = Object.values(stats).flatMap((s) => s.vs).sort((a, b) => a - b);
console.log(`all: n ${all.length} median ${all[all.length >> 1].toFixed(2)} p90 ${all[Math.floor(all.length * 0.9)].toFixed(2)} m/s`);
console.log('ymin', ymin.toFixed(3));
await t.close();
