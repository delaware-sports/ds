{
const R = window.Rules, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const COLS = ['settings', 'teams', 'matches'];

/* ---------- data: `server` is what the database last said, `mine` is edits still on their way ---------- */
const server = {}, mine = {}, heard = {};
let backend = null, canWrite = true, note = '', sending = false, late = false;
const ready = () => COLS.every(c => heard[c]);
const doc = path => path in mine ? mine[path] : server[path];
const matches = () => { const o = {}; for (const m of [...R.MATCHES, R.DECIDER]) { const d = doc('matches/' + m.id); if (d) o[m.id] = d; } return o; };

function put(path, data) {               // data null deletes the document
  if (!ready() || !canWrite) return toast(ready() ? 'Sign in as a scorer to change this.' : 'Still connecting.');
  mine[path] = data; draw(); send();
}
async function send() {                  // one write at a time; quick taps collapse into the latest state
  if (sending) return; sending = true;
  for (let path, tries = 0; (path = Object.keys(mine)[0]);) {
    const data = mine[path];
    try {
      await backend.write(path, data); tries = 0;
      if (mine[path] === data) { if (practice) server[path] = data || undefined; delete mine[path]; }
      else { const v = mine[path]; delete mine[path]; mine[path] = v; }
    } catch (e) {
      const out = e.message === 'signed_out', bad = e.status >= 400 && e.status < 500 && e.status !== 429;
      if (!bad && ++tries < 6) { await new Promise(r => setTimeout(r, 600 * tries + Math.random() * 400)); continue; }
      for (const k in mine) delete mine[k];
      if (out) setMe(null);
      toast(out ? 'Please sign in again. The last change was not saved.' : 'That did not save. The board shows the last saved score.'); tries = 0;
    }
  }
  sending = false; draw();
}
function receive(col, rows, fresh) {
  for (const k in server) if (k.startsWith(col + '/')) delete server[k];
  for (const [id, d] of rows) server[col + '/' + id] = d;
  if (fresh) { heard[col] = true; if (ready()) late = false; }
  draw();
}

/* ---------- Supabase: anyone reads, only a signed-in scorer writes (see supabase/setup.sql) ---------- */
const SB = window.LCTT, revs = {}, SCORERS = { red1: ['a', 1], red2: ['a', 2], blue1: ['b', 1], blue2: ['b', 2] };
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch {} } };
let me = null, practice = false, lastGood = 0;

