// Pose-pop detector: largest frame-to-frame changes of the final pose channels in a deterministic autoplay rally.
//   node dev/playtest/pops.mjs [seconds] [seed]
import { launch } from './lib.mjs';
const secs = Number(process.argv[2] || 40), seed = Number(process.argv[3] || 7);
const t = await launch({ width: 640, height: 400, log: false });
const res = await t.page.evaluate(async ({ secs, seed }) => {
  const { CHANNELS } = await import('/src/render/pose.js');
  const g = __game, v = g.view;
  g.startMatch({ mode: 'singles', scoring: 'rally', opp: 4, seed, autoplay: true }); g.setReplayEnabled(false); g.freeze(true); g.setRender(false);
  const prev = {}, worst = [];
  const SC = CHANNELS.map((n) => (/Foot[FL]$|root|hipsDY|Out$/.test(n) ? 1 / 0.25 : 1 / 0.6));   // normalise: 0.25 m or 0.6 rad per frame = 1.0
  for (let f = 0; f < secs * 60; f++) {
    g.stepTicks(2, false); const st = g.getState(); v.update(st, 1 / 60);
    for (const [id, r] of v._players) {
      const P = r.last, p = prev[id];
      if (p) for (let j = 0; j < P.length; j++) { const d = Math.abs(P[j] - p[j]) * SC[j]; if (d > 0.35) worst.push({ f, id, ch: CHANNELS[j], d: +d.toFixed(2), raw: +(P[j] - p[j]).toFixed(3), anim: st.players[id].anim.name, t: +st.players[id].anim.t.toFixed(3) }); }
      prev[id] = P.slice();
    }
  }
  return worst;
}, { secs, seed });
res.sort((a, b) => b.d - a.d);
const grp = {}; for (const w of res) { const k = `${w.anim} t<${w.t < 0.04 ? '0.04' : w.t < 0.12 ? '0.12' : w.t < 0.3 ? '0.3' : 'late'} ${w.ch}`; grp[k] = grp[k] || { n: 0, max: 0 }; grp[k].n++; grp[k].max = Math.max(grp[k].max, w.d); }
console.log(Object.entries(grp).sort((a, b) => b[1].max - a[1].max).slice(0, 25).map(([k, v]) => `${k}: n=${v.n} max=${v.max}`).join('\n'));
console.log('events over 0.35 (normalised):', res.length);
for (const w of res.slice(0, 14)) console.log(JSON.stringify(w));
await t.close();
