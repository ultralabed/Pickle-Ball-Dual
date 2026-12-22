// Shared AI-vs-AI match runner (used by tests/levels.test.mjs and dev/playtest/levelstats.mjs).
// Matches run in worker threads so a few dozen games stay fast.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { aiSim } from './util.mjs';

export function playMatch(mode, seed, hi, lo, hiTeam, styles) {
  const sim = aiSim(mode, 'sideout', seed, hiTeam === 0 ? hi : lo, hiTeam === 0 ? lo : hi);
  const s = sim.state;
  if (styles) for (const p of s.players) p.style = (p.team === hiTeam ? styles[0] : styles[1]) || p.style;
  let rw = 0, rl = 0, hits = 0;
  while (s.phase !== 'gameOver' && s.tick < 900000) {
    sim.step({});
    for (const e of sim.drainEvents()) if (e.type === 'rallyEnd') { if (e.winnerTeam === hiTeam) rw++; else rl++; hits += e.hits; }
  }
  return { rw, rl, hits, win: s.score.winner === hiTeam ? 1 : 0 };
}

export function runSet(mode, hi, lo, n, base = 100, styles = null) {
  const r = { rw: 0, rl: 0, hits: 0, wins: 0, n };
  for (let i = 0; i < n; i++) {
    const m = playMatch(mode, base + i, hi, lo, i % 2, styles);
    r.rw += m.rw; r.rl += m.rl; r.hits += m.hits; r.wins += m.win;
  }
  r.rallyPct = 100 * r.rw / (r.rw + r.rl);
  r.avgHits = r.hits / (r.rw + r.rl);
  return r;
}

/** jobs: [{ mode, hi, lo, n, base?, styles? }] -> results in order (parallel). */
export function runJobs(jobs) {
  return Promise.all(jobs.map((j) => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: j });
    w.on('message', ok); w.on('error', no);
  })));
}

if (!isMainThread && workerData && workerData.mode) {
  const d = workerData;
  parentPort.postMessage(runSet(d.mode, d.hi, d.lo, d.n, d.base ?? 100, d.styles ?? null));
}
