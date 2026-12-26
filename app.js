{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

/* ---------- data: `server` is what the database last said, `mine` is edits still on their way ---------- */
const server = {}, mine = {};
let backend = null, canWrite = false, note = '', sending = false, late = false, loaded = false;
const ready = () => loaded;
const doc = path => path in mine ? mine[path] : server[path];

/* ---------- tournaments: cups/<id> holds the settings, c/<id>/... its teams and matches ---------- */
const NAME = 'Delaware Smash';
const every = () => new Set([...Object.keys(server), ...Object.keys(mine)]);
function cups() {
  const o = {}; for (const k of every()) if (k.startsWith('cups/')) { const d = doc(k); if (d && !d.gone) o[k.slice(5)] = d; }
  return o;
}
function liveId() { const all = cups(), c = (doc('settings/app') || {}).current; return all[c] ? c : Object.keys(all).sort((a, b) => all[b].year - all[a].year)[0] || ''; }
let view = null; try { view = sessionStorage.getItem('lctt_view'); } catch {}
const id = () => view || liveId();
const cup = (k = id()) => cups()[k] || doc('cups/' + k) || {};
const label = c => (c.name || NAME) + ' ' + (c.year || '');
const made = {}; const rulesOf = k => { const j = JSON.stringify(Rules.clean(cup(k).format)); return made[j] ||= Rules.make(JSON.parse(j)); };
let R = Rules.make();
const at = p => 'c/' + id() + '/' + p;
const matches = (k = id(), X = R) => { const o = {}; for (const m of X.ALL) { const d = doc('c/' + k + '/matches/' + m.id); if (d) o[m.id] = d; } return o; };
const started = k => { for (const p of every()) if (p.startsWith('c/' + k + '/matches/') && (doc(p) || {}).status) return true; return false; };
const admin = () => practice || !!me && me.name === 'admin';
function sync() { if (view === 'live' || (view && loaded && view === liveId())) view = null; R = rulesOf(id()); canWrite = (admin() || !!me && me.cup === id()) && !!cups()[id()]; }

function put(path, data) { if (!ready() || !canWrite) return toast(ready() ? 'Only the admin, captains and vice captains can change this.' : 'Still connecting.'); save(path, data); }
function save(path, data) { mine[path] = data; draw(); send(); }
async function send() {                  // one write at a time; quick taps collapse into the latest state
  if (sending) return; sending = true;
  for (let path, tries = 0; (path = Object.keys(mine)[0]);) {
    const data = mine[path];
    try {
      await backend.write(path, data); tries = 0;
      if (mine[path] === data) { if (practice) server[path] = data; delete mine[path]; }
      else { const v = mine[path]; delete mine[path]; mine[path] = v; }
    } catch (e) {
      const out = e.message === 'signed_out', bad = e.status >= 400 && e.status < 500 && e.status !== 429;
      if (!bad && ++tries < 6) { await new Promise(r => setTimeout(r, 600 * tries + Math.random() * 400)); continue; }
      for (const k in mine) delete mine[k];
      if (out) setMe(null);
      toast(e.message === 'admin_only' ? 'Only the admin can change that.' : out ? 'Your access has ended, so the last change was not saved.' : 'That did not save. The board shows the last saved score.'); tries = 0;
    }
  }
  sending = false; draw();
}
/* ---------- Supabase: anyone reads, only a signed-in scorer writes (see supabase/setup.sql) ---------- */
const SB = window.LCTT, revs = {};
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
    lastGood = Date.now(); late = false; loaded = true;
  } catch (e) {
    if (e.code === 'PGRST205' || e.code === '42P01') return startPractice();
    if (Date.now() - lastGood > 25000 || !ready()) late = true;
  }
  draw();
}
// me: the admin { name:'admin', token }, or a team's captain or vice captain { name:'a'|'b', token, cup } after choosing the team and entering the captain code
function setMe(v) { me = v; store.set('lctt_scorer', v); }
function startPractice() {               // the database has not been set up yet
  practice = true; note = 'Practice mode: everything stays on this device until the live database is set up.';
  const load = () => { for (const k in server) delete server[k]; Object.assign(server, store.get('lctt2') || {}); loaded = true; draw(); };
  backend = { async write(p, d) { const all = store.get('lctt2') || {}; all[p] = d; store.set('lctt2', all); } };
  addEventListener('storage', load); load();
}
async function connect() {
  const saved = store.get('lctt_scorer'); setMe(saved && (saved.name === 'admin' || (/^[ab]$/.test(saved.name) && saved.cup)) ? saved : null); draw();
  backend = { async write(path, data) { take([{ path, data, rev: await api('rpc/lctt_write', { p_token: me && me.token, p_path: path, p_data: data }) }]); } };
  await refresh(); if (practice) return;
  if (me && me.cup) api('rpc/lctt_who', { p_key: me.token }).then(x => { if (!x) { setMe(null); draw(); toast('The captain code was changed. Ask the admin for the new one.'); } }).catch(() => {});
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
const team = t => doc(at('teams/' + t)) || {};
const tname = t => team(t).name || 'Team ' + COLOR[t];
const pname = (t, i) => (team(t).players || [])[i] || COLOR[t] + ' ' + (i + 1);
const names = (t, d, m) => d && d[t] && d[t].length ? d[t].map(i => pname(t, i)).join(' & ') : (m.kind === 's' ? 'Player' : 'Pair') + ' to be picked';
// Captain and vice captain: player numbers, the first two unless the admin picks others.
const leads = x => { const c = Number.isInteger(x && x.cap) ? x.cap : 0, v = Number.isInteger(x && x.vice) && x.vice !== c ? x.vice : c ? 0 : 1; return [c, v]; };
const badge = (t, i) => ['Captain', 'Vice captain'][leads(team(t)).indexOf(i)] || '';
const mine2 = t => admin() || !!me && me.name === t;       // whose players this person may change
const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : w === 'match' ? 'es' : 's');
const rname = r => R.f.final && r === R.last ? 'Final' : 'Round ' + r;
const title = m => m.tb ? 'Deciding singles' : (m.final ? 'Championship ' : 'Round ' + m.round + ' ') + (m.kind === 's' ? 'singles ' : 'doubles ') + m.n;
const worth = m => m.tb ? 'Winner takes the cup' : pl(m.pts, 'point');
const off = () => canWrite && ready() ? '' : ' disabled';
const example = () => R.f.by > 1 ? `Try ${R.f.to}–${R.f.to - 4} or ${R.f.to + 3}–${R.f.to + 1}.` : `Try ${R.f.to}–${R.f.to - 4}.`;

