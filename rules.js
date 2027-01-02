// The tournament format and rules, with no page or database code.
// Rules.make(format) builds the match list and checks for one format.
(function (root) {
  const Sports = typeof module !== 'undefined' && module.exports ? require('./sports.js') : root.Sports;
  // A round: s singles and d doubles worth p points each, every match best of g games. Without g, the championship round is best of 3 and the rest one game.
  const DEFAULT = {
    n: 6,                                         // players per team
    rounds: [{ s: 3, d: 3, p: 1 }, { s: 3, d: 3, p: 2 }, { s: 3, d: 3, p: 3 }, { s: 3, d: 3, p: 4 }, { s: 2, d: 2, p: 5 }],
    max: 2,                                       // singles per player before the championship round, 0 = no limit
    pairs: true,                                  // no doubles pair twice before the championship round
    final: true,                                  // last round is a championship round
    to: 21, by: 2, serve: 5, decider: true
  };
  const int = (v, lo, hi, d) => { v = Math.round(Number(v)); return v >= lo && v <= hi ? v : d; };
  function clean(f) {
    f = f || {}; const D = DEFAULT, yes = (v, d) => typeof v === 'boolean' ? v : d;
    return {
      n: int(f.n, 2, 10, D.n), max: int(f.max, 0, 9, D.max), pairs: yes(f.pairs, D.pairs), final: yes(f.final, D.final),
      ...Sports.scoring(f, 'team'), decider: yes(f.decider, D.decider),
      rounds: (Array.isArray(f.rounds) && f.rounds.length ? f.rounds : D.rounds).slice(0, 8).map((r, i, all) => ({ s: int(r && r.s, 0, 6, 0), d: int(r && r.d, 0, 6, 0), p: int(r && r.p, 1, 20, 1), g: [1, 3, 5, 7].includes(r && +r.g) ? +r.g : yes(f.final, D.final) && i === all.length - 1 && Sports.of(f) === Sports.S.tt ? 3 : 1 }))
    };
  }
  // Why a format cannot be played, in words, or [].
  function check(f) {
    f = clean(f); const out = [], last = f.rounds.length - 1, early = f.final ? f.rounds.slice(0, last) : f.rounds;
    const sum = k => early.reduce((t, r) => t + r[k], 0), s = sum('s'), d = sum('d'), all = f.n * (f.n - 1) / 2;
    f.rounds.forEach((r, i) => { if (!r.s && !r.d) out.push('Round ' + (i + 1) + ' has no matches.'); });
    if (f.max && s > f.max * f.n) out.push(`There are ${s} singles places per team, but ${f.n} players with at most ${f.max} each fill only ${f.max * f.n}.`);
    if (f.pairs && d > all) out.push(`There are ${d} doubles matches, but ${f.n} players make only ${all} different pairs.`);
    if (f.final && f.rounds[last].s && f.rounds[last].d && f.n < 3) out.push('The championship round needs at least 3 players per team.');
    return out;
  }

  function make(format) {
    const f = clean(format), last = f.rounds.length, MATCHES = [], N = Array.from({ length: f.n }, (_, i) => i);
    f.rounds.forEach((r, i) => { for (const kind of ['s', 'd']) for (let n = 1; n <= r[kind]; n++) MATCHES.push({ id: 'r' + (i + 1) + kind + n, round: i + 1, kind, n, pts: r.p, size: kind === 's' ? 1 : 2, final: f.final && i + 1 === last, best: r.g }); });
    const DECIDER = { id: 'tb', round: 0, kind: 's', n: 1, pts: 0, size: 1, tb: true, best: 1 };
    const ALL = MATCHES.concat(DECIDER), total = MATCHES.reduce((t, m) => t + m.pts, 0), need = Math.floor(total / 2) + 1;
    const find = id => ALL.find(m => m.id === id), early = m => !m.final && !m.tb;

    const { won, canEnd, validFinal, deuce, server, wins, tally, validGames } = Sports.core(f);
    const winner = d => d && d.status === 'done' ? (d.sa > d.sb ? 'a' : 'b') : '';
    // Why player i of `team` cannot join match m beside `picked`, or ''.
    function blocked(docs, team, m, i, picked) {
      const others = MATCHES.filter(x => x.id !== m.id), ids = x => (docs[x.id] && docs[x.id][team]) || [];
      if (i >= f.n) return 'Not in the team';
      if (early(m) && m.kind === 's') { if (f.max && others.filter(x => early(x) && x.kind === 's' && ids(x).includes(i)).length >= f.max) return 'Has ' + f.max + ' singles'; }
      else if (early(m)) {
        const p = (picked || []).filter(x => x !== i);
        if (f.pairs && p.length === 1 && others.some(x => early(x) && x.kind === 'd' && ids(x).includes(i) && ids(x).includes(p[0]))) return 'Pair already used';
      } else if (m.final && others.some(x => x.final && x.kind !== m.kind && ids(x).includes(i))) return m.kind === 's' ? 'In doubles' : 'In singles';
      return '';
    }
    // An unplayed singles match where i and this match's pick can trade places.
    function swap(docs, team, m, i) {
      const p = (docs[m.id] && docs[m.id][team]) || [];
      if (!early(m) || m.kind !== 's' || p.length !== 1) return null;
      return MATCHES.find(x => x.id !== m.id && early(x) && x.kind === 's' && docs[x.id] && !docs[x.id].status && (docs[x.id][team] || []).includes(i)) || null;
    }
    // Puts player i of `team` into match `to` in place of player j (-1 for an empty place). Coming from match `from`, j goes there instead.
    // Returns { docs } to save, or { why, who, at } when a lineup rule or a started match is in the way.
    function trade(docs, team, from, i, to, j) {
      const get = k => ((docs[k] || {})[team] || []).slice(), out = {}, a = from ? get(from) : [], b = get(to), size = find(to).size;
      for (const k of [from, to]) if (k && (docs[k] || {}).status) return { why: 'That match has started', who: i, at: k };
      if (from === to) return { docs: {} };
      if (b.includes(i)) return { why: 'Already in this match', who: i, at: to };
      if (from && j >= 0 && a.includes(j)) return { why: 'Already in this match', who: j, at: from };
      if (j >= 0) b[b.indexOf(j)] = i; else if (b.length < size) b.push(i); else return { why: 'This match is full', who: i, at: to };
      out[to] = { ...docs[to], [team]: b };
      if (from) { if (j >= 0) a[a.indexOf(i)] = j; else a.splice(a.indexOf(i), 1); out[from] = { ...docs[from], [team]: a }; }
      const now = { ...docs, ...out };
      for (const k in out) for (const p of out[k][team]) { const why = blocked(now, team, find(k), p, out[k][team]); if (why) return { why, who: p, at: k }; }
      return { docs: out };
    }
    const ready = (docs, m) => ['a', 'b'].every(t => { const p = (docs[m.id] && docs[m.id][t]) || []; return p.length === m.size && p.every(i => !blocked(docs, t, m, i, p)); });

    function standing(docs) {
      const s = { a: 0, b: 0, left: 0, champ: '', tied: false, shared: false };
      for (const m of MATCHES) { const w = winner(docs[m.id]); if (w) s[w] += m.pts; else s.left += m.pts; }
      if (s.a > s.b + s.left) s.champ = 'a';
      else if (s.b > s.a + s.left) s.champ = 'b';
      else if (!s.left) { if (f.decider) { s.tied = true; s.champ = winner(docs.tb); } else s.shared = true; }
      return s;
    }

    // Random legal lineups for every round before the championship round. Spreads matches
    // evenly and keeps players out of two doubles in one round wherever the format allows.
    function draw(rand) {
      rand = rand || Math.random; const out = {}, list = MATCHES.filter(early);
      for (const t of ['a', 'b']) {
        let best = null, low = Infinity;
        for (let k = 0; k < 250 && low > 0; k++) {
          const sing = N.map(() => 0), all = N.map(() => 0), seen = {}, used = new Set(), res = {}; let bad = 0;
          const inRound = (m, i) => seen[m.round + m.kind + i] || 0;
          for (const m of [...list.filter(m => m.kind === 'd'), ...list.filter(m => m.kind === 's')]) {
            const opts = m.kind === 's' ? N.filter(i => !f.max || sing[i] < f.max).map(i => [i])
              : N.flatMap(i => N.slice(i + 1).map(j => [i, j])).filter(p => !f.pairs || !used.has(p.join()));
            const cost = p => p.reduce((c, i) => c + inRound(m, i) * 100 + all[i] * 3, 0) + rand();
            const p = opts.map(p => [cost(p), p]).sort((x, y) => x[0] - y[0])[0]; if (!p) { bad = Infinity; break; }
            for (const i of p[1]) { bad += inRound(m, i) * 100; seen[m.round + m.kind + i] = inRound(m, i) + 1; all[i]++; if (m.kind === 's') sing[i]++; }
            if (m.kind === 'd') used.add(p[1].join());
            res[m.id] = p[1];
          }
          const gap = Math.max(...all) - Math.min(...all); bad += Math.max(0, gap - (all.reduce((x, y) => x + y, 0) % f.n ? 1 : 0)) * 10;
          if (bad < low) { low = bad; best = res; }
        }
        for (const id in best) (out[id] ||= {})[t] = best[id];
      }
      return out;
    }

    function players(docs) {
      const rows = [];
      for (const t of ['a', 'b']) for (const i of N) {
        const p = { t, i, w: 0, l: 0, cup: 0, diff: 0 };
        for (const m of ALL) {
          const d = docs[m.id]; if (!d || !(d[t] || []).includes(i)) continue;
          const w = winner(d); if (!w) continue;
          if (w === t) { p.w++; p.cup += m.pts; } else p.l++;
          const diff = (d.games || []).length ? d.games.reduce((x, g) => x + g[0] - g[1], 0) : d.sa - d.sb;      // points, over every game played
          p.diff += t === 'a' ? diff : -diff;
        }
        rows.push(p);
      }
      return rows.sort((x, y) => y.cup - x.cup || y.w - x.w || y.diff - x.diff || x.l - y.l);
    }
    return { f, N, MATCHES, DECIDER, ALL, total, need, last, find, early, won, canEnd, validFinal, winner, deuce, server, wins, tally, validGames, blocked, swap, trade, ready, standing, draw, players };
  }

  const Rules = { DEFAULT, clean, check, make };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules; else root.Rules = Rules;
})(this);
