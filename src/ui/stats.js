// Post-match statistics, built in the shell from the sim's event stream (nothing is added to the sim state). Pure (no DOM).
export const FAULT_TYPES = ['out', 'net', 'kitchen', 'twoBounce', 'serve', 'body'];
export const SHOT_TYPES = ['drive', 'drop', 'dink', 'lob', 'smash'];
const TYPE_OF = { out: 'out', net: 'net', kitchen: 'kitchen', twoBounceRule: 'twoBounce', serveShort: 'serve', serveWrongCourt: 'serve', bodyHit: 'body' };
const FAST = 14.5;   // m/s: an error forced by the opponents = the ball before your shot was a smash or at least this fast

const two = (f) => [f(), f()];
const zeros = (keys) => () => Object.fromEntries(keys.map((k) => [k, 0]));

export function createStats(players) {
  const teamOf = new Map(players.map((p) => [p.id, p.team]));
  const data = {
    rallies: 0, totalHits: 0, longest: 0,
    ralliesWon: [0, 0], aces: [0, 0], winners: [0, 0], unforced: [0, 0], forced: [0, 0], faults: [0, 0], kitchen: [0, 0],
    faultTypes: two(zeros(FAULT_TYPES)), shots: two(zeros(SHOT_TYPES)),
  };
  let prev = null, last = null, fault = null;   // the two latest hits of the rally and its fault
  return {
    data,
    add(e) {
      if (e.type === 'hit') {
        const team = teamOf.get(e.playerId);
        prev = last; last = e.isServe ? { team, shot: 'serve', speed: 0 } : { team, shot: e.shot, speed: e.speed };
        if (e.isServe) { prev = null; return; }
        const k = e.atp ? 'drive' : e.shot;
        if (k in data.shots[team]) data.shots[team][k]++;
      } else if (e.type === 'fault') {
        fault = e;
      } else if (e.type === 'rallyEnd') {
        const w = e.winnerTeam;
        data.rallies++; data.totalHits += e.hits; data.longest = Math.max(data.longest, e.hits); data.ralliesWon[w]++;
        const f = fault;
        if (f && f.reason === 'doubleBounce') {
          data.winners[w]++;                       // nobody reached it (aces included)
          if (e.hits <= 1) data.aces[w]++;
        } else if (f && TYPE_OF[f.reason]) {
          const t = f.team, type = TYPE_OF[f.reason];
          data.faults[t]++; data.faultTypes[t][type]++;
          if (type === 'kitchen') data.kitchen[t]++;
          if (type !== 'body') {                   // a body hit is the other side's shot, not this side's error
            const pressed = (type === 'out' || type === 'net') && last && last.team === t && prev && prev.team !== t &&
              (prev.shot === 'smash' || prev.speed >= FAST);
            (pressed ? data.forced : data.unforced)[t]++;
          }
        }
        prev = last = fault = null;
      }
    },
  };
}

export const averageRally = (d) => (d.rallies ? d.totalHits / d.rallies : 0);
/** "12 · 34%" (count and share of this team's non-serve shots) */
export function mixText(d, team, shot) {
  const all = SHOT_TYPES.reduce((a, k) => a + d.shots[team][k], 0);
  const n = d.shots[team][shot];
  return all ? `${n} · ${Math.round((100 * n) / all)}%` : String(n);
}
