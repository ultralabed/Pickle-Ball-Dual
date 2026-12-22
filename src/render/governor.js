// Adaptive-quality frame-time governor. Pure logic (no DOM / three), so it is unit-testable and simulated in tests.
//
//   levels (cumulative):  0 full · 1 pixel ratio x0.85 · 2 x0.7 · 3 x0.6 (floor) · 4 shadows redrawn at half rate · 5 shadows off
//
// The user's chosen quality is the CEILING: level 0 is exactly that preset, the governor only ever goes down from it and back up to it.
//   down:  median frame time over a full 3 s window > 22 ms  -> one level down  (> 33 ms: only a 1.5 s window, the phone is plainly struggling)
//   up:    the window median is <= 19 ms (i.e. it keeps up with a 60 Hz display) for 8 s -> try ONE level up
//   no oscillation: after a settle period (window cleared, 1 s ignored) every change needs a fresh window; a trial level that fails (we have to
//   step back down within 45 s of stepping up) is banned for an exponentially growing time (30 s, 90 s, 270 s, max 10 min), so the worst case
//   is one brief dip per ban period instead of a limit cycle.
export const LEVELS = [
  { pr: 1, shadow: 'full' },
  { pr: 0.85, shadow: 'full' },
  { pr: 0.7, shadow: 'full' },
  { pr: 0.6, shadow: 'full' },
  { pr: 0.6, shadow: 'half' },
  { pr: 0.6, shadow: 'off' },
];
export const GOV = { downMs: 22, fastDownMs: 33, windowS: 3, fastWindowS: 1.5, upMs: 19, upHoldS: 8, settleS: 1.0, failWithinS: 45, banS: 30, banMax: 600, maxSampleMs: 250 };

