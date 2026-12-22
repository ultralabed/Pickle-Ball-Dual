// AI play styles: multipliers on PROF fields plus target-choice tendencies. Styles are tuned to leave overall strength unchanged.
export const STYLES = ['allround', 'banger', 'dinker', 'lobber'];

const MUL = {
  allround: {},
  banger: { speedUp: 1.45, smash: 1.12, highAtk: 1.08, driveBack: 1.3, dinkP: 0.75, dropVsNet: 0.8, third: 0.8, lowDrive: 1.8, serveDrive: 1.6, lobP: 0.6 },
  dinker: { speedUp: 0.55, dinkP: 1.15, dropVsNet: 1.2, third: 1.2, driveBack: 0.7, lowDrive: 0.5, serveDrive: 0.4, volleyNear: 1.05, lobP: 0.7 },
  lobber: { lobP: 2.4, lob3: 2.2, driveBack: 0.9, speedUp: 0.85, dinkP: 0.9, third: 0.9, serveDrive: 0.6 },
};
// Target tendencies: body = chance to aim a drive/speed-up at the opponent's body, corner = chance to aim a soft shot at the far corner.
export const TARGET = {
  allround: { body: 0, corner: 0, wide: 0 },
  banger: { body: 0.25, corner: 0, wide: 0.1 },
  dinker: { body: 0, corner: 0.25, wide: 0 },
  lobber: { body: 0, corner: 0, wide: 0.15 },
};

const PCAP = new Set(['third', 'dropVsNet', 'dinkP', 'driveBack', 'smash', 'highAtk', 'volleyNear', 'lowDrive', 'speedUp', 'serveDrive', 'lobP', 'lob3']);

export function styleProf(prof, style, dupr = 4) {
  const m = MUL[style];
  if (!m) return prof;
  const r = { ...prof };
  // styles are slightly less pronounced for top players (keeps strength even across levels)
  const k0 = dupr >= 5 ? (style === "banger" ? 0.5 : 0.65) : 1;
  for (const k of Object.keys(m)) if (k in r) { const f = 1 + (m[k] - 1) * k0; r[k] = PCAP.has(k) ? Math.min(0.98, r[k] * f) : r[k] * f; }
  return r;
}

// Deterministic style from (seed, id) without touching the sim RNG stream.
export function styleFor(seed, id) {
  let h = (Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(id + 1, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
  return STYLES[(h >>> 0) % STYLES.length];
}
