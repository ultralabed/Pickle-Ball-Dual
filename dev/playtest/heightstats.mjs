// Headless: shot outcomes by contact height straight from planShot over many seeded errors.
// node dev/playtest/heightstats.mjs [dupr=4] [N=600] [z=4]
import { planShot } from '../../src/sim/shots.js';
import { netTop } from '../../src/sim/physics.js';
import { nextGauss } from '../../src/sim/rng.js';
import { COURT } from '../../src/sim/constants.js';
const dupr = +(process.argv[2] || 4), N = +(process.argv[3] || 600), Z = +(process.argv[4] || 4);
export function sample(shot, y, power, dpr, n, z = Z, human = false, volley = false) {
  const I = { rng: 987654321 + Math.round(y * 1000) + shot.length };
  const rnd = { g: () => nextGauss(I) };
  const o = { n: 0, net: 0, out: 0, in: 0, short: 0, speed: 0, ang: 0, apex: 0, popup: 0 };
  for (let i = 0; i < n; i++) {
    const c = { P: { x: 1, y, z }, team: 0, shot, aim: 0, power, dupr, human, stretch: 0.3, tq: 0.9, inSpeed: 8, moveSpeed: 1, volley };
    const pl = planShot(c, rnd);
    const v = pl.v, sp = Math.hypot(v.x, v.y, v.z);
    o.n++; o.speed += sp; o.ang += Math.asin(v.y / sp) * 180 / Math.PI;
    const r = pl.res;
    // apex via simple vacuum-ish estimate from launch
    o.apex += y + (v.y > 0 ? v.y * v.y / (2 * 9.81) : 0);
    if (!r || r.crossY === null) { o.net++; continue; }
    if (r.crossY < netTop(r.crossX) + COURT.ballR * 0.4) { o.net++; continue; }
    const inb = Math.abs(r.x) <= COURT.halfW + 0.02 && r.z < 0.02 && r.z > -COURT.halfL - 0.02;
    if (!inb) { o.out++; continue; }
    o.in++;
    if (r.z > -3.2) { o.short++; if (r.crossY > netTop(r.crossX) + 0.45) o.popup++; }
  }
  return o;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const f = (o) => `in ${(100 * o.in / o.n).toFixed(0)}% net ${(100 * o.net / o.n).toFixed(0)}% out ${(100 * o.out / o.n).toFixed(0)}% | short(z>-3.2) ${(100 * o.short / o.n).toFixed(0)}% popup ${(100 * o.popup / o.n).toFixed(0)}% | speed ${(o.speed / o.n).toFixed(1)} ang ${(o.ang / o.n).toFixed(1)} apex ${(o.apex / o.n).toFixed(2)}`;
  for (const [shot, pw] of [['drive', 0.5], ['drive', 1.0], ['dink', 0.5], ['drop', 0.5]]) {
    console.log(`--- ${shot} pw${pw} dupr ${dupr} z=${Z}`);
    for (const y of [0.2, 0.35, 0.5, 0.65, 0.8, 1.0, 1.2, 1.4, 1.5]) console.log(`y=${y.toFixed(2)}  ${f(sample(shot, y, pw, dupr, N))}`);
  }
}
