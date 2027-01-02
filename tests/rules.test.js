const test = require('node:test'), assert = require('node:assert');
const Rules = require('../rules.js'), R = Rules.make();
const win = t => ({ status: 'done', sa: t === 'a' ? 21 : 10, sb: t === 'a' ? 10 : 21 });

test('28 matches, 14 singles, 14 doubles, 80 points', () => {
  assert.equal(R.MATCHES.length, 28);
  assert.equal(R.MATCHES.filter(m => m.kind === 's').length, 14);
  assert.equal(R.MATCHES.reduce((n, m) => n + m.pts, 0), 80);
});
test('game to 21, win by 2', () => {
  assert(!R.won(20, 18)); assert(R.won(21, 19)); assert(!R.won(21, 20)); assert(R.won(22, 20));
  assert(R.validFinal(24, 22)); assert(!R.validFinal(25, 20)); assert(!R.validFinal(21, 20)); assert(!R.validFinal(NaN, 21));
});
test('serve changes every 5, then every point from 20-20', () => {
  const s = (sa, sb) => R.server({ sa, sb, first: 'a' });
  assert.equal(s(4, 0), 'a'); assert.equal(s(3, 2), 'b'); assert.equal(s(5, 5), 'a');
  assert.equal(s(20, 19), 'b'); assert.equal(s(20, 20), 'a'); assert.equal(s(21, 20), 'b'); assert.equal(s(21, 21), 'a');
});
test('every draw is legal and gives each player 2 singles and 4 doubles', () => {
  for (let k = 0; k < 60; k++) {
    const d = R.draw();
    for (const m of R.MATCHES.filter(m => m.round < 5)) assert(R.ready(d, m), m.id);
    for (const t of ['a', 'b']) for (let i = 0; i < 6; i++) {
      const c = kind => R.MATCHES.filter(m => m.round < 5 && m.kind === kind && d[m.id][t].includes(i)).length;
      assert.equal(c('s'), 2); assert.equal(c('d'), 4);
    }
  }
});
test('lineup limits', () => {
  const d = { r1s1: { a: [0] }, r2s1: { a: [0] }, r1d1: { a: [1, 2] }, r5s1: { a: [3] } };
  assert(R.blocked(d, 'a', R.find('r3s1'), 0, [])); assert(!R.blocked(d, 'b', R.find('r3s1'), 0, []));
  assert(R.blocked(d, 'a', R.find('r2d1'), 2, [1])); assert(!R.blocked(d, 'a', R.find('r2d1'), 3, [1]));
  assert(R.blocked(d, 'a', R.find('r5d1'), 3, [])); assert(!R.blocked(d, 'a', R.find('r5s2'), 0, []));
});
test('clinch, tie and decider', () => {
  const d = {}; let a = 0;
  for (const m of R.MATCHES) if (m.round > 1 && a + m.pts <= 40) { d[m.id] = win('a'); a += m.pts; }
  for (const m of R.MATCHES) if (a < 40 && !d[m.id] && a + m.pts <= 40) { d[m.id] = win('a'); a += m.pts; }
  assert.equal(a, 40); assert.equal(R.standing(d).champ, '');
  for (const m of R.MATCHES) d[m.id] ||= win('b');
  const s = R.standing(d); assert.deepEqual([s.a, s.b, s.tied, s.champ], [40, 40, true, '']);
  d.tb = win('b'); assert.equal(R.standing(d).champ, 'b');
  const flip = R.MATCHES.find(m => R.winner(d[m.id]) === 'b'); d[flip.id] = win('a');
  assert.equal(R.standing(d).champ, 'a');
});
test('swapping singles players keeps every lineup legal', () => {
  const d = R.draw(), m = R.find('r1s1'), old = d.r1s1.a[0];
  const i = [0, 1, 2, 3, 4, 5].find(x => x !== old), x = R.swap(d, 'a', m, i);
  d[x.id].a = [old]; d.r1s1.a = [i];
  for (const k of R.MATCHES.filter(k => k.round < 5)) assert(R.ready(d, k));
  d[x.id].status = 'done'; assert.notEqual(R.swap(d, 'a', m, old), x);
});
test('any playable format draws legal lineups', () => {
  let n = 0; const pick = a => a[Math.floor(Math.random() * a.length)];
  while (n < 120) {
    const f = { n: pick([2, 3, 4, 5, 6, 8, 10]), max: pick([0, 1, 2, 3]), pairs: pick([true, false]), final: pick([true, false]), rounds: Array.from({ length: pick([1, 2, 3, 5, 8]) }, () => ({ s: pick([0, 1, 2, 4]), d: pick([0, 1, 3]), p: pick([1, 5]) })) };
    if (Rules.check(f).length) continue; n++;
    const X = Rules.make(f), d = X.draw();
    for (const m of X.MATCHES.filter(X.early)) assert(X.ready(d, m), JSON.stringify(f) + m.id);
  }
});
test('format problems are explained', () => {
  assert.deepEqual(Rules.check(Rules.DEFAULT), []);
  assert.equal(Rules.check({ ...Rules.DEFAULT, n: 5 }).length, 2);
  assert.equal(Rules.check({ rounds: [{ s: 0, d: 0, p: 1 }] }).length, 1);
});
test('other targets: 11 points, win by 1, shared cup', () => {
  const X = Rules.make({ to: 11, by: 2, serve: 2 });
  assert(X.won(11, 9)); assert(!X.won(11, 10)); assert.equal(X.server({ sa: 10, sb: 10, first: 'a' }), 'a'); assert.equal(X.server({ sa: 11, sb: 10, first: 'a' }), 'b');
  const Y = Rules.make({ by: 1, decider: false, rounds: [{ s: 2, d: 0, p: 1 }] });
  assert(Y.won(21, 20)); assert(!Y.validFinal(22, 21));
  assert(Y.standing({ r1s1: win('a'), r1s2: win('b') }).shared);
});
test('dragging a player to another match keeps the lineup rules', () => {
  const X = Rules.make(), D = { r1s1: { a: [0] }, r2s1: { a: [1] }, r3s1: { a: [0] }, r4s1: { a: [2] }, r1d1: { a: [0, 1] }, r2d1: { a: [2, 3] }, r3d1: { a: [0, 2] } };
  assert.deepEqual(X.trade(D, 'a', 'r1s1', 0, 'r2s1', 1).docs, { r2s1: { a: [0] }, r1s1: { a: [1] } });
  assert.equal(X.trade(D, 'a', '', 0, 'r4s1', 2).why, 'Has 2 singles');
  assert.equal(X.trade(D, 'a', '', 1, 'r3d1', 2).why, 'Pair already used');
  assert.equal(X.trade({ ...D, r2s1: { a: [1], status: 'live' } }, 'a', 'r1s1', 0, 'r2s1', 1).why, 'That match has started');
  assert.deepEqual(X.trade(D, 'a', '', 4, 'r1s2', -1).docs, { r1s2: { a: [4] } });
  assert.equal(X.trade(D, 'a', '', 2, 'r2d1', 3).why, 'Already in this match');
});

