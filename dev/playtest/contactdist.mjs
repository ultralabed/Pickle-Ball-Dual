// Paddle-face-to-ball distance at contact in deterministic autoplay rallies (60 fps view steps, no rendering).
//   node dev/playtest/contactdist.mjs [seconds] [seeds,comma] [-v]
import { launch } from './lib.mjs';
const secs = Number(process.argv[2] || 60), seeds = (process.argv[3] || '7,11,23').split(',').map(Number), verbose = process.argv.includes('-v');
const t = await launch({ width: 640, height: 400, log: false });
const rows = [];
for (const [si, seed] of seeds.entries()) for (const mode of ['singles', 'doubles']) {
  rows.push(...await t.page.evaluate(({ secs, seed, mode, handed, LV }) => {
    const g = __game, v = g.view;
    g.startMatch({ mode, scoring: 'rally', opp: LV, mate: LV, seed, handed, autoplay: true }); g.setReplayEnabled(false); g.freeze(true); g.setRender(false);
    const out = []; let hits = [];
    const on = v.onEvents;
    v.onEvents = (evs) => { for (const e of evs) if (e.type === 'hit') hits.push(e); on.call(v, evs); };
    const V = v.scene.position.clone();
    for (let f = 0; f < secs * 60; f++) {
      hits = [];
      g.stepTicks(2, false);
      const st = g.getState(); v.update(st, 1 / 60);
      for (const e of hits) {
        const r = v._players.get(e.playerId), p = st.players[e.playerId];
        r.ch.root.updateMatrixWorld(true);
        r.ch.paddleFace.getWorldPosition(V);
        const sg = p.team === 0 ? 1 : -1;
        out.push({ d: +Math.hypot(V.x - e.pos.x, V.y - e.pos.y, V.z - e.pos.z).toFixed(3), seed, mode, f, id: p.id, h: p.handed, anim: p.anim.name, side: p.anim.side,
          y: +e.pos.y.toFixed(2), right: +((e.pos.x - p.pos.x) * sg).toFixed(2), fwd: +((p.pos.z - e.pos.z) * sg).toFixed(2), x: +(p.anim.t - p.anim.tc).toFixed(3), gap: r.gap && +Math.hypot(r.gap.hd, r.gap.dy).toFixed(2),
          miss: [+(V.x - e.pos.x).toFixed(2), +(V.y - e.pos.y).toFixed(2), +(V.z - e.pos.z).toFixed(2)] });
      }
    }
    v.onEvents = on;
    return out;
  }, { secs, seed, mode, handed: si === 1 ? 'L' : 'R', LV: Number(process.env.LV || [4, 6, 3][si % 3]) }));
}
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const ds = rows.map((r) => r.d).sort((a, b) => a - b);
const by = {}; for (const r of rows) (by[r.anim] ??= []).push(r.d); for (const k in by) { const a = by[k].sort((x, y) => x - y); console.log(k.padEnd(7), 'n', a.length, 'med', q(a, 0.5), 'p90', q(a, 0.9), 'max', a[a.length - 1]); }
console.log(`contacts ${ds.length}: median ${q(ds, 0.5)} p90 ${q(ds, 0.9)} p99 ${q(ds, 0.99)} max ${ds[ds.length - 1]}; lefty n=${rows.filter((r) => r.h === 'L').length}`);
if (verbose) for (const r of [...rows].sort((a, b) => b.d - a.d).slice(0, 25)) console.log(JSON.stringify(r));
await t.close();