async function api(path, body) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 10000);
  try {
    const res = await fetch(SB.url + '/rest/v1/' + path, { method: body ? 'POST' : 'GET', cache: 'no-store', signal: stop.signal, headers: { apikey: SB.key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const out = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error((out && out.message) || 'HTTP ' + res.status), { status: res.status, code: out && out.code });
    return out;
  } finally { clearTimeout(t); }
}
function take(rows) {                    // keep only rows newer than what is already shown
  for (const x of rows) if (x && x.path && !(revs[x.path] >= x.rev)) { revs[x.path] = x.rev; server[x.path] = x.data || undefined; }
}
async function refresh() {
  try {
    take(await api('lctt_docs?select=path,data,rev'));
    lastGood = Date.now(); late = false; for (const c of COLS) heard[c] = true;
  } catch (e) {
    if (e.code === 'PGRST205' || e.code === '42P01') return startPractice();
    if (Date.now() - lastGood > 25000 || !ready()) late = true;
  }
  draw();
}
function setMe(v) {
  me = v; store.set('lctt_scorer', v); canWrite = !!v;
  note = v ? 'Signed in as ' + COLOR[SCORERS[v.name][0]] + ' scorer ' + SCORERS[v.name][1] + '.' : 'You are watching live.';
}
function startPractice() {               // the database has not been set up yet
  practice = canWrite = true; note = 'Practice mode: scores stay on this device until the live database is set up.';
  const load = () => { const all = store.get('lctt') || {}; for (const c of COLS) receive(c, Object.entries(all).filter(([k]) => k.startsWith(c + '/')).map(([k, v]) => [k.split('/')[1], v]), true); };
  backend = { async write(p, d) { const all = store.get('lctt') || {}; if (d) all[p] = d; else delete all[p]; store.set('lctt', all); } };
  addEventListener('storage', load); load();
}
async function connect() {
  const saved = store.get('lctt_scorer'); setMe(saved && SCORERS[saved.name] ? saved : null); draw();
  backend = { async write(path, data) { take([{ path, data, rev: await api('rpc/lctt_write', { p_token: me && me.token, p_path: path, p_data: data }) }]); } };
  await refresh(); if (practice) return;
  setInterval(() => { if (!document.hidden) refresh(); }, 10000);      // safety net under the instant updates
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  addEventListener('online', refresh);
  const js = document.createElement('script');
  js.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
  js.onload = () => window.supabase.createClient(SB.url, SB.key, { auth: { persistSession: false } }).channel('lctt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'lctt_docs' }, x => { take([x.new]); draw(); })
    .subscribe(state => { if (state === 'SUBSCRIBED') refresh(); });
  document.head.append(js);
}

/* ---------- names and small pieces ---------- */
const COLOR = { a: 'Red', b: 'Blue' };
const team = t => doc('teams/' + t) || {};
const tname = t => team(t).name || 'Team ' + COLOR[t];
const pname = (t, i) => (team(t).players || [])[i] || COLOR[t] + ' ' + (i + 1);
const names = (t, d, m) => d && d[t] && d[t].length ? d[t].map(i => pname(t, i)).join(' & ') : (m.kind === 's' ? 'Player' : 'Pair') + ' to be picked';
const every = () => (doc('settings/cup') || {}).serve || 5;
const title = m => m.round === 6 ? 'Deciding singles' : (m.round === 5 ? 'Championship ' : 'Round ' + m.round + ' ') + (m.kind === 's' ? 'singles ' : 'doubles ') + m.n;
const worth = m => m.round === 6 ? 'Winner takes the cup' : m.pts + (m.pts === 1 ? ' point' : ' points');
const off = () => canWrite && ready() ? '' : ' disabled';
let toastT; function toast(s) { $('toast').textContent = s; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', 4500); }

function card(m, D) {
  const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live';
  const side = t => `<div class="side ${t} ${w && w !== t ? 'lost' : ''}"><i></i><span>${esc(names(t, d, m))}</span><span class="num">${d.status ? d['s' + t] : ''}</span></div>`;
  const acts = !canWrite ? '' : live ? `<button class="btn main" id="go-${m.id}" data-go="score-${m.id}"${off()}>Keep scoring</button>`
    : w ? `<button class="btn" id="go-${m.id}" data-go="final-${m.id}"${off()}>Fix result</button>`
    : `<button class="btn" id="ln-${m.id}" data-go="lineup-${m.id}"${off()}>Lineup</button><button class="btn main" id="go-${m.id}" data-act="start" data-m="${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Start match</button>`;
  return `<article class="m ${live ? 'live' : ''}"><div class="top"><b>${title(m)}</b><span>${live ? 'Live now' : w ? 'Won by ' + esc(tname(w)) : worth(m)}</span></div>${side('a')}${side('b')}${acts && `<div class="row">${acts}</div>`}</article>`;
}

/* ---------- views ---------- */
function story(s, D) {
  if (late && !ready()) return 'Live scores cannot be reached yet. Still trying.';
  if (!ready()) return 'Loading the live scores';
  if (s.champ) return esc(tname(s.champ)) + (s.left ? ' have clinched the cup' : ' win the cup');
  if (s.tied) return 'Level at 40. One singles match decides it.';
  if (s.a + s.b === 0) return Object.values(D).some(d => d.status === 'live') ? 'The first match is under way' : 'First to 41 points wins the cup';
  if (s.a === s.b) return 'All square with ' + s.left + ' points left';
  const t = s.a > s.b ? 'a' : 'b';
  return `${esc(tname(t))} lead by ${Math.abs(s.a - s.b)} and need ${41 - s[t]} more`;
}
const who = () => !ready() ? '' : `<div class="row who-am"><span class="dim">${late ? 'Connection lost. Showing the last scores received and trying again.' : esc(note)}</span>${practice ? '' : me ? '<button class="btn" id="out" data-act="signout">Sign out</button>' : '<button class="btn" id="in" data-go="signin">Scorer sign in</button>'}</div>`;
const V = {
  board(D) {
    const s = R.standing(D), live = [...R.MATCHES, R.DECIDER].filter(m => (D[m.id] || {}).status === 'live');
    const done = R.MATCHES.filter(m => R.winner(D[m.id])).sort((x, y) => (D[y.id].at || 0) - (D[x.id].at || 0)).slice(0, 4);
    const round = (R.MATCHES.find(m => !R.winner(D[m.id])) || { round: 5 }).round;
    const next = R.MATCHES.filter(m => m.round === round && !(D[m.id] || {}).status).slice(0, 2);
    const bits = s.champ ? Array.from({ length: 26 }, (_, i) => `<span class="bit" style="left:${(i * 37) % 100}%;animation-delay:-${(i * 0.41) % 3.4}s"></span>`).join('') : '';
    const rows = [1, 2, 3, 4, 5].map(r => {
      const ms = R.MATCHES.filter(m => m.round === r); let a = 0, b = 0;
      const pips = ms.map(m => { const d = D[m.id], w = R.winner(d); if (w === 'a') a += m.pts; if (w === 'b') b += m.pts;
        return `<a class="${w || (d && d.status) || ''}" href="#round-${r}" aria-label="${title(m)}${w ? ', won by ' + esc(tname(w)) : d && d.status ? ', live' : ', to play'}">${m.kind.toUpperCase()}${m.n}</a>`; }).join('');
      return `<div class="rd"><span><b>${r === 5 ? 'Final' : 'Round ' + r}</b><br><span class="dim">${r} each</span></span><div class="pips">${pips}</div><span><span class="at">${a}</span> – <span class="bt">${b}</span></span></div>`;
    }).join('');
    const prize = `<figure class="mem prize"><img src="trophies.jpg" width="1400" height="1044" ${s.champ ? '' : 'loading="lazy"'} alt="Six gold table tennis trophies engraved Delaware Smash 2027 Champion, with a tall cup in the middle"><figcaption><h2>${s.champ ? esc(tname(s.champ)) + ' take these home' : 'This year’s trophies'}</h2><p>${s.champ ? 'Congratulations, champions.' : 'Six trophies are waiting for the 2027 champions.'}</p></figcaption></figure>`;
    return `<div class="table"><section class="half a"><h2>${esc(tname('a'))}</h2><div class="num">${s.a}</div></section><section class="half b"><h2>${esc(tname('b'))}</h2><div class="num">${s.b}</div></section><div class="net"></div>${bits}<h1>Delaware Table Tennis Cup</h1><p class="say ${s.champ ? 'win' : ''}">${story(s, D)}</p></div>${s.champ ? prize : ''}
    <div class="wrap">${who()}
    ${s.tied ? `<section><h2>The decider</h2><div class="list" style="margin-top:14px">${card(R.DECIDER, D)}</div></section>` : ''}
    ${live.some(m => m.round < 6) ? `<section><h2>On the tables</h2><div class="list" style="margin-top:14px">${live.filter(m => m.round < 6).map(m => card(m, D)).join('')}</div></section>` : ''}
    <section class="race"><div role="img" aria-label="${s.a} to ${s.b} of 80 points"><i class="a" style="width:${s.a / .8}%"></i><i class="b" style="width:${s.b / .8}%"></i><b></b></div><p class="dim">Pass the middle line to win. ${s.left} of 80 points still to play for.</p></section>
    <section class="rounds"><h2>Round by round</h2>${rows}</section>
    ${done.length ? `<section><h2>Latest results</h2><div class="list" style="margin-top:14px">${done.map(m => card(m, D)).join('')}</div></section>` : ''}
    ${next.length && ready() ? `<section><h2>Up next</h2><div class="list" style="margin-top:14px">${next.map(m => card(m, D)).join('')}</div></section>` : ''}</div>${s.champ ? '' : prize}
    <figure class="mem"><img src="memories.jpg" width="1400" height="1050" loading="lazy" alt="Cartoon of the group around a table tennis table with four gold trophies"><figcaption><h2>Memories</h2><p>The crew, the table and the trophies.</p></figcaption></figure>`;
  },
  round(D, n) {
    const s = R.standing(D), cur = (R.MATCHES.find(m => !R.winner(D[m.id])) || { round: 5 }).round; n = +n || cur;
    const early = R.MATCHES.filter(m => m.round < 5), begun = early.some(m => (D[m.id] || {}).status), has = early.some(m => D[m.id]);
    return `<div class="wrap" style="gap:22px"><div class="pick">${[1, 2, 3, 4, 5].map(r => `<a href="#round-${r}" ${r === n ? 'aria-current="page"' : ''}>${r === 5 ? 'Final' : 'R' + r}</a>`).join('')}</div>${who()}
    <div><h2>${n === 5 ? 'Championship round' : 'Round ' + n}</h2><p class="dim">${n} ${n === 1 ? 'point' : 'points'} for every match win.${n === 5 ? ' Singles players cannot play doubles here, so all six play once.' : ''}</p></div>
    ${canWrite && n < 5 && !begun ? `<div class="row"><button class="btn" id="draw" data-act="draw"${off()}>${armed === 'draw' ? 'Tap again to replace lineups' : has ? 'Redraw rounds 1 to 4' : 'Draw rounds 1 to 4 for me'}</button><span class="dim">Random and always within the rules.</span></div>` : ''}
    ${['s', 'd'].map(k => `<section><h3>${k === 's' ? 'Singles' : 'Doubles'}</h3><div class="list" style="margin-top:10px">${R.MATCHES.filter(m => m.round === n && m.kind === k).map(m => card(m, D)).join('')}</div></section>`).join('')}
    ${n === 5 && s.tied ? `<section><h3>Tie-breaker</h3><div class="list" style="margin-top:10px">${card(R.DECIDER, D)}</div></section>` : ''}</div>`;
  },
  teams() {
    return `<div class="wrap"><div><h2>Teams</h2><p class="dim">Six players a side.${canWrite ? ' Names save when you leave the box and update everywhere.' : ''}</p></div><div class="two">${['a', 'b'].map(t => `<section class="team ${t}"><label>Team<input id="tn-${t}" data-team="${t}" maxlength="24" autocomplete="off" placeholder="Team ${COLOR[t]}" value="${esc(team(t).name || '')}"${off()}></label>${[0, 1, 2, 3, 4, 5].map(i => `<label>Player ${i + 1}<input id="p-${t}${i}" data-team="${t}" data-i="${i}" maxlength="24" autocomplete="off" placeholder="${COLOR[t]} ${i + 1}" value="${esc((team(t).players || [])[i] || '')}"${off()}></label>`).join('')}</section>`).join('')}</div>${canWrite ? `<div class="row"><button class="btn" id="reset" data-act="reset"${off()}>${armed === 'reset' ? 'Tap again to erase every lineup and score' : 'Start a new cup'}</button><span class="dim">Keeps the teams.</span></div>` : ''}</div>`;
  },
  players(D) {
    const rows = R.players(D), top = rows[0];
    return `<div class="wrap" style="gap:22px"><div><h2>${top.w ? `${esc(pname(top.t, top.i))} leads the MVP race` : 'MVP race'}</h2><p class="dim">Cup points from matches each player won. Doubles partners both get the full value.</p></div><table><thead><tr><th>Player</th><th>Won–lost</th><th>Cup points</th><th>Rally +/−</th></tr></thead><tbody>${rows.map(p => `<tr><td class="${p.t}t">${esc(pname(p.t, p.i))}</td><td>${p.w}–${p.l}</td><td><b>${p.cup}</b></td><td>${p.diff > 0 ? '+' : p.diff < 0 ? '−' : ''}${Math.abs(p.diff)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  rules() {
    const li = a => '<ul>' + a.map(x => `<li>${x}</li>`).join('') + '</ul>';
    return `<div class="wrap"><h2>Rules and format</h2><div class="two"><section><h3>The cup</h3>${li(['Two teams of six play five rounds.', 'Rounds 1 to 4 have 3 singles and 3 doubles each.', 'Round 5, the championship round, has 2 singles and 2 doubles.', 'That makes 28 matches: 14 singles and 14 doubles.'])}</section>
    <section><h3>Points</h3>${li(['A match win is worth its round number: 1, 2, 3, 4, then 5 points.', '80 points are available, so 41 wins the cup.', 'Level after round 5? One deciding singles match settles it.'])}</section>
    <section><h3>Lineups</h3>${li(['In rounds 1 to 4, a player can play at most two singles in total.', 'In rounds 1 to 4, no doubles pair can play together twice.', 'In round 5, singles players cannot play doubles.', 'Round 5 is open: pick your strongest eligible players.'])}</section>
    <section><h3>Each match</h3>${li(['One game to 21, won by at least 2 points.', 'From 20–20, play goes on until one side leads by 2.'])}<p style="margin:14px 0 8px">Serve changes every</p><div class="row">${[5, 2].map(n => `<button class="btn ${every() === n ? 'main' : ''}" id="sv${n}" data-act="serve" data-n="${n}" aria-pressed="${every() === n}"${off()}>${n} points</button>`).join('')}</div><p class="dim" style="margin-top:8px">From 20–20 it changes every point.</p></section></div></div>`;
  }
};

let login = 'red1';
const SIGNIN = () => `<div class="sheet" role="dialog" aria-label="Scorer sign in"><form id="login"><div><h2>Scorer sign in</h2><p class="dim">Two scorers from each team can update scores. Everyone else can watch without signing in.</p></div><div class="chips" style="margin:0">${Object.entries(SCORERS).map(([k, [t, n]]) => `<button type="button" class="${t}" id="who-${k}" data-act="who" data-k="${k}" aria-pressed="${k === login}">${COLOR[t]} scorer ${n}</button>`).join('')}</div><label class="pw"><b>Password</b><input id="pw" type="password" autocomplete="current-password" maxlength="72" required></label><div class="row"><button class="btn main" id="enter">Sign in</button><button type="button" class="btn" id="back" data-go="back">Cancel</button></div></form></div>`;
const O = {   // full-screen steps for one match
  lineup(D, m) {
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Lineup"><div><div><h2>${title(m)}</h2><p class="dim">Pick ${m.size === 1 ? 'one player' : 'two players'} from each team.${m.size === 2 ? ' Tap a chosen player to remove them.' : ''}</p></div>${['a', 'b'].map(t => {
      const p = d[t] || [];
      return `<section><h3 class="${t}t">${esc(tname(t))}</h3><div class="chips">${[0, 1, 2, 3, 4, 5].map(i => { const on = p.includes(i), why = on ? '' : R.blocked(D, t, m, i, m.size === 2 && p.length === 1 ? p : []), sw = why && R.swap(D, t, m, i);
        return `<button class="${t}" id="c-${t}${i}" data-act="pick" data-m="${m.id}" data-t="${t}" data-i="${i}" aria-pressed="${on}"${(why && !sw) || (!on && m.size === 2 && p.length === 2) ? ' disabled' : off()}>${esc(pname(t, i))}${sw ? `<small>Swap with ${title(sw)}</small>` : why ? `<small>${why}</small>` : ''}</button>`; }).join('')}</div></section>`; }).join('')}
    <div class="row"><button class="btn" id="back" data-go="back">Done</button><button class="btn main" id="st" data-act="start" data-m="${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Start match</button>${m.round < 6 ? `<button class="btn" id="fin" data-go="final-${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Enter a final score</button>` : ''}</div></div></div>`;
  },
  final(D, m) {
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Final score"><div><h2>${title(m)}</h2><div class="final">${['a', 'b'].map(t => `<label><b class="${t}t">${esc(names(t, d, m))}</b><input id="f-${t}" inputmode="numeric" maxlength="2" autocomplete="off" value="${d.status ? d['s' + t] : ''}"></label>`).join('')}</div><p class="dim">To 21, win by 2. Past 21 the gap is exactly 2, such as 24–22.</p><div class="row"><button class="btn main" id="fs" data-act="final" data-m="${m.id}"${off()}>Save result</button>${d.status === 'done' ? `<button class="btn" id="ro" data-act="reopen" data-m="${m.id}"${off()}>Reopen for scoring</button>` : ''}${d.status ? `<button class="btn" id="cl" data-act="clear" data-m="${m.id}"${off()}>${armed === 'clear' ? 'Tap again to clear the score' : 'Clear score'}</button>` : ''}<button class="btn" id="back" data-go="back">Cancel</button></div></div></div>`;
  },
  score(D, m) {
    const d = D[m.id]; if (!d || d.status !== 'live') return d && d.status === 'done' ? O.final(D, m) : O.lineup(D, m);
    const over = R.won(d.sa, d.sb), lead = d.sa > d.sb ? 'a' : 'b', sv = R.server(d, every()), n = d.sa + d.sb;
    const point = !over && ['a', 'b'].find(t => R.won(d.sa + (t === 'a'), d.sb + (t === 'b')) && (t === 'a' ? d.sa > d.sb : d.sb > d.sa));
    const half = t => `<button class="${t}" id="pt-${t}" data-act="point" data-m="${m.id}" data-t="${t}" aria-label="Point to ${esc(names(t, d, m))}, now ${d['s' + t]}"${over ? ' disabled' : off()}><span class="who">${esc(names(t, d, m))}</span><span class="num">${d['s' + t]}</span><span class="sv">${over ? '' : sv === t ? 'Serving' : ''}</span></button>`;
    return `<div class="ump" role="dialog" aria-label="Umpire"><div class="bar"><b>${title(m)}</b><span aria-live="polite">${over ? esc(tname(lead)) + ' win it' : point ? 'Match point' : d.sa >= 20 && d.sb >= 20 ? 'Deuce' : worth(m)}</span></div>
    <div class="court">${(flip ? ['b', 'a'] : ['a', 'b']).map(half).join('')}</div>
    <div class="bar"><button class="btn" id="un" data-act="undo" data-m="${m.id}"${d.log ? off() : ' disabled'}>Undo</button>${n ? '' : `<button class="btn" id="fst" data-act="first" data-m="${m.id}"${off()}>Switch server</button>`}<button class="btn" id="fl" data-act="flip">Swap ends</button><button class="btn" id="back" data-go="back">Close</button>${over ? `<button class="btn go" id="sv" data-act="save" data-m="${m.id}"${off()}>Save ${Math.max(d.sa, d.sb)}–${Math.min(d.sa, d.sb)}</button>` : ''}</div></div>`;
  }
};

/* ---------- drawing: only touch the page when the markup really changed ---------- */
let armed = '', flip = false, lastTab = 'board'; const shown = {};
function paint(id, html) {
  if (shown[id] === html) return;
  const f = document.activeElement, box = $(id);
  if (f && f.tagName === 'INPUT' && box.contains(f) && shown[id]) return;   // never rebuild a box being typed in
  const keep = f && box.contains(f) && f.id, y = box.firstElementChild && box.firstElementChild.scrollTop;
  box.innerHTML = html; shown[id] = html;
  if (keep && $(keep)) $(keep).focus({ preventScroll: true });
  if (y && box.firstElementChild) box.firstElementChild.scrollTop = y;
}
const TABS = [['board', 'Scores'], ['round', 'Matches'], ['teams', 'Teams'], ['players', 'MVP'], ['rules', 'Rules']];
function draw() {
  const [name, arg] = (location.hash.slice(1) || 'board').split('-'), D = matches(), m = O[name] && R.find(arg);
  if (V[name]) lastTab = location.hash.slice(1) || 'board';
  const [tab, targ] = lastTab.split('-');
  paint('view', V[tab](D, targ));
  paint('nav', TABS.map(([k, l]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</a>`).join(''));
  const signin = name === 'signin' && !me && !practice;
  paint('over', signin ? SIGNIN() : m && ready() && canWrite ? O[name](D, m) : '');
  document.body.style.overflow = $('over').innerHTML ? 'hidden' : '';
}
let lastHash = '';
function route() { armed = ''; shown.over = null; if (document.activeElement) document.activeElement.blur(); draw(); const h = location.hash; if (V[h.slice(1).split('-')[0]] && lastHash && !O[lastHash.slice(1).split('-')[0]]) scrollTo(0, 0); lastHash = h || '#board'; }
addEventListener('hashchange', route);
const go = h => { location.hash = h; };
function twice(k) { if (armed === k) { armed = ''; return true; } armed = k; draw(); setTimeout(() => { if (armed === k) { armed = ''; draw(); } }, 4000); return false; }

const ACT = {
  who(m, d, e) { login = e.k; for (const k in SCORERS) $('who-' + k).setAttribute('aria-pressed', k === login); $('pw').focus(); },
  signout() { setMe(null); draw(); },
  pick(m, d, e) { const t = e.t, i = +e.i, p = d[t] || [], D = matches();
    const sw = !p.includes(i) && R.blocked(D, t, m, i, []) && R.swap(D, t, m, i);
    if (sw) { put('matches/' + sw.id, { ...D[sw.id], [t]: p }); toast(pname(t, p[0]) + ' moves to ' + title(sw) + '.'); }
    put('matches/' + m.id, { ...d, [t]: p.includes(i) ? p.filter(x => x !== i) : m.size === 1 ? [i] : [...p, i] }); },
  start(m, d) {
    const D = matches(); if (!R.ready(D, m)) return toast('Check the lineup first.');
    const busy = R.MATCHES.filter(x => x.id !== m.id && (D[x.id] || {}).status === 'live').flatMap(x => ['a', 'b'].flatMap(t => D[x.id][t].filter(i => d[t].includes(i)).map(i => pname(t, i))));
    if (busy.length) toast(busy[0] + ' is still playing another match.');
    put('matches/' + m.id, { a: d.a, b: d.b, sa: 0, sb: 0, log: '', first: 'a', status: 'live', at: Date.now() }); go('score-' + m.id);
  },
  point(m, d, e) { if (d.status !== 'live' || R.won(d.sa, d.sb)) return; const k = 's' + e.t; put('matches/' + m.id, { ...d, [k]: d[k] + 1, log: (d.log || '') + e.t }); if (navigator.vibrate) try { navigator.vibrate(20); } catch {} },
  undo(m, d) { if (!d.log) return; const k = 's' + d.log.slice(-1); put('matches/' + m.id, { ...d, [k]: d[k] - 1, log: d.log.slice(0, -1) }); },
  first(m, d) { put('matches/' + m.id, { ...d, first: d.first === 'a' ? 'b' : 'a' }); },
  flip() { flip = !flip; draw(); },
  save(m, d) { if (!R.won(d.sa, d.sb)) return; put('matches/' + m.id, { ...d, status: 'done', at: Date.now() }); go(lastTab); },
  final(m, d) {
    const v = ['f-a', 'f-b'].map(i => /^\d+$/.test($(i).value.trim()) ? +$(i).value : NaN);
    if (!R.validFinal(...v)) return toast('That is not a finished score. Try 21–15 or 24–22.');
    const same = d.sa === v[0] && d.sb === v[1];
    put('matches/' + m.id, { ...d, sa: v[0], sb: v[1], log: same ? d.log || '' : '', first: d.first || 'a', status: 'done', at: d.status === 'done' ? d.at : Date.now() }); go(lastTab);
  },
  reopen(m, d) { put('matches/' + m.id, { ...d, status: 'live' }); go('score-' + m.id); },
  clear(m, d) { if (twice('clear')) { put('matches/' + m.id, { a: d.a, b: d.b }); go(lastTab); } },
  draw() { const D = matches(); if (R.MATCHES.some(m => m.round < 5 && D[m.id]) && !twice('draw')) return; armed = ''; const x = R.draw(); for (const id in x) put('matches/' + id, x[id]); toast('Lineups are set for rounds 1 to 4.'); },
  reset() { if (!twice('reset')) return; for (const id in matches()) put('matches/' + id, null); toast('Ready for a new cup.'); draw(); },
  serve(m, d, e) { put('settings/cup', { ...(doc('settings/cup') || {}), serve: +e.n }); }
};
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act],[data-go]'); if (!b || b.disabled) return;
  if (b.dataset.go) return go(b.dataset.go === 'back' ? lastTab : b.dataset.go);
  const m = b.dataset.m && R.find(b.dataset.m); ACT[b.dataset.act](m, m && doc('matches/' + m.id) || {}, b.dataset);
});
document.addEventListener('change', ev => {
  const { team: t, i } = ev.target.dataset; if (!t) return;
  const v = ev.target.value.trim(), cur = team(t), players = Array.from({ length: 6 }, (_, k) => (cur.players || [])[k] || '');
  if (i !== undefined) players[+i] = v;
  put('teams/' + t, { name: i === undefined ? v : cur.name || '', players });
});
document.addEventListener('submit', async ev => {
  ev.preventDefault(); if (ev.target.id !== 'login') return;
  const b = $('enter'), name = login; b.disabled = true;
  try {
    const x = await api('rpc/lctt_login', { p_name: name, p_password: $('pw').value });
    if (x.token) { setMe({ name, token: x.token }); toast('Signed in. You can update scores now.'); return go(lastTab); }
    toast(x.error === 'wait' ? 'Too many wrong tries. Wait a minute and try again.' : 'That password is not right for this scorer.');
  } catch { toast('Could not reach the server. Try again.'); }
  b.disabled = false;
});
document.addEventListener('focusout', () => setTimeout(draw));
route(); connect();
}
