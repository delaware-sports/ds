// Singles and doubles events: knockout, round robin, and groups followed by a knockout.
// Extends Rules (rules.js), which on its own covers the two-team Laver Cup style format.
(function (root) {
  const Rules = typeof module !== 'undefined' && module.exports ? require('./rules.js') : root.Rules;
  const Sports = typeof module !== 'undefined' && module.exports ? require('./sports.js') : root.Sports;
  const team = { clean: Rules.clean, check: Rules.check, make: Rules.make };
  const TYPES = [
    ['team', 'Laver Cup style (two teams)'],
    ['ko-s', 'Singles knockout'], ['ko-d', 'Doubles knockout'],
    ['rr-s', 'Singles round robin'], ['rr-d', 'Doubles round robin'],
    ['gko-s', 'Singles groups, then knockout'], ['gko-d', 'Doubles groups, then knockout']
  ];
  const KINDS = { ko: [2, 32], rr: [3, 12], gko: [6, 32] };
  const isEvent = f => !!f && Object.hasOwn(KINDS, f.type || '');
  const typeOf = f => isEvent(f) ? f.type + '-' + (f.mode === 'd' ? 'd' : 's') : 'team';
  const typeName = f => TYPES.find(t => t[0] === typeOf(f))[1];
  // Starting settings for a type in a sport; the scoring comes from sports.js.
  function preset(id, sport = 'tt') {
    if (id === 'team') return team.clean({ sport });
    const [type, mode] = id.split('-');
    return clean({ sport, type, mode, n: { 'ko-s': 8, 'ko-d': 6, 'rr-s': 6, 'rr-d': 4, 'gko-s': 12, 'gko-d': 6 }[id], groups: id === 'gko-s' ? 4 : 2 });
  }
  const int = (v, lo, hi, d) => { v = Math.round(Number(v)); return v >= lo && v <= hi ? v : d; };
  const odd = (v, d) => [1, 3, 5, 7].includes(+v) ? +v : d;
  function clean(f) {
    if (!isEvent(f)) return team.clean(f);
    const [lo, hi] = KINDS[f.type], best = odd(f.best, Sports.of(f).ev.best);
    const o = { type: f.type, mode: f.mode === 'd' ? 'd' : 's', n: int(f.n, lo, hi, 8), best, ...Sports.scoring(f) };
    if (f.type !== 'rr') { o.bestF = odd(f.bestF, best); o.third = f.third === true; }
    if (f.type === 'gko') { o.groups = int(f.groups, 2, 8, 2); o.adv = int(f.adv, 1, 2, 2); }
    return o;
  }
  function check(f) {
    if (!isEvent(f)) return team.check(f);
    f = clean(f);
    return f.type === 'gko' && Math.floor(f.n / f.groups) < 3 ? [`${f.n} ${f.mode === 'd' ? 'pairs' : 'players'} are too few for ${f.groups} groups. Each group needs at least 3.`] : [];
  }

  // Places for a list of names: how many entries it makes, kept inside what the type allows. No names: the number stays.
  const sizeOf = f => f.mode === 'd' ? 2 : 1;
  const limits = f => KINDS[f.type].map(n => n * sizeOf(f));
  function fit(f, count) {
    if (!isEvent(f) || !count) return f; const [lo, hi] = KINDS[f.type], n = Math.min(hi, Math.max(lo, Math.ceil(count / sizeOf(f)))), o = { ...f, n };
    if (f.type === 'gko') o.groups = Math.max(2, Math.min(f.groups, Math.floor(n / 3)));
    return clean(o);
  }
  // Doubles pairs from a list of names, at random. Pairs in `old` whose players are both still listed stay together,
  // and a player whose partner left gets a new one. Returns the names in order: 1 and 2 are the first pair, and so on.
  function pairUp(list, old = [], rnd = Math.random) {
    const mix = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const left = new Set(list), pairs = [];
    for (let i = 0; i < old.length; i += 2) { const p = [old[i], old[i + 1]].filter(x => left.delete(x)); if (p.length) pairs.push(p); }
    const rest = mix([...left]);
    for (const p of pairs) if (p.length < 2 && rest.length) p.push(rest.pop());
    for (let one; (one = pairs.filter(p => p.length < 2)).length > 1;) { const last = one.at(-1); one[0].push(last[0]); pairs.splice(pairs.indexOf(last), 1); }
    while (rest.length) pairs.push(rest.splice(-2));
    return pairs.sort((x, y) => y.length - x.length).flat();          // someone still without a partner comes last
  }

  // Bracket positions for seeds 1..size, so the top seeds can only meet late: 8 -> 1,8,5,4,3,6,7,2.
  function positions(size) { let s = [1]; while (s.length < size) { const n = s.length * 2 + 1; s = s.flatMap((x, i) => i % 2 ? [n - x, x] : [x, n - x]); } return s; }

  function make(format) {
    if (!isEvent(format)) return team.make(format);
    const f = clean(format), { won, canEnd, validFinal, deuce, server } = Sports.core(f);
    const N = Array.from({ length: f.n }, (_, i) => i), G = f.type === 'gko' ? f.groups : f.type === 'rr' ? 1 : 0;
    const MATCHES = [], stages = [], size = f.mode === 'd' ? 2 : 1, letter = g => String.fromCharCode(65 + g);
    const add = m => MATCHES.push({ kind: f.mode, size, best: f.best, ...m });

    // Groups: seeds dealt out in a snake, then everyone in a group plays everyone.
    const groups = Array.from({ length: G }, () => []);
    N.forEach(s => { const row = Math.floor(s / G), c = s % G; if (G) groups[row % 2 ? G - 1 - c : c].push(s); });
    if (G) {
      if (f.type === 'gko') stages.push('Groups');
      groups.forEach((list, g) => {
        const p = list.slice(); if (p.length % 2) p.push(null);
        let k = 0;
        for (let r = 0; r < p.length - 1; r++) {
          if (f.type === 'rr') stages.push('Round ' + (r + 1));
          for (let i = 0; i < p.length / 2; i++) {
            const x = p[i], y = p[p.length - 1 - i];
            if (x !== null && y !== null) add({ id: `g${g + 1}m${++k}`, g, stage: f.type === 'rr' ? r : 0, seeds: r % 2 && !i ? [y, x] : [x, y], label: f.type === 'rr' ? 'Round ' + (r + 1) : `Group ${letter(g)}, match ${k}` });
          }
          p.splice(1, 0, p.pop());
        }
      });
    }

    // Knockout: seeds are the entry order, or the group places.
    const into = f.type === 'ko' ? f.n : f.type === 'gko' ? G * f.adv : 0, byId = {}, first = [];
    let R = 0, quals = [];
    if (into) {
      const P = 2 ** Math.ceil(Math.log2(into)), pos = positions(P); R = Math.log2(P);
      if (f.type === 'gko') {
        const top = groups.map((_, g) => ({ g, place: 0 })), low = f.adv === 2 ? groups.map((_, g) => ({ g, place: 1 })) : [];
        // Turn the runners-up until nobody meets their own group in the first round.
        for (let t = 0; t <= G; t++) {
          quals = top.concat(low);
          let clash = false; for (let i = 0; i < P; i += 2) { const a = quals[pos[i] - 1], b = quals[pos[i + 1] - 1]; if (a && b && a.g === b.g) clash = true; }
          if (!clash) break; low.push(low.shift());
        }
      }
      const base = stages.length;
      for (let r = 1; r <= R; r++) {
        const left = P / 2 ** (r - 1), nm = left === 2 ? 'Final' : left === 4 ? 'Semi-final' : left === 8 ? 'Quarter-final' : 'Round of ' + left;
        stages.push(left === 2 ? 'Final' : left <= 8 ? nm + 's' : nm);
        if (left === 2 && f.third && into >= 4) add({ id: 'k3rd', third: true, ko: r, stage: base + r - 1, label: 'Third place', from: [`k${r - 1}m1`, `k${r - 1}m2`] });
        for (let i = 0; i < left / 2; i++) {
          const id = `k${r}m${i + 1}`, m = { id, ko: r, i, stage: base + r - 1, label: left === 2 ? 'Final' : nm + (left <= 8 ? ' ' : ', match ') + (i + 1) };
          if (left === 2) m.best = f.bestF;
          if (r === 1) { m.pos = [pos[2 * i], pos[2 * i + 1]]; first.push(m); if (Math.max(...m.pos) > into) { m.bye = true; byId[id] = m; continue; } }
          else m.from = [`k${r - 1}m${2 * i + 1}`, `k${r - 1}m${2 * i + 2}`];
          add(m);
        }
      }
    }
    for (const m of MATCHES) byId[m.id] = m;

    const winner = d => d && d.status === 'done' ? (d.sa > d.sb ? 'a' : 'b') : '';
    const need = m => (m.best + 1) / 2;
    const tally = games => (games || []).reduce((t, g) => { t[g[0] > g[1] ? 0 : 1]++; return t; }, [0, 0]);
    // Finished games that make up a whole match: 3-1 is right for best of 5, 2-1 and 4-0 are not.
    function validGames(m, games) {
      const t = [0, 0];
      return games.every((g, i) => { if (!validFinal(g[0], g[1]) || Math.max(...t) >= need(m)) return false; t[g[0] > g[1] ? 0 : 1]++; return true; }) && Math.max(...t) === need(m);
    }
    const order = docs => { const o = docs.order; return Array.isArray(o) && o.length === f.n && N.every(i => o.includes(i)) ? o : N; };

    // Group order by the ITTF method: match points (win 2, loss 1, not played 0), then among those
    // still level only their own matches count: match points, then ratio of games, then of points.
    function table(docs, g) {
      const o = order(docs), sd = seedsOf(docs), who = groups[g].map(s => o[s]), res = [];
      for (const m of MATCHES) if (m.g === g) {
        const d = docs[m.id], w = winner(d); if (!w) continue;
        const [a, b] = sd(m).map(s => o[s]), t = [d.sa, d.sb], p = (d.games || []).reduce((x, y) => [x[0] + y[0], x[1] + y[1]], [0, 0]);
        res.push({ a, b, w, t, p, wo: !!d.wo });
      }
      const sum = (e, list) => list.reduce((x, r) => {
        if (r.a !== e && r.b !== e) return x; const i = r.a === e ? 0 : 1, mine = (r.w === 'a') === !i;
        x.p++; if (mine) x.w++; else x.l++; x.mp += mine ? 2 : r.wo ? 0 : 1; x.gw += r.t[i]; x.gl += r.t[1 - i]; x.pw += r.p[i]; x.pl += r.p[1 - i]; return x;
      }, { e, p: 0, w: 0, l: 0, mp: 0, gw: 0, gl: 0, pw: 0, pl: 0 });
      const ratio = (x, y) => y ? x / y : x ? Infinity : 0;
      const split = (set, list) => {
        if (set.length < 2) return set;
        const inside = list.filter(r => set.includes(r.a) && set.includes(r.b)), S = new Map(set.map(e => [e, sum(e, inside)]));
        for (const key of [s => s.mp, s => ratio(s.gw, s.gl), s => ratio(s.pw, s.pl)]) {
          const v = [...new Set(set.map(e => key(S.get(e))))].sort((x, y) => y - x);
          if (v.length > 1) return v.flatMap(x => split(set.filter(e => key(S.get(e)) === x), list));
        }
        return set;                                        // still level: by draw, here the seeding
      };
      return split(who, res).map(e => sum(e, res));
    }
    const groupDone = (docs, g) => MATCHES.every(m => m.g !== g || winner(docs[m.id]));

    // Where each knockout place is filled from: the normal draw, with the admin's changes (docs.feed) on top.
    // Round 1 places are seeds, later ones are the matches whose winners go there. A round whose changes do not add up is ignored.
    const plain = m => m.pos || m.from, ROUNDS = Array.from({ length: R }, (_, r) => Object.values(byId).filter(m => m.ko === r + 1 && !m.third).sort((a, b) => a.i - b.i));
    function wiring(docs) {
      const w = {}, feed = docs.feed || {};
      for (const ms of ROUNDS) {
        const now = ms.map(m => Array.isArray(feed[m.id]) && feed[m.id].length === 2 ? feed[m.id] : plain(m)), key = l => l.flat().map(String).sort().join();
        const good = key(now) === key(ms.map(plain)) && ms.every((m, k) => !m.pos || now[k].every(Number.isInteger) && !!m.bye === Math.max(...now[k]) > into);
        ms.forEach((m, k) => { w[m.id] = good ? now[k] : plain(m); });
      }
      return w;
    }
    const begun = (docs, id) => !!(docs[id] || {}).status;
    // A place can change only while its match has not started. With a free first round, the next match must not have started either.
    function canMove(docs, id, i, w = wiring(docs)) {
      const m = byId[id]; if (!m || !m.ko || m.third || ROUNDS[m.ko - 1].length < 2 || begun(docs, id)) return false;
      return !m.bye || w[id][i] <= into && !Object.keys(w).some(k => byId[k].ko === 2 && w[k].includes(id) && begun(docs, k));
    }
    // Swaps two places in the same round. Returns the changes to save, or null if that is not allowed.
    function swapPlaces(docs, [x, i], [y, j]) {
      const w = wiring(docs); if (x === y || !canMove(docs, x, i, w) || !canMove(docs, y, j, w) || byId[x].ko !== byId[y].ko) return null;
      const n = {}; for (const k in w) n[k] = w[k].slice(); [n[x][i], n[y][j]] = [n[y][j], n[x][i]];
      const feed = docs.feed && docs.feed.rounds ? { rounds: docs.feed.rounds } : {}; for (const k in n) if (n[k].join() !== plain(byId[k]).join()) feed[k] = n[k]; return feed;
    }
    // Group and round robin matches. In a round robin the admin can swap whole rounds: feed.rounds says which round is played when.
    const inRound = r => MATCHES.filter(m => m.g !== undefined && m.stage === r);
    function roundsOf(docs) { const p = (docs.feed || {}).rounds, n = stages.length; return f.type === 'rr' && Array.isArray(p) && p.length === n && stages.every((_, i) => p.includes(i)) ? p : stages.map((_, i) => i); }
    function seedsOf(docs) { const p = roundsOf(docs); return m => f.type === 'rr' && p[m.stage] !== m.stage ? inRound(p[m.stage])[inRound(m.stage).indexOf(m)].seeds : m.seeds; }
    // Entrants whose group or round robin matches have begun keep their places.
    const fixed = docs => { const o = order(docs), sd = seedsOf(docs); return new Set(MATCHES.filter(m => m.seeds && begun(docs, m.id)).flatMap(m => sd(m).map(s => o[s]))); };
    function swapEntrants(docs, x, y) { const o = order(docs).slice(), no = fixed(docs), i = o.indexOf(x), j = o.indexOf(y); if (!G || i < 0 || j < 0 || i === j || no.has(x) || no.has(y)) return null; [o[i], o[j]] = [y, x]; return o; }
    const openRound = (docs, r) => f.type === 'rr' && !!stages[r] && inRound(r).every(m => !begun(docs, m.id));
    function swapRounds(docs, x, y) { if (x === y || !openRound(docs, x) || !openRound(docs, y)) return null; const p = roundsOf(docs).slice(); [p[x], p[y]] = [p[y], p[x]]; return { ...(docs.feed || {}), rounds: p }; }
    // Whether another draw { order, feed } leaves every started match as it is.
    function canUse(docs, to) { const a = slots(docs), b = slots({ ...docs, ...to }); return MATCHES.every(m => !begun(docs, m.id) || a[m.id].every((x, i) => x.e === b[m.id][i].e)); }
    // The rounds from the final down, each match above the two that feed it.
    function layout(docs) { const w = wiring(docs), rows = R ? [[`k${R}m1`]] : []; for (let r = R; r > 1; r--) rows.push(rows.at(-1).flatMap(id => w[id])); return rows.map(l => l.map(id => byId[id])); }

    // Who plays in each match so far, or a label such as "Winner of Semi-final 1".
    function slots(docs) {
      const o = order(docs), out = {}, wire = wiring(docs), sd = seedsOf(docs), all = G > 0 && f.type === 'gko' && groups.every((_, g) => groupDone(docs, g)), tables = all ? groups.map((_, g) => table(docs, g)) : null;
      const seed = s => {
        if (s > into) return { bye: true };
        if (f.type === 'ko') return { e: o[s - 1] };
        const q = quals[s - 1]; return all ? { e: tables[q.g][q.place].e } : { text: (q.place ? 'Second' : 'Winner') + ' of Group ' + letter(q.g) };
      };
      const via = (id, lose) => {
        const m = byId[id];
        if (m.bye) { const [x, y] = out[id]; return lose ? { bye: true } : x.bye ? y : x; }
        const w = winner(docs[id]); if (!w) return { text: (lose ? 'Loser of ' : 'Winner of ') + m.label };
        return out[id][(w === 'a') !== !!lose ? 0 : 1];
      };
      for (const m of MATCHES) if (m.seeds) out[m.id] = sd(m).map(s => ({ e: o[s] }));
      for (const m of first) out[m.id] = wire[m.id].map(seed);
      for (const m of MATCHES) if (m.from) out[m.id] = (wire[m.id] || m.from).map(id => via(id, m.third));
      return out;
    }
    const known = s => !!s && s.every(x => Number.isInteger(x.e));
    const ready = (docs, m) => known(slots(docs)[m.id]);
    // A result cannot change once a match that depends on it has started.
    const locked = (docs, m) => { const w = wiring(docs); return MATCHES.some(x => (docs[x.id] || {}).status && (m.g !== undefined ? x.ko : (x.from ? w[x.id] || x.from : []).includes(m.id))); };

    function standing(docs) {
      const left = MATCHES.filter(m => !winner(docs[m.id])).length, s = { champ: '', top: [], left, played: MATCHES.length - left };
      if (f.type === 'rr') { if (!left) s.top = table(docs, 0).slice(0, 3).map(r => r.e); }
      else {
        const last = byId[`k${R}m1`], w = winner(docs[last.id]);
        if (w) {
          const S = slots(docs), pick = (id, x) => S[id][(winner(docs[id]) === 'a') === x ? 0 : 1].e;
          s.top = [pick(last.id, true), pick(last.id, false)];
          if (f.third && byId.k3rd && winner(docs.k3rd)) s.top.push(pick('k3rd', true));
        }
      }
      if (s.top.length) s.champ = 'e' + s.top[0];
      return s;
    }
    return { ev: true, f, N, MATCHES, ALL: MATCHES, stages, groups, letter, last: stages.length, people: f.n * size, find: id => MATCHES.find(m => m.id === id), byId, won, canEnd, validFinal, deuce, server, winner, need, tally, validGames, table, groupDone, slots, known, ready, locked, standing, first, rounds: R, wiring, canMove, swapPlaces, swapEntrants, swapRounds, openRound, fixed, canUse, layout };
  }

  Object.assign(Rules, { clean, check, make, TYPES, typeOf, typeName, preset, isEvent, fit, limits, pairUp });
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules;
})(this);
