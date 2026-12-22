// Settings persisted in localStorage (every access wrapped in try/catch: storage can be blocked or full).
import { defaultQuality } from './device.js';
import { normalizeLevel } from './levels.js';

const KEY = 'pickleball3d.settings.v1';
export const DEFAULTS = {
  mode: 'doubles', scoring: 'sideout', opp: 4, mate: 4, handed: 'R', quality: 'high',
  muted: false, voice: true, legend: true, volume: 0.8, tips: true,
  lang: '',   // '' = not chosen yet: the shell picks from navigator.language
};
export function loadSettings() {
  const s = { ...DEFAULTS };
  let storedQuality = false;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw);
      for (const k of Object.keys(DEFAULTS)) if (o && typeof o[k] === typeof DEFAULTS[k]) s[k] = o[k];
      // levels: older saves hold whole numbers (3/4/5/6); accept numeric strings too and snap to the offered half steps
      for (const k of ['opp', 'mate']) if (o && o[k] !== undefined) s[k] = normalizeLevel(o[k], DEFAULTS[k]);
      storedQuality = !!o && ['high', 'medium', 'low'].includes(o.quality);
    }
  } catch (e) { /* storage unavailable */ }
  s.opp = normalizeLevel(s.opp, DEFAULTS.opp);
  s.mate = normalizeLevel(s.mate, DEFAULTS.mate);
  // nothing (valid) stored yet: low on phones, medium on tablets, high on desktop
  if (!storedQuality) s.quality = defaultQuality();
  return s;
}
export function saveSettings(s) {
  try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
}
