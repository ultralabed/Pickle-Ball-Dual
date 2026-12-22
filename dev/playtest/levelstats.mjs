// Level-spacing stats: rally win %, game win %, avg hits per matchup (AI vs AI, headless, parallel workers).
// node dev/playtest/levelstats.mjs [games=40] [pairs="4-3,5-4"] [modes=doubles,singles] [styleHi] [styleLo]   (pair = hiLevel-loLevel)
import { runJobs } from '../../tests/lib/levels.mjs';
const N = +(process.argv[2] || 40);
const pairs = (process.argv[3] || '4-3,5-4,6-5,3-3,4-4,5-5,6-6,3.5-3,4.5-4,5-4.5').split(',').map((p) => p.split('-').map(Number));
const modes = (process.argv[4] || 'doubles,singles').split(',');
const styles = process.argv[5] ? [process.argv[5], process.argv[6]] : null;
const jobs = [];
for (const mode of modes) for (const [hi, lo] of pairs) jobs.push({ mode, hi, lo, n: N, styles });
const res = await runJobs(jobs);
jobs.forEach((j, i) => {
  const r = res[i];
  console.log(`${j.mode.padEnd(8)} ${j.hi}v${j.lo}  rally%=${r.rallyPct.toFixed(1)}  game%=${(100 * r.wins / r.n).toFixed(0)}  avgHits=${r.avgHits.toFixed(2)}  rallies=${r.rw + r.rl}`);
});
