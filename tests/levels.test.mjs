import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { STYLES, styleFor } from '../src/sim/styles.js';
import { runJobs } from './lib/levels.mjs';
import { aiSim } from './lib/util.mjs';

// Seeds are fixed, so these are exact regression numbers, not flaky samples; the bands leave room for honest retuning.
// The full table (more games) comes from `node dev/playtest/levelstats.mjs 240`.
test('level spacing: adjacent levels win 58-65 % of rallies and the weaker team still steals games', async () => {
  const adj = [[4, 3], [5, 4], [6, 5]], jobs = [];
  for (const mode of ['doubles', 'singles']) for (const [hi, lo] of adj) jobs.push({ mode, hi, lo, n: 100, base: 100 });
  for (const L of [3, 4, 5, 6]) jobs.push({ mode: 'doubles', hi: L, lo: L, n: 40, base: 100 });
  jobs.push({ mode: 'doubles', hi: 4.5, lo: 4, n: 40, base: 100 });
  const r = await runJobs(jobs);
  const row = (i) => `${jobs[i].mode} ${jobs[i].hi}v${jobs[i].lo}: rally ${r[i].rallyPct.toFixed(1)}% games ${r[i].wins}/${r[i].n} hits ${r[i].avgHits.toFixed(2)}`;
  console.log('# ' + r.map((_, i) => row(i)).join(' | '));
  let upsets = 0, games = 0;
  for (let i = 0; i < 6; i++) {
    assert.ok(r[i].rallyPct >= 58 && r[i].rallyPct <= 65, row(i));
    const up = 1 - r[i].wins / r[i].n;
    assert.ok(up >= 0.03 && up <= 0.2, row(i));       // per matchup: +-3 points of sampling noise around 7-12 %
    upsets += r[i].n - r[i].wins; games += r[i].n;
  }
  assert.ok(upsets / games >= 0.07 && upsets / games <= 0.18, `upset rate ${upsets}/${games}`);
  const same = r.slice(6, 10);
  for (let i = 6; i < 10; i++) assert.ok(r[i].rallyPct >= 46 && r[i].rallyPct <= 54, row(i));
  assert.ok(r[10].rallyPct > 50 && r[10].rallyPct < 62, row(10));    // interpolated level is in between
  // rally length grows with level; 6.0 is clearly the longest
  for (let i = 1; i < 4; i++) assert.ok(same[i].avgHits > same[i - 1].avgHits, 'avg hits grow with level');
  assert.ok(same[3].avgHits >= 11 && same[3].avgHits <= 15, row(9));
  assert.ok(same[2].avgHits >= 8 && same[2].avgHits <= 11, row(8));
  assert.ok(same[3].avgHits > same[2].avgHits * 1.15, '6.0 clearly longer than 5.0');
});

test('styles: same-level matchups between styles stay balanced', async () => {
  const jobs = [];
  for (const L of [3, 4, 5]) for (const st of [['banger', 'dinker'], ['lobber', 'allround']]) jobs.push({ mode: 'doubles', hi: L, lo: L, n: 20, base: 700, styles: st });
  const r = await runJobs(jobs);
  r.forEach((x, i) => {
    const msg = `L${jobs[i].hi} ${jobs[i].styles.join(' vs ')}: ${x.rallyPct.toFixed(1)}%`;
    assert.ok(x.rallyPct >= 40 && x.rallyPct <= 60, msg);
  });
  console.log('# styles: ' + r.map((x, i) => `L${jobs[i].hi} ${jobs[i].styles.join('/')} ${x.rallyPct.toFixed(0)}%`).join(' | '));
});

test('6.0 and 5.0 play real kitchen dink exchanges', () => {
  for (const [L, share] of [[5, 0.2], [6, 0.28]]) {
    let rallies = 0, exchanges = 0;
    for (let seed = 0; seed < 12; seed++) {
      const sim = aiSim('doubles', 'sideout', 400 + seed, L, L), s = sim.state;
      let run = 0, best = 0;
      while (s.phase !== 'gameOver' && s.tick < 900000) {
        sim.step({});
        for (const e of sim.drainEvents()) {
          if (e.type === 'hit') { run = e.shot === 'dink' ? run + 1 : 0; best = Math.max(best, run); }
          if (e.type === 'rallyEnd') { rallies++; if (best >= 4) exchanges++; run = best = 0; }
        }
      }
    }
    assert.ok(exchanges / rallies >= share, `L${L}: ${exchanges}/${rallies} rallies with 4+ dinks in a row`);
  }
});

test('styles: deterministic per (seed, id), stored in player state, survive snapshot/restore', () => {
  const seen = new Set();
  for (let seed = 1; seed < 40; seed++) for (let id = 0; id < 4; id++) { assert.equal(styleFor(seed, id), styleFor(seed, id)); seen.add(styleFor(seed, id)); }
  assert.deepEqual([...seen].sort(), [...STYLES].sort());
  const a = aiSim('doubles', 'sideout', 77, 4, 4), b = aiSim('doubles', 'sideout', 77, 4, 4);
  assert.deepEqual(a.state.players.map((p) => p.style), b.state.players.map((p) => p.style));
  assert.ok(a.state.players.every((p) => STYLES.includes(p.style)));
  // explicit style in config wins; humans have none
  const c = createSim({ mode: 'singles', scoring: 'rally', seed: 1, players: [
    { id: 0, team: 0, controller: 'human', dupr: 4, handed: 'R' }, { id: 1, team: 1, controller: 'ai', dupr: 4, handed: 'R', style: 'lobber' }] });
  assert.equal(c.state.players[0].style, null);
  assert.equal(c.state.players[1].style, 'lobber');
  // snapshot / restore mid-game reproduces the same future
  for (let i = 0; i < 6000; i++) a.step({}), b.step({});
  const snap = a.snapshot();
  assert.deepEqual(snap.players.map((p) => p.style), a.state.players.map((p) => p.style));
  for (let i = 0; i < 3000; i++) a.step({});
  const ref = JSON.stringify(a.state);
  b.restore(snap);
  assert.deepEqual(b.state.players.map((p) => p.style), snap.players.map((p) => p.style));
  for (let i = 0; i < 3000; i++) b.step({});
  assert.equal(JSON.stringify(b.state), ref);
});

test('styles: behaviour differs (banger attacks more, dinker resets more)', () => {
  const count = (style) => {
    const c = {};
    for (let seed = 0; seed < 4; seed++) {
      const sim = aiSim('doubles', 'sideout', 900 + seed, 4, 4);
      sim.state.players.forEach((p) => { p.style = style; });
      const s = sim.state;
      while (s.phase !== 'gameOver' && s.tick < 900000) {
        sim.step({});
        for (const e of sim.drainEvents()) if (e.type === 'hit' && !e.isServe) c[e.shot] = (c[e.shot] || 0) + 1;
      }
    }
    const tot = Object.values(c).reduce((a, b) => a + b, 0);
    return (k) => (c[k] || 0) / tot;
  };
  const bang = count('banger'), dink = count('dinker'), lob = count('lobber');
  assert.ok(bang('drive') + bang('smash') > dink('drive') + dink('smash'), 'banger hits harder');
  assert.ok(dink('dink') + dink('drop') > bang('dink') + bang('drop'), 'dinker resets more');
  assert.ok(lob('lob') > bang('lob') && lob('lob') > dink('lob'), 'lobber lobs more');
});
