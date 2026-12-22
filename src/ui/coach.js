// Shot feedback for the human, from a sim `hit` event (contact height + shot). Pure (no DOM): the HUD renders the result.
import { isTouchUI } from './device.js';

export const TIP_TIMES = 3;   // the longer coaching line is shown the first few times per page session

export function createCoach({ touch = isTouchUI } = {}) {
  const seen = {};
  return {
    /** -> null when the shot is unremarkable, else { id, kind: 'warn'|'good', label, tip|null } (label / tip are i18n keys) */
    feedback(e, { isReturn = false } = {}) {
      if (!e || e.type !== 'hit' || e.isServe || e.atp) return null;
      const high = e.heightBand === 'high' || e.heightBand === 'overhead';
      let id = null;
      // a return of serve is taken off the bounce at a natural height, the low-ball penalty does not apply to it
      if (e.heightBand === 'low' && e.shot === 'drive' && !isReturn) id = 'lowDrive';
      else if (high && (e.shot === 'drive' || e.shot === 'smash')) id = 'putAway';
      else if (high && (e.shot === 'drop' || e.shot === 'dink')) id = 'highSoft';
      if (!id) return null;
      seen[id] = (seen[id] || 0) + 1;
      const tip = seen[id] <= TIP_TIMES ? (id === 'lowDrive' && touch() ? 'tip.lowDrive.touch' : `tip.${id}`) : null;
      return { id, kind: id === 'putAway' ? 'good' : 'warn', label: `fb.${id}`, tip };
    },
  };
}
