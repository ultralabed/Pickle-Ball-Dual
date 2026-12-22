import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { STYLES, styleFor } from '../src/sim/styles.js';
import { runJobs } from './lib/levels.mjs';
import { aiSim } from './lib/util.mjs';

test('level spacing: adjacent levels are competitive but the stronger side wins more rallies', async () => {
  const jobs = [];
  for (const [hi, lo] of [[4, 3], [5, 4], [6, 5], [4, 4], [4.5, 4]]) jobs.push({ mode: 'doubles', hi, lo, n: 24, base: 100 });
  for (const [hi, lo] of [[4, 3], [5, 4], [6, 5]]) jobs.push({ mode: 'singles', hi, lo, n: 16, base: 300 });
  const r = await runJobs(jobs);
  const row = (i) => `${jobs[i].mode} ${jobs[i].hi}v${jobs[i].lo}: rally ${r[i].rallyPct.toFixed(1)}% hits ${r[i].avgHits.toFixed(2)}`;
  console.log('# ' + r.map((_, i) => row(i)).join(' | '));
  for (let i = 0; i < 3; i++) assert.ok(r[i].rallyPct >= 56 && r[i].rallyPct <= 70, row(i));
  assert.ok(r[3].rallyPct >= 44 && r[3].rallyPct <= 56, row(3));            // same level ~50 %
  assert.ok(r[4].rallyPct > 50 && r[4].rallyPct < r[0].rallyPct + 3, row(4)); // interpolated level is in between
  for (let i = 5; i < 8; i++) assert.ok(r[i].rallyPct >= 56 && r[i].rallyPct <= 72, row(i));
  // rally length increases with level, without a huge 4.0 -> 5.0 cliff
  assert.ok(r[0].avgHits < r[1].avgHits && r[1].avgHits < r[2].avgHits, 'avg hits grow with level');
  assert.ok(r[1].avgHits < 2.2 * r[0].avgHits, 'no cliff between 4.0 and 5.0');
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
