{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

/* ---------- data: `server` is what the database last said, `mine` is edits still on their way ---------- */
const server = {}, mine = {};
let backend = null, canWrite = false, note = '', sending = false, late = false, loaded = false;
const ready = () => loaded;
const doc = path => path in mine ? mine[path] : server[path];

/* ---------- tournaments: cups/<id> holds the settings, c/<id>/... its teams and matches ---------- */
const NAME = 'Delaware Smash', SITE = 'Delaware Sports';
const sport = (f = R.f) => Sports.of(f);
const kindOf = f => sport(f) === Sports.S.other ? Rules.typeName(f) : sport(f).name + ', ' + Rules.typeName(f).replace(/^[SD]/, x => x.toLowerCase());
const every = () => new Set([...Object.keys(server), ...Object.keys(mine)]);
function cups() {
  const o = {}; for (const k of every()) if (k.startsWith('cups/')) { const d = doc(k); if (d && !d.gone) o[k.slice(5)] = d; }
  return o;
}
function liveId() { const all = cups(), c = (doc('settings/app') || {}).current; return all[c] ? c : Object.keys(all).sort((a, b) => all[b].year - all[a].year)[0] || ''; }
let view = null; try { view = sessionStorage.getItem('ds_view'); } catch {}
const id = () => view || liveId();
const cup = (k = id()) => cups()[k] || doc('cups/' + k) || {};
const label = c => (c.name || NAME) + ' ' + (c.year || '');
const made = {}; const rulesOf = k => { const j = JSON.stringify(Rules.clean(cup(k).format)); return made[j] ||= Rules.make(JSON.parse(j)); };
let R = Rules.make();
const at = p => 'c/' + id() + '/' + p;
const matches = (k = id(), X = R) => { const o = {}; for (const m of X.ALL) { const d = doc('c/' + k + '/matches/' + m.id); if (d) o[m.id] = d; } if (X.ev) { const x = doc('c/' + k + '/teams/a') || {}; o.order = x.order; o.feed = x.feed; } return o; };
const started = k => { for (const p of every()) if (p.startsWith('c/' + k + '/matches/') && (doc(p) || {}).status) return true; return false; };
const main = () => practice || !!me && me.name === 'admin';              // signed in with the admin password: every tournament
const pinned = () => !practice && !!me && me.name === 'cup';             // signed in with a tournament's admin PIN: that one only
const admin = () => main() || pinned() && me.cup === id();
function sync() { if (view === 'live' || (view && loaded && view === liveId())) view = null; R = rulesOf(id()); canWrite = (admin() || !!me && me.cup === id()) && !!cups()[id()]; }

function put(path, data) { if (!ready() || !canWrite) return toast(ready() ? R.ev ? 'Only the admin and scorers can change this.' : 'Only the admin, captains and vice captains can change this.' : 'Still connecting.'); save(path, data); }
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
const SB = window.DS, revs = {};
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
    take(await api('ds_docs?select=path,data,rev'));
    lastGood = Date.now(); late = false; loaded = true;
  } catch (e) {
    if (e.code === 'PGRST205' || e.code === '42P01') return startPractice();
    if (Date.now() - lastGood > 25000 || !ready()) late = true;
  }
  draw();
}
// me: the admin { name:'admin', token }, a tournament's admin { name:'cup', token, cup } after its PIN, or a team's captain or vice captain { name:'a'|'b', token, cup } after choosing the team and entering the captain code
function setMe(v) { me = v; store.set('ds_scorer', v); }
function startPractice() {               // the database has not been set up yet
  practice = true; note = 'Practice mode: everything stays on this device until the live database is set up.';
  const load = () => { for (const k in server) delete server[k]; Object.assign(server, store.get('ds_practice') || {}); loaded = true; draw(); };
  backend = { async write(p, d) { const all = store.get('ds_practice') || {}; all[p] = d; store.set('ds_practice', all); } };
  addEventListener('storage', load); load();
}
async function connect() {
  const saved = store.get('ds_scorer'); setMe(saved && (saved.name === 'admin' || (/^(a|b|cup)$/.test(saved.name) && saved.cup)) ? saved : null); draw();
  backend = { async write(path, data) { take([{ path, data, rev: await api('rpc/ds_write', { p_token: me && me.token, p_path: path, p_data: data }) }]); } };
  await refresh(); if (practice) return;
  if (me && me.cup) api('rpc/ds_who', { p_key: me.token }).then(x => { if (!x) { const pin = pinned(); setMe(null); draw(); toast(`The ${pin ? 'tournament PIN' : 'captain code'} was changed. Ask the admin for the new one.`); } }).catch(() => {});
  setInterval(() => { if (!document.hidden) refresh(); }, 10000);      // safety net under the instant updates
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  addEventListener('online', refresh);
  const js = document.createElement('script');
  js.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
  js.onload = () => window.supabase.createClient(SB.url, SB.key, { auth: { persistSession: false } }).channel('ds')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ds_docs' }, x => { take([x.new]); draw(); })
    .subscribe(state => { if (state === 'SUBSCRIBED') refresh(); });
  document.head.append(js);
}

/* ---------- names and small pieces ---------- */
const COLOR = { a: 'Red', b: 'Blue' };
const team = t => doc(at('teams/' + t)) || {};
const tname = t => team(t).name || 'Team ' + COLOR[t];
const pname = (t, i) => (team(t).players || [])[i] || COLOR[t] + ' ' + (i + 1);
const entrant = (e, k = id(), X = R) => { const p = (doc('c/' + k + '/teams/a') || {}).players || []; if (X.f.mode === 's') return p[e] || 'Player ' + (e + 1); const x = [p[2 * e], p[2 * e + 1]].filter(Boolean); return x.length ? x.join(' & ') : 'Pair ' + (e + 1); };
const slotName = x => Number.isInteger(x.e) ? entrant(x.e) : x.text || '';
const names = (t, d, m) => R.ev ? (d && d[t] && d.status ? entrant(d[t][0]) : slotName(R.slots(matches())[m.id][t === 'a' ? 0 : 1])) : d && d[t] && d[t].length ? d[t].map(i => pname(t, i)).join(' & ') : (m.kind === 's' ? 'Player' : 'Pair') + ' to be picked';
// Captain and vice captain: player numbers, the first two unless the admin picks others.
const leads = x => { const c = Number.isInteger(x && x.cap) ? x.cap : 0, v = Number.isInteger(x && x.vice) && x.vice !== c ? x.vice : c === -1 ? -1 : c ? 0 : 1; return [c, v]; };
const badge = (t, i) => ['Captain', 'Vice captain'][leads(team(t)).indexOf(i)] || '';
const mine2 = t => admin() || !!me && me.name === t;       // whose players this person may change
const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : w === 'match' ? 'es' : 's');
const rname = r => R.f.final && r === R.last ? 'Final' : 'Round ' + r;
const title = m => m.label ? m.label : m.tb ? 'Deciding singles' : (m.final ? 'Championship' : 'Round ' + m.round) + (m.kind === 's' ? ' (Singles)' : ' (Doubles)') + ' Match ' + m.n;
const worth = m => R.ev ? lengthOf(m.best) : m.tb ? 'Winner takes the cup' : pl(m.pts, 'point');
const off = () => canWrite && ready() ? '' : ' disabled';
const example = () => `Try ${R.f.to}–${R.f.to - R.f.by}${R.f.by > 1 ? ` or ${R.f.to + 1}–${R.f.to - 1}` : ''}.`;
const lengthOf = (best, f = R.f) => Sports.cap1(Sports.length(f, best));

