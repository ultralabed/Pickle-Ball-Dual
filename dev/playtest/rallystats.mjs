// Headless AI-vs-AI statistics: rally length per DUPR level, reasons, shot mix and shot mix by contact-height band.
// node dev/playtest/rallystats.mjs [games=6]
import { aiSim } from '../../tests/lib/util.mjs';
const N = +(process.argv[2] || 6);
for (const L of [3, 4, 5, 6]) {
  let rallies = 0, hits = 0, longest = 0, aces = 0, sf = 0;
  const reasons = {}, shots = {}, bands = {};
  for (let i = 0; i < N; i++) {
    const sim = aiSim(i % 2 ? 'singles' : 'doubles', 'rally', 500 + i, L, L);
    const s = sim.state;
    while (s.phase !== 'gameOver' && s.tick < 900000) {
      sim.step({});
      for (const e of sim.drainEvents()) {
        if (e.type === 'hit' && !e.isServe) {
          shots[e.shot] = (shots[e.shot] || 0) + 1;
          if (e.heightBand) { const b = (bands[e.heightBand] ??= {}); b[e.shot] = (b[e.shot] || 0) + 1; }
        }
        if (e.type === 'rallyEnd') {
          rallies++; hits += e.hits; longest = Math.max(longest, e.hits);
          if (e.hits === 1) { if (e.reason === 'doubleBounce' || e.reason === 'bodyHit') aces++; else sf++; }
          reasons[e.reason] = (reasons[e.reason] || 0) + 1;
        }
      }
    }
  }
  console.log(`DUPR ${L}: rallies=${rallies} avgHits=${(hits / rallies).toFixed(2)} longest=${longest} aces=${aces} serveFaults=${sf} reasons=${JSON.stringify(reasons)}`);
  console.log('   shots', JSON.stringify(shots));
  for (const b of ['low', 'mid', 'high', 'overhead']) if (bands[b]) { const tot = Object.values(bands[b]).reduce((a, c) => a + c, 0); console.log(`   ${b.padEnd(8)} n=${tot} ` + Object.entries(bands[b]).map(([k, v]) => `${k}:${Math.round(100 * v / tot)}%`).join(' ')); }
}
