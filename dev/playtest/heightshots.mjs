// Contact frames by ball height using the real sim: a ball is placed so the human's swing meets it at a chosen height.
//   node dev/playtest/heightshots.mjs [outdir] [shots=drive,dink,volley,drop,lob] [sides=forehand,backhand] [ys=0.25,0.5,0.95,1.3,1.5,1.9]
// Frames: contact -0.08 s, contact, +0.08 s. Prints the paddle-face to ball distance at contact (after snapPaddle).
import { launch, ROOT } from './lib.mjs';
import fs from 'node:fs';
const OUT = process.argv[2] || `${ROOT}/dev/shots/heights`;
const shots = (process.argv[3] || 'drive,dink,volley').split(',');
const sides = (process.argv[4] || 'forehand,backhand').split(',');
const ys = (process.argv[5] || '0.25,0.5,0.95,1.3,1.5,1.9').split(',').map(Number);
const offs = (process.argv[6] || '-0.08,0,0.08').split(',').map(Number);
fs.mkdirSync(OUT, { recursive: true });
const t = await launch({ width: 960, height: 600, log: false });
const { page } = t;
await page.evaluate(() => { const g = __game; g.startMatch({ mode: 'singles', scoring: 'rally', opp: 4, seed: 5, autoplay: false }); g.setReplayEnabled(false); g.freeze(true); g.setRender(false); const u = document.getElementById('ui'); if (u) u.style.display = 'none'; });
let n = 0;
for (const shot of shots) for (const side of sides) for (const cy of ys) {
  const volley = shot === 'volley';
  const info = await page.evaluate(({ shot, side, cy, volley }) => {
    const g = __game, sim = g.sim, s = sim.state, I = s.internal;
    const swing = volley || shot === 'smash' ? 'drive' : shot;
    const pl = s.players[0];
    s.phase = 'rally'; s.phaseTime = 0; I.held = false; I.live = true; I.serveActive = false; I.crossed = true; I.resting = false; I.sp = 0; I.hitSeq++; I.lastHitTime = s.time;
    pl.pos = { x: 1.0, z: 3.4 }; pl.vel = { x: 0, z: 0 }; pl.facing = 0; I.inK[0] = false;
    s.players[1].pos = { x: 0, z: -6 };
    const sgn = side === 'forehand' ? 1 : -1;
    const T = 0.2;
    const C = { x: pl.pos.x + sgn * 0.45, y: cy, z: pl.pos.z - 0.45 };
    const vel = { x: 0, y: 0.5, z: 3.5 };
    const b = s.ball;
    b.pos = { x: C.x - vel.x * T, y: C.y - vel.y * T + 0.5 * 9.81 * T * T, z: C.z - vel.z * T };
    b.vel = { ...vel }; b.bounces = volley ? 0 : 1; b.lastHitBy = 1; b.visible = true; b.landing = null; b.spin = { x: 0, y: 0, z: 0 };
    s.rally.hits = 5; s.rally.twoBounceRemaining = 0;
    for (const p of s.players) I.sw[p.id] = null;
    const start = sim.snapshot();
    let hitTick = -1, hit = null;
    for (let i = 0; i < 160; i++) {
      sim.step(i === 1 ? { 0: { swing, power: 0.6, aim: 0 } } : {});
      const e = sim.drainEvents().find((e) => e.type === 'hit' && e.playerId === 0);
      if (e) { hitTick = s.tick; hit = e; break; }
    }
    window.__start = start; window.__hitTick = hitTick; window.__swing = swing;
    return hitTick < 0 ? null : { hitTick, y: hit.pos.y, band: hit.heightBand, shot: hit.shot, tick0: start.tick };
  }, { shot, side, cy, volley });
  if (!info) { console.log(shot, side, cy, 'NO HIT'); continue; }
  const rows = [];
  for (const off of offs) {
    const r = await page.evaluate((off) => {
      const g = __game, sim = g.sim, v = g.view;
      sim.restore(window.__start);
      const s = sim.state;
      const target = window.__hitTick + Math.round(off * 120);
      let j = 0;
      v.update(JSON.parse(JSON.stringify(s)), 1 / 120);
      while (s.tick < target) {
        sim.step(j === 1 ? { 0: { swing: window.__swing, power: 0.6, aim: 0 } } : {});
        v.onEvents(sim.drainEvents());
        v.update(s, 1 / 120);
        j++;
      }
      const p = s.players[0];
      const tall = s.ball.pos.y > 1.4 || p.anim.name === 'smash';
      v.setCameraOverride({ position: [p.pos.x + (tall ? 3.3 : 2.7), tall ? 1.5 : 1.25, p.pos.z - (tall ? 2.3 : 1.6)], target: [p.pos.x - 0.05, tall ? 1.15 : 0.8, p.pos.z - 0.1], fov: tall ? 46 : 42 });
      v.update(s, 1e-4); v.render();
      const r = v._players.get(0);
      const pf = r.ch.paddleFace.getWorldPosition(r.ch.paddleFace.position.clone());
      return { t: +p.anim.t.toFixed(3), tc: p.anim.tc, hit: p.anim.hit, cy: p.anim.cy, gapY: +(pf.y - s.ball.pos.y).toFixed(2), gapH: +Math.hypot(pf.x - s.ball.pos.x, pf.z - s.ball.pos.z).toFixed(2), snap: +(r.snap || 0).toFixed(2), g0: r.gap ? `dy ${r.gap.dy.toFixed(2)} hd ${r.gap.hd.toFixed(2)}` : '' };
    }, off);
    rows.push(r);
    await page.screenshot({ path: `${OUT}/${shot}_${side}_${String(Math.round(cy * 100)).padStart(3, '0')}_${off >= 0 ? 'p' : 'm'}${Math.abs(Math.round(off * 100))}.png`, clip: { x: 160, y: 60, width: 640, height: 480 } });
  }
  const c = rows[offs.indexOf(0)] || rows[0];
  console.log(`${shot.padEnd(6)} ${side.padEnd(8)} cy ${cy.toFixed(2)} -> hit y ${info.y.toFixed(2)} ${info.band} shot ${info.shot}; at contact paddle-ball gap dy ${c.gapY} horiz ${c.gapH} snap ${c.snap} | pre-snap ${c.g0}`);
  n++;
}
await t.close();
