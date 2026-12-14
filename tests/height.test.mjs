import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim, COURT } from '../src/sim/index.js';
import { LOW_Y, HIGH_Y, SMASH_Y } from '../src/sim/constants.js';
import { heightBand, heightBlend } from '../src/sim/height.js';
import { planShot } from '../src/sim/shots.js';
import { netTop } from '../src/sim/physics.js';
import { nextGauss } from '../src/sim/rng.js';
import { aiSim, manual, liveBall, place, run, ofType } from './lib/util.mjs';

// Many planShot samples from one contact point: outcome statistics.
function sample(shot, y, power, dupr, n = 500, { human = false, volley = false, z = 4 } = {}) {
  const I = { rng: 4242 + Math.round(y * 1000) + shot.length };
  const rnd = { g: () => nextGauss(I) };
  const o = { n, net: 0, short: 0, speed: 0, ang: 0, apex: 0, in: 0 };
  for (let i = 0; i < n; i++) {
    const pl = planShot({ P: { x: 1, y, z }, team: 0, shot, aim: 0, power, dupr, human, stretch: 0.3, tq: 0.9, inSpeed: 8, moveSpeed: 1, volley }, rnd);
    const v = pl.v, sp = Math.hypot(v.x, v.y, v.z);
    o.speed += sp / n; o.ang += (Math.asin(v.y / sp) * 180 / Math.PI) / n;
    o.apex += (y + (v.y > 0 ? v.y * v.y / 19.62 : 0)) / n;
    assert.equal(pl.band, heightBand(y));
    const r = pl.res;
    if (!r || r.crossY === null || r.crossY < netTop(r.crossX) + COURT.ballR * 0.4) { o.net++; continue; }
    if (Math.abs(r.x) <= COURT.halfW && r.z < 0 && r.z > -COURT.halfL) { o.in++; if (r.z > -3.2) o.short++; }
  }
  return o;
}

test('height bands: thresholds, and smooth blend factors that cover 0..1', () => {
  assert.equal(heightBand(0.3), 'low');
  assert.equal(heightBand(LOW_Y + 0.01), 'mid');
  assert.equal(heightBand(HIGH_Y - 0.01), 'mid');
  assert.equal(heightBand(HIGH_Y + 0.01), 'high');
  assert.equal(heightBand(SMASH_Y + 0.01), 'overhead');
  let prev = null;
  for (let y = 0.1; y <= 2.2; y += 0.01) {
    const b = heightBlend(y);
    assert.ok(Math.abs(b.low + b.mid + b.high + b.over - 1) < 1e-9, `partition at ${y}`);
    for (const k of ['low', 'mid', 'high', 'over']) assert.ok(b[k] >= -1e-12 && b[k] <= 1 + 1e-12);
    if (prev) for (const k of ['low', 'mid', 'high', 'over']) assert.ok(Math.abs(b[k] - prev[k]) < 0.12, `no cliff in ${k} at ${y}`);
    prev = b;
  }
  assert.ok(heightBlend(0.3).low > 0.9 && heightBlend(1.0).mid > 0.9 && heightBlend(1.5).high > 0.5 && heightBlend(1.9).over > 0.99);
});

for (const human of [false, true]) {
  test(`low drive is capped (slower, higher arc, more nets / pop-ups) vs mid drive (${human ? 'human' : 'ai'})`, () => {
    for (const pw of [0.5, 1.0]) {
      const low = sample('drive', 0.3, pw, 4, 500, { human }), mid = sample('drive', 1.0, pw, 4, 500, { human });
      assert.ok(low.speed < mid.speed - 4, `speed ${low.speed.toFixed(1)} vs ${mid.speed.toFixed(1)}`);
      assert.ok(low.speed < 10, 'cap at shoelaces');
      assert.ok(low.ang > mid.ang + 15, `launch angle ${low.ang.toFixed(1)} vs ${mid.ang.toFixed(1)}`);
      assert.ok(low.apex > mid.apex + 0.3, `apex ${low.apex.toFixed(2)} vs ${mid.apex.toFixed(2)}`);
      assert.ok((low.net + low.short) / low.n > 0.5 && (mid.net + mid.short) / mid.n < 0.1, 'lands short / hits the net');
    }
    // the lower the ball, the lower the cap
    const speeds = [0.25, 0.4, 0.55, 0.7, 0.9].map((y) => sample('drive', y, 1, 4, 200, { human }).speed);
    for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] > speeds[i - 1] - 0.05, `monotone ${speeds.map((x) => x.toFixed(1))}`);
    // harder low drive = more nets
    assert.ok(sample('drive', 0.2, 1, 4, 800).net > sample('drive', 0.2, 0.3, 4, 800).net - 5);
  });
}

