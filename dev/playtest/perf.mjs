// Render-cost profiler: autoplay match at quality low / medium / high in phone emulation (software GL, so compare RELATIVE numbers).
// Reports renderer.info (draw calls, triangles, programs, textures, geometries), frame-time breakdown (sim step / view update / render),
// an ablation (what render time drops when crowd / shadows / fence / trees / players / fx are hidden) and memory growth across restarts.
//   node dev/playtest/perf.mjs [--frames=90] [--phone=0] [--only=low] [--shots=DIR] [--ablate=0]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './lib.mjs';
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const FRAMES = +arg('frames', 90), PHONE = arg('phone', '1') !== '0', ONLY = arg('only', ''), SHOTS = arg('shots', ''), ABLATE = arg('ablate', '1') !== '0';
const { srv, url } = await startServer();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const out = {};
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

for (const quality of ['low', 'medium', 'high']) {
  if (ONLY && ONLY !== quality) continue;
  const ctx = await browser.newContext(PHONE ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.goto(url + (PHONE ? '?controls=touch&adaptive=off' : '?adaptive=off'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && window.__game.sim, null, { timeout: 30000 });
  const r = await page.evaluate(async ({ quality, FRAMES, ABLATE }) => {
    const g = __game, v = g.view, ren = v.renderer, info = ren.info, gl = ren.getContext();
    const px = new Uint8Array(4);
    const start = (seed) => { g.startMatch({ mode: 'doubles', scoring: 'sideout', opp: 4, mate: 4, handed: 'R', quality, seed, autoplay: true }); g.setReplayEnabled(false); g.setRender(false); g.freeze(true); g.setAdaptive && g.setAdaptive(false); };
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const memo = () => ({ geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs.length });
    start(7);
    g.stepTicks(240, false);
    const tSim = [], tUpd = [], tRen = [], calls = [], tris = [], lines = [], pts = [];
    const frame = (i, rec = true) => {
      const a = performance.now(); g.stepTicks(2, false);
      const b = performance.now(); v.update(g.getState(), 1 / 60);
      const c = performance.now(); v.render(); sync();
      const d = performance.now();
      if (rec) { tSim.push(b - a); tUpd.push(c - b); tRen.push(d - c); calls.push(info.render.calls); tris.push(info.render.triangles); lines.push(info.render.lines); pts.push(info.render.points); }
      if (g.mode !== 'play') start(100 + i);
    };
    for (let i = 0; i < 20; i++) frame(i, false);
    for (let i = 0; i < FRAMES; i++) frame(i);
    const res = { quality, size: [ren.domElement.width, ren.domElement.height], pr: ren.getPixelRatio(), sim: tSim, upd: tUpd, ren: tRen, calls: Math.round(calls.reduce((a, b) => a + b, 0) / calls.length), callsMax: Math.max(...calls), tris: Math.round(tris.reduce((a, b) => a + b, 0) / tris.length), trisMax: Math.max(...tris), lines: lines[lines.length - 1], points: pts[pts.length - 1], mem: memo() };
    // ablation: render-only time with parts hidden
    if (ABLATE) {
      const sc = v.scene, tm = () => { const t = []; for (let i = 0; i < 25; i++) { const a = performance.now(); v.render(); sync(); t.push(performance.now() - a); } return t.sort((x, y) => x - y)[12]; };
      const abl = { base: tm() };
      const all = []; sc.traverse((o) => { if (o.isMesh || o.isSprite) all.push(o); });
      const crowd = all.filter((o) => o.isInstancedMesh && o.count > 60), trees = all.filter((o) => o.isInstancedMesh && o.count === 26);
      const fence = all.filter((o) => o.material && o.material.alphaTest === 0.3 || (o.material && o.material.map && o.material.map.repeat && o.material.map.repeat.x > 5));
      const plays = [...v._players.values()].map((p) => p.ch.root);
      const hide = (list, f) => { const old = list.map((o) => o.visible); list.forEach((o) => { o.visible = false; }); const t = f(); list.forEach((o, i) => { o.visible = old[i]; }); return t; };
      abl.noCrowd = hide(crowd, tm); abl.noTrees = hide(trees, tm); abl.noFence = hide(fence, tm); abl.noPlayers = hide(plays, tm);
      abl.noSprites = hide(all.filter((o) => o.isSprite), tm);
      const sun = []; sc.traverse((o) => { if (o.isDirectionalLight) sun.push(o); });
      sun.forEach((s) => { s.castShadow = false; }); abl.noShadowCast = tm(); sun.forEach((s) => { s.castShadow = true; });
      const cs = all.filter((o) => o.castShadow); const csOld = cs.map((o) => o.castShadow);
      const plRoots = new Set(plays); let inChar = 0, charTris = 0; for (const o of cs) { let p = o; while (p && !plRoots.has(p)) p = p.parent; if (p) inChar++; }
      sc.traverse((o) => { if (o.isMesh) { let p = o; while (p && !plRoots.has(p)) p = p.parent; if (p) { const gg = o.geometry; charTris += (gg.index ? gg.index.count : gg.attributes.position.count) / 3; } } });
      res.charCasters = inChar; res.charMeshes = plays.length ? all.filter((o) => { let p = o; while (p && !plRoots.has(p)) p = p.parent; return !!p; }).length : 0; res.charTris = charTris;
      res.shadowCasters = cs.length; res.meshes = all.length;
      abl.fenceMeshes = fence.length; abl.crowdInst = crowd.map((c) => c.count).join('+');
      res.abl = abl;
    }
    // memory across restarts
    const m0 = memo(); const growth = [];
    for (let k = 0; k < 4; k++) { start(500 + k); g.stepTicks(120, false); for (let i = 0; i < 6; i++) frame(i, false); growth.push(memo()); }
    res.restart = { before: m0, after: growth[growth.length - 1], series: growth.map((m) => `${m.geometries}/${m.textures}/${m.programs}`) };
    // memory across quality switches + restarts: after the caches are filled, laps must be identical (no leaked geometries / textures / programs)
    const lap = []; const seq = ['low', 'high', 'medium', 'low', 'high', 'medium', 'low', 'high', 'medium'];
    for (const q of seq) { g.startMatch({ mode: 'doubles', scoring: 'sideout', opp: 4, mate: 4, handed: 'R', quality: q, seed: 9, autoplay: true }); g.setReplayEnabled(false); g.setRender(false); g.freeze(true); g.stepTicks(60, false); for (let i = 0; i < 4; i++) frame(i, false); lap.push(`${q}:${info.memory.geometries}/${info.memory.textures}/${info.programs.length}`); }
    start(11); g.stepTicks(30, false); for (let i = 0; i < 3; i++) frame(i, false);   // back to the quality under test
    res.cycle = lap; res.cycleStable = lap.slice(3, 6).every((v, i) => v === lap[i + 6]);   // (lap 1 fills the per-quality body caches; laps 2 and 3 must match)
    return res;
  }, { quality, FRAMES, ABLATE });
  // governor wiring: synthetic slow frames must shrink the canvas, then drop shadows; synthetic fast frames must restore everything
  r.gov = await page.evaluate(() => {
    const g = __game, gv = g.governor, st = () => g.adaptState();
    if (!gv) return null;
    gv.setEnabled(true); gv.rebase(0); g.freeze(false); g.setRender(true);
    const o = { start: st() };
    for (let i = 0; i < 90 * 60; i++) gv.sample(40);
    o.slow = st();
    for (let i = 0; i < 60 * 60 * 3; i++) gv.sample(12);
    o.fast = st(); gv.setEnabled(false); g.view.render();
    return o;
  });
  r.problems = problems;
  if (SHOTS) { await page.evaluate(() => { __game.freeze(false); __game.setRender(true); }); await page.evaluate(() => { __game.settleView(10, 0.1); }); await page.screenshot({ path: `${SHOTS}/${PHONE ? 'phone' : 'desktop'}_${quality}.png` }); }
  out[quality] = r;
  await ctx.close();
}
for (const [q, r] of Object.entries(out)) if (r.gov) {
  const f = (x) => `lvl${x.level} pr${x.pr} ${x.shadow} canvas ${x.view.canvas.join('x')} (px ratio ${x.view.pixelRatio.toFixed(2)})`;
  console.log(`governor ${q}: start [${f(r.gov.start)}] -> slow [${f(r.gov.slow)}] -> fast [${f(r.gov.fast)}]`);
}
console.log(`\n=== ${PHONE ? 'phone 390x844@3x' : 'desktop 1440x900'}, ${FRAMES} frames, swiftshader (relative numbers only) ===`);
console.log('quality  canvas      calls(avg/max)  tris(avg/max)    prog tex geo | sim ms   upd ms   render ms (median / mean)');
for (const [q, r] of Object.entries(out)) {
  console.log(`${q.padEnd(8)} ${r.size.join('x').padEnd(11)} ${`${r.calls}/${r.callsMax}`.padStart(9)} ${`${r.tris}/${r.trisMax}`.padStart(15)} ${String(r.mem.programs).padStart(4)} ${String(r.mem.textures).padStart(3)} ${String(r.mem.geometries).padStart(3)} | ${med(r.sim).toFixed(2).padStart(6)} ${med(r.upd).toFixed(2).padStart(8)} ${med(r.ren).toFixed(1).padStart(8)} / ${mean(r.ren).toFixed(1)}`);
  if (r.abl) console.log('         ablation render ms:', Object.entries(r.abl).map(([k, v]) => `${k}=${typeof v === 'number' ? v.toFixed(1) : v}`).join(' '), `casters=${r.shadowCasters} (in characters ${r.charCasters}) meshes=${r.meshes} (characters ${r.charMeshes}, ${r.charTris} tris)`);
  console.log('         quality cycle geo/tex/prog:', r.cycle.join(' '), r.cycleStable ? '(laps 2 and 3 identical: no growth; lap 1 fills the per-quality character caches)' : '(GROWTH?)');
  console.log('         restart geo/tex/prog:', `${r.mem.geometries}/${r.mem.textures}/${r.mem.programs}`, '->', r.restart.series.join(' , '));
  if (r.problems.length) console.log('         problems:', r.problems.slice(0, 3));
}
await browser.close(); srv.close();
