const test = require('node:test'), assert = require('node:assert');
const Rules = require('../events.js'), Sports = require('../sports.js');
const core = (sport, type = 'ko-s', more) => Rules.make({ ...Rules.preset(type, sport), ...more });
const all = (X, list, want) => list.forEach(([a, b]) => assert.equal(X.validFinal(a, b), want, a + '-' + b));
test('every sport offers every type, with a playable start', () => {
  for (const [s] of Sports.LIST) for (const [t] of Rules.TYPES) { const f = Rules.preset(t, s), X = Rules.make(f); assert.deepEqual(Rules.check(f), []); assert.equal(Rules.typeOf(f), t); assert.equal(Sports.of(f), Sports.S[s]); assert(X.MATCHES.length); assert.deepEqual(Rules.clean(f), f); assert(Sports.length(f, f.best) && Sports.lines(f, f.best || 1).length); }
});
test('table tennis cup is unchanged', () => { const f = Rules.clean(); assert.deepEqual([f.to, f.by, f.serve, f.sport], [21, 2, 5, undefined]); });
test('badminton: 15, win by 2, capped at 21; or 21 capped at 30', () => {
  const X = core('badminton'); all(X, [[15, 13], [16, 14], [21, 19], [21, 20]], true); all(X, [[15, 14], [22, 20], [17, 14]], false); assert(X.won(21, 20)); assert(!X.won(20, 19));
  const Y = core('badminton', 'ko-s', { to: 21 }); all(Y, [[21, 5], [30, 29], [30, 28]], true); all(Y, [[31, 29], [22, 21]], false);
  assert.equal(X.server({ sa: 2, sb: 1, log: 'aab', first: 'a' }), 'b'); assert.equal(Rules.preset('ko-s', 'badminton').cap, 21);
});
test('tennis sets: 6-4, 7-5, 7-6, not 6-5 or 7-4', () => { const X = core('tennis'); all(X, [[6, 0], [6, 4], [7, 5], [7, 6]], true); all(X, [[6, 5], [7, 4], [8, 6]], false); assert(!X.won(6, 5)); assert(X.won(7, 6)); assert.equal(X.server({ sa: 1, sb: 2, first: 'a' }), 'b'); });
test('pickleball to 11, win by 2, no cap', () => { const X = core('pickleball'); all(X, [[11, 9], [15, 13]], true); all(X, [[11, 10], [15, 12]], false); });
test('carrom to 25, or the leader after 8 boards', () => { const X = core('carrom'); all(X, [[25, 10], [18, 12], [29, 20]], true); all(X, [[18, 18], [26, 25], [40, 3]], false); assert(X.canEnd(18, 12)); assert(!X.canEnd(9, 9)); assert(!X.won(24, 3)); });
test('darts legs and pool racks are races', () => { all(core('darts'), [[3, 0], [3, 2]], true); all(core('darts'), [[2, 1], [4, 2]], false); all(core('pool'), [[5, 4]], true); assert.equal(Sports.length(Rules.preset('ko-s', 'darts'), 1), '501, first to 3 legs'); assert.equal(Sports.length(Rules.preset('team', 'pool')), '8-ball, race to 5'); });
test('wording', () => { assert.equal(Sports.length(Rules.preset('ko-s'), 5), 'best of 5 games to 11'); assert.equal(Sports.length(Rules.preset('ko-d', 'tennis'), 3), 'best of 3 sets to 6 games'); });