test('high drive is a put-away: faster, steeper, more accurate than a mid drive; mid volley is flatter', () => {
  const mid = sample('drive', 1.0, 0.7, 4), high = sample('drive', 1.5, 0.7, 4);
  assert.ok(high.speed > mid.speed + 1.5, `speed ${high.speed.toFixed(1)} vs ${mid.speed.toFixed(1)}`);
  assert.ok(high.ang < mid.ang - 6, `angle ${high.ang.toFixed(1)} vs ${mid.ang.toFixed(1)}`);
  assert.ok(high.in / high.n > mid.in / mid.n, 'fewer errors on a high ball');
  const hs = sample('drive', 1.5, 0.7, 4, 400, { z: 2 }), ms = sample('drive', 1.0, 0.7, 4, 400, { z: 2 });
  assert.ok(hs.ang < -3 && hs.ang < ms.ang - 8, `steeply downward near the net (${hs.ang.toFixed(1)})`);
  const vol = sample('drive', 1.0, 0.5, 4, 400, { volley: true }), bnc = sample('drive', 1.0, 0.5, 4, 400, { volley: false });
  assert.ok(vol.ang <= bnc.ang + 0.01 && vol.apex <= bnc.apex + 0.01, 'punch volley is not higher than a groundstroke');
});

test('dink / drop are no worse from a low ball than a mid ball', () => {
  for (const shot of ['dink', 'drop']) {
    const low = sample(shot, 0.3, 0.5, 4), mid = sample(shot, 1.0, 0.5, 4);
    assert.ok(low.net <= mid.net + 10, `${shot} nets ${low.net} vs ${mid.net}`);
    assert.ok(low.in >= mid.in - 10, `${shot} in ${low.in} vs ${mid.in}`);
  }
});

test('hit events report heightBand; anim.cy is predicted before contact and exact after', () => {
  const sim = manual('singles', 'rally', 3);
  place(sim, 0, 1.0, 3.0);
  liveBall(sim, { hitter: 1, pos: { x: 0.9, y: 1.2, z: 1.2 }, vel: { x: 0, y: -0.2, z: 5.5 }, hits: 4, twoBounce: 0 });
  sim.step({ 0: { swing: 'drive' } });
  const s = sim.state;
  let sawPred = false, evs = [];
  for (let i = 0; i < 90; i++) {
    sim.step({});
    const a = s.players[0].anim;
    if (!a.hit && a.cy !== undefined) { sawPred = true; assert.ok(a.cy > 0 && a.cy < 3); }
    evs = evs.concat(sim.drainEvents());
    const h = ofType(evs, 'hit')[0];
    if (h) {
      assert.ok(['low', 'mid', 'high', 'overhead'].includes(h.heightBand));
      assert.equal(h.heightBand, heightBand(h.pos.y));
      break;
    }
  }
  assert.ok(sawPred, 'cy predicted while the swing is in flight');
  const hit = ofType(evs, 'hit')[0];
  assert.ok(hit);
  sim.step({});
  assert.ok(Math.abs(s.players[0].anim.cy - hit.pos.y) < 1e-9, 'actual cy after contact');
  assert.ok(JSON.parse(JSON.stringify(s)).players[0].anim.cy !== undefined, 'plain JSON');
  // snapshot / restore keeps determinism
  const snap = sim.snapshot();
  const a = run(sim, 240), cyA = s.players[0].anim.cy;
  sim.restore(snap);
  const b = run(sim, 240);
  assert.deepEqual(a, b);
  assert.equal(s.players[0].anim.cy, cyA);
});

test('AI shot choice by height: 5.0/6.0 lift low balls and attack high balls, 3.0 drives low balls more', () => {
  const stats = {};
  for (const L of [3, 5, 6]) {
    const st = (stats[L] = { low: { n: 0, drive: 0 }, high: { n: 0, drive: 0 }, over: { n: 0, smash: 0 } });
    for (let i = 0; i < 8; i++) {
      const sim = aiSim(i % 2 ? 'singles' : 'doubles', 'rally', 900 + i, L, L);
      const s = sim.state;
      while (s.phase !== 'gameOver' && s.tick < 600000) {
        sim.step({});
        for (const e of sim.drainEvents()) {
          if (e.type !== 'hit' || e.isServe) continue;
          assert.equal(e.heightBand, heightBand(e.pos.y));
          const r = s.rally; // hits is already incremented: ignore 2nd shot (return of serve)
          if (e.heightBand === 'low' && !(r.hits <= 2)) { st.low.n++; if (e.shot === 'drive') st.low.drive++; }
          if (e.heightBand === 'high') { st.high.n++; if (e.shot === 'drive') st.high.drive++; }
          if (e.heightBand === 'overhead') { st.over.n++; if (e.shot === 'smash') st.over.smash++; }
        }
      }
    }
  }
  console.log('# AI by band', JSON.stringify(stats));
  for (const L of [5, 6]) {
    assert.ok(stats[L].low.n > 200 && stats[L].low.drive / stats[L].low.n < 0.1, `L${L} low drive share ${stats[L].low.drive}/${stats[L].low.n}`);
    assert.ok(stats[L].high.n >= 12 && stats[L].high.drive / stats[L].high.n > 0.6, `L${L} high attack ${stats[L].high.drive}/${stats[L].high.n}`);
  }
  assert.ok(stats[3].low.drive / stats[3].low.n > 2 * (stats[5].low.drive / stats[5].low.n), '3.0 still drives low balls more often');
  assert.ok(stats[6].over.smash === stats[6].over.n);
});
