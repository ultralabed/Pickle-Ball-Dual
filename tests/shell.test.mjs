import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLevel, AI_LEVELS } from '../src/ui/levels.js';
import { createStats, averageRally, mixText } from '../src/ui/stats.js';
import { createCoach, TIP_TIMES } from '../src/ui/coach.js';
import { t, setLang } from '../src/ui/i18n.js';
import { aiSim } from './lib/util.mjs';

const KEY = 'pickleball3d.settings.v1';
const loadWith = async (stored) => {
  const mem = new Map(stored === undefined ? [] : [[KEY, stored]]);
  globalThis.window = { localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }, matchMedia: () => ({ matches: false }) };
  try {
    const store = await import('../src/ui/store.js');
    const s = store.loadSettings();
    store.saveSettings(s);
    return { s, saved: JSON.parse(mem.get(KEY)) };
  } finally { delete globalThis.window; }
};

test('store: old saves (whole levels) keep their choice, half levels persist, junk falls back', async () => {
  const old = await loadWith(JSON.stringify({ mode: 'singles', opp: 6, mate: 3, handed: 'L', quality: 'low' }));
  assert.deepEqual([old.s.opp, old.s.mate, old.s.mode, old.s.handed, old.s.tips], [6, 3, 'singles', 'L', true]);
  const half = await loadWith(JSON.stringify({ opp: 4.5, mate: 5.5, tips: false, quality: 'high' }));
  assert.deepEqual([half.s.opp, half.s.mate, half.s.tips, half.saved.opp], [4.5, 5.5, false, 4.5]);
  const odd = await loadWith(JSON.stringify({ opp: '5', mate: 3.7 }));
  assert.deepEqual([odd.s.opp, odd.s.mate], [5, 3.5]);
  for (const bad of ['{"opp":9,"mate":"x"}', '{"opp":null,"mate":-1}', 'not json', 'null']) {
    const r = await loadWith(bad);
    assert.deepEqual([r.s.opp, r.s.mate], [4, 4], bad);
  }
  assert.equal(normalizeLevel(3.24), 3); assert.deepEqual(AI_LEVELS.map((v) => normalizeLevel(v)), AI_LEVELS);
});

const players = [{ id: 0, team: 0 }, { id: 1, team: 0 }, { id: 2, team: 1 }, { id: 3, team: 1 }];
const hit = (playerId, shot, extra = {}) => ({ type: 'hit', playerId, shot, isServe: shot === 'serve', atp: false, speed: 10, ...extra });
const fault = (team, reason) => ({ type: 'fault', team, reason, playerId: null });
const end = (winnerTeam, hits) => ({ type: 'rallyEnd', winnerTeam, hits });

test('stats: aces, winners, forced / unforced errors, fault types, shot mix, rally length', () => {
  const st = createStats(players), d = st.data;
  const feed = (...evs) => evs.forEach((e) => st.add(e));
  feed(hit(0, 'serve'), fault(1, 'doubleBounce'), end(0, 1));                                  // ace
  feed(hit(0, 'serve'), hit(2, 'drive'), hit(1, 'drop'), fault(0, 'net'), end(1, 3));          // unforced net error, team 0
  feed(hit(2, 'serve'), hit(0, 'drive'), hit(3, 'smash', { speed: 22 }), hit(0, 'lob'), fault(0, 'out'), end(1, 4));   // forced
  feed(hit(2, 'serve'), hit(0, 'dink'), hit(3, 'dink'), fault(1, 'kitchen'), end(0, 3));
  feed(hit(0, 'serve'), fault(0, 'serveShort'), end(1, 1));
  feed(hit(0, 'serve'), hit(2, 'drive'), fault(0, 'doubleBounce'), end(1, 2));                  // winner, not an ace
  feed(hit(0, 'serve'), hit(2, 'drive'), fault(0, 'bodyHit'), end(1, 2));
  assert.deepEqual(d.aces, [1, 0]);
  assert.deepEqual(d.winners, [1, 1]);
  assert.deepEqual(d.unforced, [2, 1]);
  assert.deepEqual(d.forced, [1, 0]);
  assert.deepEqual(d.faults, [4, 1]);
  assert.deepEqual(d.kitchen, [0, 1]);
  assert.deepEqual(d.ralliesWon, [2, 5]);
  assert.deepEqual(d.faultTypes[0], { out: 1, net: 1, kitchen: 0, twoBounce: 0, serve: 1, body: 1 });
  assert.deepEqual(d.shots[0], { drive: 1, drop: 1, dink: 1, lob: 1, smash: 0 });
  assert.deepEqual(d.shots[1], { drive: 3, drop: 0, dink: 1, lob: 0, smash: 1 });
  assert.equal(d.rallies, 7); assert.equal(d.longest, 4);
  assert.ok(Math.abs(averageRally(d) - 16 / 7) < 1e-9);
  assert.equal(mixText(d, 1, 'drive'), '3 · 60%');
});

test('stats: totals over a full AI game agree with the event stream', () => {
  const sim = aiSim('doubles', 'sideout', 5, 4, 4), st = createStats(sim.state.players);
  let rallies = 0, shots = 0, errorsAndWinners = 0;
  while (sim.state.phase !== 'gameOver' && sim.state.tick < 900000) {
    sim.step({});
    for (const e of sim.drainEvents()) { st.add(e); if (e.type === 'rallyEnd') rallies++; if (e.type === 'hit' && !e.isServe) shots++; }
  }
  const d = st.data;
  for (let i = 0; i < 2; i++) errorsAndWinners += d.winners[i] + d.unforced[i] + d.forced[i] + d.faultTypes[i].body;
  assert.equal(d.rallies, rallies);
  assert.equal(errorsAndWinners, rallies, 'every rally is classified exactly once');
  assert.equal(d.shots.reduce((a, s) => a + Object.values(s).reduce((x, y) => x + y, 0), 0), shots);
});

test('coach: only notable contacts give feedback, coaching line only the first few times, both languages exist', () => {
  const c = createCoach({ touch: () => false });
  const h = (shot, heightBand) => ({ type: 'hit', shot, heightBand, isServe: false, atp: false });
  assert.equal(c.feedback(h('drive', 'mid')), null);
  assert.equal(c.feedback(h('dink', 'low')), null);
  assert.equal(c.feedback(h('drive', 'low'), { isReturn: true }), null);
  assert.equal(c.feedback(h('smash', 'overhead')).id, 'putAway');
  assert.equal(c.feedback(h('drop', 'high')).id, 'highSoft');
  for (let i = 0; i < TIP_TIMES; i++) assert.equal(c.feedback(h('drive', 'low')).tip, 'tip.lowDrive');
  assert.equal(c.feedback(h('drive', 'low')).tip, null);
  for (const lang of ['en', 'zh-TW']) {
    setLang(lang, { silent: true });
    for (const k of ['fb.lowDrive', 'fb.putAway', 'fb.highSoft', 'tip.lowDrive', 'tip.lowDrive.touch', 'tip.putAway', 'tip.highSoft', 'style.banger', 'style.lobber.d', 'dupr.5.5', 'go.shotMix']) assert.notEqual(t(k), k, `${lang} ${k}`);
  }
  setLang('en', { silent: true });
});
