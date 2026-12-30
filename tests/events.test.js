const test = require('node:test'), assert = require('node:assert');
const Rules = require('../events.js');
const res = (a, b, games) => ({ a: [a], b: [b], status: 'done', games, sa: games.filter(g => g[0] > g[1]).length, sb: games.filter(g => g[0] < g[1]).length });
const win = w => ({ status: 'done', games: w === 'a' ? [[11, 5], [11, 5], [11, 5]] : [[5, 11], [5, 11], [5, 11]], sa: w === 'a' ? 3 : 0, sb: w === 'a' ? 0 : 3 });

// Plays a whole event: the entrant with the lower number always wins.
function play(X, docs = {}) {
  for (let guard = 0; guard < 500; guard++) {
    const S = X.slots(docs), m = X.MATCHES.find(m => !docs[m.id] && X.known(S[m.id]));
    if (!m) break; docs[m.id] = win(S[m.id][0].e < S[m.id][1].e ? 'a' : 'b');
    assert.notEqual(S[m.id][0].e, S[m.id][1].e);
  }
  return docs;
}
test('the two-team format still works through the same calls', () => {
  assert.equal(Rules.make().total, 80); assert.equal(Rules.typeOf(Rules.clean()), 'team'); assert.equal(Rules.make({}).ev, undefined);
});
test('defaults follow the ITTF laws', () => {
  for (const [id] of Rules.TYPES.slice(1)) { const f = Rules.preset(id); assert.deepEqual([f.to, f.by, f.serve, f.best], [11, 2, 2, 5]); assert.deepEqual(Rules.check(f), []); assert.equal(Rules.typeOf(f), id); }
});
test('knockouts of every size finish with the best entrant, and seeds 1 and 2 in the final', () => {
  for (let n = 2; n <= 32; n++) for (const third of [false, true]) {
    const X = Rules.make({ type: 'ko', n, third }), d = play(X), s = X.standing(d);
    assert.equal(X.MATCHES.length, n - 1 + (third && n >= 4 ? 1 : 0)); assert.equal(s.left, 0, 'n ' + n); assert.deepEqual(s.top.slice(0, 2), [0, 1]);
    if (third && n >= 4) assert.equal(s.top[2], 2);
  }
});
test('round robin: everyone meets once, nobody twice in a round', () => {
  for (let n = 3; n <= 12; n++) {
    const X = Rules.make({ type: 'rr', n }), pairs = new Set(X.MATCHES.map(m => m.seeds.slice().sort((a, b) => a - b).join())); assert.equal(pairs.size, n * (n - 1) / 2);
    X.stages.forEach((_, r) => { const p = X.MATCHES.filter(m => m.stage === r).flatMap(m => m.seeds); assert.equal(new Set(p).size, p.length); });
    assert.deepEqual(X.standing(play(X)).top, [0, 1, 2]);
  }
});
test('groups then knockout: right numbers, and no first-round rematch', () => {
  for (let n = 6; n <= 32; n++) for (let groups = 2; groups <= 8; groups++) for (const adv of [1, 2]) {
    const f = { type: 'gko', n, groups, adv }; if (Rules.check(f).length) continue;
    const X = Rules.make(f), d = play(X), S = X.slots(d), s = X.standing(d); assert.equal(s.left, 0); assert.equal(s.top[0], 0);
    const g = e => X.groups.findIndex(l => l.includes(e));
    for (const m of X.first) if (!m.bye) assert.notEqual(g(S[m.id][0].e), g(S[m.id][1].e), JSON.stringify(f));
  }
  assert.equal(Rules.check({ type: 'gko', n: 8, groups: 4 }).length, 1);
});
test('ids and docs fit what the database accepts', () => {
  for (const f of [{ type: 'gko', n: 32, groups: 8, third: true }, { type: 'ko', n: 32, third: true }, { type: 'rr', n: 12 }]) for (const m of Rules.make(f).MATCHES) assert.match(m.id, /^[a-z0-9]{1,12}$/);
});
test('three-way tie is settled by games, then points', () => {
  const X = Rules.make({ type: 'rr', n: 3 }), d = {}, set = (a, b, games) => { const m = X.MATCHES.find(m => m.seeds.includes(a) && m.seeds.includes(b)); d[m.id] = m.seeds[0] === a ? res(a, b, games) : res(b, a, games.map(g => [g[1], g[0]])); };
  set(0, 1, [[11, 9], [11, 9], [11, 9]]); set(1, 2, [[11, 5], [11, 5], [5, 11], [11, 5]]); set(2, 0, [[11, 9], [9, 11], [11, 9], [9, 11], [11, 9]]);
  assert.deepEqual(X.table(d, 0).map(r => r.e), [0, 2, 1]);          // games 5:3, 4:5, 3:4
  assert.deepEqual(X.table(d, 0).map(r => r.mp), [3, 3, 3]);
});
test('a walkover gives the absent side no match point', () => {
  const X = Rules.make({ type: 'rr', n: 3 }), m = X.MATCHES[0], d = { [m.id]: { status: 'done', wo: true, games: [], sa: 3, sb: 0 } }, t = X.table(d, 0);
  assert.equal(t.find(r => r.e === m.seeds[0]).mp, 2); assert.equal(t.find(r => r.e === m.seeds[1]).mp, 0);
});
test('match scores, serve and locked results', () => {
  const X = Rules.make({ type: 'ko', n: 4 }), m = X.find('k1m1');
  assert(X.validGames(m, [[11, 5], [9, 11], [12, 10], [11, 0]])); assert(!X.validGames(m, [[11, 5], [11, 5]])); assert(!X.validGames(m, [[11, 5], [11, 5], [11, 5], [11, 5]])); assert(!X.validGames(m, [[11, 10], [11, 5], [11, 5]]));
  assert.equal(X.server({ sa: 1, sb: 1, first: 'a' }), 'b'); assert.equal(X.server({ sa: 10, sb: 10, first: 'a' }), 'a'); assert.equal(X.server({ sa: 11, sb: 10, first: 'a' }), 'b');
  const d = { k1m1: win('a') }; assert(!X.locked(d, m)); d.k2m1 = { status: 'live' }; assert(X.locked(d, m));
});
test('a random draw moves entrants but keeps the event whole', () => {
  const X = Rules.make({ type: 'ko', n: 5 }), d = play(X, { order: [3, 1, 4, 0, 2] }); assert.equal(X.standing(d).top[0], 0);
  assert.equal(X.slots({ order: [9, 9] }).k1m2[0].e, 4);
});
test('random doubles pairs: everyone once, kept pairs stay, a lost partner is replaced', () => {
  const names = n => Array.from({ length: n }, (_, i) => 'P' + i), two = p => Array.from({ length: Math.ceil(p.length / 2) }, (_, i) => p.slice(2 * i, 2 * i + 2).sort().join());
  for (let n = 1; n <= 64; n++) { const p = Rules.pairUp(names(n)); assert.deepEqual(p.slice().sort(), names(n).sort()); }
  assert(new Set(Array.from({ length: 40 }, () => two(Rules.pairUp(names(8))).sort().join('|'))).size > 5);
  const old = ['A', 'B', 'C', 'D', 'E', 'F'];
  assert.deepEqual(Rules.pairUp(['A', 'B', 'C', 'X', 'E', 'F'], old), ['A', 'B', 'C', 'X', 'E', 'F']);        // X takes D's place
  assert.deepEqual(two(Rules.pairUp(['A', 'B', 'C', 'E'], old)), ['A,B', 'C,E']);                              // two left alone join up
  const odd = Rules.pairUp(['B', 'C', 'D', 'E', 'F'], old); assert.deepEqual(odd, ['C', 'D', 'E', 'F', 'B']);  // the one alone comes last
});
test('the number of places follows the list, inside the limits', () => {
  assert.equal(Rules.fit(Rules.preset('ko-d'), 11).n, 6); assert.equal(Rules.fit(Rules.preset('ko-s'), 11).n, 11); assert.equal(Rules.fit(Rules.preset('rr-d'), 90).n, 12); assert.equal(Rules.fit(Rules.preset('ko-s'), 0).n, 8);
  for (let c = 1; c <= 64; c++) for (const t of ['gko-s', 'gko-d']) assert.deepEqual(Rules.check(Rules.fit(Rules.preset(t), c)), []);
  assert.deepEqual(Rules.limits(Rules.preset('rr-d')), [6, 24]);
});
test('changing the draw: started matches never change, and the event stays whole', () => {
  let seed = 7; const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  for (const f of [{ type: 'ko', n: 8 }, { type: 'ko', n: 11, third: true }, { type: 'ko', n: 16 }, { type: 'ko', n: 3 }, { type: 'gko', n: 12, groups: 4, adv: 2 }, { type: 'gko', n: 9, groups: 3, adv: 1 }]) { let swaps = 0; for (let run = 0; run < 25; run++) {
    const X = Rules.make(f), d = { feed: {} }, met = {}, spots = Object.values(X.byId).filter(m => m.ko && !m.third).flatMap(m => [[m.id, 0], [m.id, 1]]);
    for (let step = 0; step < 400; step++) {
      for (let k = 0; k < 4; k++) { const feed = X.swapPlaces(d, spots[rnd(spots.length)], spots[rnd(spots.length)]); if (feed) { assert(X.canUse(d, { feed })); d.feed = feed; swaps++; } }
      const S = X.slots(d); for (const id in met) assert.deepEqual(S[id].map(x => x.e), met[id]);
      for (const row of X.layout(d)) { const e = row.flatMap(m => S[m.id]).filter(x => Number.isInteger(x.e)).map(x => x.e); assert.equal(new Set(e).size, e.length); assert.equal(new Set(row).size, row.length); }
      const open = X.MATCHES.filter(m => !d[m.id] && X.known(S[m.id])); if (!open.length) break;
      const m = open[rnd(open.length)]; d[m.id] = win(rnd(2) ? 'a' : 'b'); met[m.id] = S[m.id].map(x => x.e); assert.notEqual(met[m.id][0], met[m.id][1]);
    }
    assert.equal(X.standing(d).left, 0); for (const m of X.MATCHES) if (m.ko && m.ko < X.rounds) assert(X.locked(d, m)); if (Object.keys(d.feed).length) assert(!X.canUse(d, { feed: {} }));
  } assert(swaps > 0); }
});
test('a saved draw that does not add up is ignored', () => {
  const X = Rules.make({ type: 'ko', n: 8 }), S = X.slots({});
  for (const feed of [{ k1m1: [1, 1] }, { k2m1: ['k1m1', 'k1m3'] }, { k1m1: 'x' }, { k3m1: ['k2m1', 'k9m9'] }]) assert.deepEqual(X.slots({ feed }), S);
  const feed = X.swapPlaces({}, ['k2m1', 1], ['k2m2', 0]); assert.deepEqual(feed, { k2m1: ['k1m1', 'k1m3'], k2m2: ['k1m2', 'k1m4'] });
  assert.deepEqual(X.layout({ feed }).at(-1).map(m => m.id), ['k1m1', 'k1m3', 'k1m2', 'k1m4']);
  assert.equal(X.swapPlaces({ k1m1: { status: 'done' } }, ['k1m1', 0], ['k1m2', 0]), null);
});
test('groups and round robins: swapping players and rounds keeps every pairing once and started matches as they were', () => {
  let seed = 11; const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  for (const f of [{ type: 'rr', n: 4 }, { type: 'rr', n: 7 }, { type: 'gko', n: 13, groups: 4, adv: 2 }]) for (let run = 0; run < 25; run++) {
    const X = Rules.make(f), d = {}, met = {}; let swaps = 0;
    const tries = () => { for (let k = 0; k < 5; k++) { const o = X.swapEntrants(d, rnd(f.n), rnd(f.n)); if (o) { d.order = o; swaps++; } const r = X.swapRounds(d, rnd(X.last), rnd(X.last)); if (r) { d.feed = r; swaps++; } } };
    for (let step = 0; step < 400; step++) {
      tries(); const S = X.slots(d); for (const id in met) assert.deepEqual(S[id].map(x => x.e), met[id]);
      const pairs = X.MATCHES.filter(m => m.seeds).map(m => S[m.id].map(x => x.e).sort((a, b) => a - b).join()); assert.equal(new Set(pairs).size, pairs.length);
      if (f.type === 'rr') X.stages.forEach((_, r) => { const e = X.MATCHES.filter(m => m.stage === r).flatMap(m => S[m.id].map(x => x.e)); assert.equal(new Set(e).size, e.length); });
      const open = X.MATCHES.filter(m => !d[m.id] && X.known(S[m.id])); if (!open.length) break;
      const m = open[rnd(open.length)]; d[m.id] = win(rnd(2) ? 'a' : 'b'); met[m.id] = S[m.id].map(x => x.e);
    }
    assert(swaps > 0); assert.equal(X.standing(d).left, 0);
    if (f.type === 'rr') { const T = X.table(d, 0); assert.equal(T.reduce((x, r) => x + r.p, 0), 2 * X.MATCHES.length); assert.equal(X.swapEntrants(d, 0, 1), null); assert.equal(X.swapRounds(d, 0, 1), null); }
  }
});