/* dates show in each viewer's own time zone */
const D8 = { weekday: 'long', month: 'long', day: 'numeric' }, HM = { hour: 'numeric', minute: '2-digit' };
const day = t => new Date(t).toLocaleDateString('en-US', D8), clock = t => new Date(t).toLocaleTimeString('en-US', HM);
const until = t => { const f = x => { const d = new Date(x); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }, n = Math.round((f(t) - f(Date.now())) / 864e5); return n < 0 ? '' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days'; };
const ends = c => c.start + (c.hours || 4) * 36e5, ahead = c => c.start && ends(c) > Date.now();
// Short links: #2027 opens that year's tournament; #cup-<id> still works, and is used if a year has two.
const ofYear = y => { const all = cups(), l = liveId(), hit = k => all[k] && String(all[k].year) === y; if (hit(l)) return l; const k = Object.keys(all).find(hit); if (k) return k;
  for (const p of every()) if (p.startsWith('cups/') && String((doc(p) || {}).year) === y) return p.slice(5); return ''; };
const link = k => location.origin + location.pathname + '#' + (ofYear(String(cup(k).year)) === k ? cup(k).year : 'cup-' + k);

/* ---------- invites, reminders and calendar ---------- */
let card = null, pic = null, picNo = 0;                       // what the share screen is showing
const KIND = { invite: 'You’re invited', reminder: 'Reminder', moved: 'New date', cancelled: 'Cancelled' };
const kindName = () => card.kind === 'moved' && !card.was ? 'New details' : KIND[card.kind];
function message() {
  const c = card.cup, X = Rules.make(c.format), l = [kindName() + ': ' + label(c)];
  if (c.start) l.push((card.kind === 'cancelled' ? 'It was planned for ' : '') + day(c.start) + ', ' + clock(c.start) + (card.kind === 'reminder' && until(c.start) ? ' (' + until(c.start) + ')' : ''));
  if (card.was) l.push('It was ' + day(card.was) + ', ' + clock(card.was) + '.');
  if (card.kind === 'cancelled') return [...l, 'It will not take place. Please remove it from your calendar.'].join('\n');
  if (c.place) l.push('Where: ' + c.place); if (c.note) l.push(c.note);
  if (card.kind === 'reminder') for (const t of ['a', 'b']) { const d = doc('c/' + card.id + '/teams/' + t) || {}, p = (d.players || []).slice(0, X.f.n).filter(Boolean); if (p.length) l.push((d.name || 'Team ' + COLOR[t]) + ': ' + p.join(', ')); }
  l.push((card.kind === 'moved' ? 'Please add the new date to your calendar: ' : 'Add it to your calendar and follow live: ') + link(card.id));
  return l.join('\n');
}
async function paintCard() {
  const c = card.cup, X = Rules.make(c.format), no = ++picNo; if (pic) URL.revokeObjectURL(pic.url); pic = null; draw();
  const blob = await window.Poster({ label: kindName(), title: c.name || NAME, year: c.year, off: card.kind === 'cancelled', trophies: c.year === 2027 && card.kind !== 'cancelled',
    when: c.start ? day(c.start) : 'Date to be announced', time: c.start ? clock(c.start) : '', was: card.was ? day(card.was) : '', place: c.place || 'Venue to be announced', note: c.note || '',
    stats: [[2 * X.f.n, 'players'], [X.last, X.last === 1 ? 'round' : 'rounds'], [X.MATCHES.length, 'matches'], [X.total, 'points']], rule: `Two teams, one cup. First to ${X.need} points wins.`, link: link(card.id).replace(/^https?:\/\//, '') });
  if (no !== picNo || !blob) return;
  const name = (label(c) + ' ' + card.kind).replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-') + '.jpg';
  pic = { url: URL.createObjectURL(blob), name, file: new File([blob], name, { type: 'image/jpeg' }) }; draw();
}
function share(kind, k, c, was) { card = { kind, id: k, cup: { ...c }, was: was || (kind === 'moved' ? c.was : 0) }; go('poster'); paintCard(); }
function ics(k, c) {
  const z = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''), e = s => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const alarm = (t, w) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + e(label(c)) + ' ' + w, 'TRIGGER:-' + t, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LCTT//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', 'UID:' + k + '@lctt', 'DTSTAMP:' + z(Date.now()), 'SEQUENCE:' + Math.floor(Date.now() / 60000 % 1e8), 'DTSTART:' + z(c.start), 'DTEND:' + z(ends(c)), 'SUMMARY:' + e(label(c)), 'LOCATION:' + e(c.place), 'DESCRIPTION:' + e((c.note ? c.note + '\n' : '') + link(k)), 'URL:' + link(k), ...alarm('P7D', 'is in a week'), ...alarm('P1D', 'is tomorrow'), ...alarm('PT2H', 'starts in 2 hours'), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
const gcal = (k, c) => { const z = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''); return 'https://calendar.google.com/calendar/render?action=TEMPLATE&' + new URLSearchParams({ text: label(c), dates: z(c.start) + '/' + z(ends(c)), location: c.place || '', details: (c.note ? c.note + '\n' : '') + link(k) }); };
function download(url, name) { const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); }
let toastT; function toast(s) { $('toast').textContent = s; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', 4500); }

function card1(m, D) {
  const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live';
  const side = t => `<div class="side ${t} ${w && w !== t ? 'lost' : ''}"><i></i><span>${esc(names(t, d, m))}</span><span class="num">${d.status ? d['s' + t] : ''}</span></div>`;
  const acts = !canWrite ? '' : live ? `<button class="btn main" id="go-${m.id}" data-go="score-${m.id}"${off()}>Keep scoring</button>`
    : w ? `<button class="btn" id="go-${m.id}" data-go="final-${m.id}"${off()}>Fix result</button>`
    : `<button class="btn" id="ln-${m.id}" data-go="lineup-${m.id}"${off()}>Lineup</button><button class="btn main" id="go-${m.id}" data-act="start" data-m="${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Start match</button>`;
  return `<article class="m ${live ? 'live' : ''}"><div class="top"><b>${title(m)}</b><span>${live ? 'Live now' : w ? 'Won by ' + esc(tname(w)) : worth(m)}</span></div>${side('a')}${side('b')}${acts && `<div class="row">${acts}</div>`}</article>`;
}

/* ---------- views ---------- */
function story(s, D) {
  const c = cup();
  if (late && !ready()) return 'Live scores cannot be reached yet. Still trying.';
  if (!ready()) return 'Loading the live scores';
  if (s.champ) return esc(tname(s.champ)) + (s.left ? ' have clinched the cup' : ' win the cup');
  if (s.shared) return 'Level at ' + s.a + '. The cup is shared.';
  if (s.tied) return 'Level at ' + s.a + '. One singles match decides it.';
  if (s.a + s.b === 0) return Object.values(D).some(d => d.status === 'live') ? 'The first match is under way' : ahead(c) && until(c.start) ? esc(day(c.start) + ', ' + clock(c.start)) + '<br>Starts ' + until(c.start) : 'First to ' + R.need + ' points wins the cup';
  if (s.a === s.b) return 'All square with ' + pl(s.left, 'point') + ' left';
  const t = s.a > s.b ? 'a' : 'b';
  return `${esc(tname(t))} lead by ${Math.abs(s.a - s.b)} and need ${R.need - s[t]} more`;
}
const status = () => { if (note) return note; if (!me) return 'You are watching live.'; if (me.name === 'admin') return 'Signed in as admin.';
  return 'Signed in as captain of ' + ((doc('c/' + me.cup + '/teams/' + me.name) || {}).name || 'Team ' + COLOR[me.name]) + '. You can pick players and keep score.'; };
const who = () => !ready() ? '' : `${view ? `<div class="row who-am"><b>${id() in cups() ? 'You are viewing ' + esc(label(cup())) + ', not the live tournament.' : ''}</b><a class="btn" href="#cup-live">Go to the live one</a></div>` : ''}<div class="row who-am"><span class="dim">${late ? 'Connection lost. Showing the last scores received and trying again.' : esc(status())}</span><span class="row">${admin() ? '<button class="btn main" id="adm" data-go="admin">Admin</button>' : ''}${practice ? '' : me ? '<button class="btn" id="out" data-act="signout">Sign out</button>' : '<button class="btn" id="in" data-go="signin">' + (liveId() ? 'Captain sign in' : 'Admin sign in') + '</button>'}</span></div>`;
const save8 = c => !ahead(c) ? '' : `<section><h2>Save the date</h2><p>${esc(day(c.start))}, ${esc(clock(c.start))}${c.place ? '<br>' + esc(c.place) : ''}${c.note ? '<br><span class="dim">' + esc(c.note) + '</span>' : ''}</p><div class="row" style="margin-top:12px"><button class="btn main" id="ics" data-act="ics">Add to my calendar</button><a class="btn" href="${esc(gcal(id(), c))}" target="_blank" rel="noopener">Google Calendar</a><button class="btn" id="inv" data-act="invite">Share the invite</button></div><p class="dim" style="margin-top:8px">Add to my calendar also sets reminders for a week, a day and two hours before.</p></section>`;
const V = {
  none() { return `<div class="table"><section class="half a"></section><section class="half b"></section><div class="net"></div><h1>${NAME}</h1><p class="say">${admin() ? 'Create the tournament to get started' : 'The next tournament will show up here'}</p></div><div class="wrap">${admin() ? '<div class="row"><button class="btn main" id="new" data-act="newcup">Create a tournament</button></div>' : ''}${who()}</div>`; },
  cup(D) { return V.board(D); },
  board(D) {
    const gone = doc('cups/' + id());
    if (ready() && gone && gone.gone) return `<div class="wrap"><h2>${esc(label(gone))} was cancelled</h2><p>${gone.start ? 'It was planned for ' + esc(day(gone.start)) + '. ' : ''}It will not take place.</p><p><a class="btn" href="#cup-live">Go to the live tournament</a></p></div>`;
    const c = cup(), s = R.standing(D), live = R.ALL.filter(m => (D[m.id] || {}).status === 'live');
    const done = R.MATCHES.filter(m => R.winner(D[m.id])).sort((x, y) => (D[y.id].at || 0) - (D[x.id].at || 0)).slice(0, 4);
    const round = (R.MATCHES.find(m => !R.winner(D[m.id])) || { round: R.last }).round;
    const next = R.MATCHES.filter(m => m.round === round && !(D[m.id] || {}).status).slice(0, 2);
    const bits = s.champ ? Array.from({ length: 26 }, (_, i) => `<span class="bit" style="left:${(i * 37) % 100}%;animation-delay:-${(i * 0.41) % 3.4}s"></span>`).join('') : '';
    const rows = R.f.rounds.map((_, i) => i + 1).map(r => {
      const ms = R.MATCHES.filter(m => m.round === r); let a = 0, b = 0;
      const pips = ms.map(m => { const d = D[m.id], w = R.winner(d); if (w === 'a') a += m.pts; if (w === 'b') b += m.pts;
        return `<a class="${w || (d && d.status) || ''}" href="#round-${r}" aria-label="${title(m)}${w ? ', won by ' + esc(tname(w)) : d && d.status ? ', live' : ', to play'}">${m.kind.toUpperCase()}${m.n}</a>`; }).join('');
      return `<div class="rd"><span><b>${rname(r)}</b><br><span class="dim">${R.f.rounds[r - 1].p} each</span></span><div class="pips">${pips}</div><span><span class="at">${a}</span> – <span class="bt">${b}</span></span></div>`;
    }).join('');
    const prize = c.year !== 2027 ? '' : `<figure class="mem prize"><img src="trophies.jpg" width="1400" height="1044" ${s.champ ? '' : 'loading="lazy"'} alt="Six gold table tennis trophies engraved Delaware Smash 2027 Champion, with a tall cup in the middle"><figcaption><h2>${s.champ ? esc(tname(s.champ)) + ' take these home' : 'This year’s trophies'}</h2><p>${s.champ ? 'Congratulations, champions.' : 'Six trophies are waiting for the 2027 champions.'}</p></figcaption></figure>`;
    return `<div class="table"><section class="half a"><h2>${esc(tname('a'))}</h2><div class="num">${s.a}</div></section><section class="half b"><h2>${esc(tname('b'))}</h2><div class="num">${s.b}</div></section><div class="net"></div>${bits}<h1>${esc(label(c))}</h1><p class="say ${s.champ ? 'win' : ''}">${story(s, D)}</p></div>${s.champ ? prize : ''}
    <div class="wrap">${who()}${save8(c)}
    ${s.tied ? `<section><h2>The decider</h2><div class="list" style="margin-top:14px">${card1(R.DECIDER, D)}</div></section>` : ''}
    ${live.some(m => !m.tb) ? `<section><h2>On the tables</h2><div class="list" style="margin-top:14px">${live.filter(m => !m.tb).map(m => card1(m, D)).join('')}</div></section>` : ''}
    <section class="race"><div role="img" aria-label="${s.a} to ${s.b} of ${R.total} points"><i class="a" style="width:${s.a / R.total * 100}%"></i><i class="b" style="width:${s.b / R.total * 100}%"></i><b></b></div><p class="dim">Pass the middle line to win. ${s.left} of ${R.total} points still to play for.</p></section>
    <section class="rounds"><h2>Round by round</h2>${rows}</section>
    ${done.length ? `<section><h2>Latest results</h2><div class="list" style="margin-top:14px">${done.map(m => card1(m, D)).join('')}</div></section>` : ''}
    ${next.length && ready() ? `<section><h2>Up next</h2><div class="list" style="margin-top:14px">${next.map(m => card1(m, D)).join('')}</div></section>` : ''}</div>${s.champ ? '' : prize}
    <figure class="mem"><img src="memories.jpg" width="1400" height="1050" loading="lazy" alt="Cartoon of the group around a table tennis table with four gold trophies"><figcaption><h2>Memories</h2><p>The crew, the table and the trophies.</p></figcaption></figure><div class="wrap"><p><a class="btn" href="#cups">All tournaments</a></p></div>`;
  },
  round(D, n) {
    const s = R.standing(D), cur = (R.MATCHES.find(m => !R.winner(D[m.id])) || { round: R.last }).round; n = +n >= 1 && +n <= R.last ? +n : cur;
    const list = R.MATCHES.filter(m => m.round === n), early = R.MATCHES.filter(R.early), begun = early.some(m => (D[m.id] || {}).status), has = early.some(m => D[m.id] && (D[m.id].a || D[m.id].b)), p = R.f.rounds[n - 1].p;
    const both = list.some(m => m.kind === 's') && list.some(m => m.kind === 'd');
    return `<div class="wrap" style="gap:22px"><div class="pick">${R.f.rounds.map((_, i) => i + 1).map(r => `<a href="#round-${r}" ${r === n ? 'aria-current="page"' : ''}>${rname(r).replace('Round ', 'R')}</a>`).join('')}</div>${who()}
    <div><h2>${list[0] && list[0].final ? 'Championship round' : 'Round ' + n}</h2><p class="dim">${pl(p, 'point')} for every match win.${list[0] && list[0].final && both ? ' Singles players cannot play doubles here.' : ''}</p></div>
    ${canWrite && early.length && list.some(R.early) && !begun ? `<div class="row"><button class="btn" id="draw" data-act="draw"${off()}>${armed === 'draw' ? 'Tap again to replace lineups' : has ? 'Redraw the lineups' : 'Draw the lineups for me'}</button><span class="dim">Random, always within the rules${R.f.final ? ', for every round before the final' : ''}.</span></div>` : ''}
    ${['s', 'd'].map(k => { const x = list.filter(m => m.kind === k); return x.length ? `<section><h3>${k === 's' ? 'Singles' : 'Doubles'}</h3><div class="list" style="margin-top:10px">${x.map(m => card1(m, D)).join('')}</div></section>` : ''; }).join('')}
    ${n === R.last && s.tied ? `<section><h3>Tie-breaker</h3><div class="list" style="margin-top:10px">${card1(R.DECIDER, D)}</div></section>` : ''}</div>`;
  },
  teams() {
    return `<div class="wrap"><div><h2>Teams</h2><p class="dim">${R.f.n} players a side.${canWrite ? ' Names save when you leave the box and update everywhere.' : ''}${canWrite && !admin() ? ' You can change your own team.' : ''}</p></div>${admin() && canWrite ? `<div class="row"><button class="btn" id="cl" data-act="links" data-id="${id()}">Captain code</button><button class="btn" id="cc" data-act="editcup" data-id="${id()}">Change captains</button></div>` : ''}<div class="two">${['a', 'b'].map(t => `<section class="team ${t}"><label>Team<input id="tn-${t}" data-team="${t}" maxlength="24" autocomplete="off" placeholder="Team ${COLOR[t]}" value="${esc(team(t).name || '')}"${mine2(t) ? off() : ' disabled'}></label>${R.N.map(i => `<label><span>Player ${i + 1}${badge(t, i) ? `<small>${badge(t, i)}</small>` : ''}</span><input id="p-${t}${i}" data-team="${t}" data-i="${i}" maxlength="24" autocomplete="off" placeholder="${COLOR[t]} ${i + 1}" value="${esc((team(t).players || [])[i] || '')}"${mine2(t) ? off() : ' disabled'}></label>`).join('')}</section>`).join('')}</div></div>`;
  },
  players(D) {
    const rows = R.players(D), top = rows[0];
    return `<div class="wrap" style="gap:22px"><div><h2>${top.w ? `${esc(pname(top.t, top.i))} leads the MVP race` : 'MVP race'}</h2><p class="dim">Cup points from matches each player won. Doubles partners both get the full value.</p></div><table><thead><tr><th>Player</th><th>Won–lost</th><th>Cup points</th><th>Rally +/−</th></tr></thead><tbody>${rows.map(p => `<tr><td class="${p.t}t">${esc(pname(p.t, p.i))}</td><td>${p.w}–${p.l}</td><td><b>${p.cup}</b></td><td>${p.diff > 0 ? '+' : p.diff < 0 ? '−' : ''}${Math.abs(p.diff)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  rules() {
    const li = a => '<ul>' + a.filter(Boolean).map(x => `<li>${x}</li>`).join('') + '</ul>', f = R.f, before = f.final && R.last > 1 ? 'Before the final, ' : '', S = R.MATCHES.filter(m => m.kind === 's').length;
    return `<div class="wrap"><div><h2>Rules and format</h2><p class="dim">${esc(label(cup()))}</p></div><div class="two"><section><h3>The cup</h3>${li([`Two teams of ${f.n} play ${pl(R.last, 'round')}.`, `${pl(R.MATCHES.length, 'match')}: ${S} singles and ${R.MATCHES.length - S} doubles.`, ...f.rounds.map((r, i) => `<b>${rname(i + 1)}:</b> ${[r.s && r.s + ' singles', r.d && r.d + ' doubles'].filter(Boolean).join(' and ')}, ${pl(r.p, 'point')} each`)])}</section>
    <section><h3>Winning</h3>${li([`${R.total} points are available, so ${R.need} wins the cup.`, f.decider ? 'Level after the last round? One deciding singles match settles it.' : 'Level after the last round? The cup is shared.'])}</section>
    <section><h3>Lineups</h3>${li([f.max && `${before}${before ? 'a' : 'A'} player can play at most ${f.max} singles in total.`, f.pairs && `${before}${before ? 'n' : 'N'}o doubles pair can play together twice.`, f.final && 'In the final, singles players cannot play doubles.', f.final && 'The final is open: pick your strongest eligible players.', !f.max && !f.pairs && !f.final && 'Any eligible player can play any match.'])}</section>
    <section><h3>Each match</h3>${li([`One game to ${f.to}, won by at least ${pl(f.by, 'point')}.`, f.by > 1 && `From ${f.to - 1}–${f.to - 1}, play goes on until one side leads by ${f.by}.`, `Serve changes every ${pl(f.serve, 'point')}${f.by > 1 ? `, and every point from ${f.to - 1}–${f.to - 1}` : ''}.`])}</section></div></div>`;
  },
  cups() {
    const all = cups(), live = liveId();
    return `<div class="wrap"><h2>All tournaments</h2><div class="list">${Object.keys(all).sort((a, b) => all[b].year - all[a].year || (all[b].start || 0) - (all[a].start || 0)).map(k => cupCard(k, all[k], live, false)).join('')}</div></div>`;
  },
  admin() {
    if (!admin()) return `<div class="wrap"><h2>Admin</h2><p>Sign in with the admin password to create and change tournaments.</p><p><button class="btn main" id="in" data-go="signin-admin">Sign in</button></p></div>`;
    const all = cups(), live = liveId();
    return `<div class="wrap"><div><h2>Admin</h2><p class="dim">The live tournament is the one everybody sees first. Captains and vice captains can only update their own tournament.${live ? '' : ' Start by creating one: the banner, link and reminders come right after.'}</p></div><div class="row"><button class="btn main" id="new" data-act="newcup">Create a tournament</button></div><div class="list">${Object.keys(all).sort((a, b) => (b === live) - (a === live) || all[b].year - all[a].year).map(k => cupCard(k, all[k], live, true)).join('')}</div></div>`;
  }
};
function cupCard(k, c, live, edit) {
  const X = rulesOf(k), D = matches(k, X), s = X.standing(D), nm = t => (doc('c/' + k + '/teams/' + t) || {}).name || 'Team ' + COLOR[t];
  const b = (act, text, x = '') => `<button class="btn" id="${act}-${k}" data-act="${act}" data-id="${k}"${x}>${text}</button>`, sure = (a, t, u) => armed === a + k ? u : t;
  return `<article class="m ${k === live ? 'live' : ''}"><div class="top"><b>${k === live ? 'Live tournament' : s.champ ? 'Finished' : started(k) ? 'Under way' : 'Upcoming'}</b><span>${pl(X.last, 'round')}, ${pl(X.MATCHES.length, 'match')}</span></div><h3>${esc(label(c))}</h3><p>${c.start ? esc(day(c.start) + ', ' + clock(c.start)) : 'No date yet'}${c.place ? '<br>' + esc(c.place) : ''}</p>${started(k) ? `<p><b>${s.champ ? esc(nm(s.champ)) + ' won ' : ''}${s.champ === 'b' ? s.b + '–' + s.a : s.a + '–' + s.b}</b></p>` : ''}
  <div class="acts"><a class="btn" href="#cup-${k}">Open</a>${edit ? `<button class="btn main" id="ed-${k}" data-act="editcup" data-id="${k}">Edit</button>${c.start ? b('banner', 'Banner') : ''}${b('links', 'Captain code')}${k === live ? '' : b('golive', 'Make live')}${started(k) ? b('wipe', sure('wipe', 'Clear scores', 'Tap again to clear')) : ''}${b('drop', sure('drop', 'Delete', 'Tap again to delete'))}` : ''}</div></article>`;
}

let boss = false;                                              // showing the admin password box
const SIGNIN = () => { const ad = boss || location.hash === '#signin-admin' || !(id() in cups()); return `<div class="sheet" role="dialog" aria-label="Sign in"><form id="login">${ad
  ? `<div><h2>Admin sign in</h2><p class="dim">Creates and changes tournaments.</p></div><label class="pw"><b>Password</b><input id="pw" type="password" autocomplete="current-password" maxlength="72" required></label>`
  : `<div><h2>Captain sign in</h2><p>${esc(label(cup()))}. Captains and vice captains choose their team and enter the 4-digit captain code. Everyone else can watch without signing in.</p></div><fieldset class="whos"><legend>Your team</legend>${['a', 'b'].map(t => { const x = capsOf(id(), t); return `<label class="${t}"><input type="radio" name="team" id="r-${t}" value="${t}" required><span>${esc(x.team)}<small>${esc(x.c)} or ${esc(x.v)}</small></span></label>`; }).join('')}</fieldset><label class="pw code"><b>Captain code</b><input id="code" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>`}
  <div class="row"><button class="btn main" id="enter">Sign in</button><button type="button" class="btn" id="back" data-go="back">Cancel</button>${ad ? '' : '<button type="button" class="btn" id="boss" data-act="boss">I am the admin</button>'}</div></form></div>`; };

/* ---------- the captain code: one per tournament for both teams, seen by the admin only ---------- */
let L = null;                                                 // { id, code }
const newCode = () => String(1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
async function loadCode(set) {                                // set: a code to change to; the database makes one if there is none
  const k = L.id;
  if (practice) { L.code = set || store.get('lctt_code_' + k) || newCode(); store.set('lctt_code_' + k, L.code); return draw(); }
  try { const code = await api('rpc/lctt_codes', { p_token: me.token, p_cup: k, p_code: set || null }); if (L && L.id === k) { L.code = code; draw(); } return true; }
  catch (e) { if (e.message === 'signed_out') { setMe(null); go(lastTab); } toast(e.message === 'signed_out' ? 'Please sign in again.' : 'The captain code did not save. Open Captain code in Admin to try again.'); }
}
const capsOf = (k, t) => { const x = doc('c/' + k + '/teams/' + t) || {}, [c, v] = leads(x).map(i => (x.players || [])[i] || COLOR[t] + ' ' + (i + 1)); return { team: x.name || 'Team ' + COLOR[t], c, v }; };
function CODE() {
  const both = ['a', 'b'].map(t => [t, capsOf(L.id, t)]);
  const text = `Captain code for ${label(cup(L.id))}: ${L.code}\n${both.map(([, x]) => `${x.team}: ${x.c} (captain), ${x.v} (vice captain)`).join('\n')}\nOpen ${link(L.id)} , tap Captain sign in, choose your team and enter the code to change players and keep score. Please keep it between the captains.`;
  return `<article class="m"><p class="num big">${esc(L.code)}</p>${both.map(([t, x]) => `<div class="side ${t}"><i></i><span>${esc(x.team)}<br><span class="dim">${esc(x.c)} and ${esc(x.v)}</span></span><span></span></div>`).join('')}<div class="row"><a class="btn main" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="btn" id="cpc" data-act="copycode" data-text="${esc(text)}">Copy</button><button type="button" class="btn" id="nc" data-act="newcode">${armed === 'nc' ? 'Tap again to replace' : 'New code'}</button></div></article>`;
}
function LINKS() {
  return `<div class="sheet" role="dialog" aria-label="Captain code"><form id="setcode"><div><h2>Captain code</h2><p>${esc(label(cup(L.id)))}. The captains and vice captains of both teams use this code. Tell them, or send it privately. Do not post it in the group.</p></div>
  ${practice ? '<p class="sum">Practice mode: captains can sign in once the live database is set up.</p>' : ''}${L.code ? CODE() : '<p>Loading the code</p>'}
  <label class="pw code"><b>Or choose your own code</b><input id="own" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>
  <p class="dim">Changing the code signs all captains out and switches off the old one. Do it if you replace a captain.</p><div class="row"><button class="btn" id="saveown">Save my code</button><button type="button" class="btn main" id="back" data-go="back">Done</button></div></form></div>`;
}

/* ---------- the tournament form: F holds what is typed until Save ---------- */
let F = null;
const sel = (k, v, opts, more = '') => `<select id="f-${k}" data-f="${k}"${more}>${opts.map(o => { const [x, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${x}"${String(x) === String(v) ? ' selected' : ''}>${t}</option>`; }).join('')}</select>`;
const upTo = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), yesno = [[1, 'Yes'], [0, 'No']];
const TEAMS = () => ['a', 'b'].map(t => {
  const x = F.t[t], nm = i => x.players[i].trim() || COLOR[t] + ' ' + (i + 1), opts = upTo(0, F.f.n - 1);
  const pick = (k, text) => `<label>${text}<select id="f-${k}${t}" data-f="${k}" data-t="${t}">${opts.map(i => `<option value="${i}" data-o="${t}${i}"${x[k] === i ? ' selected' : ''}>${esc(nm(i))}</option>`).join('')}</select></label>`;
  return `<section class="tset"><h3 class="${t}t">Team ${COLOR[t]}</h3><label>Team name<input id="t-${t}" data-f="tname" data-t="${t}" maxlength="24" autocomplete="off" placeholder="Team ${COLOR[t]}" value="${esc(x.name)}"></label><div class="grid">${opts.map(i => `<label>Player ${i + 1}<input id="t-${t}${i}" data-f="player" data-t="${t}" data-i="${i}" maxlength="24" autocomplete="off" placeholder="${COLOR[t]} ${i + 1}" value="${esc(x.players[i])}"></label>`).join('')}</div><div class="grid">${pick('cap', 'Captain')}${pick('vice', 'Vice captain')}</div></section>`;
}).join('');
const teamsOf = k => { const o = {}; for (const t of ['a', 'b']) { const x = (k && doc('c/' + k + '/teams/' + t)) || {}, [cap, vice] = leads(x); o[t] = { name: x.name || '', players: upTo(0, 9).map(i => (x.players || [])[i] || ''), cap, vice }; } return o; };
function fixLeads() { for (const t of ['a', 'b']) { const x = F.t[t], n = F.f.n; if (x.cap >= n) x.cap = x.vice === 0 ? 1 : 0; if (x.vice >= n || x.vice === x.cap) x.vice = x.cap === 0 ? 1 : 0; } }
function FORM() {
  const f = F.f, X = Rules.make(f), bad = Rules.check(f), dis = F.lock ? ' disabled' : '', inp = (k, text, type, more = '') => `<label>${text}<input id="f-${k}" data-f="${k}" type="${type}" autocomplete="off" value="${esc(F[k])}" ${more}></label>`;
  return `<div class="sheet" role="dialog" aria-label="Tournament settings"><div class="form"><h2>${F.id ? 'Edit tournament' : 'Create a tournament'}</h2>
  <div class="grid">${inp('name', 'Name', 'text', 'maxlength="40"')}${inp('year', 'Year', 'text', 'inputmode="numeric" maxlength="4"')}${inp('date', 'Date', 'date')}${inp('time', 'Start time', 'time')}<label>Lasts about${sel('hours', F.hours, upTo(1, 12).map(n => [n, pl(n, 'hour')]))}</label>${inp('place', 'Venue', 'text', 'maxlength="80"')}</div>
  ${inp('note', 'Message to players (optional)', 'text', 'maxlength="120" placeholder="Such as what to bring"')}
  <p class="dim">The invite and link are public, so think twice before entering a full home address.</p>
  <div><h3>Teams</h3><p class="dim">The captain and vice captain can change their players and keep score, before and during the tournament. If you do not choose, the first two players are used.</p></div>${TEAMS()}${F.id ? '' : `<label>Captain code (4 digits)<input id="t-code" data-f="code" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(F.code)}"></label><p class="dim">The captains and vice captains of both teams sign in with this one code. It starts as last time’s code if there was one. It never shows on the banner or public page.</p>`}
  <h3>Format</h3>${F.lock ? '<p><b>Scores have been entered, so the format is locked.</b> Clear the scores in Admin to change it.</p>' : ''}
  <div class="rset"><div class="dim"><span></span><span>Singles</span><span>Doubles</span><span>Points each</span><span></span></div>${f.rounds.map((r, i) => `<div><b>${f.final && i === f.rounds.length - 1 ? 'Final' : 'R' + (i + 1)}</b>${['s', 'd', 'p'].map(k => sel(k + i, r[k], k === 'p' ? upTo(1, 20) : upTo(0, 6), ` data-r="${i}" data-k="${k}" aria-label="Round ${i + 1} ${{ s: 'singles', d: 'doubles', p: 'points' }[k]}"${dis}`)).join('')}<button class="btn" id="rm${i}" data-act="rmround" data-i="${i}" aria-label="Remove round ${i + 1}"${f.rounds.length < 2 ? ' disabled' : dis}>×</button></div>`).join('')}</div>
  <div class="row"><button class="btn" id="addr" data-act="addround"${f.rounds.length > 7 ? ' disabled' : dis}>Add a round</button><button class="btn" id="std" data-act="standard"${dis}>Standard format</button></div>
  <div class="grid"><label>Players per team${sel('n', f.n, upTo(2, 10), dis)}</label><label>Most singles per player${sel('max', f.max, [[0, 'No limit'], ...upTo(1, 9)], dis)}</label><label>Repeat doubles pairs${sel('pairs', f.pairs ? 1 : 0, [[1, 'Not allowed'], [0, 'Allowed']], dis)}</label><label>Last round is a championship round${sel('final', f.final ? 1 : 0, yesno, dis)}</label><label>Game to${sel('to', f.to, [7, 11, 15, 21, 25, 31], dis)}</label><label>Win by${sel('by', f.by, [1, 2], dis)}</label><label>Serve changes every${sel('serve', f.serve, [[1, '1 point'], [2, '2 points'], [5, '5 points']], dis)}</label><label>If the cup is tied${sel('decider', f.decider ? 1 : 0, [[1, 'Deciding singles'], [0, 'Share the cup']], dis)}</label></div>
  <p class="sum${bad.length ? ' bad' : ''}">${bad.length ? bad.map(esc).join('<br>') : `${pl(X.MATCHES.length, 'match')}, ${pl(X.total, 'point')}. ${X.need} wins the cup.`}</p>
  ${F.id || F.first ? '' : `<div class="grid"><label>Make it the live tournament${sel('live', F.live, [[0, 'Not yet'], [1, 'Yes, now']])}</label></div>`}
  <div class="row"><button class="btn main" id="savecup" data-act="savecup"${bad.length ? ' disabled' : ''}>${F.id ? 'Save changes' : 'Create tournament'}</button><button class="btn" id="back" data-go="back">Cancel</button></div></div></div>`;
}
// When to send reminders, for the admin; players' calendars remind them by themselves.
function PLAN({ id: k, cup: c, fresh }) {
  const back = n => { const d = new Date(c.start); d.setDate(d.getDate() - n); return d.getTime(); };
  const rows = [[7, 'One week before'], [1, 'The day before'], [0, 'That morning']].filter(([n]) => !n || back(n) > Date.now());
  return `<section><h3>Reminders</h3><p>Players who tap Add to my calendar on the tournament page are reminded a week, a day and two hours before. For the group chat, send the Reminder picture on:</p><ul>${rows.map(([n, w]) => `<li><b>${w}:</b> ${esc(day(back(n)))}</li>`).join('')}</ul></section>
  ${fresh && admin() ? `<section><h3>Captain code</h3><p>Tell it to the captains separately, not in the group. They can pick players and keep score with it.</p><div class="list" style="margin-top:10px">${L && L.id === k && L.code ? CODE() : 'Saving the code'}</div></section>` : ''}`;
}
function POSTER() {
  const wa = 'https://wa.me/?text=' + encodeURIComponent(message()), fixed = card.kind === 'cancelled';
  return `<div class="sheet" role="dialog" aria-label="Share"><div><h2>${fixed ? 'Tell everyone it is off' : card.fresh ? esc(label(card.cup)) + ' is ready' : 'Share with the group'}</h2>${card.fresh ? '<p>Send the banner to your group now. The reminders and captain code are below it.</p>' : ''}${fixed ? '' : `<div class="pick">${['invite', 'reminder', ...(card.was || card.cup.was || card.kind === 'moved' ? ['moved'] : [])].map(k => `<button class="btn ${k === card.kind ? 'main' : ''}" id="k-${k}" data-act="kind" data-k="${k}" aria-pressed="${k === card.kind}">${k === 'invite' ? 'Invite' : k === 'reminder' ? 'Reminder' : 'New date'}</button>`).join('')}</div>`}
  ${pic ? `<img class="pic" src="${pic.url}" width="1080" height="1680" alt="${esc(message())}">` : '<p>Making the picture</p>'}
  <div class="row"><button class="btn main" id="shp" data-act="sharepic"${pic ? '' : ' disabled'}>Share the picture</button><button class="btn" id="svp" data-act="savepic"${pic ? '' : ' disabled'}>Save it</button><a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">Text on WhatsApp</a><button class="btn" id="cpy" data-act="copymsg">Copy the text</button></div>
  <p class="msg">${esc(message())}</p>${fixed || !ahead(card.cup) ? '' : PLAN(card)}<div class="row"><button class="btn" id="back" data-go="back">Done</button></div></div></div>`;
}
const O = {   // full-screen steps for one match
  lineup(D, m) {
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Lineup"><div><div><h2>${title(m)}</h2><p class="dim">Pick ${m.size === 1 ? 'one player' : 'two players'} from each team.${m.size === 2 ? ' Tap a chosen player to remove them.' : ''}</p></div>${['a', 'b'].map(t => {
      const p = d[t] || [];
      return `<section><h3 class="${t}t">${esc(tname(t))}</h3><div class="chips">${R.N.map(i => { const on = p.includes(i), why = on ? '' : R.blocked(D, t, m, i, m.size === 2 && p.length === 1 ? p : []), sw = why && R.swap(D, t, m, i);
        return `<button class="${t}" id="c-${t}${i}" data-act="pick" data-m="${m.id}" data-t="${t}" data-i="${i}" aria-pressed="${on}"${(why && !sw) || (!on && m.size === 2 && p.length === 2) ? ' disabled' : off()}>${esc(pname(t, i))}${sw ? `<small>Swap with ${title(sw)}</small>` : why ? `<small>${why}</small>` : ''}</button>`; }).join('')}</div></section>`; }).join('')}
    <div class="row"><button class="btn" id="back" data-go="back">Done</button><button class="btn main" id="st" data-act="start" data-m="${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Start match</button>${!m.tb ? `<button class="btn" id="fin" data-go="final-${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Enter a final score</button>` : ''}</div></div></div>`;
  },
  final(D, m) {
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Final score"><div><h2>${title(m)}</h2><div class="final">${['a', 'b'].map(t => `<label><b class="${t}t">${esc(names(t, d, m))}</b><input id="f-${t}" inputmode="numeric" maxlength="2" autocomplete="off" value="${d.status ? d['s' + t] : ''}"></label>`).join('')}</div><p class="dim">To ${R.f.to}, win by ${R.f.by}.${R.f.by > 1 ? ` Past ${R.f.to} the gap is exactly 2, such as ${R.f.to + 3}–${R.f.to + 1}.` : ''}</p><div class="row"><button class="btn main" id="fs" data-act="final" data-m="${m.id}"${off()}>Save result</button>${d.status === 'done' ? `<button class="btn" id="ro" data-act="reopen" data-m="${m.id}"${off()}>Reopen for scoring</button>` : ''}${d.status ? `<button class="btn" id="cl" data-act="clear" data-m="${m.id}"${off()}>${armed === 'clear' ? 'Tap again to clear the score' : 'Clear score'}</button>` : ''}<button class="btn" id="back" data-go="back">Cancel</button></div></div></div>`;
  },
  score(D, m) {
    const d = D[m.id]; if (!d || d.status !== 'live') return d && d.status === 'done' ? O.final(D, m) : O.lineup(D, m);
    const over = R.won(d.sa, d.sb), lead = d.sa > d.sb ? 'a' : 'b', sv = R.server(d), n = d.sa + d.sb;
    const point = !over && ['a', 'b'].find(t => R.won(d.sa + (t === 'a'), d.sb + (t === 'b')) && (t === 'a' ? d.sa > d.sb : d.sb > d.sa));
    const half = t => `<button class="${t}" id="pt-${t}" data-act="point" data-m="${m.id}" data-t="${t}" aria-label="Point to ${esc(names(t, d, m))}, now ${d['s' + t]}"${over ? ' disabled' : off()}><span class="who">${esc(names(t, d, m))}</span><span class="num">${d['s' + t]}</span><span class="sv">${over ? '' : sv === t ? 'Serving' : ''}</span></button>`;
    return `<div class="ump" role="dialog" aria-label="Umpire"><div class="bar"><b>${title(m)}</b><span aria-live="polite">${over ? esc(tname(lead)) + ' win it' : point ? 'Match point' : R.deuce(d) ? 'Deuce' : worth(m)}</span></div>
    <div class="court">${(flip ? ['b', 'a'] : ['a', 'b']).map(half).join('')}</div>
    <div class="bar"><button class="btn" id="un" data-act="undo" data-m="${m.id}"${d.log ? off() : ' disabled'}>Undo</button>${n ? '' : `<button class="btn" id="fst" data-act="first" data-m="${m.id}"${off()}>Switch server</button>`}<button class="btn" id="fl" data-act="flip">Swap ends</button><button class="btn" id="back" data-go="back">Close</button>${over ? `<button class="btn go" id="sv" data-act="save" data-m="${m.id}"${off()}>Save ${Math.max(d.sa, d.sb)}–${Math.min(d.sa, d.sb)}</button>` : ''}</div></div>`;
  }
};

/* ---------- drawing: only touch the page when the markup really changed ---------- */
let force = false, armed = '', flip = false, lastTab = 'board'; const shown = {};
function paint(id, html) {
  if (shown[id] === html) return;
  const f = document.activeElement, box = $(id);
  if (f && (f.tagName === 'INPUT' || (f.tagName === 'SELECT' && !force)) && box.contains(f) && shown[id]) return;   // never rebuild a box being typed in
  const keep = f && box.contains(f) && f.id, y = box.firstElementChild && box.firstElementChild.scrollTop;
  box.innerHTML = html; shown[id] = html;
  if (keep && $(keep)) $(keep).focus({ preventScroll: true });
  if (y && box.firstElementChild) box.firstElementChild.scrollTop = y;
}
const TABS = [['board', 'Scores'], ['round', 'Matches'], ['teams', 'Teams'], ['players', 'MVP'], ['rules', 'Rules']];
function draw() {
  let [name, arg] = (location.hash.slice(1) || 'board').split('-');
  if (/^\d{4}$/.test(name)) { arg = loaded && ofYear(name); name = arg ? 'cup' : 'board'; if (arg) lastTab = 'cup-' + arg; }
  if (name === 'cup' && arg) { view = arg; }
  sync(); try { view ? sessionStorage.setItem('lctt_view', view) : sessionStorage.removeItem('lctt_view'); } catch {}
  const D = matches(), m = O[name] && R.find(arg);
  if (V[name] && !/^#\d{4}$/.test(location.hash)) lastTab = location.hash.slice(1) || 'board';
  const [tab, targ] = lastTab.split('-');
  const none = ready() && !liveId() && !(doc('cups/' + id()) || {}).gone && !['admin', 'cups'].includes(tab);
  paint('view', none ? V.none() : V[tab](D, targ));
  paint('nav', TABS.map(([k, l]) => `<a href="#${k}" ${k === (tab === 'cup' ? 'board' : tab) ? 'aria-current="page"' : ''}>${l}</a>`).join(''));
  paint('over', name === 'signin' && !admin() ? SIGNIN() : name === 'settings1' && F && admin() ? FORM() : name === 'links' && L && admin() ? LINKS() : name === 'poster' && card ? POSTER() : m && ready() && canWrite ? O[name](D, m) : '');
  document.body.style.overflow = $('over').innerHTML ? 'hidden' : '';
  if (ready()) document.title = label(cup()).trim();
}
let lastHash = '';
function route() { armed = ''; boss = false; if (location.hash !== '#settings1') F = null; shown.over = null; if (document.activeElement) document.activeElement.blur(); draw(); const h = location.hash; if ((V[h.slice(1).split('-')[0]] || /^#\d{4}$/.test(h)) && lastHash && !O[lastHash.slice(1).split('-')[0]]) scrollTo(0, 0); lastHash = h || '#board'; }
addEventListener('hashchange', route);
const go = h => { location.hash = h; };
function twice(k) { if (armed === k) { armed = ''; return true; } armed = k; draw(); setTimeout(() => { if (armed === k) { armed = ''; draw(); } }, 4000); return false; }

const ACT = {
  signout() { setMe(null); draw(); },
  pick(m, d, e) { const t = e.t, i = +e.i, p = d[t] || [], D = matches();
    const sw = !p.includes(i) && R.blocked(D, t, m, i, []) && R.swap(D, t, m, i);
    if (sw) { put(at('matches/' + sw.id), { ...D[sw.id], [t]: p }); toast(pname(t, p[0]) + ' moves to ' + title(sw) + '.'); }
    put(at('matches/' + m.id), { ...d, [t]: p.includes(i) ? p.filter(x => x !== i) : m.size === 1 ? [i] : [...p, i] }); },
  start(m, d) {
    const D = matches(); if (!R.ready(D, m)) return toast('Check the lineup first.');
    const busy = R.MATCHES.filter(x => x.id !== m.id && (D[x.id] || {}).status === 'live').flatMap(x => ['a', 'b'].flatMap(t => D[x.id][t].filter(i => d[t].includes(i)).map(i => pname(t, i))));
    if (busy.length) toast(busy[0] + ' is still playing another match.');
    put(at('matches/' + m.id), { a: d.a, b: d.b, sa: 0, sb: 0, log: '', first: 'a', status: 'live', at: Date.now() }); go('score-' + m.id);
  },
  point(m, d, e) { if (d.status !== 'live' || R.won(d.sa, d.sb)) return; const k = 's' + e.t; put(at('matches/' + m.id), { ...d, [k]: d[k] + 1, log: (d.log || '') + e.t }); if (navigator.vibrate) try { navigator.vibrate(20); } catch {} },
  undo(m, d) { if (!d.log) return; const k = 's' + d.log.slice(-1); put(at('matches/' + m.id), { ...d, [k]: d[k] - 1, log: d.log.slice(0, -1) }); },
  first(m, d) { put(at('matches/' + m.id), { ...d, first: d.first === 'a' ? 'b' : 'a' }); },
  flip() { flip = !flip; draw(); },
  save(m, d) { if (!R.won(d.sa, d.sb)) return; put(at('matches/' + m.id), { ...d, status: 'done', at: Date.now() }); go(lastTab); },
  final(m, d) {
    const v = ['f-a', 'f-b'].map(i => /^\d+$/.test($(i).value.trim()) ? +$(i).value : NaN);
    if (!R.validFinal(...v)) return toast('That is not a finished score. ' + example());
    const same = d.sa === v[0] && d.sb === v[1];
    put(at('matches/' + m.id), { ...d, sa: v[0], sb: v[1], log: same ? d.log || '' : '', first: d.first || 'a', status: 'done', at: d.status === 'done' ? d.at : Date.now() }); go(lastTab);
  },
  reopen(m, d) { put(at('matches/' + m.id), { ...d, status: 'live' }); go('score-' + m.id); },
  clear(m, d) { if (twice('clear')) { put(at('matches/' + m.id), { a: d.a, b: d.b }); go(lastTab); } },
  draw() { const D = matches(); if (R.MATCHES.some(m => R.early(m) && D[m.id] && (D[m.id].a || D[m.id].b)) && !twice('draw')) return; armed = ''; const x = R.draw(); for (const id in x) put(at('matches/' + id), x[id]); toast('The lineups are set.'); },
  ics() { const c = cup(), u = URL.createObjectURL(new Blob([ics(id(), c)], { type: 'text/calendar' })); download(u, label(c).replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-') + '.ics'); toast('Open the downloaded file to add it with its reminders.'); setTimeout(() => URL.revokeObjectURL(u), 60000); },
  links(m, d, e) { L = { id: e.id, code: '' }; go('links'); loadCode(); },
  async copycode(m, d, e) { try { await navigator.clipboard.writeText(e.text); toast('Copied. Send it privately.'); } catch { toast('Could not copy. Use the WhatsApp button instead.'); } },
  newcode(m, d, e) { if (twice('nc')) loadCode(newCode()); },
  boss() { boss = true; shown.over = null; if (document.activeElement) document.activeElement.blur(); draw(); $('pw').focus(); },
  invite() { share('invite', id(), cup()); },
  banner(m, d, e) { share('invite', e.id, cup(e.id)); },
  kind(m, d, e) { card.kind = e.k; card.was = e.k === 'moved' ? card.cup.was || card.was : 0; paintCard(); },
  async sharepic() {
    const data = { files: [pic.file], text: message() };
    if (!navigator.canShare || !navigator.canShare(data)) { ACT.savepic(); return toast('Picture saved. Attach it in your WhatsApp group.'); }
    try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') { ACT.savepic(); toast('Picture saved. Attach it in your WhatsApp group.'); } }
  },
  savepic() { download(pic.url, pic.name); },
  async copymsg() { try { await navigator.clipboard.writeText(message()); toast('Copied.'); } catch { toast('Could not copy. Press and hold the text instead.'); } },

  newcup() {
    const all = Object.values(cups()), k = liveId(), X = rulesOf(k), y = all.length ? Math.max(...all.map(c => +c.year || 0)) + 1 : new Date(Date.now() + 45 * 864e5).getFullYear();
    view = null; F = { id: '', name: NAME, year: y, date: '', time: '', hours: 4, place: cup(k).place || '', note: '', f: Rules.clean(cup(k).format), t: teamsOf(k), live: !k || X.standing(matches(k, X)).champ ? 1 : 0, first: !k, code: newCode() }; go('settings1');
    if (k && !practice) { const f = F; api('rpc/lctt_codes', { p_token: me.token, p_cup: k, p_code: null }).then(c => { if (F === f && !f.ownCode && c) { f.code = c; const box = $('t-code'); if (box) box.value = c; draw(); } }).catch(() => {}); }
  },
  editcup(m, d, e) {
    const c = cup(e.id), t = c.start && new Date(c.start), p = n => String(n).padStart(2, '0');
    F = { id: e.id, name: c.name || NAME, year: c.year, date: t ? `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}` : '', time: t ? `${p(t.getHours())}:${p(t.getMinutes())}` : '', hours: c.hours || 4, place: c.place || '', note: c.note || '', f: Rules.clean(c.format), lock: started(e.id), t: teamsOf(e.id) }; F.t0 = JSON.stringify(F.t); go('settings1');
  },
  addround() { const r = F.f.rounds, l = r.at(-1); r.push({ ...l, p: Math.min(20, l.p + 1) }); draw(); },
  rmround(m, d, e) { F.f.rounds.splice(+e.i, 1); draw(); },
  standard() { F.f = Rules.clean(); draw(); },
  savecup() {
    const year = +F.year, name = F.name.trim() || NAME;
    if (!(year >= 2020 && year <= 2100)) return toast('Enter the year, such as 2028.');
    if (!F.date) return toast('Choose the date.');
    if (!F.time) return toast('Choose the start time.');
    if (!F.place.trim()) return toast('Enter the venue.');
    const start = new Date(F.date + 'T' + F.time).getTime(); if (start !== start) return toast('Check the date and time.');
    const old = F.id ? cup(F.id) : null, k = F.id || year + 'x' + Math.random().toString(36).slice(2, 6), f = F.lock ? Rules.clean(old.format) : Rules.clean(F.f), shift = old && old.start && start && old.start !== start;
    if (Rules.check(f).length) return;
    const c = { name, year, start, hours: +F.hours, place: F.place.trim(), note: F.note.trim(), format: f, was: shift ? old.start : (old && old.was) || 0 };
    $('toast').textContent = '';
    if (old && !F.lock && JSON.stringify(f) !== JSON.stringify(Rules.clean(old.format))) { let n = 0; for (const p of every()) if (p.startsWith('c/' + k + '/matches/') && (doc(p).a || doc(p).b)) { save(p, {}); n++; } if (n) toast('The format changed, so the lineups were cleared.'); }
    if (!F.id && !/^\d{4}$/.test(F.code)) return toast('The captain code needs 4 digits.');
    fixLeads(); const code = F.id ? '' : F.code, now = F.t, was = F.t0 && JSON.parse(F.t0); let moved = false;
    save('cups/' + k, c); if (!old && +F.live) save('settings/app', { current: k });
    for (const t of ['a', 'b']) { const x = now[t]; if (was && JSON.stringify(x) === JSON.stringify(was[t])) continue; if (was && (was[t].cap !== x.cap || was[t].vice !== x.vice)) moved = true; save('c/' + k + '/teams/' + t, { name: x.name.trim(), players: x.players.map(p => p.trim()), cap: x.cap, vice: x.vice }); }
    F = null; lastTab = 'admin'; if (code) { L = { id: k, code: '' }; loadCode(code); }
    if (!old || (start && !old.start)) { share('invite', k, c); card.fresh = !old; draw(); } else if (shift || (old.place || '') !== c.place && start) share('moved', k, c, shift ? old.start : 0); else { toast(moved ? 'Saved. Tell the new captain the captain code, or make a new one in Captain code.' : 'Saved.'); go('admin'); }
  },
  golive(m, d, e) { save('settings/app', { current: e.id }); toast(label(cup(e.id)) + ' is live now.'); },
  wipe(m, d, e) { if (!twice('wipe' + e.id)) return; for (const p of every()) if (p.startsWith('c/' + e.id + '/matches/')) save(p, {}); toast('Scores and lineups cleared.'); },
  drop(m, d, e) {
    if (!twice('drop' + e.id)) return; const c = cup(e.id), tell = !started(e.id), wasLive = e.id === liveId();
    save('cups/' + e.id, { ...c, gone: true }); if (wasLive) save('settings/app', liveId() ? { current: liveId() } : {});
    if (tell) share('cancelled', e.id, c); else toast('Deleted.');
  }
};
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act],[data-go]'); if (!b || b.disabled) return;
  const f = document.activeElement; if (F && f && f.tagName === 'INPUT') f.blur();
  if (b.dataset.go) return go(b.dataset.go === 'back' ? lastTab : b.dataset.go);
  const m = b.dataset.m && R.find(b.dataset.m); ACT[b.dataset.act](m, m && doc(at('matches/' + m.id)) || {}, b.dataset);
});
document.addEventListener('input', ev => { const k = ev.target.dataset.f; if (!F || !k || ev.target.tagName !== 'INPUT') return;
  const { t, i } = ev.target.dataset, val = ev.target.value;
  if (k === 'tname') { F.t[t].name = val; return; }
  if (k === 'code') { F.code = val.trim(); F.ownCode = true; return; }
  if (k === 'player') { F.t[t].players[+i] = val; for (const o of document.querySelectorAll(`[data-o="${t}${i}"]`)) o.textContent = val.trim() || COLOR[t] + ' ' + (+i + 1); return; }
  F[k] = val;
  if (k === 'year') F.typed = true;
  if (k === 'date' && !F.typed && !F.id && /^20\d\d-/.test(F.date)) { F.year = F.date.slice(0, 4); $('f-year').value = F.year; } });
document.addEventListener('change', ev => {
  const s = ev.target, k = s.dataset.f;
  if (F && k && s.tagName === 'SELECT') {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    if (k === 'cap' || k === 'vice') { const x = F.t[s.dataset.t], other = k === 'cap' ? 'vice' : 'cap', v = +s.value; if (x[other] === v) x[other] = x[k]; x[k] = v; }
    else if (s.dataset.r) F.f.rounds[+s.dataset.r][s.dataset.k] = +s.value; else if (['pairs', 'final', 'decider'].includes(k)) F.f[k] = s.value === '1'; else if (k in F.f) F.f[k] = +s.value; else F[k] = +s.value;
    fixLeads(); force = true; draw(); force = false; return;
  }
  const { team: t, i } = ev.target.dataset; if (!t) return;
  const v = ev.target.value.trim(), cur = team(t), players = Array.from({ length: Math.max(R.f.n, (cur.players || []).length) }, (_, k) => (cur.players || [])[k] || '');
  if (i !== undefined) players[+i] = v;
  put(at('teams/' + t), { ...cur, name: i === undefined ? v : cur.name || '', players });
});
document.addEventListener('submit', async ev => {
  ev.preventDefault();
  if (ev.target.id === 'setcode') { const v = $('own').value.trim(); if (!/^\d{4}$/.test(v)) return toast('The code needs 4 digits.'); if (await loadCode(v) || practice) { if ($('own')) $('own').value = ''; toast('The captain code is now ' + v + '.'); } return; }
  if (ev.target.id !== 'login') return;
  const b = $('enter'), k = id(), code = $('code') && $('code').value.trim(); b.disabled = true;
  try {
    const x = code ? await api('rpc/lctt_code', { p_cup: k, p_code: code, p_team: ev.target.elements.team.value }) : await api('rpc/lctt_login', { p_name: 'admin', p_password: $('pw').value });
    if (x.token) { setMe(code ? { name: ev.target.elements.team.value, token: x.token, cup: k } : { name: 'admin', token: x.token }); toast(code ? 'Signed in. You can pick players and keep score.' : 'Signed in as admin.'); return go(code ? lastTab : 'admin'); }
    toast(x.error === 'wait' ? (code ? 'Too many wrong tries. Try again later, or ask the admin for a new code.' : 'Too many wrong tries. Wait a minute and try again.') : code ? 'That code is not right for this tournament.' : 'That password is not right.');
  } catch { toast('Could not reach the server. Try again.'); }
  b.disabled = false;
});
document.addEventListener('focusout', () => setTimeout(draw));
route(); connect();
}
