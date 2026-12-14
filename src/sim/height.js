// Contact-height bands and smooth blend factors (shared by the shot planner, the AI and the view).
import { LOW_Y, HIGH_Y, SMASH_Y, HEIGHT_BLEND } from './constants.js';

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function heightBand(y) {
  return y < LOW_Y ? 'low' : y < HIGH_Y ? 'mid' : y <= SMASH_Y ? 'high' : 'overhead';
}

/** Smooth factors, each 0..1: low (1 at the shoelaces, 0 above ~LOW_Y + blend), high (0 below HIGH_Y - blend, 1 near SMASH_Y),
 *  over (0 below SMASH_Y - blend, 1 above SMASH_Y + blend); mid = remainder. */
export function heightBlend(y) {
  const low = 1 - ss(0.2, LOW_Y + HEIGHT_BLEND, y);
  const over = ss(SMASH_Y - HEIGHT_BLEND, SMASH_Y + HEIGHT_BLEND, y);
  const high = ss(HIGH_Y - HEIGHT_BLEND, HIGH_Y + HEIGHT_BLEND, y) * (1 - over);
  const mid = Math.max(0, 1 - low - high - over);
  return { low, mid, high, over };
}