/* dates always show in Delaware time, wherever the phone is */
const ZONE = 'America/New_York';
const D8 = { timeZone: ZONE, weekday: 'long', month: 'long', day: 'numeric' }, HM = { timeZone: ZONE, hour: 'numeric', minute: '2-digit' };
const day = t => new Date(t).toLocaleDateString('en-US', D8), clock = t => new Date(t).toLocaleTimeString('en-US', HM);
const until = t => { const f = x => Date.parse(new Date(x).toLocaleDateString('en-CA', { timeZone: ZONE })), n = Math.round((f(t) - f(Date.now())) / 864e5); return n < 0 ? '' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days'; };
const fromZone = (date, time) => { const want = Date.parse(date + 'T' + time + ':00Z'); let t = want; for (let i = 0; i < 2; i++) t += want - Date.parse(new Date(t).toLocaleString('sv-SE', { timeZone: ZONE }).replace(' ', 'T') + 'Z'); return t; };
const ends = c => c.start + (c.hours || 4) * 36e5, ahead = c => c.start && ends(c) > Date.now();
// Links carry the name and year: #delaware-smash-2027. #2027 and #cup-<id> work too, and the id is used if two share a name and year.
const slug = c => ((c.name || NAME).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tournament') + '-' + c.year;
function byLink(h) {
  if (!/(^|-)\d{4}$/.test(h)) return '';
  const all = cups(), l = liveId(), same = c => slug(c) === h || String(c.year) === h; if (l && same(all[l])) return l;
  const k = Object.keys(all).find(k => same(all[k])); if (k) return k;
  for (const p of every()) if (p.startsWith('cups/') && doc(p).year && same(doc(p))) return p.slice(5); return '';
}
const hashCup = () => loaded ? byLink(location.hash.slice(1)) : '';
const link = k => location.origin + location.pathname + '#' + (cup(k).year && byLink(slug(cup(k))) === k ? slug(cup(k)) : 'cup-' + k);

// The invite has its own link, /invite/#name-year. It shows the invite until the admin starts the tournament (or a match starts), then the live scores.
const isOn = k => !!cup(k).on || started(k);
// Teams stay between the admin and captains until the admin finalizes them; everyone else sees only the list of players.
const isFinal = k => !!cup(k).final, teamsShown = k => isFinal(k) || isOn(k);
const teamNames = k => ['a', 'b'].map(t => ((doc('c/' + k + '/teams/' + t) || {}).players || []).slice(0, rulesOf(k).f.n).map(p => p.trim()).filter(Boolean));
const listOfPlayers = k => { const p = poolOf(k); return p.length ? p : [...new Set(teamNames(k).flat())].sort((x, y) => x.localeCompare(y)); };
const inviting = k => !!cups()[k] && !isOn(k);
const inviteLink = k => link(k).replace(/(index\.html)?#/, 'invite/#');

/* ---------- invites, reminders and calendar ---------- */
let card = null, pic = null, picNo = 0;                       // what the share screen is showing
const KIND = { invite: 'You’re invited', reminder: 'Reminder', moved: 'New date', cancelled: 'Cancelled' };
const kindName = () => card.kind === 'moved' && !card.was ? 'New details' : KIND[card.kind];
const gist = X => `${pl(X.MATCHES.length, 'match')}, ${pl(X.total, 'point')}. ${X.need} wins the cup.`;     // 28 matches, 80 points. 41 wins the cup.
const formatLine = X => kindOf(X.f) + ', ' + Sports.length(X.f, X.f.best) + '.';
const hasTrophies = c => c.year === 2027 && !Rules.isEvent(c.format) && sport(c.format) === Sports.S.tt;   // the photographed set is engraved for the 2027 table tennis cup
function message() {
  const c = card.cup, X = Rules.make(c.format), l = [kindName() + ': ' + label(c)];
  if (c.start) l.push((card.kind === 'cancelled' ? 'It was planned for ' : '') + day(c.start) + ', ' + clock(c.start) + (card.kind === 'reminder' && until(c.start) ? ' (' + until(c.start) + ')' : ''));
  if (card.was) l.push('It was ' + day(card.was) + ', ' + clock(card.was) + '.');
  if (card.kind === 'cancelled') return [...l, 'It will not take place. Please remove it from your calendar.'].join('\n');
  if (c.place) l.push('Where: ' + c.place); if (c.note) l.push(c.note);
  if (!X.ev && sport(X.f) !== Sports.S.tt) l.push(kindOf(X.f) + '.');
  if (X.ev) { l.push(formatLine(X)); if (card.kind === 'reminder' && ((doc('c/' + card.id + '/teams/a') || {}).players || []).some(Boolean)) l.push((X.f.mode === 'd' ? 'Pairs: ' : 'Players: ') + X.N.map(e => entrant(e, card.id, X)).join(', ')); }
  else if (card.kind === 'reminder') for (const t of ['a', 'b']) { const d = doc('c/' + card.id + '/teams/' + t) || {}, p = (d.players || []).slice(0, X.f.n).filter(Boolean); if (p.length) l.push((d.name || 'Team ' + COLOR[t]) + ': ' + p.join(', ')); }
  l.push((card.kind === 'moved' ? 'Please add the new date to your calendar: ' : 'Add it to your calendar and follow live: ') + (inviting(card.id) ? inviteLink(card.id) : link(card.id)));
  return l.join('\n');
}
function posterData(k, c, kind, was, kindText) {
  const X = Rules.make(c.format), photo = ((SB.intro || {})[k] || {}).art;
  return { label: kindText, title: c.name || NAME, year: c.year, off: kind === 'cancelled', trophies: hasTrophies(c) && kind !== 'cancelled',
    when: c.start ? day(c.start).replace(/ (\d+)$/, '\u00a0$1') : 'Date to be announced', time: c.start ? clock(c.start) : '', was: was ? day(was) : '', place: c.place || 'Venue to be announced', note: c.note || '',
    stats: X.ev ? [[X.people, 'players'], [X.MATCHES.length, 'matches'], ...(X.f.best > 1 ? [[X.f.best, sport(X.f).part + 's at most']] : []), [X.f.to, sport(X.f).unit + 's ' + (X.f.best > 1 || sport(X.f).unit === 'point' ? 'a ' + sport(X.f).part : 'to win')]] : [[2 * X.f.n, 'players'], [X.last, X.last === 1 ? 'round' : 'rounds'], [X.MATCHES.length, 'matches'], [X.total, 'points']], art: photo || sport(X.f).art, word: photo || !sport(X.f).plain ? '' : sport(X.f) === Sports.S.other ? 'Game on' : sport(X.f).name, rule: X.ev ? formatLine(X) : ([Sports.S.tt, Sports.S.other].includes(sport(X.f)) ? '' : sport(X.f).name + '. ') + gist(X), link: link(k).replace(/^https?:\/\//, '') };
}
const posterOf = (...a) => window.Poster(posterData(...a));
async function paintCard() {
  const c = card.cup, no = ++picNo; if (pic) URL.revokeObjectURL(pic.url); pic = null; draw();
  const blob = await posterOf(card.id, c, card.kind, card.was, kindName());
  if (no !== picNo || !blob) return;
  const name = (label(c) + ' ' + card.kind).replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-') + '.jpg';
  pic = { url: URL.createObjectURL(blob), name, file: new File([blob], name, { type: 'image/jpeg' }) }; draw();
}
function share(kind, k, c, was) { card = { kind, id: k, cup: { ...c }, was: was || (kind === 'moved' ? c.was : 0) }; go('poster'); paintCard(); }
function ics(k, c) {
  const z = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''), e = s => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const alarm = (t, w) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + e(label(c)) + ' ' + w, 'TRIGGER:-' + t, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Delaware Sports//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', 'UID:' + k + '@delaware-sports', 'DTSTAMP:' + z(Date.now()), 'SEQUENCE:' + Math.floor(Date.now() / 60000 % 1e8), 'DTSTART:' + z(c.start), 'DTEND:' + z(ends(c)), 'SUMMARY:' + e(label(c)), 'LOCATION:' + e(c.place), 'DESCRIPTION:' + e((c.note ? c.note + '\n' : '') + link(k)), 'URL:' + link(k), ...alarm('P7D', 'is in a week'), ...alarm('P1D', 'is tomorrow'), ...alarm('PT2H', 'starts in 2 hours'), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
const gcal = (k, c) => { const z = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''); return 'https://calendar.google.com/calendar/render?action=TEMPLATE&' + new URLSearchParams({ text: label(c), dates: z(c.start) + '/' + z(ends(c)), location: c.place || '', details: (c.note ? c.note + '\n' : '') + link(k) }); };
// The Android app adds window.DSApp for things a web view cannot do by itself.
const phone = window.DSApp || null;
const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
async function copy(text) { if (phone) return phone.copy(text); await navigator.clipboard.writeText(text); }
function download(url, name) { const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); }
let toastT; function toast(s) { $('toast').textContent = s; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', 4500); }

// One match in a singles or doubles event.
function card2(m, D, S = R.slots(D)) {
  const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live', s = S[m.id], go2 = R.known(s), t0 = R.tally(d.games);
  const side = (t, i) => `<div class="side n ${w && w !== t ? 'lost' : ''}"><span${Number.isInteger(s[i].e) ? '' : ' class="dim"'}>${esc(slotName(s[i]))}</span><span class="num">${w ? d['s' + t] : live ? (m.best > 1 ? `<small>${t0[i]}</small> ` : '') + d['s' + t] : ''}</span></div>`;
  const acts = !canWrite || !go2 ? '' : live ? `<button class="btn main" id="go-${m.id}" data-go="score-${m.id}"${off()}>Keep scoring</button>`
    : w ? `<button class="btn" id="go-${m.id}" data-go="final-${m.id}"${off()}>Fix result</button>`
    : `<button class="btn" id="ln-${m.id}" data-go="final-${m.id}"${off()}>Enter score</button><button class="btn main" id="go-${m.id}" data-act="start" data-m="${m.id}"${off()}>Start match</button>`;
  return `<article class="m ${live ? 'live' : ''}"><div class="top"><b>${title(m)}</b><span>${live ? 'Live now' : w ? (d.wo ? 'Walkover' : '') : worth(m)}</span></div>${side('a', 0)}${side('b', 1)}${(d.games || []).length ? `<p class="dim">${d.games.map(g => g[0] + '–' + g[1]).join(', ')}</p>` : ''}${acts && `<div class="row">${acts}</div>`}</article>`;
}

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
  return `${esc(tname(t))} lead by ${pl(Math.abs(s.a - s.b), 'point')} and need ${R.need - s[t]} more`;
}
const status = () => { if (note) return note; if (!me) return 'You are watching live.'; if (me.name === 'admin') return 'Signed in as admin.'; if (pinned()) return 'Signed in as admin of ' + label(cup(me.cup)) + '.';
  if (Rules.isEvent(cup(me.cup).format)) return 'Signed in as scorer. You can change names and keep score.';
  return 'Signed in as captain of ' + ((doc('c/' + me.cup + '/teams/' + me.name) || {}).name || 'Team ' + COLOR[me.name]) + '. You can pick players and keep score.'; };
const who = () => !ready() ? '' : `${late ? '<p class="dim">Connection lost. Showing the last scores received and trying again.</p>' : ''}`;
// An admin signs out with the small link at the top right of every page.
const OUT = () => ready() && !practice && (main() || pinned()) ? '<div class="outbar"><button id="out" data-act="signout">Sign out</button></div>' : '';
// The very bottom of every page: signing in, the way to Admin, and a captain's or scorer's sign out.
const SIGNS = tab => !ready() || tab === 'admin' ? '' : `<div class="wrap signs">${me || note ? `<p class="dim">${esc(status())}</p>` : ''}<div class="row">${main() || pinned() ? '<button class="btn main" id="adm" data-go="admin">Admin</button>' : ''}${practice || main() || pinned() ? '' : me ? '<button class="btn" id="out" data-act="signout">Sign out</button>' : !(id() in cups()) ? '<button class="btn" id="in" data-go="signin-admin">Admin sign in</button>' : `<button class="btn" id="in" data-go="signin">${R.ev ? 'Scorer' : 'Captain'} sign in</button><button class="btn" id="adin" data-go="signin-admin">Admin sign in</button>`}</div></div>`;
const save8 = c => !ahead(c) ? '' : `<section><h2>Save the date</h2><p>${esc(day(c.start))}, ${esc(clock(c.start))}${c.place ? '<br>' + esc(c.place) : ''}${c.note ? '<br><span class="dim">' + esc(c.note) + '</span>' : ''}</p><div class="row" style="margin-top:12px"><button class="btn main" id="ics" data-act="ics">Add to my calendar</button><a class="btn" href="${esc(gcal(id(), c))}" target="_blank" rel="noopener">Google Calendar</a><button class="btn" id="inv" data-act="invite">Share the invite</button></div><p class="dim" style="margin-top:8px">${phone ? 'This app also reminds you a week, a day and two hours before.' : 'Add to my calendar also sets reminders for a week, a day and two hours before.'}</p></section>`;
const FOOT = (last = '') => (sport() === Sports.S.tt ? '<figure class="mem"><img src="memories.jpg" width="1400" height="1050" loading="lazy" alt="Cartoon of the group around a table tennis table with four gold trophies"><figcaption><h2>Memories</h2><p>The crew, the table and the trophies.</p></figcaption></figure>' : '') + '<div class="wrap">' + last + '</div>';
const bitsOf = on => on ? Array.from({ length: 26 }, (_, i) => `<span class="bit" style="left:${(i * 37) % 100}%;animation-delay:-${(i * 0.41) % 3.4}s"></span>`).join('') : '';
const listOf = (h, ms, D, S) => ms.length ? `<section><h2>${h}</h2><div class="list" style="margin-top:14px">${ms.map(m => card2(m, D, S)).join('')}</div></section>` : '';

/* ---------- the same five tabs for singles and doubles events ---------- */
const closeTo = what => sport().unit === 'point' ? Sports.cap1(what) + ' point' : `One ${sport().unit} from the ${what}`;
const partsWord = () => Sports.cap1(sport().part) + 's';
const EV = {
  tabs: () => [['board', 'Scores'], ['round', 'Matches'], ...(R.f.type === 'ko' ? [] : [['players', 'Table']]), ['teams', R.f.mode === 'd' ? 'Pairs' : 'Players'], ['rules', 'Rules']],
  // The knockout as a pyramid: the winner on top, the final below, and the first round along the bottom.
  // `edit`: the admin's Change the draw screen, where each name is a button.
  pyramid(D, S, edit) {
    if (!R.rounds) return '';
    const s = R.standing(D), two = R.f.mode === 'd';
    const nm = x => x.bye ? '' : Number.isInteger(x.e) ? (two ? entrant(x.e).split(' & ').map(esc).join('<i> &amp; </i><br>') : esc(entrant(x.e))) : /Group/.test(x.text) ? x.text.replace(/^(\w+) of (Group \w)$/, (_, p, g) => g + (p === 'Second' ? ' second' : ' winner')) : edit ? x.text.replace(/^Winner of (?:.*, m)?(.*)$/, (t, l) => (/, m/.test(t) ? 'M' + l : l) + ' winner') : 'To be decided';
    const pick = edit && DR.pick, wire = edit && R.wiring(D);
    const seat = (m, x, i) => { if (!edit || m.third) return `<u>${nm(x)}</u>`; const on = pick && pick[0] === m.id && pick[1] === i, can = R.canMove(D, m.id, i, wire); return `<button class="seat${on ? ' sel' : pick && can && pick[0] !== m.id && (R.byId[pick[0]] || {}).ko === m.ko ? ' to' : ''}" id="s-${m.id}-${i}" data-act="seat" data-k="${m.id}" data-i="${i}" aria-pressed="${!!on}"${can ? '' : ' disabled'}>${nm(x)}</button>`; };
    const box = m => {
      const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live', t0 = R.tally(d.games), tag = edit ? 'div' : 'a', go = edit ? '' : `href="#round-${m.stage + 1}"`;
      if (m.bye) return `<${tag} class="pb bye" ${go}><small>No match</small>${S[m.id].map((x, i) => x.bye ? '' : `<span>${edit ? seat(m, x, i) : nm(x)}</span>`).join('')}<em>Goes through</em></${tag}>`;
      return `<${tag} class="pb${live ? ' on' : ''}" ${go}><small>${live ? 'Live now' : /match/.test(m.label) ? 'Match ' + (m.i + 1) : title(m)}</small>${w || live ? `<strong>${[0, 1].map(i => w ? d['s' + 'ab'[i]] : m.best > 1 ? t0[i] : d['s' + 'ab'[i]]).join('–')}</strong>` : ''}${S[m.id].map((x, i) => { const t = 'ab'[i]; return `<span class="${w === t ? 'won' : w ? 'out' : ''}${Number.isInteger(x.e) ? '' : ' tbd'}">${seat(m, x, i)}<b>${w ? d['s' + t] : live ? (m.best > 1 ? t0[i] : d['s' + t]) : ''}</b></span>`; }).join('')}</${tag}>`;
    };
    const rows = R.layout(D).map((ms, k) => { const r = R.rounds - k;
      return `<div class="pr n${ms.length}${r === 1 ? ' last' : ''}">${ms.map(m => `<div class="pc">${box(m)}</div>`).join('')}</div>`; }).join('');
    const third = R.byId.k3rd;
    // Groups then knockout: every group match is the bottom level, one column for each group.
    const no = edit && R.fixed(D), drags = ms => `<div class="ties">${ms.map(m => { const d = D[m.id] || {}; return `<div class="tie">${[0, 1].map(i => chip('p', S[m.id][i].e, esc(slotName(S[m.id][i])), !no.has(S[m.id][i].e), '-' + m.id)).join(`<b>${d.status === 'done' ? d.sa + '–' + d.sb : d.status ? 'Live' : 'v'}</b>`)}</div>`; }).join('')}</div>`;
    const base = !R.groups.length ? '' : `<div class="pg">${R.groups.map((_, g) => { const ms = R.MATCHES.filter(m => m.g === g); return `<div><h3>Group ${R.letter(g)}</h3>${edit ? drags(ms) : EV.ties(ms, D, S)}</div>`; }).join('')}</div>`;
    return `<section class="pyr"><h2>${s.champ ? 'How it was won' : 'Road to the final'}</h2><div class="pyr-x"><div><div class="apex${s.champ ? ' won' : ''}"><small>${s.champ ? 'Champion' + (two ? 's' : '') : 'Winner'}</small><b>${s.champ ? esc(entrant(s.top[0])) : 'To be decided'}</b></div>${rows}${base}</div></div>
    ${third ? `<div class="p3">${box(third)}</div>` : ''}${edit ? '' : redrawBtn(D)}</section>`;
  },
  // Everyone against everyone: each match as one line.
  ties(ms, D, S) {
    return `<div class="ties">${ms.map(m => { const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live', t0 = R.tally(d.games), n = i => w || m.best === 1 ? d['s' + 'ab'[i]] : t0[i];
      return `<a class="tie${live ? ' on' : ''}" href="#round-${m.stage + 1}"><span class="${w === 'a' ? 'won' : w ? 'out' : ''}">${esc(slotName(S[m.id][0]))}</span><b>${w || live ? n(0) + '–' + n(1) : 'v'}</b><span class="${w === 'b' ? 'won' : w ? 'out' : ''}">${esc(slotName(S[m.id][1]))}</span></a>`; }).join('')}</div>`;
  },
  table(D, g) {
    const done = R.groupDone(D, g);
    return `<table><thead><tr><th>${R.f.mode === 'd' ? 'Pair' : 'Player'}</th><th>Won–lost</th><th>${R.f.best > 1 ? partsWord() : 'Matches'}</th><th>Match points</th></tr></thead><tbody>${R.table(D, g).map((x, i) => `<tr${R.f.type === 'gko' && done && i < R.f.adv ? ' class="thru"' : ''}><td>${i + 1}. ${esc(entrant(x.e))}</td><td>${x.w}–${x.l}</td><td>${x.gw}–${x.gl}</td><td><b>${x.mp}</b></td></tr>`).join('')}</tbody></table>`;
  },
  // A round robin on one screen: read across a row for one player or pair. The round until it is played, then the score.
  grid(D, S) {
    const o = matches().order, ord = Array.isArray(o) && o.length === R.f.n ? o : R.N, two = R.f.mode === 'd', short = e => two ? entrant(e).split(' & ').map(esc).join('<br>') : esc(entrant(e)), at2 = {};
    for (const m of R.MATCHES) { const [x, y] = S[m.id].map(z => z.e); at2[x + '-' + y] = [m, 0]; at2[y + '-' + x] = [m, 1]; }
    const cell = (x, y) => { if (x === y) return '<td class="me"></td>'; const [m, i] = at2[x + '-' + y], d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live', t = R.tally(d.games), v = w || m.best === 1 ? [d.sa, d.sb] : t;
      return w || live ? `<td class="${live ? 'on' : (w === 'a') === !i ? 'win' : 'loss'}">${v[i]}–${v[1 - i]}</td>` : `<td>R${m.stage + 1}</td>`; };
    return `<section class="pyr rgs"><h2>Who plays who</h2><div class="pyr-x"><table class="rg${R.f.n > 8 ? ' many' : ''}"><thead><tr><th></th>${ord.map((_, i) => `<th scope="col">${i + 1}</th>`).join('')}</tr></thead><tbody>${ord.map((x, i) => `<tr><th scope="row"><b>${i + 1}</b><span>${short(x)}</span></th>${ord.map(y => cell(x, y)).join('')}</tr>`).join('')}</tbody></table></div><p>R1 means round 1. After a match, its score shows here: <b class="win">won</b> or <b class="loss">lost</b>, reading across the row.</p>${redrawBtn(D)}</section>`;
  },
  // The match tie-ups for this type of tournament.
  // `pre`: before the start, so no empty tables, and nothing to tap through to.
  chart(D, S, pre) {
    if (pre) return EV.chart(D, S).replace(/<a (class="(?:pb|tie)[^"]*") href="[^"]*"/g, '<div $1').replace(/<\/a>/g, '</div>').replace(/<section><h2>Table<\/h2>.*?<\/section>/s, '').replace(/<section class="gt">.*?<\/section>/s, '').replace(/<table>.*?<\/table>/gs, '');
    if (R.f.type === 'ko') return EV.pyramid(D, S);
    if (R.f.type === 'rr') return EV.grid(D, S) + `<section><h2>Table</h2>${EV.table(D, 0)}</section><section><h2>All matches</h2><div class="rrs">${R.stages.map((x, r) => { const ms = R.MATCHES.filter(m => m.stage === r), out = R.N.find(e => !ms.some(m => S[m.id].some(x => x.e === e))); return `<div><h3>${x}</h3>${EV.ties(ms, D, S)}${out === undefined ? '' : `<p class="dim">Sits out: ${esc(entrant(out))}</p>`}</div>`; }).join('')}</div></section>`;
    return EV.pyramid(D, S) + `<section class="gt"><h2>Group tables</h2><div class="rrs">${R.groups.map((_, g) => `<div><h3>Group ${R.letter(g)}</h3>${EV.table(D, g)}</div>`).join('')}</div></section>`;
  },
  board(D) {
    const c = cup(), s = R.standing(D), S = R.slots(D), live = R.MATCHES.filter(m => (D[m.id] || {}).status === 'live');
    const next = R.MATCHES.filter(m => !(D[m.id] || {}).status && R.known(S[m.id])).slice(0, 4), done = R.MATCHES.filter(m => R.winner(D[m.id])).sort((x, y) => (D[y.id].at || 0) - (D[x.id].at || 0)).slice(0, 4);
    const say = late && !ready() ? 'Live scores cannot be reached yet. Still trying.' : !ready() ? 'Loading the live scores' : s.champ ? esc(entrant(s.top[0])) + (R.f.mode === 'd' ? ' win ' : ' wins ') + esc(label(c)) : live.length ? pl(live.length, 'match') + ' being played now'
      : !s.played && ahead(c) && until(c.start) ? esc(day(c.start) + ', ' + clock(c.start)) + '. Starts ' + until(c.start) : s.played ? pl(s.left, 'match') + ' to go' : 'Ready for the first match';
    return `<header class="top2">${bitsOf(s.champ)}<div><h1>${esc(label(c))}</h1><p>${esc(kindOf(R.f))}</p><p class="now ${s.champ ? 'win' : ''}">${say}</p><div class="prog" role="img" aria-label="${s.played} of ${R.MATCHES.length} matches played"><i style="width:${s.played / R.MATCHES.length * 100}%"></i></div><small>${s.played} of ${pl(R.MATCHES.length, 'match')} played</small></div></header>
    <div class="wrap">${who()}${s.top[2] !== undefined ? `<p><b>Second:</b> ${esc(entrant(s.top[1]))}<br><b>Third:</b> ${esc(entrant(s.top[2]))}</p>` : ''}${listOf('Playing now', live, D, S)}${EV.chart(D, S)}
    ${ready() ? listOf('Up next', next, D, S) : ''}${listOf('Latest results', done, D, S)}</div>${FOOT(s.champ ? '' : save8(c))}`;
  },
  round(D, n) {
    const S = R.slots(D), open = R.MATCHES.find(m => !R.winner(D[m.id])); n = +n >= 1 && +n <= R.last ? n - 1 : open ? open.stage : R.last - 1;
    const list = R.MATCHES.filter(m => m.stage === n), grid = ms => `<div class="list" style="margin-top:10px">${ms.map(m => card2(m, D, S)).join('')}</div>`, by = (R.first || []).filter(m => m.bye && m.stage === n);
    return `<div class="wrap" style="gap:22px"><div class="pick">${R.stages.map((x, i) => `<a href="#round-${i + 1}" ${i === n ? 'aria-current="page"' : ''}>${x.replace(/^Round (\d)/, 'R$1').replace('Quarter-finals', 'Quarters').replace('Semi-finals', 'Semis')}</a>`).join('')}</div>${who()}<h2>${R.stages[n]}</h2>
    ${R.f.type === 'gko' && !n ? R.groups.map((_, g) => `<section><h3>Group ${R.letter(g)}</h3>${grid(list.filter(m => m.g === g))}</section>`).join('') : grid(list)}
    ${by.length ? `<p class="dim">Straight to the next round: ${by.map(m => esc(slotName(S[m.id].find(x => !x.bye)))).join(', ')}.</p>` : ''}</div>`;
  },
  players(D) {
    const S = R.slots(D);
    return `<div class="wrap" style="gap:26px"><div><h2>${R.f.type === 'ko' ? 'Bracket' : R.f.type === 'rr' ? 'Table' : 'Groups and bracket'}</h2>${R.groups.length ? `<p class="dim">A win is 2 match points, a played loss 1. Ties are settled by the matches between those level: match points, then ${sport().part}s, then ${sport().unit}s.${R.f.type === 'gko' ? ` The top ${R.f.adv === 1 ? 'one goes' : R.f.adv + ' go'} through from each group.` : ''}</p>` : ''}</div>${R.groups.map((_, g) => `<section>${R.f.type === 'gko' ? `<h3>Group ${R.letter(g)}</h3>` : ''}${EV.table(D, g)}</section>`).join('')}${EV.pyramid(D, S)}</div>`;
  },
  teams() {
    const two = R.f.mode === 'd', shuffled = (matches().order || []).length === R.f.n;
    return `<div class="wrap"><div><h2>${two ? 'Pairs' : 'Players'}</h2><p class="dim">${two ? R.f.n + ' pairs, ' + R.people + ' players.' : R.f.n + ' players.'}</p></div>${editBtn('players')}${roster(R.N.map(e => entrant(e)))}
    <section><h3>${Sports.cap1(drawWord())}</h3><p>${matches().feed && Object.keys(matches().feed).length ? 'Changed by the admin.' : shuffled ? 'Drawn at random.' : 'Uses the order above as the seeding: number 1 is the strongest, and the top names are kept apart.'}</p></section></div>`;
  },
  rules() {
    const f = R.f, li = a => '<ul>' + a.filter(Boolean).map(x => `<li>${x}</li>`).join('') + '</ul>', who = f.mode === 'd' ? 'pairs' : 'players';
    return `<div class="wrap"><div><h2>Rules and format</h2><p class="dim">${esc(label(cup()))}</p></div><div class="two"><section><h3>The event</h3>${li([kindOf(f) + '.', `${f.n} ${who} and ${pl(R.MATCHES.length, 'match')}.`, f.type === 'ko' && 'Lose once and you are out.', f.type === 'rr' && 'Everyone plays everyone once. The top of the table wins.', f.type === 'gko' && `${f.groups} groups. Everyone in a group plays each other, and the top ${f.adv === 1 ? 'one goes' : f.adv + ' go'} through to the knockout.`, f.third && 'The losing semi-finalists play for third place.'])}</section>
    <section><h3>Each match</h3>${li(Sports.lines(f, f.best, f.bestF))}</section>
    ${R.groups.length ? `<section><h3>Table order</h3>${li(['A win is 2 match points, a played loss is 1 and a walkover loss is 0.', `If players are level, only the matches between them count: match points, then the ratio of ${sport().part}s won to lost, then of ${sport().unit}s.`, 'Still level? The seeding decides.'])}</section>` : ''}</div></div>`;
  }
};
// The team cup on one screen: round 1 along the bottom, each round above it worth more, and the cup on top.
// `pre`: on the invite. Nothing to tap, and no names until the teams are final.
// What the admin rearranges in each type of tournament.
const drawWord = (f = R.f) => !Rules.isEvent(f) ? 'lineups' : { gko: 'group ' + (f.mode === 'd' ? 'pairs' : 'players'), rr: 'matches' }[Rules.typeOf(f).split('-')[0]] || 'draw';
const changeWord = f => (drawWord(f) === 'lineups' ? 'Change ' : 'Change the ') + drawWord(f);
const editBtn = step => admin() && canWrite ? `<div class="row"><button class="btn main" id="edh" data-act="editcup" data-id="${id()}" data-at="${step}">Edit</button></div>` : '';
const redrawBtn = D => admin() && canWrite && canRedraw(R, D) ? `<div class="redraw"><button class="btn" id="rdr" data-act="editcup" data-id="${id()}" data-at="draw">${changeWord()}</button></div>` : '';
function cupPyramid(s, D, pre, edit) {
  if (pre && !teamsShown(id())) D = {};
  const box = m => {
    const d = D[m.id] || {}, w = R.winner(d), live = d.status === 'live';
    const ln = (t, i) => `<em class="ln${i < 0 ? ' none' : ''}" data-l="${m.id}" data-t="${t}" data-p="${i}"${d.status ? ' data-fix="1"' : ''}>${i < 0 ? 'To pick' : esc(pname(t, i))}</em>`;
    const half = t => { const p = d[t] || []; return `<span class="${t}${w === t ? ' won' : w ? ' out' : ''}">${edit && (!d.status || R.early(m) && R.f.final && p.length) ? [...p.map(i => ln(t, i)), ...Array(Math.max(0, m.size - p.length)).fill(ln(t, -1))].join('') : p.length ? p.map(i => esc(pname(t, i))).join('<br>') : 'To pick'}</span>`; };
    const [open, close] = edit ? [d.status ? '<div aria-disabled="true"' : '<div', '</div>'] : [`<a href="#round-${m.round}"`, '</a>'];
    return `${open} class="cb${live ? ' on' : ''}" aria-label="${title(m)}${w ? ', won by ' + esc(tname(w)) : live ? ', live' : ''}"><small>${m.kind.toUpperCase()}${m.n}${d.status ? ` <b>${d.sa}–${d.sb}</b>` : ''}</small>${half('a')}${half('b')}${close}`;
  };
  const row = r => {
    const ms = R.MATCHES.filter(m => m.round === r), sum = t => ms.reduce((n, m) => n + (R.winner(D[m.id]) === t ? m.pts : 0), 0), cols = Math.min(6, ms.length);
    return `<div class="cr" style="--w:${Math.round((100 - 14 * (r - 1) / Math.max(1, R.last - 1)) * (r === R.last && cols < 6 ? .88 : 1))}%"><h3>${rname(r)}<small>${pl(R.f.rounds[r - 1].p, 'point')} each</small>${pre ? '' : `<b><i class="a">${sum('a')}</i> – <i class="b">${sum('b')}</i></b>`}</h3><div style="grid-template-columns:repeat(${cols},1fr)">${ms.map(box).join('')}</div></div>`;
  };
  const html = `<section class="pyr cup"><h2>Road to the cup</h2><div class="pyr-x"><div class="apex${s.champ ? ' won' : ''}"><small>${s.champ ? 'Champions' : 'The cup'}</small><b>${s.champ ? esc(tname(s.champ)) : s.shared ? 'Shared' : 'First to ' + R.need + ' points'}</b></div>${R.f.rounds.map((_, i) => row(R.last - i)).join('')}</div><p>S is singles, D is doubles. ${pre ? 'Names show here once the teams are final and the lineups are set.' : 'The winner is filled in.'}</p>${edit ? '' : redrawBtn(D)}</section>`;
  return pre ? html.replace(/<a href="[^"]*" (class="cb[^"]*") aria-label="[^"]*"/g, '<div $1').replace(/<\/a>/g, '</div>') : html;
}
const V = {
  none() { return `<div class="table"><section class="half a"></section><section class="half b"></section><div class="net"></div><h1>${SITE}</h1><p class="say">${admin() ? 'Create the tournament to get started' : 'The next tournament will show up here'}</p></div><div class="wrap">${admin() ? '<div class="row"><button class="btn main" id="new" data-act="newcup">Create a tournament</button></div>' : ''}${who()}</div>`; },
  cup(D) { return V.board(D); },
  board(D) {
    const gone = doc('cups/' + id());
    if (ready() && gone && gone.gone) return `<div class="wrap"><h2>${esc(label(gone))} was cancelled</h2><p>${gone.start ? 'It was planned for ' + esc(day(gone.start)) + '. ' : ''}It will not take place.</p><p><a class="btn" href="#cup-live">Go to the live tournament</a></p></div>`;
    if (R.ev) return EV.board(D);
    const c = cup(), s = R.standing(D), live = R.ALL.filter(m => (D[m.id] || {}).status === 'live');
    const done = R.MATCHES.filter(m => R.winner(D[m.id])).sort((x, y) => (D[y.id].at || 0) - (D[x.id].at || 0)).slice(0, 4);
    const round = (R.MATCHES.find(m => !R.winner(D[m.id])) || { round: R.last }).round;
    const next = R.MATCHES.filter(m => m.round === round && !(D[m.id] || {}).status).slice(0, 2);
    const bits = s.champ ? Array.from({ length: 26 }, (_, i) => `<span class="bit" style="left:${(i * 37) % 100}%;animation-delay:-${(i * 0.41) % 3.4}s"></span>`).join('') : '';
    const prize = !hasTrophies(c) ? '' : `<figure class="mem prize"><img src="trophies.jpg" width="1400" height="1044" ${s.champ ? '' : 'loading="lazy"'} alt="Six gold table tennis trophies engraved Delaware Smash 2027 Champion, with a tall cup in the middle"><figcaption><h2>${s.champ ? esc(tname(s.champ)) + ' take these home' : 'This year’s trophies'}</h2><p>${s.champ ? 'Congratulations, champions.' : 'Six trophies are waiting for the 2027 champions.'}</p></figcaption></figure>`;
    return `<div class="table"><section class="half a"><h2>${esc(tname('a'))}</h2><div class="num">${s.a}</div><b class="pt">${s.a === 1 ? 'point' : 'points'}</b></section><section class="half b"><h2>${esc(tname('b'))}</h2><div class="num">${s.b}</div><b class="pt">${s.b === 1 ? 'point' : 'points'}</b></section><div class="net"></div>${bits}<h1>${esc(label(c))}</h1><p class="say ${s.champ ? 'win' : ''}">${story(s, D)}</p></div>${s.champ ? prize : ''}
    <div class="wrap"><p class="gist">${gist(R)}</p>${who()}${lineupSoon()}
    ${s.tied ? `<section><h2>The decider</h2><div class="list" style="margin-top:14px">${card1(R.DECIDER, D)}</div></section>` : ''}
    ${live.some(m => !m.tb) ? `<section><h2>On the tables</h2><div class="list" style="margin-top:14px">${live.filter(m => !m.tb).map(m => card1(m, D)).join('')}</div></section>` : ''}
    ${cupPyramid(s, D)}
    <section><button class="btn how" id="how" data-act="how" aria-expanded="${how}" aria-controls="howto">How points work</button>${how ? howPoints() : ''}</section>
    ${done.length ? `<section><h2>Latest results</h2><div class="list" style="margin-top:14px">${done.map(m => card1(m, D)).join('')}</div></section>` : ''}
    ${next.length && ready() ? `<section><h2>Up next</h2><div class="list" style="margin-top:14px">${next.map(m => card1(m, D)).join('')}</div></section>` : ''}</div>${s.champ ? '' : prize}
    ${FOOT(s.champ ? '' : save8(c))}`;
  },
  round(D, n) {
    if (R.ev) return EV.round(D, n);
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
    if (R.ev) return EV.teams();
    if (!canWrite && ready() && !teamsShown(id())) { const p = listOfPlayers(id()); return `<div class="wrap"><div><h2>Players</h2><p>${p.length ? soFar(p.length) + ' ' : ''}The teams are not final yet.</p></div>${roster(p)}</div>`; }
    const fin = isFinal(id()), list = poolOf(id());
    // A captain picks from the players list, so a name is only ever typed in Edit.
    const slot = (t, i) => { const p = team(t).players || [], v = p[i] || '', other = (team(t === 'a' ? 'b' : 'a').players || []); if (admin() || !mine2(t) || fin || leads(team(t))[0] === i) return `<p>${v ? esc(v) : '<span class="dim">Not picked yet</span>'}</p>`;
      const from = list.filter(x => x === v || !other.includes(x) && x !== p[leads(team(t))[0]]); return `<select id="p-${t}${i}" data-team="${t}" data-i="${i}" aria-label="Player ${i + 1}"${off()}><option value="">Choose a player</option>${(v && !from.includes(v) ? [v, ...from] : from).map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`; };
    return `<div class="wrap"><div><h2>Teams</h2><p class="dim">${R.f.n} players a side.${canWrite && !admin() ? ' Choose your own team from the players list. It saves at once. Ask the admin to add someone to the list.' : ''}</p></div>${canWrite && (fin || !started(id())) ? `<p class="sum">${fin ? '<b>The teams are final.</b>' : '<b>The teams are not final.</b> ' + (isOn(id()) ? '' : 'Others see only the player names' + (admin() ? '.' : ' until the admin finalizes them.'))}</p>` : ''}${editBtn('teams')}<div class="two">${['a', 'b'].map(t => `<section class="team ${t}">${mine2(t) && !admin() ? `<label>Team<input id="tn-${t}" data-team="${t}" maxlength="24" autocomplete="off" placeholder="Team ${COLOR[t]}" value="${esc(team(t).name || '')}"${off()}></label>` : `<h3>${esc(tname(t))}</h3>`}${R.N.map(i => `<div class="mbr"><span>Player ${i + 1}${badge(t, i) ? `<small>${badge(t, i)}</small>` : ''}</span>${slot(t, i)}</div>`).join('')}</section>`).join('')}</div></div>`;
  },
  players(D) {
    if (R.ev) return EV.players(D);
    if (!canWrite && ready() && !teamsShown(id())) return '<div class="wrap"><h2>MVP race</h2><p>This fills in once the teams are final and the matches begin.</p></div>';
    const rows = R.players(D), top = rows[0];
    return `<div class="wrap" style="gap:22px"><div><h2>${top.w ? `${esc(pname(top.t, top.i))} leads the MVP race` : 'MVP race'}</h2><p class="dim">Cup points from matches each player won. Doubles partners both get the full value.</p></div><table><thead><tr><th>Player</th><th>Won–lost</th><th>Cup points</th><th>Score +/−</th></tr></thead><tbody>${rows.map(p => `<tr><td class="${p.t}t">${esc(pname(p.t, p.i))}</td><td>${p.w}–${p.l}</td><td><b>${p.cup}</b></td><td>${p.diff > 0 ? '+' : p.diff < 0 ? '−' : ''}${Math.abs(p.diff)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  rules() {
    if (R.ev) return EV.rules();
    const li = a => '<ul>' + a.filter(Boolean).map(x => `<li>${x}</li>`).join('') + '</ul>', f = R.f, before = f.final && R.last > 1 ? 'Before the final, ' : '', S = R.MATCHES.filter(m => m.kind === 's').length;
    return `<div class="wrap"><div><h2>Rules and format</h2><p class="dim">${esc(label(cup()))}</p></div><div class="two"><section><h3>The cup</h3>${li([`${sport() === Sports.S.other ? '' : sport().name + '. '}Two teams of ${f.n} play ${pl(R.last, 'round')}.`, `${pl(R.MATCHES.length, 'match')}: ${S} singles and ${R.MATCHES.length - S} doubles.`, ...f.rounds.map((r, i) => `<b>${rname(i + 1)}:</b> ${[r.s && r.s + ' singles', r.d && r.d + ' doubles'].filter(Boolean).join(' and ')}, ${pl(r.p, 'point')} each`)])}</section>
    <section><h3>Winning</h3>${li([`${R.total} points are available, so ${R.need} wins the cup.`, f.decider ? 'Level after the last round? One deciding singles match settles it.' : 'Level after the last round? The cup is shared.'])}</section>
    <section><h3>Lineups</h3>${li([f.max && `${before}${before ? 'a' : 'A'} player can play at most ${f.max} singles in total.`, f.pairs && `${before}${before ? 'n' : 'N'}o doubles pair can play together twice.`, f.final && 'In the final, singles players cannot play doubles.', f.final && 'The final is open: pick your strongest eligible players.', !f.max && !f.pairs && !f.final && 'Any eligible player can play any match.'])}</section>
    <section><h3>Each match</h3>${li(Sports.lines(f, 1))}</section></div></div>`;
  },
  admin() {
    if (!admin()) return `<div class="wrap"><h2>Admin</h2><p>Sign in with the admin password, or with the PIN of one tournament.</p><p><button class="btn main" id="in" data-go="signin-admin">Sign in</button></p></div>`;
    const all = cups(), live = liveId();
    if (!main()) return `<div class="wrap"><div><h2>Admin</h2><p class="dim">You are the admin of this tournament.</p></div><div class="list">${cupCard(me.cup, cup(me.cup), live, true)}</div></div>`;
    return `<div class="wrap"><div><h2>Admin</h2><p class="dim">The live tournament is the one everybody sees first. Captains and scorers can only update their own tournament.${live ? '' : ' Start by creating one: the banner, link and reminders come right after.'}</p></div><div class="row"><button class="btn main" id="new" data-act="newcup">Create a tournament</button>${practice ? '' : '<button class="btn" id="chpw" data-go="password">Change password</button>'}</div><div class="list">${Object.keys(all).sort((a, b) => (b === live) - (a === live) || all[b].year - all[a].year).map(k => cupCard(k, all[k], live, true)).join('')}</div></div>`;
  }
};
function cupCard(k, c, live, edit) {
  const X = rulesOf(k), D = matches(k, X), s = X.standing(D), nm = t => X.ev ? entrant(s.top[0], k, X) : (doc('c/' + k + '/teams/' + t) || {}).name || 'Team ' + COLOR[t];
  return `<article class="m ${k === live ? 'live' : ''}"><div class="top"><b>${k === live ? 'Live tournament' : s.champ ? 'Finished' : isOn(k) ? 'Under way' : 'Upcoming'}</b><span>${X.ev ? '' : pl(X.last, 'round') + ', '}${pl(X.MATCHES.length, 'match')}</span></div><h3>${esc(label(c))}</h3><p>${kindOf(X.f)}</p><p>${c.start ? esc(day(c.start) + ', ' + clock(c.start)) : 'No date yet'}${c.place ? '<br>' + esc(c.place) : ''}</p>${started(k) ? `<p><b>${s.champ ? esc(nm(s.champ)) + ' won ' : ''}${X.ev ? s.champ ? '' : s.played + ' of ' + X.MATCHES.length + ' played' : s.champ === 'b' ? s.b + '–' + s.a : s.a + '–' + s.b}</b></p>` : ''}
  ${!edit || s.champ ? '' : started(k) ? '' : c.on ? '<p><b>Started.</b> Everyone sees the live scores.</p>' : X.ev ? '' : `<p><b>Teams are ${isFinal(k) ? '' : 'not '}final.</b></p>`}
  ${edit ? `<button class="btn main go" id="ed-${k}" data-act="editcup" data-id="${k}">Edit</button>` : ''}</article>`;
}

let how = false; // showing how the points work
const howPoints = () => `<div class="howto" id="howto"><p>The team that wins a match gets all its points. The other team gets none.</p><ul>${R.f.rounds.map((x, i) => `<li><b>${rname(i + 1)}</b><span>${pl(x.p, 'point')} for each win<br><small>${[x.s && x.s + ' singles', x.d && x.d + ' doubles'].filter(Boolean).join(', ')}: ${(x.s + x.d) * x.p} in total</small></span></li>`).join('')}</ul><p>First to ${R.need} points wins the cup.${R.total % 2 ? '' : R.f.decider ? ` At ${R.total / 2}–${R.total / 2}, one deciding singles match settles it.` : ` At ${R.total / 2}–${R.total / 2}, the cup is shared.`}</p></div>`;
let boss = '';                                                 // showing the admin sign in: 'pw' the password, 'pin' a tournament's PIN
const SIGNIN = () => { const h = location.hash.split('-'), all = cups(), ad = boss || (h[1] === 'pin' ? 'pin' : h[1] === 'admin' || !(id() in all) ? 'pw' : ''), pick = h[2] in all ? h[2] : id(); return `<div class="sheet" role="dialog" aria-label="Sign in"><form id="login" class="form">${ad === 'pin'
  ? `<div><h2>Tournament admin</h2><p class="dim">Choose the tournament and enter its 6-digit admin PIN.</p></div><label><b>Tournament</b><select id="pin-cup">${Object.keys(all).sort((a, b) => all[b].year - all[a].year).map(k => `<option value="${k}" ${k === pick ? 'selected' : ''}>${esc(label(all[k]))}</option>`).join('')}</select></label><label class="pw code pin"><b>Admin PIN</b><input id="pin" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label>`
  : ad
  ? `<div><h2>Admin sign in</h2><p class="dim">The password opens every tournament.</p></div><label class="pw"><b>Password</b><input id="pw" type="password" autocomplete="current-password" maxlength="72" required></label>`
  : R.ev ? `<div><h2>Scorer sign in</h2><p>${esc(label(cup()))}. Scorers enter the 4-digit code from the admin. Everyone else can watch without signing in.</p></div><label class="pw code"><b>Scorer code</b><input id="code" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>`
  : `<div><h2>Captain sign in</h2><p>${esc(label(cup()))}. Captains and vice captains choose their team and enter the 4-digit captain code. Everyone else can watch without signing in.</p></div><fieldset class="whos"><legend>Your team</legend>${['a', 'b'].map(t => { const x = capsOf(id(), t); return `<label class="${t}"><input type="radio" name="team" id="r-${t}" value="${t}" required><span>${esc(x.team)}${teamsShown(id()) ? `<small>${esc(x.c)}${x.v ? ' or ' + esc(x.v) : ''}</small>` : ''}</span></label>`; }).join('')}</fieldset><label class="pw code"><b>Captain code</b><input id="code" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>`}
  <div class="row"><button class="btn main" id="enter">Sign in</button><button type="button" class="btn" id="back" data-go="back">Cancel</button>${ad === 'pin' ? '<button type="button" class="btn" id="boss" data-act="boss" data-k="pw">Use the password</button>' : ad ? Object.keys(all).length ? '<button type="button" class="btn" id="boss" data-act="boss" data-k="pin">I have a tournament PIN</button>' : '' : '<button type="button" class="btn" id="boss" data-act="boss" data-k="pw">I am the admin</button>'}</div></form></div>`; };

/* ---------- the captain code: one per tournament for both teams, seen by the admin only ---------- */
let L = null;                                                 // { id, code }
const newCode = () => String(1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
async function loadCode(set) {                                // set: a code to change to; the database makes one if there is none
  const k = L.id;
  if (practice) { L.code = set || store.get('ds_code_' + k) || newCode(); store.set('ds_code_' + k, L.code); return draw(); }
  try { const code = await api('rpc/ds_codes', { p_token: me.token, p_cup: k, p_code: set || null }); if (L && L.id === k) { L.code = code; draw(); } return true; }
  catch (e) { if (e.message === 'signed_out') { setMe(null); go(lastTab); } toast(e.message === 'signed_out' ? 'Please sign in again.' : 'The captain code did not save. Open Captain code in Admin to try again.'); }
}
const capsOf = (k, t) => { const x = doc('c/' + k + '/teams/' + t) || {}, [c, v] = leads(x).map((i, n) => i < 0 ? n ? '' : 'Captain not chosen' : (x.players || [])[i] || COLOR[t] + ' ' + (i + 1)); return { team: x.name || 'Team ' + COLOR[t], c, v }; };
const codeWord = k => Rules.isEvent(cup(k).format) ? 'Scorer code' : 'Captain code';
function CODE() {
  if (Rules.isEvent(cup(L.id).format)) {
    const text = `Scorer code for ${label(cup(L.id))}: ${L.code}\nOpen ${link(L.id)} , tap Scorer sign in and enter the code to keep score. Please keep it between the scorers.`;
    return `<article class="m"><p class="num big">${esc(L.code)}</p><div class="row"><a class="btn main" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="btn" id="cpc" data-act="copycode" data-text="${esc(text)}">Copy</button><button type="button" class="btn" id="nc" data-act="newcode">${armed === 'nc' ? 'Tap again to replace' : 'New code'}</button></div></article>`;
  }
  const both = ['a', 'b'].map(t => [t, capsOf(L.id, t)]);
  const text = `Captain code for ${label(cup(L.id))}: ${L.code}\n${both.map(([, x]) => `${x.team}: ${x.c}${x.v ? ` (captain), ${x.v} (vice captain)` : ' (captain)'}`).join('\n')}\nOpen ${link(L.id)} , tap Captain sign in, choose your team and enter the code to change players and keep score. Please keep it between the captains.`;
  return `<article class="m"><p class="num big">${esc(L.code)}</p>${both.map(([t, x]) => `<div class="side ${t}"><i></i><span>${esc(x.team)}<br><span class="dim">${esc(x.c)}${x.v ? ' and ' + esc(x.v) : ''}</span></span><span></span></div>`).join('')}<div class="row"><a class="btn main" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="btn" id="cpc" data-act="copycode" data-text="${esc(text)}">Copy</button><button type="button" class="btn" id="nc" data-act="newcode">${armed === 'nc' ? 'Tap again to replace' : 'New code'}</button></div></article>`;
}
function LINKS() {
  const ev = Rules.isEvent(cup(L.id).format);
  return `<div class="sheet" role="dialog" aria-label="Captain code"><form id="setcode"><div><h2>${codeWord(L.id)}</h2><p>${esc(label(cup(L.id)))}. ${ev ? 'Everyone who keeps score uses this code.' : 'The captains and vice captains of both teams use this code.'} Tell them, or send it privately. Do not post it in the group.</p></div>
  ${practice ? '<p class="sum">Practice mode: captains can sign in once the live database is set up.</p>' : ''}${L.code ? CODE() : '<p>Loading the code</p>'}
  <label class="pw code"><b>Or choose your own code</b><input id="own" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>
  <p class="dim">Changing the code signs everyone who used it out and switches off the old one.${ev ? '' : ' Do it if you replace a captain.'}</p><div class="row"><button class="btn" id="saveown">Save my code</button><button type="button" class="btn main" id="back" data-go="back">Done</button></div></form></div>`;
}

/* ---------- the admin password, and one admin PIN per tournament: both for the admin who has the password ---------- */
const PASSWORD = () => `<div class="sheet" role="dialog" aria-label="Change password"><form id="setpw"><div><h2>Change password</h2><p class="dim">This is the main admin password. Other devices signed in with the old one are signed out. Captain codes and tournament PINs stay the same.</p></div>
  <input type="text" autocomplete="username" value="admin" hidden>
  <label class="pw"><b>Current password</b><input id="pw0" type="password" autocomplete="current-password" maxlength="72" required></label>
  <label class="pw"><b>New password, 8 characters or more</b><input id="pw1" type="password" autocomplete="new-password" minlength="8" maxlength="72" required></label>
  <label class="pw"><b>New password again</b><input id="pw2" type="password" autocomplete="new-password" minlength="8" maxlength="72" required></label>
  <div class="row"><button class="btn main" id="savepw">Change password</button><button type="button" class="btn" id="back" data-go="back">Cancel</button></div></form></div>`;
let N = null;                                                 // { id, pin }: pin is undefined while loading and '' when there is none
const oldDb = e => e.code === 'PGRST202' || e.status === 404;  // the database does not have this yet
async function loadPin(what) {
  const n = N;
  try { const x = await api('rpc/ds_pin_set', { p_token: me.token, p_cup: n.id, p_do: what }); if (N === n) { n.pin = x || ''; draw(); } return true; }
  catch (e) { if (e.message === 'signed_out') { setMe(null); go('signin-admin'); } else if (n.pin === undefined) go(lastTab); toast(e.message === 'signed_out' ? 'Please sign in again.' : oldDb(e) ? 'Run the database update first, then try again.' : 'That did not work. Try again.'); }
}
function PINS() {
  const c = cup(N.id), text = `Admin PIN for ${label(c)}: ${N.pin}\nOpen ${link(N.id).split("#")[0].replace(/invite\/$/, "")}#signin-pin-${N.id} and enter the PIN to manage this tournament. Please keep it private.`;
  return `<div class="sheet" role="dialog" aria-label="Admin PIN"><form id="pins"><div><h2>Admin PIN</h2><p>${esc(label(c))}. Whoever signs in with this PIN is the admin of this tournament only. They can edit it, set teams and lineups, start it and keep score. They cannot see your other tournaments in Admin, create or delete one, or change your password.</p></div>
  ${N.pin === undefined ? '<p>Loading the PIN</p>' : N.pin ? `<article class="m"><p class="num big">${esc(N.pin)}</p><div class="row"><a class="btn main" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="btn" id="cpc" data-act="copycode" data-text="${esc(text)}">Copy</button><button type="button" class="btn" id="np" data-act="newpin">${armed === 'np' ? 'Tap again to replace' : 'New PIN'}</button><button type="button" class="btn" id="op" data-act="offpin">${armed === 'op' ? 'Tap again to turn off' : 'Turn off'}</button></div></article><p class="dim">Send it privately, not in the group. A new PIN, or turning it off, signs out everyone who used it.</p>` : '<p>No PIN yet.</p><div class="row"><button type="button" class="btn main" id="mp" data-act="makepin">Generate PIN</button></div>'}
  <div class="row"><button type="button" class="btn" id="back" data-go="back">Done</button></div></form></div>`;
}

/* ---------- the players of an upcoming tournament, typed or pasted as one list before the teams are made ---------- */
// The list, plus anyone who was put in a team without being on it.
const allNames = k => { const p = poolOf(k).slice(); for (const x of teamNames(k).flat()) if (!p.some(q => q.toLowerCase() === x.toLowerCase())) p.push(x); return p; };
const poolOf = k => (cup(k).pool || []).length ? cup(k).pool : ((SB.intro || {})[k] || {}).players || [];
const readNames = text => { const seen = new Set(); return text.split(/[\n,;]+/).map(x => x.replace(/^[\s*•\-–]*(\d+\s*[.):\-]?\s*)?/, '').replace(/[\s*]+$/, '').slice(0, 24).trim()).filter(x => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())); };
const countText = (n, max) => `${pl(n, 'name')}. This tournament has places for ${max}.${n > max ? ` That is ${n - max} too many.` : ''}`;
// What a list of names makes in a singles or doubles event.
const evCount = (f, n) => { const two = f.mode === 'd', [lo, hi] = Rules.limits(f); if (!n) return `No names yet. The matches show ${two ? 'pair' : 'player'} numbers until you add them.`;
  return n > hi ? `${pl(n, 'name')}. This type takes ${hi} players at most.` : n < lo ? `${pl(n, 'name')}. This type needs at least ${lo} players.` : two ? `${pl(n, 'name')}, ${pl(Math.ceil(n / 2), 'pair')}.${n % 2 ? ' One player still needs a partner.' : ''}` : pl(n, 'player') + '.'; };
const suggest = (id, p, used) => `<datalist id="${id}">${p.filter(x => !used.includes(x)).map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
const seatOf = name => { for (const t of ['a', 'b']) { const i = F.t[t].players.findIndex((p, n) => n < F.f.n && p && same(p, name)); if (i >= 0) return { t, i }; } return null; };
const roomIn = t => F.t[t].players.findIndex((p, i) => i < F.f.n && !p), sizeOf = t => F.t[t].players.slice(0, F.f.n).filter(Boolean).length;
function emptySeat({ t, i }) { const x = F.t[t]; x.players[i] = ''; if (x.cap === i) x.cap = -1; if (x.vice === i) x.vice = -1; }
// The players list is the only place a name is typed. The teams, captains and every match follow it:
// a name changed on its line is changed everywhere, a name taken off leaves its team, a new name waits to be picked.
function syncTeams() {
  if (Rules.isEvent(F.f) || F.final) return; const was = F.listed || [], now = readNames(F.pool), inn = (l, p) => l.some(q => same(p, q)), gone = was.filter(p => !inn(now, p)), added = now.filter(p => !inn(was, p)), to = {};
  for (const p of now) for (const t of ['a', 'b']) { const i = F.t[t].players.findIndex(q => q && same(p, q)); if (i >= 0) F.t[t].players[i] = p; }      // only the spelling changed
  const gaps = (l, kept) => { const g = [[]]; for (const p of l) inn(kept, p) ? g.push([]) : g.at(-1).push(p); return g; }, order = l => l.map(p => p.toLowerCase()).join('|'), stay = was.filter(p => inn(now, p));
  if (gone.length === 1 && added.length === 1) to[gone[0]] = added[0];
  else if (order(stay) === order(now.filter(p => inn(was, p)))) gaps(was, now).forEach((g, i) => { const n = gaps(now, was)[i]; if (g.length === n.length) g.forEach((p, x) => { to[p] = n[x]; }); });      // typed over on the same line
  const back = []; for (const p of gone) { const x = seatOf(p); if (!x) continue; if (to[p]) F.t[x.t].players[x.i] = to[p]; else if (F.lock) back.push(p); else emptySeat(x); }
  if (back.length) { F.pool = [...now, ...back].join('\n'); toast(back.join(', ') + ' is in a team and play has started. Change the name on its line instead.'); }
  F.listed = readNames(F.pool);
}
// Choosing a captain puts that player in the team.
function setCaptain(t, name) {
  const o = t === 'a' ? 'b' : 'a', x = F.t[t], y = F.t[o], at = name && seatOf(name); if (!name) { x.cap = -1; return; }
  if (at && at.t === t) x.cap = at.i;
  else if (at && (x.cap >= 0 && y.cap === at.i || roomIn(t) < 0)) { const i = x.cap >= 0 ? x.cap : 0; [x.players[i], y.players[at.i]] = [y.players[at.i], x.players[i]]; x.cap = i; }      // the two change places
  else { const i = roomIn(t); if (i < 0) return toast(`Team ${COLOR[t]} is full. Take someone out of it first.`); if (at) emptySeat(at); x.players[i] = name; x.cap = i; }
  if (x.vice === x.cap) x.vice = -1;
}
const capName = t => { const x = F.t[t]; return x.cap >= 0 && x.players[x.cap] || ''; };
const step = (n, k, text, more = '') => `<div class="step" id="st-${k}"><h3><i>${n}</i>${text}</h3>${more ? `<p class="dim">${more}</p>` : ''}</div>`;
const pickFrom = (k, t, v, list, none) => `<select id="f-${k}${t}" data-f="${k}" data-t="${t}"${F.final || (F.lock && k === 'cap' && !list.length) ? ' disabled' : ''}><option value="">${none}</option>${list.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
const POOLBOX = n => `${step(n, 'players', 'Players', 'The only place names are typed. One name per line, or paste the list from WhatsApp. Change a name here and it changes everywhere.')}<label>Player names<textarea id="f-pool" rows="${Math.max(6, Math.min(16, readNames(F.pool).length + 1))}" autocomplete="off" spellcheck="false"${F.final ? ' disabled' : ''}>${esc(F.pool)}</textarea></label><p class="sum" id="f-pool-n">${F.final ? 'The teams are final. To change players, unfinalize them in step ' + (n + 2) + '.' : countText(readNames(F.pool).length, 2 * F.f.n)}</p>`;
const CAPTAINS = n => { const list = readNames(F.pool), other = { a: 'b', b: 'a' };
  return `${step(n, 'caps', 'Captains', 'Choose both captains first. Each one goes into their team, and the rest are picked next.')}${list.length ? `<div class="grid">${['a', 'b'].map(t => `<label class="${t}t">Team ${COLOR[t]} captain${pickFrom('cap', t, capName(t), F.lock ? F.t[t].players.slice(0, F.f.n).filter(Boolean) : list, 'Choose the captain')}</label>`).join('')}</div>` : '<p class="sum">Add the players first.</p>'}`; };
const TEAMS = n => { const list = readNames(F.pool), dis = F.final || F.lock, left = list.filter(p => !seatOf(p)).length, caps = ['a', 'b'].map(capName).filter(Boolean), both = caps.length === 2;      // the captains come first, locked
  const line = p => { const x = seatOf(p), c = x && F.t[x.t].cap === x.i; return `<div class="pk${c ? ' cap' : ''}"><span>${esc(p)}${c ? '<small>Captain</small>' : ''}</span>${['a', 'b'].map(t => `<button type="button" class="pkb ${t}" id="pk-${t}-${esc(p.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}" data-act="pickteam" data-t="${t}" data-p="${esc(p)}" aria-pressed="${!!x && x.t === t}"${dis || c ? ' disabled' : ''}>${COLOR[t]}</button>`).join('')}</div>`; };
  const last = F.id && !Rules.isEvent(cup(F.id).format) && (F.final || !started(F.id));
  return `${step(n, 'teams', 'Teams', F.final ? 'The teams are final, so players are locked.' : F.lock ? 'Play has started, so players stay in their team. You can still change a name in the players list.' : 'After each pick, tap Red or Blue next to the name. Tap again to take the player out.')}
  ${!list.length ? '' : `${both || dis ? '' : '<p class="sum bad">Choose both captains first, in the step above.</p>'}<p class="sum tally"><b class="at">Red ${sizeOf('a')} of ${F.f.n}</b><b class="bt">Blue ${sizeOf('b')} of ${F.f.n}</b><span>${left ? left + ' left to pick' : 'Everyone is picked'}</span></p><div class="pks">${[...caps, ...list.filter(p => !caps.some(c => same(c, p)))].map(line).join('')}</div>${dis ? '' : `<div class="row"><button type="button" class="btn" id="shuf" data-act="split"${left ? '' : ' disabled'}>Divide the rest at random</button><button type="button" class="btn" id="clr" data-act="unpick"${sizeOf('a') + sizeOf('b') > ['a', 'b'].filter(capName).length ? '' : ' disabled'}>${armed === 'unpick' ? 'Tap again to take everyone out' : 'Start the picks again'}</button></div>`}`}
  <div class="grid">${['a', 'b'].map(t => `<label>Team ${COLOR[t]} name<input id="t-${t}" data-f="tname" data-t="${t}" maxlength="24" autocomplete="off" placeholder="Team ${COLOR[t]}" value="${esc(F.t[t].name)}"></label>`).join('')}${['a', 'b'].map(t => `<label>Team ${COLOR[t]} vice captain${pickFrom('vice', t, F.t[t].vice >= 0 ? F.t[t].players[F.t[t].vice] : '', F.t[t].players.slice(0, F.f.n).filter((p, i) => p && i !== F.t[t].cap), 'None')}</label>`).join('')}</div>
  ${last ? `<div class="fin"><p>${F.final ? '<b>The teams are final.</b> Everyone can see them.' : isOn(F.id) ? 'The teams are not final.' : 'The teams are not final. Others see only the player names.'}</p><button type="button" class="btn main go" id="fin" data-act="finedit">${F.final ? 'Unfinalize teams' : 'Finalize teams'}</button></div>` : ''}`; };

/* ---------- the admin changes who meets whom, on the pyramid ---------- */
let DR = null;   // { back, pick: [match, place], undo: [] }
const seatName = ([k, i]) => k === 'p' ? entrant(i) : k === 'r' ? R.stages[i] : slotName(R.slots(matches())[k][i]);
const canRedraw = (X, D) => (!X.ev || X.groups.length > 0 || X.rounds > 1) && X.MATCHES.some(m => !(D[m.id] || {}).status);
// One tappable thing outside the pyramid: a player or pair ('p'), or a round ('r').
const chip = (k, i, text, can, n = '') => { const p = DR.pick, on = p && p[0] === k && p[1] === i; return `<button class="seat${on ? ' sel' : p && can && p[0] === k ? ' to' : ''}" id="s-${k}${i}${n}" data-act="seat" data-k="${k}" data-i="${i}" aria-pressed="${!!on}"${can ? '' : ' disabled'}>${text}</button>`; };
function REDRAW(D) {
  const wrap = (ask, body, row) => `<section class="rdw din"><p class="sum" aria-live="polite">${ask}</p>${body}${row ? `<div class="row">${row}</div>` : ''}</section>`;
  if (!R.ev) {
    const early = R.MATCHES.filter(R.early), begun = early.some(m => (D[m.id] || {}).status), has = early.some(m => D[m.id] && (D[m.id].a || D[m.id].b));
    const auto = early.length && !begun ? `<button class="btn${has ? '' : ' main'}" id="draw" data-act="draw">${armed === 'draw' ? 'Tap again to replace lineups' : has ? 'Redraw the lineups' : 'Draw the lineups for me'}</button>` : '';
    return wrap(has || !auto ? `Hold a name and drag it onto a teammate to swap them.${R.f.final ? ' Drag a name up to the Final to add it there.' : ''}` : 'No lineups yet. Draw them first, then drag names in the pyramid to change them.',
      `${has ? '' : auto && `<div class="row">${auto}</div>`}${cupPyramid(R.standing(D), D, false, true)}<p class="dim">Live and finished matches are locked. Each change saves at once.</p>`, has ? auto : '');
  }
  const S = R.slots(D), p = DR.pick, last = DR.undo.at(-1), rr = R.f.type === 'rr', two = R.f.mode === 'd', no = R.fixed(D), changed = (D.feed && Object.keys(D.feed).length) || (R.groups.length && (D.order || []).length);
  const unit = two ? 'pair' : 'player';
  const ask = p ? `<b>${esc(seatName(p))}</b> is picked.` : rr ? `Hold a ${unit} and drag it onto another to swap them everywhere, or drag one round onto another.` : R.groups.length ? `Hold a ${unit} in the pyramid and drag it onto another, in any group. They change places in every match.` : 'Hold a name and drag it onto another in the same round. They change places, and every match follows.';
  const lists = rr ? `<section><h3>Rounds</h3><div class="rrs">${R.stages.map((x, r) => `<div class="rs"><div class="rh">${chip('r', r, x, R.openRound(D, r))}</div>${R.MATCHES.filter(m => m.stage === r).map(m => { const d = D[m.id] || {}; return `<div class="tie">${[0, 1].map(i => chip('p', S[m.id][i].e, esc(entrant(S[m.id][i].e)), !no.has(S[m.id][i].e), '-' + m.id)).join(`<b>${d.status === 'done' ? d.sa + '–' + d.sb : d.status ? 'Live' : 'v'}</b>`)}</div>`; }).join('')}</div>`).join('')}</div></section>`
    : '';
  return wrap(ask, `${lists}${EV.pyramid(D, S, true)}<p class="dim">${R.groups.length ? `A ${unit} who has started playing is locked. ` : ''}Live and finished matches never change. Each swap saves at once and shows to everyone.</p>`,
    `${last && R.canUse(D, last) ? '<button class="btn" id="undr" data-act="undraw">Undo the last swap</button>' : ''}${changed && R.canUse(D, { order: [], feed: {} }) ? `<button class="btn" id="pldr" data-act="plaindraw">Back to the normal ${drawWord().replace(/^group .*/, 'groups')}</button>` : ''}`);
}
const DRAWIN = n => {
  if (!F.id || !DR || id() !== F.id) return ''; const head = step(n, 'draw', Sports.cap1(drawWord(F.f)));
  if (JSON.stringify(Rules.clean(F.f)) !== JSON.stringify(Rules.clean(cup(F.id).format))) return head + '<p class="sum">Save your changes first. The new matches show here after that.</p>';
  const D = matches(), ev = R.ev, drawn = ev && (D.order || []).length === R.f.n;
  return head + REDRAW(D) + (!ev || started(F.id) ? '' : `<div class="row"><button type="button" class="btn" id="rnd" data-act="shuffle">${drawn ? 'Draw again at random' : 'Random draw'}</button>${drawn ? '<button type="button" class="btn" id="seeds" data-act="seeding">Use the players list order</button>' : ''}</div>`);
};

/* ---------- the tournament form: F holds what is typed until Save ---------- */
let F = null;
const sel = (k, v, opts, more = '') => `<select id="f-${k}" data-f="${k}"${more}>${opts.map(o => { const [x, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${x}"${String(x) === String(v) ? ' selected' : ''}>${t}</option>`; }).join('')}</select>`;
const upTo = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), yesno = [[1, 'Yes'], [0, 'No']];
const teamsOf = k => { const o = {}; for (const t of ['a', 'b']) { const x = (k && !Rules.isEvent(cup(k).format) && doc('c/' + k + '/teams/' + t)) || {}, [cap, vice] = (x.players || []).some(Boolean) ? leads(x).map(i => (x.players[i] ? i : -1)) : [-1, -1]; o[t] = { name: x.name || '', players: upTo(0, 9).map(i => (x.players || [])[i] || ''), cap, vice }; } return o; };
const emptyTeams = k => { const o = teamsOf(k); for (const t of ['a', 'b']) Object.assign(o[t], { players: upTo(0, 9).map(() => ''), cap: -1, vice: -1 }); return o; };
const entryOf = k => { const p = k && Rules.isEvent(cup(k).format) ? (doc('c/' + k + '/teams/a') || {}).players || [] : []; return upTo(0, 63).map(i => p[i] || ''); };
const teamDoc = x => ({ name: x.name.trim(), players: x.players.map(p => p.trim()), cap: x.cap, vice: x.vice });
// What the tournament keeps of the players: the list, and the captains once they are chosen. The public page reads both.
function keepPlayers(c) { const p = readNames(F.pool); if (p.length) c.pool = p; else delete c.pool; c.caps = ['a', 'b'].map(capName).filter(Boolean); return c; }
function fixLeads() { if (Rules.isEvent(F.f)) return; for (const t of ['a', 'b']) { const x = F.t[t]; for (let i = F.f.n; i < x.players.length; i++) x.players[i] = ''; for (const k of ['cap', 'vice']) if (!(x[k] < F.f.n && x.players[x[k]])) x[k] = -1; if (x.vice === x.cap) x.vice = -1; } }
const ENTRY = n => {
  const two = F.f.mode === 'd', list = readNames(F.pool), box = (i, text) => `<input id="e-${i}" data-f="entry" data-i="${i}" maxlength="24" autocomplete="off" list="epool" aria-label="${text}" placeholder="${text.replace(/^Pair \d+, first p/, 'P').replace(/^Pair \d+, second p/, 'Partner p').replace('Partner player', 'Partner')}" value="${esc(F.e[i])}">`;
  return `${step(n, 'players', 'Players', F.lock ? 'Play has started, so players can only be renamed or swapped. Results stay with the ' + (two ? 'pair' : 'player') + ' number.' : `One name per line, or paste the list from WhatsApp. You can also add names later. ${two ? 'Pairs are made at random and every match is set from them.' : 'Every match is set from the list, with the first name as the top seed.'}`)}${F.lock ? '' : `<label>Player names<textarea id="f-pool" rows="8" autocomplete="off" spellcheck="false">${esc(F.pool)}</textarea></label><p class="sum" id="f-pool-n">${evCount(F.f, list.length)}</p>`}
  <div id="entries" class="ents">${two ? `<div><h3>Pairs</h3><p class="dim">To swap two players, type one’s name in the other’s box.</p></div>${F.lock || list.length < 3 ? '' : '<div class="row"><button type="button" class="btn" id="shuf" data-act="split">Shuffle the pairs</button></div>'}` : ''}${!two && !F.lock ? '' : `${suggest('epool', list, [])}<div class="entry" id="entry">${upTo(0, F.f.n - 1).map(e => `<div><b>${e + 1}</b>${two ? box(2 * e, `Pair ${e + 1}, first player`) + box(2 * e + 1, `Pair ${e + 1}, second player`) : box(e, 'Player ' + (e + 1))}</div>`).join('')}</div>`}</div>`;
};
// Turns the typed list into entries: the number of places follows the names, and doubles pairs are made at random.
function relist(fresh) {
  if (F.lock || !Rules.isEvent(F.f)) return; const list = readNames(F.pool); F.f = Rules.fit(F.f, list.length);
  const p = F.f.mode === 'd' ? Rules.pairUp(list, fresh ? [] : F.e) : list; F.e = upTo(0, 63).map(i => p[i] || '');
}
// Puts a name in place i. If that player is already somewhere else, the two change places.
function placeName(p, i, v) { const j = v ? p.findIndex((x, k) => k !== i && x && x.toLowerCase() === v.toLowerCase()) : -1; if (j >= 0) p[j] = p[i]; p[i] = v; return j; }
const formLink = () => 'Link: ' + (location.host + location.pathname).replace(/\/$/, '') + '/#' + slug({ name: F.name.trim(), year: F.year });
// Scoring choices that fit the sport.
const SCORING = (f, dis) => { const x = sport(f);
  return `${x.variants ? `<label>${x.variantText}${sel('variant', f.variant, x.variants, dis)}</label>` : ''}<label>${x.toText}${sel('to', f.to, x.tos.includes(f.to) ? x.tos : [...x.tos, f.to].sort((a, b) => a - b), dis)}</label>${x.pick.includes('by') ? `<label>Win by${sel('by', f.by, [1, 2], dis)}</label>` : ''}${x.pick.includes('cap') ? `<label>Highest score${sel('cap', f.cap ? 1 : 0, [[1, 'Capped at ' + x.capFor[f.to]], [0, 'No cap']], dis)}</label>` : ''}${x.pick.includes('every') ? `<label>Serve changes every${sel('serve', f.serve, [[1, '1 point'], [2, '2 points'], [5, '5 points']], dis)}</label>` : ''}`; };
const EVSET = (f, dis) => { const P = sport(f).part, games = [1, 3, 5, 7].map(n => [n, n === 1 ? '1 ' + P : `Best of ${n} ${P}s`]), count = { ko: upTo(2, 32), rr: upTo(3, 12), gko: upTo(6, 32) }[f.type];
  return `<div class="grid"><label>${f.mode === 'd' ? 'How many pairs' : 'How many players'}${sel('n', f.n, count.map(n => [n, f.mode === 'd' ? `${n} pairs (${2 * n} players)` : n + ' players']), dis)}</label>${f.type === 'gko' ? `<label>Groups${sel('groups', f.groups, upTo(2, 8), dis)}</label><label>Through from each group${sel('adv', f.adv, [[1, 'Top 1'], [2, 'Top 2']], dis)}</label>` : ''}<label>Match length${sel('best', f.best, games, dis)}</label>${f.type === 'rr' ? '' : `<label>Final${sel('bestF', f.bestF, games, dis)}</label>`}${SCORING(f, dis)}${f.type === 'rr' ? '' : `<label>Third-place match${sel('third', f.third ? 1 : 0, yesno, dis)}</label>`}</div>`; };
const snap = () => JSON.stringify([F.name, +F.year, F.date, F.time, +F.hours, F.place, F.note, Rules.clean(F.f), readNames(F.pool), F.t, F.e]);
// A captain may pick while Edit is open: a team not touched here follows the latest.
function freshen() {
  if (!F || !F.id || Rules.isEvent(F.f) || Rules.isEvent(cup(F.id).format)) return; const cur = teamsOf(F.id), old = JSON.parse(F.t0), base = JSON.parse(F.s0), str = JSON.stringify;
  for (const t of ['a', 'b']) { for (let i = F.f.n; i < 10; i++) cur[t].players[i] = ''; if (str(cur[t]) !== str(old[t]) && str(F.t[t]) === str(old[t])) F.t[t] = JSON.parse(str(old[t] = base[9][t] = cur[t])); }
  F.t0 = str(old); F.s0 = str(base);
}
const dirty = () => !!F && !!F.id && snap() !== F.s0;
function FORM() {
  if (F.id) { freshen(); F.lock = started(F.id); F.final = isFinal(F.id); } let no = 0; const k = F.id, C = k ? cup(k) : {}, live = k && k === liveId(), sure = (a, t, u) => armed === a + k ? u : t, b = (act, text, x = '') => `<button type="button" class="btn${x}" id="${act}-${k}" data-act="${act}" data-id="${k}">${text}</button>`;
  const f = F.f, ev = Rules.isEvent(f), X = Rules.make(f), bad = Rules.check(f), dis = F.lock ? ' disabled' : '', inp = (k, text, type, more = '') => `<label>${text}<input id="f-${k}" data-f="${k}" type="${type}" autocomplete="off" value="${esc(F[k])}" ${more}></label>`;
  return `<div class="sheet" role="dialog" aria-label="Tournament settings"><div class="form"><h2>${F.id ? 'Edit ' + esc(label(C)) : 'Create a tournament'}</h2>
  ${step(++no, 'details', 'Tournament')}
  <div class="grid">${inp('name', 'Tournament name', 'text', 'maxlength="40"')}${inp('year', 'Year', 'text', 'inputmode="numeric" maxlength="4"')}</div>
  <label>Sport${sel('sport', f.sport || 'tt', Sports.LIST, dis)}</label>
  <label>Type of tournament${sel('type', Rules.typeOf(f), Rules.TYPES, dis)}</label>
  <p class="dim" id="f-link">${esc(formLink())}</p>
  <div class="grid">${inp('date', 'Date', 'date')}${inp('time', 'Start time', 'time')}<label>Lasts about${sel('hours', F.hours, upTo(1, 12).map(n => [n, pl(n, 'hour')]))}</label>${inp('place', 'Venue', 'text', 'maxlength="80"')}</div>
  ${inp('note', 'Message to players (optional)', 'text', 'maxlength="120" placeholder="Such as what to bring"')}
  <p class="dim">The invite and link are public, so think twice before entering a full home address.</p>
  ${ev ? ENTRY(++no) : POOLBOX(++no) + CAPTAINS(++no) + TEAMS(++no)}${F.id ? '' : `<label>${ev ? 'Scorer' : 'Captain'} code (4 digits)<input id="t-code" data-f="code" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(F.code)}"></label><p class="dim">${ev ? 'Whoever keeps score signs in with this code.' : 'The captains and vice captains of both teams sign in with this one code.'} It starts as last time’s code if there was one. It never shows on the banner or public page.</p>`}
  ${F.id ? DRAWIN(++no) : ''}
  ${step(++no, 'format', 'Format')}${F.lock ? '<p><b>Scores have been entered, so the format is locked.</b> Clear the scores in the last step to change it.</p>' : ''}
  ${ev ? EVSET(f, dis) : `<div class="rset"><div class="dim"><span></span><span>Singles</span><span>Doubles</span><span>Points each</span><span></span></div>${f.rounds.map((r, i) => `<div><b>${f.final && i === f.rounds.length - 1 ? 'Final' : 'R' + (i + 1)}</b>${['s', 'd', 'p'].map(k => sel(k + i, r[k], k === 'p' ? upTo(1, 20) : upTo(0, 6), ` data-r="${i}" data-k="${k}" aria-label="Round ${i + 1} ${{ s: 'singles', d: 'doubles', p: 'points' }[k]}"${dis}`)).join('')}<button class="btn" id="rm${i}" data-act="rmround" data-i="${i}" aria-label="Remove round ${i + 1}"${f.rounds.length < 2 ? ' disabled' : dis}>×</button></div>`).join('')}</div>
  <div class="row"><button class="btn" id="addr" data-act="addround"${f.rounds.length > 7 ? ' disabled' : dis}>Add a round</button><button class="btn" id="std" data-act="standard"${dis}>Standard format</button></div>
  <div class="grid"><label>Players per team${sel('n', f.n, upTo(2, 10), dis)}</label><label>Most singles per player${sel('max', f.max, [[0, 'No limit'], ...upTo(1, 9)], dis)}</label><label>Repeat doubles pairs${sel('pairs', f.pairs ? 1 : 0, [[1, 'Not allowed'], [0, 'Allowed']], dis)}</label><label>Last round is a championship round${sel('final', f.final ? 1 : 0, yesno, dis)}</label>${SCORING(f, dis)}<label>If the cup is tied${sel('decider', f.decider ? 1 : 0, [[1, 'Deciding singles'], [0, 'Share the cup']], dis)}</label></div>`}
  <p class="dim">${ev || f.sport ? esc(sport(f).note) : 'Your cup format: one game to 21, win by 2, serve changes every 5 points.'}${!ev && f.sport ? ` In a team cup each match is one ${sport(f).part}.` : ''}</p>
  <p class="sum${bad.length ? ' bad' : ''}">${bad.length ? bad.map(esc).join('<br>') : `${pl(X.MATCHES.length, 'match')}${ev ? '' : `, ${pl(X.total, 'point')}. ${X.need} wins the cup`}.`}</p>
  ${F.id || F.first ? '' : `<div class="grid"><label>Make it the live tournament${sel('live', F.live, [[0, 'Not yet'], [1, 'Yes, now']])}</label></div>`}
  ${!k ? '' : `${step(++no, 'share', 'Invite and codes')}<div class="acts">${C.start ? b('banner', 'Banner and reminders') : ''}${inviting(k) ? b('copyinvite', 'Copy invite link') : ''}${b('links', codeWord(k))}${main() && !practice ? b('pin', 'Admin PIN') : ''}</div>
  ${step(++no, 'start', 'Start', started(k) ? 'Play has started. Everyone sees the live scores.' : C.on ? 'Started. Everyone sees the live scores.' : 'Until you start it, everyone sees the invite. After that, the same links show the live scores.')}<div class="acts">${started(k) ? '' : C.on ? b('start0', 'Undo start') : b('start0', sure('start', 'Start tournament', 'Tap again to start'), ' main')}${live || !main() ? '' : b('golive', 'Show this one first on the site')}<button type="button" class="btn" id="openp" data-act="openpage" data-id="${k}">Open its page</button>${started(k) ? b('wipe', sure('wipe', 'Clear scores', 'Tap again to clear')) : ''}${main() ? b('drop', sure('drop', 'Delete tournament', 'Tap again to delete')) : ''}</div>`}
  <div class="row bar"><button class="btn main" id="savecup" data-act="savecup"${bad.length ? ' disabled' : ''}>${F.id ? 'Save changes' : 'Create tournament'}</button><button type="button" class="btn" id="back" data-act="closeform">${armed === 'close' ? 'Tap again to lose changes' : F.id ? 'Close' : 'Cancel'}</button></div></div></div>`;
}
// When to send reminders, for the admin; players' calendars remind them by themselves.
function PLAN({ id: k, cup: c, fresh }) {
  const back = n => { const d = new Date(c.start); d.setDate(d.getDate() - n); return d.getTime(); };
  const rows = [[7, 'One week before'], [1, 'The day before'], [0, 'That morning']].filter(([n]) => !n || back(n) > Date.now());
  return `<section><h3>Reminders</h3><p>Players who tap Add to my calendar on the tournament page are reminded a week, a day and two hours before. For the group chat, send the Reminder picture on:</p><ul>${rows.map(([n, w]) => `<li><b>${w}:</b> ${esc(day(back(n)))}</li>`).join('')}</ul></section>
  ${fresh && admin() ? `<section><h3>${codeWord(k)}</h3><p>${Rules.isEvent(c.format) ? 'Tell it to whoever keeps score, not the whole group.' : 'Tell it to the captains separately, not in the group. They can pick players and keep score with it.'}</p><div class="list" style="margin-top:10px">${L && L.id === k && L.code ? CODE() : 'Saving the code'}</div></section>` : ''}`;
}
function POSTER() {
  const wa = 'https://wa.me/?text=' + encodeURIComponent(message()), fixed = card.kind === 'cancelled';
  return `<div class="sheet" role="dialog" aria-label="Share"><div><h2>${fixed ? 'Tell everyone it is off' : card.fresh ? esc(label(card.cup)) + ' is ready' : 'Share with the group'}</h2>${card.fresh ? '<p>Send the banner to your group now. The reminders and ${codeWord(card.id).toLowerCase()} are below it.</p>' : ''}${fixed ? '' : `<div class="pick">${['invite', 'reminder', ...(card.was || card.cup.was || card.kind === 'moved' ? ['moved'] : [])].map(k => `<button class="btn ${k === card.kind ? 'main' : ''}" id="k-${k}" data-act="kind" data-k="${k}" aria-pressed="${k === card.kind}">${k === 'invite' ? 'Invite' : k === 'reminder' ? 'Reminder' : 'New date'}</button>`).join('')}</div>`}
  ${pic ? `<img class="pic" src="${pic.url}" width="1080" height="1680" alt="${esc(message())}">` : '<p>Making the picture</p>'}
  <div class="row"><button class="btn main" id="shp" data-act="sharepic"${pic ? '' : ' disabled'}>Share the picture</button><button class="btn" id="svp" data-act="savepic"${pic ? '' : ' disabled'}>Save it</button><a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">Text on WhatsApp</a><button class="btn" id="cpy" data-act="copymsg">Copy the text</button></div>
  <p class="msg">${esc(message())}</p>${fixed || !ahead(card.cup) ? '' : PLAN(card)}<div class="row"><button class="btn" id="back" data-go="back">Done</button></div></div></div>`;
}
// Finish or fix a match of several games.
function FINAL2(D, m) {
  const d = D[m.id] || {}, g = (d.games || []).concat(d.status === 'live' && d.sa + d.sb ? [[d.sa, d.sb]] : []), held = R.locked(D, m);
  return `<div class="sheet" role="dialog" aria-label="Match score"><div><div><h2>${title(m)}</h2><p class="dim">${lengthOf(m.best)}${R.f.by > 1 ? ', win by ' + R.f.by : ''}.${m.best > 1 ? ` Leave unplayed ${sport().part}s empty.` : ''}</p></div>${held ? '<p class="sum bad">A match that depends on this result has started. Clear that one first to change this.</p>' : ''}
  <div class="gset"><div><span></span>${['a', 'b'].map(t => `<b class="${t}t">${esc(names(t, d, m))}</b>`).join('')}</div>${Array.from({ length: m.best }, (_, i) => `<div><span class="dim">${m.best > 1 ? partsWord().slice(0, -1) + ' ' + (i + 1) : Sports.cap1(sport().unit) + 's'}</span>${[0, 1].map(j => `<input id="g${i}${'ab'[j]}" aria-label="${partsWord().slice(0, -1)} ${i + 1}, ${esc(names('ab'[j], d, m))}" inputmode="numeric" maxlength="2" autocomplete="off" value="${g[i] ? g[i][j] : ''}">`).join('')}</div>`).join('')}</div>
  <div class="row"><button class="btn main" id="fs" data-act="final2" data-m="${m.id}"${held ? ' disabled' : off()}>Save result</button>${d.status === 'done' && !d.wo ? `<button class="btn" id="ro" data-act="reopen2" data-m="${m.id}"${held ? ' disabled' : off()}>Reopen for scoring</button>` : ''}${d.status ? `<button class="btn" id="cl" data-act="clear2" data-m="${m.id}"${held ? ' disabled' : off()}>${armed === 'clear' ? 'Tap again to clear the score' : 'Clear score'}</button>` : ''}<button class="btn" id="back" data-go="back">Cancel</button></div>
  <section><h3>Someone did not play?</h3><div class="row" style="margin-top:10px">${['a', 'b'].map(t => `<button class="btn" id="wo-${t}" data-act="walkover" data-m="${m.id}" data-t="${t}"${held ? ' disabled' : off()}>${armed === 'wo' + t ? 'Tap again to confirm' : 'Walkover to ' + esc(names(t, d, m))}</button>`).join('')}</div></section></div></div>`;
}
function SCORE2(D, m) {
  const d = D[m.id]; if (!d || d.status !== 'live') return FINAL2(D, m);
  const t0 = R.tally(d.games), over = R.won(d.sa, d.sb), early = !over && R.canEnd(d.sa, d.sb), P = partsWord().slice(0, -1), lead = d.sa > d.sb ? 'a' : 'b', li = lead === 'a' ? 0 : 1, last = t0[li] + 1 === R.need(m), all = over && last, sv = R.server(d), fresh = !(d.sa + d.sb);
  const near = !over && [0, 1].find(i => R.won(d.sa + (i === 0), d.sb + (i === 1)) && (i ? d.sb > d.sa : d.sa > d.sb));
  const say = all ? esc(names(lead, d, m)) + ' won' : over ? P + ' to ' + esc(names(lead, d, m)) : Number.isInteger(near) ? closeTo(t0[near] + 1 === R.need(m) ? 'match' : sport().part) : R.deuce(d) && sport().unit === 'point' ? 'Deuce' : m.best > 1 ? `${P} ${(d.games || []).length + 1} of ${m.best}` : Sports.cap1(Sports.length(R.f, 1));
  const half = (t, i) => `<button class="${t}" id="pt-${t}" data-act="point" data-m="${m.id}" data-t="${t}" aria-label="Point to ${esc(names(t, d, m))}, now ${d['s' + t]}"${over ? ' disabled' : off()}><span class="who">${esc(names(t, d, m))}${m.best > 1 ? `<br><small>${P}s ${t0[i]}</small>` : ''}</span><span class="num">${d['s' + t]}</span><span class="sv">${!over && sv === t ? sport().serving : ''}</span></button>`, halves = [half('a', 0), half('b', 1)];
  return `<div class="ump" role="dialog" aria-label="Umpire"><div class="bar"><b>${title(m)}</b><span aria-live="polite">${say}</span></div><div class="court">${(flip ? halves.reverse() : halves).join('')}</div>
  <div class="bar"><button class="btn" id="un" data-act="undo2" data-m="${m.id}"${d.log || (fresh && (d.games || []).length) ? off() : ' disabled'}>Undo</button>${fresh && sv && !(d.games || []).length ? `<button class="btn" id="fst" data-act="first" data-m="${m.id}"${off()}>Switch ${sport().serving === 'Serving' ? 'server' : 'who starts'}</button>` : ''}<button class="btn" id="fl" data-act="flip">Swap ends</button><button class="btn" id="back" data-go="back">Close</button>${over || early ? `<button class="btn go" id="sv" data-act="${last ? 'save2' : 'nextgame'}" data-m="${m.id}"${off()}>${early ? 'Boards done: end ' + sport().part : last ? 'Save match' : 'Next ' + sport().part}</button>` : ''}</div></div>`;
}
const O = {   // full-screen steps for one match
  lineup(D, m) {
    if (R.ev) return FINAL2(D, m);
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Lineup"><div><div><h2>${title(m)}</h2><p class="dim">Pick ${m.size === 1 ? 'one player' : 'two players'} from each team.${m.size === 2 ? ' Tap a chosen player to remove them.' : ''}</p></div>${['a', 'b'].map(t => {
      const p = d[t] || [];
      return `<section><h3 class="${t}t">${esc(tname(t))}</h3><div class="chips">${R.N.map(i => { const on = p.includes(i), why = on ? '' : R.blocked(D, t, m, i, m.size === 2 && p.length === 1 ? p : []), sw = why && R.swap(D, t, m, i);
        return `<button class="${t}" id="c-${t}${i}" data-act="pick" data-m="${m.id}" data-t="${t}" data-i="${i}" aria-pressed="${on}"${(why && !sw) || (!on && m.size === 2 && p.length === 2) ? ' disabled' : off()}>${esc(pname(t, i))}${sw ? `<small>Swap with ${title(sw)}</small>` : why ? `<small>${why}</small>` : ''}</button>`; }).join('')}</div></section>`; }).join('')}
    <div class="row"><button class="btn" id="back" data-go="back">Done</button><button class="btn main" id="st" data-act="start" data-m="${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Start match</button>${!m.tb ? `<button class="btn" id="fin" data-go="final-${m.id}"${R.ready(D, m) ? off() : ' disabled'}>Enter a final score</button>` : ''}</div></div></div>`;
  },
  final(D, m) {
    if (R.ev) return R.ready(D, m) ? FINAL2(D, m) : '';
    const d = D[m.id] || {};
    return `<div class="sheet" role="dialog" aria-label="Final score"><div><h2>${title(m)}</h2><div class="final">${['a', 'b'].map(t => `<label><b class="${t}t">${esc(names(t, d, m))}</b><input id="f-${t}" inputmode="numeric" maxlength="2" autocomplete="off" value="${d.status ? d['s' + t] : ''}"></label>`).join('')}</div><p class="dim">${Sports.lines(R.f, 1).slice(0, 2).join(' ')}</p><div class="row"><button class="btn main" id="fs" data-act="final" data-m="${m.id}"${off()}>Save result</button>${d.status === 'done' ? `<button class="btn" id="ro" data-act="reopen" data-m="${m.id}"${off()}>Reopen for scoring</button>` : ''}${d.status ? `<button class="btn" id="cl" data-act="clear" data-m="${m.id}"${off()}>${armed === 'clear' ? 'Tap again to clear the score' : 'Clear score'}</button>` : ''}<button class="btn" id="back" data-go="back">Cancel</button></div></div></div>`;
  },
  score(D, m) {
    if (R.ev) return R.ready(D, m) ? SCORE2(D, m) : '';
    const d = D[m.id]; if (!d || d.status !== 'live') return d && d.status === 'done' ? O.final(D, m) : O.lineup(D, m);
    const over = R.won(d.sa, d.sb), early = !over && R.canEnd(d.sa, d.sb), lead = d.sa > d.sb ? 'a' : 'b', sv = R.server(d), n = d.sa + d.sb;
    const point = !over && ['a', 'b'].find(t => R.won(d.sa + (t === 'a'), d.sb + (t === 'b')) && (t === 'a' ? d.sa > d.sb : d.sb > d.sa));
    const half = t => `<button class="${t}" id="pt-${t}" data-act="point" data-m="${m.id}" data-t="${t}" aria-label="Point to ${esc(names(t, d, m))}, now ${d['s' + t]}"${over ? ' disabled' : off()}><span class="who">${esc(names(t, d, m))}</span><span class="num">${d['s' + t]}</span><span class="sv">${over ? '' : sv === t ? sport().serving : ''}</span></button>`;
    return `<div class="ump" role="dialog" aria-label="Umpire"><div class="bar"><b>${title(m)}</b><span aria-live="polite">${over ? esc(tname(lead)) + ' win it' : point ? closeTo('match') : R.deuce(d) && sport().unit === 'point' ? 'Deuce' : worth(m)}</span></div>
    <div class="court">${(flip ? ['b', 'a'] : ['a', 'b']).map(half).join('')}</div>
    <div class="bar"><button class="btn" id="un" data-act="undo" data-m="${m.id}"${d.log ? off() : ' disabled'}>Undo</button>${n || !sv ? '' : `<button class="btn" id="fst" data-act="first" data-m="${m.id}"${off()}>Switch ${sport().serving === 'Serving' ? 'server' : 'who starts'}</button>`}<button class="btn" id="fl" data-act="flip">Swap ends</button><button class="btn" id="back" data-go="back">Close</button>${over || early ? `<button class="btn go" id="sv" data-act="save" data-m="${m.id}"${off()}>${early ? 'Boards done: save ' : 'Save '}${Math.max(d.sa, d.sb)}–${Math.min(d.sa, d.sb)}</button>` : ''}</div></div>`;
  }
};

