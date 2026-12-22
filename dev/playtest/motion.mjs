// Synthetic motion sequences (no sim) -> frame strips for judging footwork / strokes. Output: <outdir>/<scenario>_NN.png (+ sheet via sheet_motion.py)
//   node dev/playtest/motion.mjs <outdir> [scenario,...]   scenarios: split recovery drive lowdink backpedal shuffle
import { launch, ROOT } from './lib.mjs';
import fs from 'node:fs';
const OUT = process.argv[2] || '/tmp/motion';
const want = (process.argv[3] || 'split,recovery,drive,lowdink,backpedal,shuffle').split(',');
fs.mkdirSync(OUT, { recursive: true });
const t = await launch({ width: 960, height: 600, log: true, query: '?adaptive=off' });
const { page } = t;
await page.evaluate(() => { __game.startMatch({ mode: 'singles', scoring: 'rally', opp: 4, seed: 5, autoplay: true }); __game.setReplayEnabled(false); __game.freeze(true); __game.setRender(false); window.__vu = __game.view.update.bind(__game.view); __game.view.update = () => {}; const u = document.getElementById('ui'); if (u) u.style.display = 'none'; });
const SCEN = {
  // returns per-frame {t(sec since start), shots: bool}; spec = {frames, shotEvery, setup(st,t), cam}
  split: { dur: 0.55, setup: (st, tt, p, o) => { p.anim = { name: 'ready', t: tt, side: 'forehand', shot: null }; const sw = tt - 0.05; o.anim = sw >= 0 ? { name: 'drive', t: sw, side: 'forehand', shot: 'drive', tc: 0.18, hit: sw >= 0.18, cy: 0.9 } : { name: 'ready', t: tt, side: 'forehand' }; st.ball.visible = true; st.ball.pos = { x: 0.2, y: 1.0, z: -4.5 + Math.max(0, sw) * 8 }; st.ball.vel = { x: 0, y: 0, z: sw >= 0.18 ? 12 : 0 }; } },
  recovery: { dur: 1.3, setup: (st, tt, p, o) => {
    // 0..0.52 drive stationary at x=2.2, then shuffle left back to x=0 with decel
    const x0 = 2.2;
    if (tt < 0.52) { p.pos = { x: x0, z: 4 }; p.vel = { x: 0, z: 0 }; p.anim = { name: 'drive', t: tt, side: 'forehand', shot: 'drive', tc: 0.18, hit: tt >= 0.18, cy: 0.9 }; }
    else { const u = tt - 0.52, T = 0.7; const s = Math.min(1, u / T); const v = u < T ? 3.4 * (1 - s) * (1 - s * 0.3) * 1.0 + 0.0 : 0; p.vel = { x: -v, z: 0 }; p.anim = { name: v > 0.8 ? 'run' : 'ready', t: u, side: 'forehand' }; }
    st.ball.visible = true; st.ball.pos = { x: 0.5, y: 1.2, z: tt < 0.52 ? 3.4 : 3.4 - (tt - 0.52) * 12 }; },
    integrate: true, x0: 2.2 },
  drive: { dur: 0.7, setup: (st, tt, p) => { p.anim = { name: 'drive', t: tt, side: 'forehand', shot: 'drive', tc: 0.18, hit: tt >= 0.18, cy: 0.9 }; st.ball.visible = true; const u = Math.min(1, tt / 0.18); st.ball.pos = { x: 0.5, y: 0.9, z: tt < 0.18 ? 3.6 - (1 - u) * 2.2 : 3.6 - (tt - 0.18) * 14 }; } },
  lowdink: { dur: 0.7, setup: (st, tt, p) => { p.anim = { name: 'dink', t: tt, side: 'forehand', shot: 'dink', tc: 0.18, hit: tt >= 0.18, cy: 0.25 }; st.ball.visible = true; const u = Math.min(1, tt / 0.18); st.ball.pos = { x: 0.45, y: tt < 0.18 ? 0.25 + (1 - u) * 0.4 : 0.25 + (tt - 0.18) * 2, z: tt < 0.18 ? 3.45 - (1 - u) * 1.5 : 3.45 - (tt - 0.18) * 5 }; } },
  backpedal: { dur: 1.0, setup: (st, tt, p) => { const v = Math.min(2.8, tt * 7); p.vel = { x: 0, z: v }; p.anim = { name: 'run', t: tt, side: 'forehand' }; st.ball.visible = true; st.ball.pos = { x: 0.5, y: 2.4, z: 1.0 }; }, integrate: true },
  shuffle: { dur: 1.0, setup: (st, tt, p) => { const v = Math.min(3.0, tt * 8); p.vel = { x: v, z: 0 }; p.anim = { name: 'run', t: tt, side: 'forehand' }; st.ball.visible = true; st.ball.pos = { x: 4, y: 1.0, z: 3.0 }; }, integrate: true },
};
for (const name of want) {
  const S = SCEN[name]; if (!S) continue;
  const N = 8, frames = Math.round(S.dur * 60);
  const shots = process.env.ALL ? Array.from({ length: frames }, (_, i) => i) : Array.from({ length: N }, (_, i) => Math.round(frames * i / (N - 1 + 0.001)));
  const SETUP = S.setup.toString(), integrate = !!S.integrate;
  await page.evaluate(({ SETUP, integrate }) => {
    const g = __game, v = g.view;
    const st = JSON.parse(JSON.stringify(g.getState()));
    st.players[0].controller = 'human';
    const p = st.players[0], o = st.players[1];
    p.pos = { x: integrate ? 0 : 0, z: 4 }; p.vel = { x: 0, z: 0 }; p.facing = 0;
    o.pos = { x: 0, z: -5 }; o.vel = { x: 0, z: 0 }; o.facing = Math.PI;
    st.phase = 'rally';
    window.__S = { st, setup: eval('(' + SETUP + ')'), integrate };
    window.__fr = 0;
    // fresh view state so the pose smoothers start settled
    for (let i = 0; i < 40; i++) { p.anim = { name: 'ready', t: i / 60, side: 'forehand' }; st.ball.visible = false; __vu(st, 1 / 60); }
  }, { SETUP, integrate });
  let k = 0;
  for (let f = 0; f <= frames; f++) {
    const doShot = shots.includes(f);
    const info = await page.evaluate(({ f, doShot, name, ox }) => {
      const g = __game, v = g.view, { st, setup, integrate } = window.__S, p = st.players[0], o = st.players[1];
      const tt = f / 60;
      if (integrate && f > 0) { p.pos = { x: p.pos.x + p.vel.x / 60, z: p.pos.z + p.vel.z / 60 }; }
      if (name === 'recovery' && f === 0) p.pos = { x: 2.2, z: 4 };
      setup(st, tt, p, o);
      if (name === 'recovery' && f > 0) { p.pos = { x: p.pos.x + p.vel.x / 60, z: p.pos.z + p.vel.z / 60 }; }
      __vu(st, 1 / 60);
      if (!doShot) return null;
      const side = 1;
      const px = p.pos.x, pz = p.pos.z;
      v.setCameraOverride({ position: side ? [px + 3.0, 1.3, pz - 2.4] : [px + 2.6, 1.25, pz + 3.6], target: [px, 0.85, pz], fov: 40 });
      __vu(st, 1e-4); v.render();
      const rr = v._players.get(0); const res = { f, x: px, z: pz, split: rr.split, rootY: rr.P[30], same: window.__prev === rr, spd: rr.speed, fl: rr.first }; window.__prev = rr; return res;
    }, { f, doShot, name });
    if (doShot && process.env.DBG) console.log(JSON.stringify(info));
    if (doShot) { await page.screenshot({ path: `${OUT}/${name}_${String(k++).padStart(2, '0')}.png`, clip: { x: 180, y: 60, width: 600, height: 480 } }); }
  }
  console.log('done', name);
}
await t.close();
