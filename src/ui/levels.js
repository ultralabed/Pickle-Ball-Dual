// AI strength choices offered in the menus (the sim interpolates the half steps).
export const AI_LEVELS = [3, 3.5, 4, 4.5, 5, 5.5, 6];
export const levelLabel = (v) => v.toFixed(1);
/** a stored / passed-in level -> the nearest offered one; anything unusable becomes `fallback` */
export function normalizeLevel(v, fallback = 4) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < AI_LEVELS[0] || n > AI_LEVELS[AI_LEVELS.length - 1]) return fallback;
  return Math.round(n * 2) / 2;
}