test('the final is best of 3 for the same 5 points; every other match is one game', () => {
  const X = Rules.make(), fin = X.MATCHES.filter(m => m.final);
  assert.deepEqual(fin.map(m => [m.best, m.pts]), Array(4).fill([3, 5]));
  assert.ok(X.ALL.filter(m => !m.final).every(m => m.best === 1));
  assert.equal(X.total, 80); assert.equal(X.need, 41);
  assert.ok(X.validGames(fin[0], [[21, 10], [15, 21], [22, 20]])); assert.ok(!X.validGames(fin[0], [[21, 10]])); assert.ok(!X.validGames(fin[0], [[21, 10], [21, 9], [21, 8]]));
  const d = { a: [0], b: [0], games: [[21, 10], [15, 21], [22, 20]], sa: 2, sb: 1, status: 'done' };
  assert.equal(X.standing({ [fin[0].id]: d }).a, 5); assert.equal(X.players({ [fin[0].id]: d })[0].diff, 7);
  const mvp = docs => X.players(docs).filter(p => p.w).map(p => [p.t, p.i, p.cup, p.w]), dbl = { ...d, a: [1, 2], b: [1, 2] };
  assert.deepEqual(mvp({ [fin[0].id]: d }), [['a', 0, 5, 1]]);                     // 5 in the MVP race even when all 3 games are played
  assert.deepEqual(mvp({ [fin[2].id]: dbl }), [['a', 1, 5, 1], ['a', 2, 5, 1]]);
  assert.equal(Rules.make({ ...Rules.DEFAULT, final: false }).MATCHES.at(-1).best, 1);
  const Y = Rules.make({ rounds: [{ s: 2, d: 1, p: 1, g: 3 }, { s: 1, d: 1, p: 4, g: 1 }] });
  assert.deepEqual(Y.MATCHES.map(m => [m.best, m.pts]), [[3, 1], [3, 1], [3, 1], [1, 4], [1, 4]]);
});
