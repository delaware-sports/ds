// Delaware Table Tennis Cup: the format and rules, with no page or database code.
// Loaded by index.html as window.Rules and by the tests through require().
(function (root) {
  const PTS = [0, 1, 2, 3, 4, 5];
  const MATCHES = [];
  for (let r = 1; r <= 5; r++)
    for (const kind of ['s', 'd'])
      for (let n = 1; n <= (r === 5 ? 2 : 3); n++)
        MATCHES.push({ id: 'r' + r + kind + n, round: r, kind, n, pts: PTS[r], size: kind === 's' ? 1 : 2 });
  const DECIDER = { id: 'tb', round: 6, kind: 's', n: 1, pts: 0, size: 1 };
  const find = id => id === 'tb' ? DECIDER : MATCHES.find(m => m.id === id);

  // To 21, win by 2.
  const won = (a, b) => Math.max(a, b) >= 21 && Math.abs(a - b) >= 2;
  // A score the match could really have ended on: 21-19 or 24-22, but not 25-20.
  const validFinal = (a, b) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 &&
    won(a, b) && (Math.max(a, b) === 21 || Math.abs(a - b) === 2);

  const winner = d => d && d.status === 'done' ? (d.sa > d.sb ? 'a' : 'b') : '';

  // Which side serves: blocks of `every` points, then every point from 20-20.
  function server(d, every) {
    const n = d.sa + d.sb, first = d.first || 'a', other = first === 'a' ? 'b' : 'a';
    const turn = d.sa >= 20 && d.sb >= 20 ? n - 40 : Math.floor(n / every);
    return turn % 2 ? other : first;
  }

  // Why player i of `team` cannot join match m beside `picked`, or ''.
  function blocked(docs, team, m, i, picked) {
    const others = MATCHES.filter(x => x.id !== m.id);
    const ids = x => (docs[x.id] && docs[x.id][team]) || [];
    if (m.round <= 4 && m.kind === 's') {
      if (others.filter(x => x.round <= 4 && x.kind === 's' && ids(x).includes(i)).length >= 2) return 'Has 2 singles';
    } else if (m.round <= 4) {
      const p = (picked || []).filter(x => x !== i);
      if (p.length === 1 && others.some(x => x.round <= 4 && x.kind === 'd' && ids(x).includes(i) && ids(x).includes(p[0]))) return 'Pair already used';
    } else if (m.round === 5) {
      if (others.some(x => x.round === 5 && x.kind !== m.kind && ids(x).includes(i))) return m.kind === 's' ? 'In R5 doubles' : 'In R5 singles';
    }
    return '';
  }

  // In rounds 1-4 singles, an unplayed match where i and this match's pick can trade places.
  function swap(docs, team, m, i) {
    const p = (docs[m.id] && docs[m.id][team]) || [];
    if (m.round > 4 || m.kind !== 's' || p.length !== 1) return null;
    return MATCHES.find(x => x.id !== m.id && x.round <= 4 && x.kind === 's' && docs[x.id] && !docs[x.id].status && (docs[x.id][team] || []).includes(i)) || null;
  }

  const ready = (docs, m) => ['a', 'b'].every(t => {
    const p = (docs[m.id] && docs[m.id][t]) || [];
    return p.length === m.size && p.every(i => !blocked(docs, t, m, i, p));
  });

  function standing(docs) {
    const s = { a: 0, b: 0, left: 0, champ: '', tied: false };
    for (const m of MATCHES) { const w = winner(docs[m.id]); if (w) s[w] += m.pts; else s.left += m.pts; }
    if (s.a > s.b + s.left) s.champ = 'a';
    else if (s.b > s.a + s.left) s.champ = 'b';
    else if (!s.left) { s.tied = true; s.champ = winner(docs.tb); }
    return s;
  }

  // Lineups for rounds 1-4. Doubles use four rounds of a six-player round robin, so
  // no pair repeats and everyone plays doubles every round; singles alternate by trio.
  function draw(rand) {
    rand = rand || Math.random;
    const mix = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const out = {};
    for (const t of ['a', 'b']) {
      const o = mix([0, 1, 2, 3, 4, 5]);
      for (let r = 1; r <= 4; r++) {
        const singles = mix(r % 2 ? o.slice(0, 3) : o.slice(3));
        const pairs = mix([[5, r % 5], [(r + 1) % 5, (r + 4) % 5], [(r + 2) % 5, (r + 3) % 5]]);
        for (let n = 1; n <= 3; n++) {
          (out['r' + r + 's' + n] ||= {})[t] = [singles[n - 1]];
          (out['r' + r + 'd' + n] ||= {})[t] = pairs[n - 1].map(i => o[i]);
        }
      }
    }
    return out;
  }

  function players(docs) {
    const rows = [];
    for (const t of ['a', 'b']) for (let i = 0; i < 6; i++) {
      const p = { t, i, w: 0, l: 0, cup: 0, diff: 0, singles: 0 };
      for (const m of MATCHES.concat(DECIDER)) {
        const d = docs[m.id]; if (!d || !(d[t] || []).includes(i)) continue;
        if (m.kind === 's' && m.round <= 4) p.singles++;
        const w = winner(d); if (!w) continue;
        if (w === t) { p.w++; p.cup += m.pts; } else p.l++;
        p.diff += t === 'a' ? d.sa - d.sb : d.sb - d.sa;
      }
      rows.push(p);
    }
    return rows.sort((x, y) => y.cup - x.cup || y.w - x.w || y.diff - x.diff || x.l - y.l);
  }

  const Rules = { MATCHES, DECIDER, find, won, validFinal, winner, server, blocked, swap, ready, standing, draw, players };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules; else root.Rules = Rules;
})(this);
