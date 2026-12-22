// Frame-time governor: steps down on sustained slowness, recovers slowly, never oscillates, never leaves the floor, respects the ceiling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGovernor, LEVELS } from '../src/render/governor.js';

// simulate `seconds` of rendering on a device whose frame time is cost(levelIndex) (+ deterministic jitter)
function run(g, seconds, cost) {
  let t = 0, i = 0;
  while (t < seconds) { const ms = cost(g.level) * (1 + 0.06 * Math.sin(i * 1.7)); g.sample(ms); t += ms / 1000; i++; }
}

test('fast device stays at level 0 (the user preset)', () => {
  const g = createGovernor(() => {});
  run(g, 120, () => 16.7);
  assert.equal(g.level, 0); assert.equal(g.changes.length, 0);
});

test('sustained slow frames step down one level at a time to the floor and stop there', () => {
  const seen = [];
  const g = createGovernor((l, i) => seen.push(i));
  const slow = (l) => 60 - 4 * l;   // lower quality helps, but the device never reaches 60 fps
  run(g, 120, slow);
  assert.equal(g.level, LEVELS.length - 1);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
  run(g, 60, slow);
  assert.equal(g.level, LEVELS.length - 1);   // floor: pr never below 0.6 x preset, shadows off, nothing further
  assert.ok(LEVELS.every((l) => l.pr >= 0.6));
});

test('a short hitch (shader compile, GC, tab switch) does not trigger a downgrade', () => {
  const g = createGovernor(() => {});
  run(g, 20, () => 16.7);
  for (let i = 0; i < 20; i++) g.sample(90);   // ~1.8 s of 90 ms frames
  g.sample(5000);                              // a stall (ignored)
  run(g, 20, () => 16.7);
  assert.equal(g.level, 0);
});

test('recovers slowly once the device keeps up, one level per >= 8 s', () => {
  const g = createGovernor(() => {});
  run(g, 60, (l) => (l < 3 ? 30 : 16.7));   // needs level 3 to run at 60 fps
  assert.ok(g.level >= 2 && g.level <= 3, `level ${g.level}`);
  const t0 = g.changes.length;
  run(g, 200, () => 16.7);                  // load gone
  assert.equal(g.level, 0);
  const ups = g.changes.slice(t0);
  assert.ok(ups.every((c) => c.to < c.from));
  for (let i = 1; i < ups.length; i++) assert.ok(ups[i].t - ups[i - 1].t >= 8);
});

test('a device that is slow at level 0 but fine at level 1 does not oscillate (failed trials are banned with back-off)', () => {
  const g = createGovernor(() => {});
  run(g, 900, (l) => (l === 0 ? 27 : 16.7));
  const flips = g.changes.length;
  assert.ok(flips <= 9, `too many level changes in 15 min: ${flips}`);
  assert.ok(g.level <= 1);
  // the gap between trial attempts grows
  const tries = g.changes.filter((c) => c.reason === 'recover').map((c) => c.t);
  for (let i = 2; i < tries.length; i++) assert.ok(tries[i] - tries[i - 1] >= tries[i - 1] - tries[i - 2] - 1);
});

test('rebase (quality change / new match) returns to the preset and clears bans', () => {
  const g = createGovernor(() => {});
  run(g, 30, (l) => 60 - 4 * l);
  assert.ok(g.level > 0);
  g.rebase(0);
  assert.equal(g.level, 0);
  assert.ok(g.bans.every((b) => b === 0));
});

test('disabled governor never changes anything and exposes state', () => {
  const g = createGovernor(() => assert.fail('must not apply'));
  g.setEnabled(false);
  run(g, 60, () => 80);
  assert.equal(g.level, 0);
  const s = g.state(); assert.equal(s.enabled, false); assert.equal(s.level, 0); assert.equal(s.pr, 1);
});

test('a recovery that fails through the very-slow path is banned too (no limit cycle)', async () => {
  const { createGovernor } = await import('../src/render/governor.js');
  const g = createGovernor(() => {});
  // 30 fps at level 0, 60 fps at any lower level: the classic vsync-quantised phone
  for (let i = 0; i < 60 * 240; i++) { const ms = g.level === 0 ? 33.4 : 16.7; g.sample(ms, ms / 1000); }
  const ups = g.changes.filter((c) => c.reason === 'recover').length;
  assert.ok(ups <= 4, `too many recoveries in 4 simulated minutes: ${ups}`);
  assert.ok(g.changes.some((c) => c.reason === 'trial-failed'));
});

test('a display capped at 30 Hz ends at full quality, not at the floor', () => {
  const g = createGovernor(() => {});
  for (let i = 0; i < 30 * 120; i++) g.sample(33.3, 0.0333);
  assert.equal(g.level, 0);
  assert.equal(g.state().capped, true);
  g.rebase(0);
  for (let i = 0; i < 30 * 60; i++) g.sample(33.3, 0.0333);
  assert.equal(g.level, 0, 'stays at full quality in the next match');
});

test('a 50 Hz display can recover after a slow spell', () => {
  const g = createGovernor(() => {});
  for (let i = 0; i < 50 * 10; i++) g.sample(20, 0.02);
  for (let i = 0; i < 200; i++) g.sample(40, 0.04);
  assert.ok(g.level > 0);
  for (let i = 0; i < 50 * 120; i++) g.sample(20, 0.02);
  assert.equal(g.level, 0);
});