/* ---------- drawing: only touch the page when the markup really changed ---------- */
let drag = null, awake = false, force = false, armed = '', flip = false, lastTab = 'board'; const shown = {};
function paint(id, html) {
  if (shown[id] === html || (id === 'over' && drag && drag.on)) return;      // nothing moves under a finger that is dragging
  const f = document.activeElement, box = $(id);
  if (f && (/INPUT|TEXTAREA/.test(f.tagName) || (f.tagName === 'SELECT' && !force)) && box.contains(f) && shown[id]) return;   // never rebuild a box being typed in
  const keep = f && box.contains(f) && f.id, y = box.firstElementChild && box.firstElementChild.scrollTop;
  box.innerHTML = html; shown[id] = html;
  if (keep && $(keep)) $(keep).focus({ preventScroll: true });
  if (y && box.firstElementChild) box.firstElementChild.scrollTop = y;
}
// Before a tournament starts, its page is the banner with the players (or the teams, once final). The scoreboard takes over only
// when the admin taps Start tournament (or a match is started), never by the clock.
const beforeStart = () => inviting(id());
const LOADING = () => `<div class="wait"><img src="smash-photo.jpg" width="1080" height="540" alt=""><p>${late ? 'The page cannot reach the tournament yet. Still trying.' : 'Loading'}</p></div>`;
const roster = (p, caps = []) => `<ol class="roster" style="grid-template-rows:repeat(${Math.ceil(p.length / 2)},auto)">${p.map(x => `<li><span>${esc(x)}</span>${caps.includes(x) ? '<b>Captain</b>' : ''}</li>`).join('')}</ol>`;
// Any upcoming team cup shows its list of players until the teams are final.
const lineupSoon = () => { const p = teamsShown(id()) || R.ev ? [] : listOfPlayers(id()); return p.length ? `<section><h2>Players</h2><p>${soFar(p.length)} The teams are not final yet.</p>${roster(p)}</section>` : ''; };
const soFar = (n, w = 'player') => `${n} ${w}${n === 1 ? '' : 's'} so far.`;
const SIDES = () => `<section><h2>The teams</h2><div class="sides">${['a', 'b'].map(t => `<div class="${t}"><h3>${esc(tname(t))}</h3><ol>${R.N.map(i => `<li>${esc(pname(t, i))}${leads(team(t))[0] === i ? '\u00a0<b title="Captain" aria-label="Captain">C</b>' : ''}</li>`).join('')}</ol></div>`).join('')}</div></section>`;
// The same banner as the shareable picture, but as ordinary page content, so it is there at once and never waits for a drawing.
const BANNER = p => `<div class="bn"><div class="bn-p"><img src="${p.art}" width="1080" height="540" alt="" decoding="sync">${p.word ? `<b>${esc(p.word)}</b>` : ''}</div>
  <div class="bn-n"><i>${esc(p.label || 'You’re invited')}</i><div><h1 style="--s:${Math.round(Math.max(70, Math.min(150, 1670 / Math.max(1, p.title.length))))}">${esc(p.title)}</h1><b>${esc(p.year)}</b></div><p>${esc(p.rule)}</p></div>
  <div class="bn-w"><div><small>When</small><strong>${esc(p.when)}</strong><em>${esc(p.time)}</em></div><div><small>Where</small><strong>${esc(p.place)}</strong>${p.note ? `<span>${esc(p.note)}</span>` : ''}</div></div>
  <div class="bn-s">${p.stats.map(([n, w]) => `<div><b>${n}</b>${esc(w)}</div>`).join('')}</div>
  <div class="bn-t">${p.trophies ? '<img src="trophies.jpg" width="1400" height="1044" alt="" decoding="sync"><div><b>Six trophies</b><p>One team takes them all home</p></div>' : '<div><b>Who takes the cup?</b></div>'}</div>
  <p class="bn-l">Watch the live scores right here once the tournament starts.</p></div>`;
