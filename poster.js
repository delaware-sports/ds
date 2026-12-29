// Draws the shareable one-page picture for a tournament: invite, reminder, new date or cancelled.
window.Poster = (() => {
  const W = 1080, H = 1680, RED = '#c8192c', BLUE = '#0a4f9e', INK = '#17131a', BALL = '#ffb000';
  const load = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const HEAD = 'px "Barlow Condensed","Arial Narrow",sans-serif', BODY = 'px Barlow,system-ui,sans-serif';

  // p: { label, title, year, when, time, was, place, note, stats:[[number,word]], rule, link, trophies, off }
  return async function (p) {
    try { await Promise.race([Promise.all(['800 90' + HEAD, '700 40' + BODY].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 2500))]); } catch {}
    const [scene, cups] = await Promise.all([load(p.art || 'smash.jpg'), p.trophies ? load('trophies.jpg') : null]);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const box = (col, l, t, w, h, r = 0) => { x.fillStyle = col; x.beginPath(); x.roundRect(l, t, w, h, r); x.fill(); };
    // Text that shrinks, then wraps, until it fits. Returns the y below it.
    const text = (s, cx, y, max, size, o = {}) => {
      s = String(s || ''); if (!s) return y; const lines = o.lines || 1, min = o.min || 24; let rows;
      for (; ; size -= 2) {
        x.font = (o.w || 800) + ' ' + size + (o.body ? BODY : HEAD); rows = [''];
        for (const word of s.split(/ +/)) { const t = (rows.at(-1) + ' ' + word).trim(); if (x.measureText(t).width <= max || !rows.at(-1)) rows[rows.length - 1] = t; else rows.push(word); }
        if ((rows.length <= lines && rows.every(r => x.measureText(r).width <= max)) || size <= min) break;
      }
      rows = rows.slice(0, lines); x.fillStyle = o.c || '#fff'; x.textAlign = o.a || 'center'; x.textBaseline = 'top';
      for (const r of rows) { x.fillText(r, cx, y, max); if (o.strike) { const w = Math.min(max, x.measureText(r).width); x.fillRect(cx - w / 2, y + size * .42, w, 4); } y += size * 1.08; }
      return y;
    };
    const cover = (im, t, h, fy) => { const s = W / im.width, sh = h / s, sy = Math.max(0, Math.min(im.height - sh, im.height * fy)); x.drawImage(im, 0, sy, im.width, sh, 0, t, W, h); };

    box(RED, 0, 0, W / 2, H); box(BLUE, W / 2, 0, W / 2, H);
    if (scene) { cover(scene, 0, 540, 0); x.save(); x.translate(W / 2, 128); x.rotate(-.06); text(p.word || 'Smash!', 0, -44, 196, 96, { c: RED }); x.restore(); }
    if (p.off) { x.fillStyle = 'rgba(23,19,26,.62)'; x.fillRect(0, 0, W, 540); }
    // name plate
    box(INK, 0, 520, W, 250); box('#fff', 0, 514, W, 8);
    text(p.title, W / 2 - (p.year ? 120 : 0), 566, p.year ? 740 : 980, 158, { min: 50 });
    if (p.year) { box(BALL, 838, 572, 200, 130, 14); x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillStyle = INK; x.font = '800 92' + HEAD; x.fillText(p.year, 938, 642, 176); }
    text(p.rule, W / 2, 718, 1000, 42, { body: 1, w: 700, min: 22 });
    // label, tilted like a sticker
    if (p.label) { x.save(); x.translate(300, 498); x.rotate(-.05); box(p.off ? '#fff' : BALL, -262, -52, 524, 104, 12); text(p.label, 0, -34, 480, 74, { c: INK }); x.restore(); }
    // when | where
    const L = W / 4, R = W * 3 / 4, cw = 490, top = 800, net = 1096;
    let y = text('When', L, top, cw, 32, { body: 1, w: 700 }); y = text(p.when, L, y + 6, cw, 62, { lines: 2, min: 34, strike: p.off });
    y = text(p.time, L, y + 4, cw, 50, { strike: p.off }); if (p.was && !p.off) text('Was ' + p.was, L, y + 6, cw, 30, { body: 1, w: 600, strike: 1 });
    y = text('Where', R, top, cw, 32, { body: 1, w: 700 }); y = text(p.place, R, y + 6, cw, 62, { lines: 2, min: 30, strike: p.off }); text(p.note, R, y + 6, cw, 30, { body: 1, w: 600, lines: 2, min: 24 });
    x.fillStyle = '#fff'; x.fillRect(W / 2 - 3, 770, 6, net - 770);
    // numbers
    if (p.off) { box('#fff', 0, net, W, H - net); text('This tournament will not take place', W / 2, net + 140, 960, 100, { c: INK, lines: 2 }); }
    else {
      box('#fff', 0, net, W, 126); p.stats.forEach(([n, w], i) => { const cx = W * (i + .5) / p.stats.length; text(n, cx, net + 12, 240, 76, { c: i % 2 ? BLUE : RED }); text(w, cx, net + 86, 240, 28, { c: INK, body: 1, w: 600 }); });
      const t = net + 126, h = H - 78 - t;
      if (cups) { const w = h * cups.width / cups.height, cx = (w + W) / 2; box(INK, 0, t, W, h); x.drawImage(cups, 0, t, w, h); text('Six trophies', cx, t + 78, W - w - 50, 96, { c: BALL }); text('One team takes them all home', cx, t + 190, W - w - 70, 54, { lines: 3, min: 40 }); }
      else { box(INK, 0, net + 126, W, H - net - 126); text('Who takes the cup?', W / 2, t + h / 2 - 60, 960, 110); }
    }
    box(INK, 0, H - 78, W, 78); text(p.off ? 'Please let your team know' : 'Live scores: ' + p.link, W / 2, H - 56, 1020, 34, { body: 1, w: 700, min: 20 });
    return new Promise(ok => c.toBlob(ok, 'image/jpeg', .9));
  };
})();