export function createGovernor(apply, opts = {}) {
  const P = { ...GOV, ...opts };
  const maxLevel = LEVELS.length - 1;
  const g = {
    enabled: true, level: 0, t: 0,
    buf: [], head: 0, n: 0,                  // ring buffer of {t, ms}
    since: 0,                                // time of the last level change (window start)
    settleUntil: 0, lastUp: -1e9, upHoldStart: -1,
    bans: new Array(LEVELS.length).fill(0),  // level -> time until which we may not step INTO it again via a recovery
    banCount: new Array(LEVELS.length).fill(0),
    changes: [], median: 0,
    baseMed: 0, capped: false, minMed: Infinity,   // display-cap detection (see below)
  };
  const CAP = 600;
  for (let i = 0; i < CAP; i++) g.buf.push({ t: 0, ms: 0 });

  function windowMedian(t0, tmp) {
    let k = 0;
    for (let i = 0; i < g.n; i++) { const e = g.buf[(g.head - 1 - i + CAP) % CAP]; if (e.t < t0) break; tmp[k++] = e.ms; }
    if (k < 8) return { med: 0, count: k };
    const a = tmp.slice(0, k).sort((x, y) => x - y);
    return { med: a[k >> 1], count: k };
  }
  const tmp = new Float64Array(CAP);
  function setLevel(l, reason) {
    l = Math.max(0, Math.min(maxLevel, l));
    if (l === g.level) return;
    g.changes.push({ t: g.t, from: g.level, to: l, reason, median: g.median });
    if (g.changes.length > 40) g.changes.shift();
    g.level = l; g.since = g.t; g.settleUntil = g.t + P.settleS; g.n = 0; g.upHoldStart = -1;
    apply(LEVELS[l], l);
  }
  // Stepping down again soon after a recovery means the level we tried cannot be held: ban it for a growing time (both down paths).
  function noteFailedTrial() {
    const failed = g.t - g.lastUp < P.failWithinS && g.lastUpTo === g.level;
    if (failed) { g.banCount[g.level] = Math.min(10, g.banCount[g.level] + 1); g.bans[g.level] = g.t + Math.min(P.banMax, P.banS * 3 ** (g.banCount[g.level] - 1)); }
    return failed;
  }
  /** feed one frame's duration (ms, real time between rendered frames). Ignores stalls (tab switch, debugger, long GC). */
  g.sample = (ms, dtSeconds = ms / 1000) => {
    g.t += dtSeconds;
    if (!g.enabled || !(ms > 0) || ms > P.maxSampleMs) return;
    if (g.t < g.settleUntil) return;
    g.buf[g.head] = { t: g.t, ms }; g.head = (g.head + 1) % CAP; g.n = Math.min(CAP, g.n + 1);
    if (g.t - g.lastEval < 0.25) return;   // evaluate 4x / s (the median sorts a copy: keep the per-frame cost at one array write)
    g.lastEval = g.t;
    const span = g.t - Math.max(g.since + P.settleS, g.settleUntil);
    // ---- going down
    const slow = windowMedian(g.t - P.windowS, tmp);
    g.median = slow.med;
    if (slow.med > 0 && span >= P.windowS) g.minMed = Math.min(g.minMed, slow.med);
    // Display cap (Low Power Mode / battery saver hold the screen at 30 Hz, some screens run at 48 / 50 Hz): frame time is then set by
    // the display, not by our load, so lowering quality cannot help. If the whole descent changed nothing, go back up and stay there.
    if (g.capped) return;
    if (g.level === maxLevel && span >= P.windowS && g.baseMed > 0 && slow.med > 0.93 * g.baseMed) {
      g.capped = true; setLevel(0, 'display-capped'); return;
    }
    if (g.level < maxLevel && span >= P.windowS && slow.med > P.downMs) {
      if (g.level === 0) g.baseMed = slow.med;
      setLevel(g.level + 1, noteFailedTrial() ? 'trial-failed' : 'slow'); return;
    }
    if (g.level < maxLevel && span >= P.fastWindowS) {
      const fast = windowMedian(g.t - P.fastWindowS, tmp);
      if (fast.med > P.fastDownMs) { if (g.level === 0) g.baseMed = fast.med; setLevel(g.level + 1, noteFailedTrial() ? 'trial-failed' : 'very-slow'); return; }
    }
    // ---- recovering (slowly, and never into a banned level)
    if (g.level > 0) {
      const upMs = Math.max(P.upMs, Math.min(26, g.minMed * 1.1));   // 'keeps up with the display', whatever its refresh rate
      if (slow.med > 0 && slow.med <= upMs && span >= P.windowS) {
        if (g.upHoldStart < 0) g.upHoldStart = g.t;
        if (g.t - g.upHoldStart >= P.upHoldS && g.t >= g.bans[g.level - 1]) { g.lastUp = g.t; g.lastUpTo = g.level - 1; setLevel(g.level - 1, 'recover'); }
      } else g.upHoldStart = -1;
    }
  };
  g.reset = (extraS = 0) => { g.n = 0; g.head = 0; g.since = g.t; g.settleUntil = g.t + P.settleS + extraS; g.upHoldStart = -1; };
  /** user changed the quality preset, a match restarted, the window resized: forget the history, go back to the preset (the new ceiling). */
  g.rebase = (l = 0) => { g.baseMed = 0; g.bans.fill(0); g.banCount.fill(0); g.lastUp = -1e9; g.lastUpTo = -1; if (g.level !== l) setLevel(l, 'rebase'); else g.reset(); };
  g.setEnabled = (on) => { g.enabled = !!on; g.capped = false; g.minMed = Infinity; if (!on) { g.rebase(0); } };
  g.state = () => ({ enabled: g.enabled, capped: g.capped, level: g.level, ...LEVELS[g.level], medianMs: +g.median.toFixed(2), bans: g.bans.map((b) => Math.max(0, +(b - g.t).toFixed(1))), changes: g.changes.slice(-12) });
  g.lastUpTo = -1; g.lastEval = 0;
  return g;
}