const INTRO = x => `${BANNER(x.data)}<div class="wrap intro">${me || practice ? who() : ''}
  ${x.sides ? SIDES() : `${x.pick && x.captains.length === 2 ? `<section class="pickday"><h2>Teams are picked ${esc(x.pick)}</h2><p>Captains <b>${x.captains.map(esc).join('</b> and <b>')}</b> will choose 1 player at a time to form the teams.</p></section>` : ''}
  ${x.players.length ? `<section><h2>${R.ev && R.f.mode === 'd' ? 'Pairs' : 'Players'}</h2><p>${soFar(x.players.length, R.ev && R.f.mode === 'd' ? 'pair' : 'player')}</p>${roster(x.players, x.captains)}</section>` : ''}`}
  ${R.ev ? EV.chart({ order: matches().order, feed: matches().feed }, R.slots(matches()), true) : cupPyramid(R.standing({}), matches(), true)}
  <section><h2>${R.ev ? 'The format' : 'Points and how to win'}</h2>${R.ev ? `<p>${esc(formatLine(R))}</p><ul>${Sports.lines(R.f, R.f.best, R.f.bestF).filter(Boolean).map(l => `<li>${l}</li>`).join('')}</ul>` : `<p class="gist">${gist(R)}</p>${howPoints()}`}</section>
  ${x.save || ''}</div>`;
