// What differs between sports. "unit" is what one tap on the umpire screen adds; "part" is what a match is the best of.
//   to: units to win a part   by: winning margin   cap: at this score one ahead is enough (0 = no cap)
//   serve: 'block' changes sides every `every` units, 'win' follows the last scorer, '' is not tracked
//   early: a part may end below its target (carrom, after the last board)   half: change ends in the deciding part
(function (root) {
  const S = {
    tt: { name: 'Table tennis', event: 'Delaware Smash', art: 'smash-photo.jpg', unit: 'point', part: 'game', serve: 'block', serving: 'Serving', half: to => Math.floor(to / 2), ends: true,
      ev: { to: 11, by: 2, every: 2, best: 5 }, team: { to: 21, by: 2, every: 5 }, tos: [7, 11, 15, 21, 25, 31], pick: ['by', 'every'], toText: 'Game to',
      note: 'Starts from the international (ITTF) rules: games to 11, win by 2, serve changes every 2 points. Best of 5 is our starting choice.' },
    badminton: { name: 'Badminton', event: 'Delaware Badminton', art: 'photo-badminton.jpg', unit: 'point', part: 'game', serve: 'win', serving: 'Serving', half: to => Math.ceil(to / 2), ends: true,
      ev: { to: 15, by: 2, best: 3 }, tos: [11, 15, 21], capFor: { 11: 15, 15: 21, 21: 30 }, pick: ['by', 'cap'], toText: 'Game to',
      note: 'Starts from the world (BWF) rules that begin on January 4, 2027: best of 3 games to 15, win by 2, capped at 21. Choose 21 for the earlier format, capped at 30.' },
    pickleball: { name: 'Pickleball', event: 'Delaware Pickleball', art: 'photo-arena.jpg', plain: true, unit: 'point', part: 'game', serve: '', half: to => Math.ceil(to / 2), ends: true,
      ev: { to: 11, by: 2, best: 3 }, tos: [11, 15, 21], pick: ['by'], toText: 'Game to',
      note: 'Starts from the usual USA Pickleball format: best of 3 games to 11, win by 2.' },
    tennis: { name: 'Tennis', event: 'Delaware Tennis', art: 'photo-tennis.jpg', unit: 'game', part: 'set', serve: 'block', serving: 'Serving', ends: true,
      ev: { to: 6, by: 2, every: 1, best: 3 }, tos: [4, 6, 8], capFor: { 4: 5, 6: 7, 8: 9 }, pick: [], toText: 'Games to win a set',
      note: 'Starts from the ITF rules: best of 3 sets to 6 games, win by 2, with a tie-break at 6–6. Tap once for each game won, and count the tie-break as one game.' },
    carrom: { name: 'Carrom', event: 'Delaware Carrom', art: 'photo-arena.jpg', plain: true, unit: 'point', part: 'game', serve: '', early: 'the last board', ends: true,
      ev: { to: 25, by: 1, best: 3 }, tos: [21, 25, 29], pick: [], toText: 'Game to',
      note: 'Starts from the international (ICF) rules: games to 25 points or 8 boards, whichever comes first. Best of 3 is our starting choice.' },
    darts: { name: 'Darts', event: 'Delaware Darts', art: 'photo-arena.jpg', plain: true, unit: 'leg', part: 'set', serve: 'block', serving: 'Throws first',
      ev: { to: 3, by: 1, every: 1, best: 1 }, tos: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], pick: [], toText: 'Legs to win', variants: ['501', '301', '701'], variantText: 'Start from', finish: ', straight start, double to finish',
      note: 'Starts from the world (WDF) game: 501, straight start, double to finish. First to 3 legs is our starting choice. Tap once for each leg won.' },
    pool: { name: 'Pool', event: 'Delaware Pool', art: 'photo-arena.jpg', plain: true, unit: 'rack', part: 'set', serve: 'block', serving: 'Breaks',
      ev: { to: 5, by: 1, every: 1, best: 1 }, tos: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15], pick: [], toText: 'Race to (racks)', variants: ['8-ball', '9-ball', '10-ball'], variantText: 'Game',
      note: 'A race to 5 racks with alternate breaks is our starting choice. Change it to suit your tables and time.' },
    other: { name: 'Other sport', event: 'Delaware Sports Cup', art: 'photo-arena.jpg', plain: true, unit: 'point', part: 'game', serve: '', ends: false,
      ev: { to: 11, by: 2, best: 3 }, tos: [1, 3, 5, 7, 9, 11, 15, 21, 25, 30], pick: ['by'], toText: 'Game to', note: 'Set the scoring to fit your sport.' }
  };
  const LIST = Object.keys(S).map(k => [k, S[k].name]);
  const of = f => S[f && Object.hasOwn(S, f.sport || '') ? f.sport : 'tt'];
  const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : w === 'match' ? 'es' : 's');
  const int = (v, lo, hi, d) => { v = Math.round(Number(v)); return v >= lo && v <= hi ? v : d; };
  const cap1 = s => s[0].toUpperCase() + s.slice(1);

  // The scoring settings of a format, with the sport's own values for anything missing.
  function scoring(f, kind) {
    f = f || {}; const s = of(f), d = { ...s.ev, ...(kind === 'team' ? s.team : null) }, o = {};
    if (s !== S.tt) o.sport = f.sport;
    o.to = int(f.to, 1, 50, d.to); o.by = s.pick.includes('by') ? int(f.by, 1, 2, d.by) : d.by; o.serve = int(f.serve, 1, 10, d.every || 1);
    if (s.capFor) o.cap = s.pick.includes('cap') && f.cap === 0 ? 0 : s.capFor[o.to] || 0;
    if (s.variants) o.variant = s.variants.includes(f.variant) ? f.variant : s.variants[0];
    return o;
  }
  // Decides one part (game, set, or the whole match when it has one part).
  function core(f) {
    const s = of(f), { to, by } = f, cap = f.cap || 0;
    const won = (a, b) => { const m = Math.max(a, b), d = Math.abs(a - b); return (m >= to && d >= by) || (cap > 0 && m >= cap && d >= 1); };
    const canEnd = (a, b) => won(a, b) || (!!s.early && a !== b);
    function validFinal(a, b) {
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false; const m = Math.max(a, b), d = Math.abs(a - b);
      if (s.early) return a !== b && Math.min(a, b) < to && m < to + 12;      // the last board can carry past the target
      return won(a, b) && (m === to || (by > 1 && d === by && (!cap || m <= cap)) || (cap > 0 && m === cap && d < by));
    }
    const deuce = d => by > 1 && d.sa === d.sb && d.sa >= to - 1 && !(cap && d.sa >= cap - 1);
    function server(d) {
      const first = d.first === 'b' ? 'b' : 'a', other = first === 'a' ? 'b' : 'a';
      if (!s.serve) return ''; if (s.serve === 'win') return (d.log || '').slice(-1) || first;
      const n = d.sa + d.sb, at = 2 * (to - 1), late = by > 1 && d.sa >= to - 1 && d.sb >= to - 1;
      return (late ? Math.ceil(at / f.serve) + n - at : Math.floor(n / f.serve)) % 2 ? other : first;
    }
    // Matches of several parts: parts to win, parts won so far, and whether finished parts make up a whole match
    // (3-1 is right for best of 5, 2-1 and 4-0 are not).
    const wins = m => ((m.best || 1) + 1) / 2;
    const tally = games => (games || []).reduce((t, g) => { t[g[0] > g[1] ? 0 : 1]++; return t; }, [0, 0]);
    function validGames(m, games) {
      const t = [0, 0];
      return games.every(g => { if (!validFinal(g[0], g[1]) || Math.max(...t) >= wins(m)) return false; t[g[0] > g[1] ? 0 : 1]++; return true; }) && Math.max(...t) === wins(m);
    }
    return { won, canEnd, validFinal, deuce, server, wins, tally, validGames };
  }
  // "best of 5 games to 11", "best of 3 sets to 6 games", "501, first to 3 legs", "8-ball, race to 5".
  function length(f, best = 1) {
    const s = of(f), v = f.variant ? f.variant + ', ' : '', many = best > 1 ? `best of ${best} ${s.part}s` : '';
    if (s === S.darts) return v + (many ? many + ', ' : '') + 'first to ' + pl(f.to, 'leg');
    if (s === S.pool) return v + (many ? many + ', ' : '') + 'race to ' + f.to;
    return `${many || 'one ' + s.part} to ${f.to}${s.unit === 'point' ? '' : ' ' + s.unit + 's'}`;
  }
  // The same in full sentences, for the Rules tab.
  function lines(f, best, bestF) {
    const s = of(f), out = [cap1(length(f, best)) + (s.finish || '') + '.'];
    if (bestF && bestF !== best) out.push('The final is ' + length(f, bestF) + '.');
    if (f.by > 1) out.push(s === S.tennis ? `A set is won by 2 games. At ${f.to}–${f.to}, a tie-break decides it ${f.to + 1}–${f.to}.` : `Win by ${pl(f.by, s.unit)}. From ${f.to - 1}–${f.to - 1}, play goes on until one side leads by ${f.by}${f.cap ? `, but the first to ${f.cap} wins` : ''}.`);
    if (s === S.carrom) out.push('If nobody has reached the target after 8 boards, the higher score wins the game.');
    if (s === S.tt) out.push(`Serve changes every ${pl(f.serve, 'point')}${f.by > 1 ? `, and every point from ${f.to - 1}–${f.to - 1}` : ''}.`);
    if (s === S.badminton) out.push('Whoever wins the rally scores and serves next.');
    if (s === S.pickleball) out.push('Agree before play whether only the serving side can score, or every rally counts.');
    if (s === S.tennis) out.push('Serve changes after every game.');
    if (s === S.darts) out.push('Players take turns to throw first in each leg.');
    if (s === S.pool) out.push('Players take turns to break.');
    if (best > 1 && s.ends) out.push(`Change ends after each ${s.part}${s.half ? `, and when someone reaches ${s.half(f.to)} in a deciding ${s.part}` : ''}.`);
    return out;
  }
  const Sports = { S, LIST, of, scoring, core, length, lines, pl, cap1 };
  if (typeof module !== 'undefined' && module.exports) module.exports = Sports; else root.Sports = Sports;
})(this);
