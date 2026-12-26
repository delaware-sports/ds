const test = require('node:test'), assert = require('node:assert');
const R = require('../rules.js');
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
  const s = (sa, sb) => R.server({ sa, sb, first: 'a' }, 5);
  assert.equal(s(4, 0), 'a'); assert.equal(s(3, 2), 'b'); assert.equal(s(5, 5), 'a');
  assert.equal(s(20, 19), 'b'); assert.equal(s(20, 20), 'a'); assert.equal(s(21, 20), 'b'); assert.equal(s(21, 21), 'a');
});
test('every draw is legal and gives each player 2 singles and 4 doubles', () => {
  for (let k = 0; k < 500; k++) {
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