// The invite page of any tournament. It uses what is saved in Admin, so a new date, time or venue shows everywhere.
V.invite = main => {
  const k = id(), c = cup(), x = (SB.intro || {})[k] || {};
  const sides = !R.ev && isFinal(k), people = R.ev ? R.N.map(e => entrant(e)).filter(n => !/^(Player|Pair) \d+$/.test(n)) : listOfPlayers(k);
  return INTRO({ data: posterData(k, c, 'invite', 0, KIND.invite), captains: c.caps || x.captains || [], pick: x.pick, players: people, sides, save: save8(c) });
};
const TABS = [['board', 'Scores'], ['round', 'Matches'], ['teams', 'Teams'], ['players', 'MVP'], ['rules', 'Rules']];
function draw() {
  let hit = hashCup();
  if (loaded && /^#invite(-|$)/.test(location.hash)) { const h = location.hash.slice(8), k = byLink(h) || (cups()[h.replace(/^cup-/, '')] ? h.replace(/^cup-/, '') : liveId()); if (k && inviting(k)) view = k; else hit = k; }
  let [name, arg] = (location.hash.slice(1) || 'board').split('-');
  if (hit) { name = 'cup'; arg = hit; lastTab = 'cup-' + hit; }
  if (name === 'cup' && arg) { view = arg; }
  if (pinned() && ['admin', 'settings1', 'links'].includes(name)) view = me.cup;      // Admin is always their own tournament
  sync(); try { view ? sessionStorage.setItem('ds_view', view) : sessionStorage.removeItem('ds_view'); } catch {}
  const D = matches(), m = O[name] && R.find(arg);
  if (V[name] && !hit) lastTab = location.hash.slice(1) || 'board';
  const [tab, targ] = lastTab.split('-');
  const none = ready() && !liveId() && !(doc('cups/' + id()) || {}).gone && tab !== 'admin';
  const pre = tab !== 'admin' && ready() && !none && beforeStart(), inside = !!me || practice;
  paint('view', OUT() + (!ready() ? LOADING() : none ? V.none() : tab === 'invite' || pre && (!inside || ['board', 'cup'].includes(tab)) ? V.invite(tab !== 'invite') : V[tab](D, targ)) + SIGNS(tab));
  paint('nav', (!ready() || pre || tab === 'invite') && !inside ? '' : (R.ev ? EV.tabs() : TABS).map(([k, l]) => `<a href="#${k}" ${k === (tab === 'cup' ? 'board' : tab) ? 'aria-current="page"' : ''}>${l}</a>`).join(''));
  paint('over', name === 'signin' && !admin() ? SIGNIN() : name === 'password' && main() && !practice ? PASSWORD() : name === 'pin' && N && main() ? PINS() : name === 'settings1' && F && admin() ? FORM() : name === 'links' && L && admin() ? LINKS() : name === 'poster' && card ? POSTER() : m && ready() && canWrite ? O[name](D, m) : '');
  if (F && F.at && name === 'settings1' && $('st-' + F.at)) { $('st-' + F.at).scrollIntoView(); F.at = ''; }
  if (F && F.top && name === 'settings1' && $('over').firstElementChild) { $('over').firstElementChild.scrollTop = F.top; F.top = 0; }
  document.body.style.overflow = $('over').innerHTML ? 'hidden' : '';
  if (phone) { const on = !!document.querySelector('.ump'); if (on !== awake) phone.awake(awake = on); }     // keep the screen on while scoring
  if (ready()) document.title = liveId() || view ? label(cup()).trim() : SITE;
}
// Phones keep a saved copy of the page. This notices a newer version and opens it, but never while someone is typing or scoring.
const myVersion = ((document.querySelector('script[src*="app.js?v="]') || {}).src || '').split('?v=')[1];
async function newest() {
  if (!myVersion || document.hidden) return;
  try {
    const v = ((await (await fetch(location.pathname, { cache: 'no-store' })).text()).match(/app\.js\?v=(\d+)/) || [])[1], f = document.activeElement;
    if (!v || v === myVersion || sessionStorage.getItem('ds_fresh') === v || sending || $('over').innerHTML || (f && /INPUT|TEXTAREA|SELECT/.test(f.tagName))) return;
    sessionStorage.setItem('ds_fresh', v); location.replace(location.pathname + '?v=' + v + location.hash);
  } catch {}
}
newest(); setInterval(newest, 60000); document.addEventListener('visibilitychange', newest);
let lastHash = '';
function route() { stopDrag(); if (DR && location.hash !== '#settings1') { view = DR.back; DR = null; } armed = ''; boss = ''; if (location.hash !== '#settings1') F = null; shown.over = null; if (document.activeElement) document.activeElement.blur(); draw(); const h = location.hash; if ((V[h.slice(1).split('-')[0]] || hashCup()) && lastHash && !O[lastHash.slice(1).split('-')[0]]) scrollTo(0, 0); lastHash = h || '#board'; }
addEventListener('hashchange', route);
const go = h => { location.hash = h; };
function twice(k) { if (armed === k) { armed = ''; return true; } armed = k; draw(); setTimeout(() => { if (armed === k) { armed = ''; draw(); } }, 4000); return false; }

const seatKind = y => R.byId[y[0]] ? 'k' + R.byId[y[0]].ko : y[0];

/* ---------- drag and drop: hold a name, move it, let go on another. Works the same with a finger and a mouse. ---------- */
let dropped = 0;
function stopDrag() { if (!drag) return; clearTimeout(drag.timer); cancelAnimationFrame(drag.raf); if (drag.ghost) drag.ghost.remove(); if (drag.over) drag.over.classList.remove('over'); drag.el.classList.remove('held'); document.body.classList.remove('dragging'); drag = null; }
function lift() {
  const f = document.activeElement; if (f && /INPUT|TEXTAREA|SELECT/.test(f.tagName)) f.blur();
  if (!drag.el.isConnected) return stopDrag();
  const b = drag.el.getBoundingClientRect(), g = document.createElement('div'); g.className = 'ghost'; g.textContent = drag.el.innerText.replace(/\n+/g, ' '); g.style.minWidth = Math.min(b.width, 160) + 'px'; document.body.append(g);
  drag.on = true; drag.ghost = g; drag.el.classList.add('held'); document.body.classList.add('dragging'); if (navigator.vibrate) try { navigator.vibrate(15); } catch {}
  const box = $('over').firstElementChild, roll = () => { if (!drag || !drag.on) return; const y = drag.y, v = y < 80 ? y - 80 : y > innerHeight - 80 ? y - innerHeight + 80 : 0; if (!v) drag.free = true; if (v && drag.free && box) { box.scrollTop += v / 6; aim(); } drag.raf = requestAnimationFrame(roll); };
  aim(); roll();
}
// What is under the finger: the nearest name in the box it is over.
function dropAt() {
  const u = document.elementFromPoint(drag.x, drag.y), seat = !!drag.el.dataset.k; if (!u) return null;
  const hit = u.closest(seat ? '.seat' : '.ln[data-l]'); if (hit && (seat || hit.dataset.t === drag.el.dataset.t)) return hit;
  const box = u.closest(seat ? '.pb' : '.cb'); if (!box) return null;
  const far = e => { const b = e.getBoundingClientRect(); return Math.hypot((b.left + b.right) / 2 - drag.x, (b.top + b.bottom) / 2 - drag.y); };
  return [...box.querySelectorAll(seat ? '.seat' : `.ln[data-t="${drag.el.dataset.t}"]`)].sort((a, b) => far(a) - far(b))[0] || null;
}
const fits = (a, b) => b && a !== b && !b.disabled && (a.dataset.k ? seatKind([a.dataset.k, +a.dataset.i]) === seatKind([b.dataset.k, +b.dataset.i]) : a.dataset.l !== b.dataset.l && !b.dataset.fix && (!a.dataset.fix || toFinal(a, b)));
// A name dragged from an earlier round to the Final is added there and keeps its place below, even if that match is over.
const toFinal = (a, b) => R.early(R.find(a.dataset.l)) && !R.early(R.find(b.dataset.l));
function aim() {
  drag.ghost.style.transform = `translate(${drag.x}px,${drag.y}px) translate(-50%,-130%) rotate(-2deg)`;
  const t = dropAt(), over = fits(drag.el, t) ? t : null; if (over === drag.over) return;
  if (drag.over) drag.over.classList.remove('over'); drag.over = over; if (over) over.classList.add('over');
}
function drop() {
  const a = drag.el, b = dropAt(), ok = fits(a, b); stopDrag(); dropped = Date.now();
  if (!b || a === b || !admin()) return draw();
  if (a.dataset.k) {
    if (!ok) { toast(b.disabled ? 'That place is locked.' : a.dataset.k === 'p' ? 'Drop it on another name in the groups.' : 'Drop it on a name in the same round.'); return draw(); }
    DR.pick = [a.dataset.k, +a.dataset.i]; return ACT.seat(0, 0, b.dataset);
  }
  if (!ok) { if (b.dataset.fix || a.dataset.fix) toast('That match has started, so its lineup is locked.'); return draw(); }
  const t = a.dataset.t, i = +a.dataset.p, j = +b.dataset.p, D = matches(), up = toFinal(a, b), x = R.trade(D, t, up ? '' : a.dataset.l, i, b.dataset.l, j);
  if (x.why) { toast(`${pname(t, x.who)} cannot play ${title(R.find(x.at))}: ${x.why.charAt(0).toLowerCase() + x.why.slice(1)}.`); return draw(); }
  for (const k in x.docs) put(at('matches/' + k), x.docs[k]);
  toast(!up && j >= 0 ? `${pname(t, i)} and ${pname(t, j)} changed places.` : `${pname(t, i)} plays ${title(R.find(b.dataset.l))}.`);
}
document.addEventListener('pointerdown', ev => {
  const el = ev.target.closest && ev.target.closest('.seat,.ln'); if (drag || !ev.isPrimary || ev.button || !el || el.disabled || el.classList.contains('none') || !$('over').contains(el)) return;
  drag = { el, x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, id: ev.pointerId, touch: ev.pointerType !== 'mouse' };
  if (drag.touch) drag.timer = setTimeout(() => { if (drag && !drag.on) lift(); }, 180);       // a short hold, so a swipe still scrolls
});
document.addEventListener('pointermove', ev => {
  if (!drag || ev.pointerId !== drag.id) return; drag.x = ev.clientX; drag.y = ev.clientY;
  if (drag.on) return aim();
  if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > 8) drag.touch ? stopDrag() : lift();
});
document.addEventListener('pointerup', ev => { if (drag && ev.pointerId === drag.id) drag.on ? drop() : stopDrag(); });
document.addEventListener('pointercancel', ev => { if (drag && ev.pointerId === drag.id) { stopDrag(); draw(); } });
$('over').addEventListener('touchmove', ev => { if (drag && drag.on && ev.cancelable) ev.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', ev => { if (drag || (ev.target.closest && ev.target.closest('.seat,.ln'))) ev.preventDefault(); });
document.addEventListener('click', ev => { if (Date.now() - dropped < 350) { ev.preventDefault(); ev.stopPropagation(); } }, true);

// From Edit to another screen and back: nothing typed is lost, and Done returns to the same place in Edit.
let backTo = null;
function leaveEdit() { if (!F || !F.id) return true; if (dirty()) { toast('Tap Save changes first.'); return false; } backTo = { id: F.id, top: $('over').firstElementChild.scrollTop }; return true; }
const ACT = {
  signout() { setMe(null); draw(); },
  pick(m, d, e) { if (d.status) return toast('This match has started, so its lineup is locked.'); const t = e.t, i = +e.i, p = d[t] || [], D = matches();
    const sw = !p.includes(i) && R.blocked(D, t, m, i, []) && R.swap(D, t, m, i);
    if (sw) { put(at('matches/' + sw.id), { ...D[sw.id], [t]: p }); toast(pname(t, p[0]) + ' moves to ' + title(sw) + '.'); }
    put(at('matches/' + m.id), { ...d, [t]: p.includes(i) ? p.filter(x => x !== i) : m.size === 1 ? [i] : [...p, i] }); },
  start(m, d) {
    if (R.ev) {
      const D = matches(), S = R.slots(D), s = S[m.id]; if (!R.known(s)) return;
      const on = R.MATCHES.find(x => x.id !== m.id && (D[x.id] || {}).status === 'live' && S[x.id].some(y => s.some(z => z.e === y.e))); if (on) toast('Someone here is still playing ' + title(on) + '.');
      flip = false; put(at('matches/' + m.id), { a: [s[0].e], b: [s[1].e], games: [], sa: 0, sb: 0, log: '', first: 'a', status: 'live', at: Date.now() }); return go('score-' + m.id);
    }
    const D = matches(); if (!R.ready(D, m)) return toast('Check the lineup first.');
    const busy = R.MATCHES.filter(x => x.id !== m.id && (D[x.id] || {}).status === 'live').flatMap(x => ['a', 'b'].flatMap(t => D[x.id][t].filter(i => d[t].includes(i)).map(i => pname(t, i))));
    if (busy.length) toast(busy[0] + ' is still playing another match.');
    put(at('matches/' + m.id), { a: d.a, b: d.b, sa: 0, sb: 0, log: '', first: 'a', status: 'live', at: Date.now() }); go('score-' + m.id);
  },
  nextgame(m, d) { if (!R.canEnd(d.sa, d.sb)) return; const ends = sport().ends; if (ends) flip = !flip; put(at('matches/' + m.id), { ...d, games: [...d.games, [d.sa, d.sb]], sa: 0, sb: 0, log: '', first: sport().serve === 'win' ? (d.sa > d.sb ? 'a' : 'b') : d.first === 'a' ? 'b' : 'a' }); if (ends) toast('Change ends.'); },
  save2(m, d) { const games = [...d.games, [d.sa, d.sb]]; if (!R.validGames(m, games)) return; const [sa, sb] = R.tally(games); put(at('matches/' + m.id), { ...d, games, sa, sb, log: '', status: 'done', at: Date.now() }); go(lastTab); },
  undo2(m, d) {
    if (d.log) return ACT.undo(m, d); if (d.sa + d.sb || !d.games.length) return;
    const [sa, sb] = d.games.at(-1); if (sport().ends) flip = !flip; put(at('matches/' + m.id), { ...d, games: d.games.slice(0, -1), sa, sb, log: sa > sb ? 'a' : 'b', first: d.first === 'a' ? 'b' : 'a' });
  },
  final2(m, d) {
    const D = matches(), s = R.slots(D)[m.id]; if (R.locked(D, m) || !R.known(s)) return;
    const rows = Array.from({ length: m.best }, (_, i) => ['a', 'b'].map(t => $('g' + i + t).value.trim())), n = rows.findIndex(x => !x[0] && !x[1]), used = n < 0 ? rows : rows.slice(0, n);
    if (rows.slice(used.length).some(x => x[0] || x[1])) return toast(`There is an empty ${sport().part} in the middle.`);
    const games = used.map(x => x.map(v => /^\d+$/.test(v) ? +v : NaN)), wrong = games.findIndex(g => !R.validFinal(...g));
    if (wrong >= 0) return toast(`${m.best > 1 ? partsWord().slice(0, -1) + ' ' + (wrong + 1) : 'That'} is not a finished score. ` + example());
    if (!R.validGames(m, games)) return toast(m.best > 1 ? `Best of ${m.best} ends as soon as someone has won ${R.need(m)} ${sport().part}s.` : 'Enter the score.');
    const [sa, sb] = R.tally(games); put(at('matches/' + m.id), { a: [s[0].e], b: [s[1].e], games, sa, sb, log: '', first: d.first || 'a', status: 'done', at: d.status === 'done' ? d.at : Date.now() }); go(lastTab);
  },
  reopen2(m, d) { if (R.locked(matches(), m)) return; const [sa, sb] = d.games.at(-1); put(at('matches/' + m.id), { ...d, games: d.games.slice(0, -1), sa, sb, log: sa > sb ? 'a' : 'b', status: 'live' }); go('score-' + m.id); },
  clear2(m) { if (!R.locked(matches(), m) && twice('clear')) { put(at('matches/' + m.id), {}); go(lastTab); } },
  walkover(m, d, e) { const D = matches(), s = R.slots(D)[m.id]; if (R.locked(D, m) || !R.known(s) || !twice('wo' + e.t)) return; const n = R.need(m); put(at('matches/' + m.id), { a: [s[0].e], b: [s[1].e], games: [], wo: true, sa: e.t === 'a' ? n : 0, sb: e.t === 'b' ? n : 0, status: 'done', at: Date.now() }); go(lastTab); },
  shuffle() { if (started(id())) return; const o = R.N.slice(); for (let i = o.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [o[i], o[j]] = [o[j], o[i]]; } put(at('teams/a'), { ...team('a'), order: o, feed: {} }); toast('The draw is made. See it in Scores.'); },
  mixpairs() {          // new random pairs from the same players; every match follows
    if (started(id()) || !twice('mix')) return; const x = team('a'), list = (x.players || []).slice(0, R.people).filter(Boolean), p = Rules.pairUp(list);
    put(at('teams/a'), { ...x, players: Array.from({ length: R.people }, (_, i) => p[i] || '') }); toast('New pairs are made, and the matches follow them.');
  },
  seeding() { if (!started(id())) put(at('teams/a'), { ...team('a'), order: [], feed: {} }); },
  // The admin drops one thing on another of the same kind and they change places: two knockout places in one round, two players or pairs, or two rounds.
  seat(m, d, e) {
    const D = matches(), p = DR.pick, x = [e.k, +e.i], kind = seatKind; if (!admin()) return;
    if (!p || kind(p) !== kind(x)) { DR.pick = x; return draw(); }
    DR.pick = null; if (p[0] === x[0] && p[1] === x[1]) return draw();
    if (R.byId[x[0]] && p[0] === x[0]) { toast('These two already play each other.'); return draw(); }
    const was = [seatName(p), seatName(x)], to = x[0] === 'p' ? { order: R.swapEntrants(D, p[1], x[1]), feed: D.feed || {} } : { order: D.order || [], feed: x[0] === 'r' ? R.swapRounds(D, p[1], x[1]) : R.swapPlaces(D, p, x) };
    if (!to.order || !to.feed) { draw(); return toast('One of these has started playing, so its draw is locked.'); }
    DR.undo.push({ order: D.order || [], feed: D.feed || {} }); put(at('teams/a'), { ...team('a'), ...to }); toast(was.join(' and ') + ' changed places.');
  },
  undraw() { const to = DR.undo.pop(); DR.pick = null; if (to && R.canUse(matches(), to)) put(at('teams/a'), { ...team('a'), ...to }); else draw(); },
  plaindraw() { const D = matches(), to = { order: [], feed: {} }; if (!R.canUse(D, to)) return draw(); DR.undo.push({ order: D.order || [], feed: D.feed || {} }); DR.pick = null; put(at('teams/a'), { ...team('a'), ...to }); toast(`Back to the normal ${drawWord().replace(/^group .*/, 'groups')}.`); },
  point(m, d, e) { if (d.status !== 'live' || R.won(d.sa, d.sb)) return; const k = 's' + e.t;
    if (R.ev && m.best > 1 && sport().half) { const t = R.tally(d.games), half = sport().half(R.f.to); if (t[0] === t[1] && t[0] === R.need(m) - 1 && d[k] + 1 === half && d[e.t === 'a' ? 'sb' : 'sa'] < half) { flip = !flip; toast('Change ends.'); } } put(at('matches/' + m.id), { ...d, [k]: d[k] + 1, log: (d.log || '') + e.t }); if (navigator.vibrate) try { navigator.vibrate(20); } catch {} },
  undo(m, d) { if (!d.log) return; const k = 's' + d.log.slice(-1); put(at('matches/' + m.id), { ...d, [k]: d[k] - 1, log: d.log.slice(0, -1) }); },
  first(m, d) { put(at('matches/' + m.id), { ...d, first: d.first === 'a' ? 'b' : 'a' }); },
  flip() { flip = !flip; draw(); },
  save(m, d) { if (!R.canEnd(d.sa, d.sb)) return; put(at('matches/' + m.id), { ...d, status: 'done', at: Date.now() }); go(lastTab); },
  final(m, d) {
    const v = ['f-a', 'f-b'].map(i => /^\d+$/.test($(i).value.trim()) ? +$(i).value : NaN);
    if (!R.validFinal(...v)) return toast('That is not a finished score. ' + example());
    const same = d.sa === v[0] && d.sb === v[1];
    put(at('matches/' + m.id), { ...d, sa: v[0], sb: v[1], log: same ? d.log || '' : '', first: d.first || 'a', status: 'done', at: d.status === 'done' ? d.at : Date.now() }); go(lastTab);
  },
  reopen(m, d) { put(at('matches/' + m.id), { ...d, status: 'live' }); go('score-' + m.id); },
  clear(m, d) { if (twice('clear')) { put(at('matches/' + m.id), { a: d.a, b: d.b }); go(lastTab); } },
  draw() { const D = matches(); if (R.MATCHES.some(m => R.early(m) && D[m.id] && (D[m.id].a || D[m.id].b)) && !twice('draw')) return; armed = ''; const x = R.draw(); for (const id in x) put(at('matches/' + id), x[id]); toast('The lineups are set.'); },
  ics() { const c = cup(); if (phone) return phone.calendar(label(c), c.start, ends(c), c.place || '', (c.note ? c.note + '\n' : '') + link(id())); const u = URL.createObjectURL(new Blob([ics(id(), c)], { type: 'text/calendar' })); download(u, label(c).replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-') + '.ics'); toast('Open the downloaded file to add it with its reminders.'); setTimeout(() => URL.revokeObjectURL(u), 60000); },
  finedit() {             // keeps what was picked so far, then finalizes
    const k = F.id; if (!F.final) {
      if (F.f.n !== rulesOf(k).f.n) return toast('Save the new number of players first, then finalize.');
      if (!capName('a') || !capName('b')) return toast('Choose both captains first.');
      fixLeads(); for (const t of ['a', 'b']) if (JSON.stringify(F.t[t]) !== JSON.stringify(JSON.parse(F.t0)[t])) save('c/' + k + '/teams/' + t, teamDoc(F.t[t]));
      const now = keepPlayers({ ...cup(k) }); if (JSON.stringify(now) !== JSON.stringify(cup(k))) save('cups/' + k, now);
      const x = JSON.parse(F.s0); x[8] = readNames(F.pool); x[9] = F.t; F.s0 = JSON.stringify(x); F.t0 = JSON.stringify(F.t);
    }
    ACT.finalize(0, 0, { id: k }); draw();
  },
  pickteam(m, d, e) {
    const t = e.t, at = seatOf(e.p); if (F.lock || F.final) return; if (!capName('a') || !capName('b')) return toast('Choose both captains first.');
    if (at && at.t === t) { emptySeat(at); return draw(); }
    const i = roomIn(t); if (i < 0) return toast(`Team ${COLOR[t]} already has ${F.f.n} players.`);
    if (at) emptySeat(at); F.t[t].players[i] = e.p; draw();
  },
  unpick() { if (F.lock || F.final || !twice('unpick')) return; for (const t of ['a', 'b']) { const c = capName(t); F.t[t].players = F.t[t].players.map(p => p === c ? p : ''); F.t[t].vice = -1; } draw(); },
  closeform() { if (dirty() && !twice('close')) return toast('You have changes that are not saved.'); go(lastTab); },
  openpage(m, d, e) { if (leaveEdit()) { backTo = null; go('cup-' + e.id); } },
  finalize(m, d, e) {
    const k = e.id, c = { ...cup(k) }, n = rulesOf(k).f.n, all = teamNames(k).flat();
    if (c.final) { delete c.final; save('cups/' + k, c); return toast('Teams are open again. Others see only the player names.'); }
    if (all.length < 2 * n) return toast(`Fill in all ${2 * n} players first. ${2 * n - all.length} still missing.`);
    const twin = all.find((p, i) => all.findIndex(q => q.toLowerCase() === p.toLowerCase()) !== i); if (twin) return toast(twin + ' is in the teams twice. Fix that first.');
    c.final = true; save('cups/' + k, c); toast('Teams are final. Everyone can see them now.');
  },
  start0(m, d, e) {
    const k = e.id, c = { ...cup(k) }; if (!c.on && !twice('start' + k)) return;
    if (c.on) delete c.on; else c.on = Date.now();
    save('cups/' + k, c); toast(c.on ? 'Started. Everyone now sees the live scores.' : 'Not started. Everyone sees the banner again.');
  },
  async copyinvite(m, d, e) { try { await copy(inviteLink(e.id)); toast('Invite link copied.'); } catch { toast(inviteLink(e.id)); } },
  split() {
    const list = readNames(F.pool); if (!list.length) return toast('Add the players first.');
    if (Rules.isEvent(F.f)) { relist(true); draw(); return toast('Pairs shuffled. Change anyone below, then save.'); }
    if (F.lock || F.final) return; if (!capName('a') || !capName('b')) return toast('Choose both captains first.');
    const rest = list.filter(p => !seatOf(p)); for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    for (const p of rest) { const a = sizeOf('a'), b = sizeOf('b'); if (a + b >= 2 * F.f.n) break; const t = a === b ? Math.random() < .5 ? 'a' : 'b' : a < b ? 'a' : 'b'; F.t[t].players[roomIn(t)] = p; }
    draw(); toast('Divided at random. Change anyone, then save.');
  },
  links(m, d, e) { if (!leaveEdit()) return; L = { id: e.id, code: '' }; go('links'); loadCode(); },
  async copycode(m, d, e) { try { await copy(e.text); toast('Copied. Send it privately.'); } catch { toast('Could not copy. Use the WhatsApp button instead.'); } },
  newcode(m, d, e) { if (twice('nc')) loadCode(newCode()); },
  how() { how = !how; draw(); },
  boss(m, d, e) { boss = e.k; shown.over = null; if (document.activeElement) document.activeElement.blur(); draw(); $(boss).focus(); },
  pin(m, d, e) { if (!leaveEdit()) return; N = { id: e.id }; go('pin'); loadPin('see'); },
  async makepin() { if (await loadPin('new')) toast('The PIN is ready. Send it privately.'); },
  async newpin() { if (twice('np') && await loadPin('new')) toast('New PIN made. The old one no longer works.'); },
  async offpin() { if (twice('op') && await loadPin('off')) toast('The PIN is off.'); },
  invite() { share('invite', id(), cup()); },
  banner(m, d, e) { if (!leaveEdit()) return; share('invite', e.id, cup(e.id)); },
  kind(m, d, e) { card.kind = e.k; card.was = e.k === 'moved' ? card.cup.was || card.was : 0; paintCard(); },
  async sharepic() {
    if (phone) return phone.sharePicture(await b64(pic.file), pic.name, message());
    const data = { files: [pic.file], text: message() };
    if (!navigator.canShare || !navigator.canShare(data)) { ACT.savepic(); return toast('Picture saved. Attach it in your WhatsApp group.'); }
    try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') { ACT.savepic(); toast('Picture saved. Attach it in your WhatsApp group.'); } }
  },
  async savepic() { if (phone) return toast(phone.savePicture(await b64(pic.file), pic.name) ? 'Saved to your photos.' : 'Could not save. Use Share the picture instead.'); download(pic.url, pic.name); },
  async copymsg() { try { await copy(message()); toast('Copied.'); } catch { toast('Could not copy. Press and hold the text instead.'); } },

  newcup() {
    const all = Object.values(cups()), k = liveId(), X = rulesOf(k), y = all.length ? Math.max(...all.map(c => +c.year || 0)) + 1 : new Date(Date.now() + 45 * 864e5).getFullYear();
    view = null; F = { id: '', name: sport(cup(k).format).event, year: y, date: '', time: '', hours: 4, place: cup(k).place || '', note: '', f: Rules.clean(cup(k).format), pool: (k && !X.ev ? poolOf(k) : entryOf(k).filter(Boolean)).join('\n'), t: emptyTeams(k), e: entryOf(k), live: !k || X.standing(matches(k, X)).champ ? 1 : 0, first: !k, code: newCode() }; F.listed = readNames(F.pool); relist(true); go('settings1');
    if (k && !practice) { const f = F; api('rpc/ds_codes', { p_token: me.token, p_cup: k, p_code: null }).then(c => { if (F === f && !f.ownCode && c) { f.code = c; const box = $('t-code'); if (box) box.value = c; draw(); } }).catch(() => {}); }
  },
  editcup(m, d, e) {
    DR = { back: DR ? DR.back : view, pick: null, undo: DR && view === e.id ? DR.undo : [] }; view = e.id;       // the pyramid in Edit belongs to this tournament
    const c = cup(e.id), t = c.start && new Date(c.start);
    F = { id: e.id, name: c.name || NAME, year: c.year, date: t ? t.toLocaleDateString('en-CA', { timeZone: ZONE }) : '', time: t ? t.toLocaleTimeString('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' }) : '', hours: c.hours || 4, place: c.place || '', note: c.note || '', f: Rules.clean(c.format), lock: started(e.id), pool: (Rules.isEvent(c.format) ? entryOf(e.id).filter(Boolean) : allNames(e.id)).join('\n'), t: teamsOf(e.id), e: entryOf(e.id) }; F.listed = readNames(F.pool); fixLeads(); F.t0 = JSON.stringify(F.t); F.e0 = JSON.stringify(F.e); F.s0 = snap(); F.at = e.at || ''; F.top = +e.top || 0; backTo = null; go('settings1');
  },
  addround() { const r = F.f.rounds, l = r.at(-1); r.push({ ...l, p: Math.min(20, l.p + 1) }); draw(); },
  rmround(m, d, e) { F.f.rounds.splice(+e.i, 1); draw(); },
  standard() { F.f = Rules.preset('team', F.f.sport); draw(); },
  savecup() {
    const year = +F.year, name = F.name.trim() || NAME;
    if (!(year >= 2020 && year <= 2100)) return toast('Enter the year, such as 2028.');
    if (!F.date) return toast('Choose the date.');
    if (!F.time) return toast('Choose the start time.');
    if (!F.place.trim()) return toast('Enter the venue.');
    const start = fromZone(F.date, F.time); if (start !== start) return toast('Check the date and time.');
    const old = F.id ? cup(F.id) : null, k = F.id || year + 'x' + Math.random().toString(36).slice(2, 6), f = F.lock ? Rules.clean(old.format) : Rules.clean(F.f), shift = old && old.start && start && old.start !== start;
    if (Rules.check(f).length) return;
    const c = { name, year, start, hours: +F.hours, place: F.place.trim(), note: F.note.trim(), format: f, was: shift ? old.start : (old && old.was) || 0 };
    if (old && old.on) c.on = old.on;
    if (old && old.final && !Rules.isEvent(f) && f.n === Rules.clean(old.format).n) c.final = true;
    if (!Rules.isEvent(f)) { const p = readNames(F.pool); if (p.length > 40) return toast('The list can hold 40 names.'); fixLeads(); keepPlayers(c); }
    if (Rules.isEvent(f) && !F.lock) { const n = readNames(F.pool).length, room = Rules.make(f).people; if (n > Rules.limits(f)[1]) return toast(evCount(f, n)); if (n > room) return toast(`${n} names, but places for ${room}. Choose more ${f.mode === 'd' ? 'pairs' : 'players'} under Format.`); }
    $('toast').textContent = '';
    if (old && !F.lock && JSON.stringify(f) !== JSON.stringify(Rules.clean(old.format))) { let n = 0; for (const p of every()) if (p.startsWith('c/' + k + '/matches/') && (doc(p).a || doc(p).b)) { save(p, {}); n++; } if (n) toast('The format changed, so the lineups were cleared.'); }
    if (!F.id && !/^\d{4}$/.test(F.code)) return toast('The code needs 4 digits.');
    fixLeads(); const code = F.id ? '' : F.code, now = F.t, was = F.t0 && JSON.parse(F.t0); let moved = false;
    save('cups/' + k, c); if (!old && +F.live) save('settings/app', { current: k });
    if (Rules.isEvent(f)) {
      const size = f.mode === 'd' ? 2 : 1, x = old && Rules.isEvent(old.format) ? doc('c/' + k + '/teams/a') || {} : {}, same = old && Rules.typeOf(old.format) === Rules.typeOf(f) && Rules.clean(old.format).n === f.n;
      if (!old || !same || F.e0 !== JSON.stringify(F.e)) save('c/' + k + '/teams/a', { name: '', players: F.e.slice(0, f.n * size).map(p => p.trim()), order: same && x.order || [], feed: same && x.feed || {} });
    } else for (const t of ['a', 'b']) { const x = now[t]; if (old && !Rules.isEvent(old.format) && was && JSON.stringify(x) === JSON.stringify(was[t])) continue; if (was && !Rules.isEvent(old.format) && (was[t].cap !== x.cap || was[t].vice !== x.vice)) moved = true; save('c/' + k + '/teams/' + t, teamDoc(x)); }
    const stay = old && { id: k, top: $('over').firstElementChild.scrollTop }; lastTab = 'admin';
    if (code) { L = { id: k, code: '' }; loadCode(code); }
    if (!old || (start && !old.start)) { F = null; backTo = stay || null; share('invite', k, c); card.fresh = !old; draw(); }
    else if (shift || (old.place || '') !== c.place && start) { F = null; backTo = stay; share('moved', k, c, shift ? old.start : 0); }
    else { toast(moved ? 'Saved. Tell the new captain the captain code.' : 'Saved.'); ACT.editcup(0, 0, stay); draw(); }
  },
  golive(m, d, e) { save('settings/app', { current: e.id }); toast(label(cup(e.id)) + ' is live now.'); },
  wipe(m, d, e) { if (!twice('wipe' + e.id)) return; for (const p of every()) if (p.startsWith('c/' + e.id + '/matches/')) save(p, {}); toast('Scores cleared.'); draw(); },
  drop(m, d, e) {
    if (!twice('drop' + e.id)) return; const c = cup(e.id), tell = !started(e.id), wasLive = e.id === liveId();
    save('cups/' + e.id, { ...c, gone: true }); if (wasLive) save('settings/app', liveId() ? { current: liveId() } : {});
    if (tell) share('cancelled', e.id, c); else { toast('Deleted.'); go('admin'); }
  }
};
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act],[data-go]'); if (!b || b.disabled) return;
  if (b.dataset.act === 'seat' && ev.detail) return;        // names are dragged, not tapped; a keyboard can still pick two
  const f = document.activeElement; if (F && f && /INPUT|TEXTAREA/.test(f.tagName)) f.blur();
  if (b.dataset.go === 'back' && backTo && admin() && cups()[backTo.id] && /^#(links|pin|poster)/.test(location.hash)) return ACT.editcup(0, 0, backTo);
  if (b.dataset.go) return go(b.dataset.go === 'back' ? lastTab : b.dataset.go);
  const m = b.dataset.m && R.find(b.dataset.m); ACT[b.dataset.act](m, m && doc(at('matches/' + m.id)) || {}, b.dataset);
});
document.addEventListener('input', ev => {
  const v = ev.target.value;
  if (ev.target.id === 'f-pool' && F) { F.pool = v; const n = readNames(v).length; $('f-pool-n').textContent = Rules.isEvent(F.f) ? evCount(F.f, n) : countText(n, 2 * F.f.n);}
});
document.addEventListener('input', ev => { const k = ev.target.dataset.f; if (!F || !k || ev.target.tagName !== 'INPUT') return;
  const { t } = ev.target.dataset, val = ev.target.value;
  if (k === 'tname') { F.t[t].name = val; return; }
  if (k === 'code') { F.code = val.trim(); F.ownCode = true; return; }
  if (k === 'entry') return;                                // read on leaving the box, so a swap knows who was there
  F[k] = val; if (k === 'name' || k === 'year' || k === 'date') setTimeout(() => { if (F && $('f-link')) $('f-link').textContent = formLink(); });
  if (k === 'year') F.typed = true;
  if (k === 'date' && !F.typed && !F.id && /^20\d\d-/.test(F.date)) { F.year = F.date.slice(0, 4); $('f-year').value = F.year; } });
document.addEventListener('change', ev => {
  if (!F) return;
  if (ev.target.id === 'f-pool') { if (!Rules.isEvent(F.f)) return syncTeams();
    relist(false);                                          // shown in place, so a tap on another box or on Save is never lost
    const t = document.createElement('template'); t.innerHTML = ENTRY(2); $('entries').replaceWith(t.content.querySelector('#entries')); if ($('f-n')) $('f-n').value = F.f.n;
  }
  if (ev.target.dataset.f === 'entry') {
    const i = +ev.target.dataset.i, v = ev.target.value.trim(), j = placeName(F.e, i, v);
    if (j >= 0 && $('e-' + j)) $('e-' + j).value = F.e[j];
    F.pool = F.e.slice(0, F.f.n * (F.f.mode === 'd' ? 2 : 1)).filter(Boolean).join('\n'); if ($('f-pool')) $('f-pool').value = F.pool;
  }
});
document.addEventListener('change', ev => {
  const s = ev.target, k = s.dataset.f;
  if (F && k && s.tagName === 'SELECT') {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    if (k === 'type') { const was = F.f; F.f = Rules.preset(s.value, was.sport); if (Rules.isEvent(F.f)) relist(!Rules.isEvent(was) || was.mode !== F.f.mode); else { F.listed = readNames(F.pool); syncTeams(); } }
    else if (k === 'sport') { const old = sport(F.f); F.f = Rules.isEvent(F.f) ? Rules.fit(Rules.preset(Rules.typeOf(F.f), s.value), readNames(F.pool).length) : Rules.clean({ ...F.f, sport: s.value, to: null, by: null, serve: null, cap: null, variant: null }); if (!F.id && F.name === old.event) F.name = sport(F.f).event; }
    else if (k === 'variant') F.f.variant = s.value;
    else if (s.dataset.t) { const x = F.t[s.dataset.t]; if (k === 'cap') setCaptain(s.dataset.t, s.value); else x.vice = s.value ? x.players.indexOf(s.value) : -1; }      // not the score cap below
    else if (k === 'cap') F.f = Rules.clean({ ...F.f, cap: +s.value ? null : 0 });
    else if (k === 'to') F.f = Rules.clean({ ...F.f, to: +s.value, cap: F.f.cap === 0 ? 0 : null });
    else if (k === 'best' && F.f.bestF === F.f.best) F.f.best = F.f.bestF = +s.value;
    else if (s.dataset.r) F.f.rounds[+s.dataset.r][s.dataset.k] = +s.value; else if (['pairs', 'final', 'decider', 'third'].includes(k)) F.f[k] = s.value === '1'; else if (k in F.f) F.f[k] = +s.value; else F[k] = +s.value;
    if (F.f.type === 'gko' && k === 'n') F.f.groups = Math.max(2, Math.min(F.f.groups, Math.floor(F.f.n / 3)));
    fixLeads();
    force = true; draw(); force = false; return;
  }
  const { team: t, i } = ev.target.dataset; if (!t) return;
  const v = ev.target.value.trim(), cur = team(t), players = Array.from({ length: Math.max(R.ev ? R.people : R.f.n, (cur.players || []).length) }, (_, k) => (cur.players || [])[k] || '');
  if (i !== undefined && !R.ev && isFinal(id())) return toast('The teams are final. The admin can unfinalize them.');
  if (i !== undefined && R.ev) { const j = placeName(players, +i, v); if (j >= 0) { if ($('p-a' + j)) $('p-a' + j).value = players[j]; toast(players[j] ? v + ' and ' + players[j] + ' changed places.' : v + ' moved here.'); } }
  else if (i !== undefined) { const c = leads(cur)[0], j = v ? players.indexOf(v) : -1; if (j === c && j >= 0) { toast('The captain is already in the team.'); return draw(); } if (j >= 0) players[j] = ''; players[+i] = v; }
  put(at('teams/' + t), { ...cur, name: i === undefined ? v : cur.name || '', players });
});
async function savePassword() {
  const b = $('savepw'), p = $('pw1').value;
  if (p.length < 8) return toast('Use 8 characters or more.');
  if (p !== $('pw2').value) return toast('The two new passwords are not the same.');
  b.disabled = true;
  try {
    const x = await api('rpc/ds_password', { p_token: me.token, p_old: $('pw0').value, p_new: p });
    if (x.ok) { toast('Password changed.'); return go('admin'); }
    toast(x.error === 'wait' ? 'Too many wrong tries. Wait a minute and try again.' : x.error === 'short' ? 'Use 8 to 72 characters.' : 'The current password is not right.');
  } catch (e) {
    if (e.message === 'signed_out') { setMe(null); toast('Please sign in again.'); return go('signin-admin'); }
    toast(oldDb(e) ? 'Run the database update first, then try again.' : 'Could not reach the server. Try again.');
  }
  b.disabled = false;
}
document.addEventListener('submit', async ev => {
  ev.preventDefault();
  if (ev.target.id === 'setcode') { const v = $('own').value.trim(); if (!/^\d{4}$/.test(v)) return toast('The code needs 4 digits.'); if (await loadCode(v) || practice) { if ($('own')) $('own').value = ''; toast('The code is now ' + v + '.'); } return; }
  if (ev.target.id === 'setpw') return savePassword();
  if (ev.target.id !== 'login') return;
  const b = $('enter'), k = id(), code = $('code') && $('code').value.trim(), side = code && ev.target.elements.team ? ev.target.elements.team.value : 'a'; b.disabled = true;
  if ($('pin')) {
    const c = $('pin-cup').value;
    try {
      const x = await api('rpc/ds_pin', { p_cup: c, p_pin: $('pin').value.trim() });
      if (x.token) { setMe({ name: 'cup', token: x.token, cup: c }); toast('Signed in as admin of ' + label(cup(c)) + '.'); return go('admin'); }
      toast(x.error === 'wait' ? 'Too many wrong tries. Try again later, or ask the admin for a new PIN.' : 'That PIN is not right for this tournament.');
    } catch (e) { toast(oldDb(e) ? 'Tournament PINs are not switched on yet.' : 'Could not reach the server. Try again.'); }
    b.disabled = false; return;
  }
  try {
    const x = code ? await api('rpc/ds_code', { p_cup: k, p_code: code, p_team: side }) : await api('rpc/ds_login', { p_name: 'admin', p_password: $('pw').value });
    if (x.token) { setMe(code ? { name: side, token: x.token, cup: k } : { name: 'admin', token: x.token }); toast(code ? R.ev ? 'Signed in. You can keep score.' : 'Signed in. You can pick players and keep score.' : 'Signed in as admin.'); return go(code ? lastTab : 'admin'); }
    toast(x.error === 'wait' ? (code ? 'Too many wrong tries. Try again later, or ask the admin for a new code.' : 'Too many wrong tries. Wait a minute and try again.') : code ? 'That code is not right for this tournament.' : 'That password is not right.');
  } catch { toast('Could not reach the server. Try again.'); }
  b.disabled = false;
});
// Leaving a box redraws the page, but never between pressing a button and letting go, or that press would be lost.
let pressed = false;
document.addEventListener('pointerdown', () => { pressed = true; }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { if (pressed) setTimeout(() => { pressed = false; draw(); }); }, true);
document.addEventListener('focusout', () => setTimeout(() => { if (!pressed) draw(); }));
route(); connect();
}
