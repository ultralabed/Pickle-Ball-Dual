// Pose calibration / contact frames by contact height, without the sim: poses a player directly with a given anim.cy.
//   node dev/playtest/heightpose.mjs calib            -> paddle-face position at contact vs cy (snap disabled)
//   node dev/playtest/heightpose.mjs shots [outdir] [anims] [sides] [ys] -> frames at contact (snap disabled) e.g. drive,dink forehand,backhand
import { launch, sleep, ROOT } from './lib.mjs';
import fs from 'node:fs';
const mode = process.argv[2] || 'calib';
const OUT = process.argv[3] || `${ROOT}/dev/shots/heights`;
const anims = (process.argv[4] || 'drive,dink,volley').split(',');
const sides = (process.argv[5] || 'forehand,backhand').split(',');
const ys = (process.argv[6] || '0.25,0.5,0.9,1.2,1.5').split(',').map(Number);
const t = await launch({ width: 960, height: 600, log: true });
const { page } = t;
await page.evaluate(() => { __game.startMatch({ mode: 'singles', scoring: 'rally', opp: 4, seed: 5, autoplay: true }); __game.setReplayEnabled(false); __game.freeze(true); __game.setRender(false); });
await page.evaluate(() => { const u = document.getElementById('ui'); if (u) u.style.display = 'none'; });
const POSE = `(async (a) => {
  const g = __game, v = g.view;
  const st = JSON.parse(JSON.stringify(g.getState()));
  const p = st.players[0];
  p.pos = { x: 0, z: 4 }; p.vel = { x: 0, z: 0 }; p.facing = 0; p.handed = 'R';
  st.players[1].pos = { x: 0, z: -9 };
  st.ball.visible = a.ball === true; st.ball.pos = a.ballPos || { x: 0, y: 5, z: 0 };
  p.anim = { name: a.name, t: a.t ?? 0.18, side: a.side, shot: a.name, tc: 0.18, hit: false, cy: a.cy };
  window.__st = st;
  for (let i = 0; i < 3; i++) v.update(st, 1 / 60);
  const r = v._players.get(0);
  const ch = r.ch;
  ch.root.updateMatrixWorld(true);
  const THREE_V = ch.paddleFace.getWorldPosition(ch.paddleFace.position.clone());
  const hy = ch.headObj ? ch.headObj.getWorldPosition(ch.headObj.position.clone()) : null;
  const hip = ch.J && ch.J.hips ? null : null;
  return { x: THREE_V.x, y: THREE_V.y, z: THREE_V.z, headY: hy && hy.y };
})`;
if (mode === 'anch') {
  const a = await page.evaluate(async () => (await import('/src/render/pose.js')).getStrokeAnchors());
  for (const n in a) for (const sd in a[n]) console.log(n.padEnd(7), sd.padEnd(9), Object.entries(a[n][sd]).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('  '));
} else if (mode === 'calib') {
  for (const name of anims) for (const side of sides) {
    console.log(`--- ${name} ${side}`);
    for (const cy of ys) {
      const r = await page.evaluate(`${POSE}(${JSON.stringify({ name, side, cy })})`);
      console.log(`cy ${cy.toFixed(2)} -> paddle y ${r.y.toFixed(2)} fwd ${(4 - r.z).toFixed(2)} lat ${r.x.toFixed(2)}   dy ${(r.y - cy).toFixed(2)}`);
    }
  }
} else {
  fs.mkdirSync(OUT, { recursive: true });
  const view = process.argv[7] || 'q';   // q = front-right 3/4, s = side
  for (const name of anims) for (const side of sides) for (const cy of ys) {
    await page.evaluate(`${POSE}(${JSON.stringify({ name, side, cy, ball: true, ballPos: { x: 0.35, y: cy, z: 3.2 } })})`);
    await page.evaluate(({ cy, view }) => {
      const v = __game.view;
      const pos = view === 's' ? [3.4, 1.0, 4.0] : [2.9, 1.3, 1.4];
      v.setCameraOverride({ position: pos, target: [0.0, 0.8, 4.0], fov: 42 });
      v.update(window.__st, 1 / 60); v.render();
    }, { cy, view });
    await page.screenshot({ path: `${OUT}/${name}_${side}_${String(Math.round(cy * 100)).padStart(3, '0')}.png`, clip: { x: 160, y: 60, width: 640, height: 480 } });
  }
}
await t.close();
