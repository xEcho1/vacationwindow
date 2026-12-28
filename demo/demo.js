// In-browser stand-in for the server, only used by the public demo. Nothing is stored.

const school = await (await fetch('./school-holidays.json')).json();
const P = (id, name, color, household, state, x = {}) => ({ id, name, color, household, state, school: false, works: true, login: true, editable: true, ...x });
let n = 100;
const E = (persons, title, start, end, impact = 'blocked', x = {}) => ({ id: ++n, src: 'own', title, note: '', start, end, impact, private: false, yearly: false, persons, editable: true, by: persons[0], ...x });
const cal = (persons, title, start, end, impact = 'blocked') => ({ id: 0, src: 'cal', by: persons[0], uid: title, title, note: '', start, end, impact, private: false, yearly: false, persons, editable: false });
let speak = null; try { speak = localStorage.getItem('uf-lang'); } catch { /* optional */ }
speak ||= navigator.language.startsWith('de') ? 'de' : 'en';
const en = speak === 'en';
const words = new Map(); // made-up texts in both languages, so they follow the language switch
const T = (de, e) => { words.set(de, [de, e]); words.set(e, [de, e]); return en ? e : de; };
const tr = (x) => (typeof x === 'string' ? words.get(x)?.[speak === 'en' ? 1 : 0] ?? x : Array.isArray(x) ? x.map(tr) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'uid' || k === 'school' ? v : tr(v)])) : x);
const now = Date.now(), H = 36e5;
const S = {
  settings: { title: 'Vacationwindow', states: ['BY', 'NW'], requests: true }, baseUrl: 'https://urlaub.example.org', smtp: true, school,
  groups: [
    { id: 1, title: T('Familie Berger', 'Berger family'), titles: true, owner: 1, persons: [1, 2, 3, 4, 5, 6], pending: [], sharedUpTo: 2 },
    { id: 2, title: T('Skiwochenende mit Freunden', 'Ski weekend with friends'), titles: false, owner: 1, persons: [1, 2, 7, 8], pending: [5], sharedUpTo: 0 },
    { id: 3, title: T('Alpenüberquerung zu Fuß', 'Hiking across the Alps'), titles: false, owner: 7, persons: [7, 8], pending: [1, 4], sharedUpTo: 0 }],
  persons: [P(1, 'Jonas', '#2563c9', 'Berger', 'BY'), P(2, 'Mia', '#c2188f', 'Berger', 'BY'), P(3, 'Emil', '#29307f', 'Berger', 'BY', { school: true, works: false, login: false }),
    P(4, 'Anna', '#a86200', 'Köln', 'NW'), P(5, 'Tobias', '#6d1a5e', 'Köln', 'NW'), P(6, 'Oma Ruth', '#7b3fc4', '', 'NW', { works: false }), P(7, 'Lukas', '#a845c8', '', 'BW'), P(8, 'Sarah', '#8c5a78', '', 'BY')],
  entries: [
    E([1, 2], T('Umzug', 'Moving house'), '2027-02-26', '2027-03-01'), E([4, 5], T('Skiurlaub', 'Ski trip'), '2027-02-06', '2027-02-13'),
    E([4], T('Fortbildung', 'Training course'), '2027-04-12', '2027-04-16'), E([1, 2, 3, 4, 5, 6], T('Hochzeit von Lena', "Lena's wedding"), '2027-06-11', '2027-06-13'),
    E([5], T('Projektabgabe', 'Project deadline'), '2027-07-05', '2027-07-16'), E([6], T('Reha', 'Rehab stay'), '2027-05-03', '2027-05-21'), E([2], T('Konferenz', 'Conference'), '2027-09-20', '2027-09-23', 'movable'),
    E([1], T('Messe', 'Trade fair'), '2027-04-19', '2027-04-23'), E([1], T('Messe', 'Trade fair'), '2027-10-04', '2027-10-08'), E([2, 3], T('Schulfest', 'School fair'), '2027-07-02', '2027-07-02', 'movable'), E([6], T('Geburtstag Ruth', "Ruth's birthday"), '1949-08-29', '1949-08-29', 'info', { yearly: true }),
    E([4, 5], T('Kanutour', 'Canoe trip'), '2027-08-28', '2027-09-05'), E([3], T('Klassenfahrt', 'School trip'), '2027-06-28', '2027-07-01'), E([5], T('Rufbereitschaft', 'On call'), '2027-11-08', '2027-11-14', 'movable'),
    cal([1], T('Vater besuchen', 'Visiting Dad'), '2027-01-22', '2027-01-24', 'movable'), cal([1, 2], T('Konzert Hamburg', 'Concert in Hamburg'), '2027-10-22', '2027-10-24'), E([7], T('Hochzeitstag Eltern', "Parents' anniversary"), '2027-05-08', '2027-05-09'), E([8], T('Marathon', 'Marathon'), '2027-10-02', '2027-10-03'), E([7, 8], T('Segelkurs', 'Sailing course'), '2027-07-24', '2027-07-31'), E([8], T('Zahn-OP', 'Dental surgery'), '2027-02-04', '2027-02-05', 'blocked', { private: true }),
    cal([4], T('Dienstreise Wien', 'Business trip to Vienna'), '2027-10-11', '2027-10-15'),
  ],
  proposals: [
    { id: 1, group: 1, owner: 3, title: T('Pfingsten an der Ostsee', 'Whitsun at the Baltic Sea'), start: '2027-05-22', end: '2027-05-30', note: T('Ferienhaus für sechs, Anreise am Samstag.', 'Holiday house for six, arriving on Saturday.'), status: 'open', by: 'Anna', persons: [1, 2, 3, 4, 5, 6], votes: { 4: 'yes', 5: 'yes', 2: 'maybe', 6: 'yes' } },
    { id: 2, group: 1, owner: 1, title: T('Sommer in Südtirol', 'Summer in South Tyrol'), start: '2027-08-07', end: '2027-08-20', note: '', status: 'fixed', by: 'Jonas', persons: [1, 2, 3, 6], votes: { 1: 'yes', 2: 'yes', 3: 'yes', 6: 'yes' } },
    { id: 3, group: 2, owner: 6, title: T('Hütte am Spitzingsee', 'Cabin at Lake Spitzing'), start: '2027-03-12', end: '2027-03-14', note: '', status: 'open', by: 'Lukas', persons: [1, 2, 7, 8], votes: { 7: 'yes', 8: 'maybe' } }],
  activity: [
    { id: 5, group: 2, ts: now - 1 * H, actor: 'Lukas', action: 'proposal.add', title: T('Hütte am Spitzingsee', 'Cabin at Lake Spitzing'), start: '2027-03-12', end: '2027-03-14', persons: [1, 2, 7, 8] },
    { id: 4, group: 1, ts: now - 2 * H, actor: 'Anna', action: 'proposal.add', title: T('Pfingsten an der Ostsee', 'Whitsun at the Baltic Sea'), start: '2027-05-22', end: '2027-05-30', persons: [1, 2, 3, 4, 5, 6] },
    { id: 3, ts: now - 5 * H, actor: 'Tobias', action: 'entry.add', title: T('Kanutour', 'Canoe trip'), start: '2027-08-28', end: '2027-09-05', persons: [4, 5] },
    { id: 2, group: 1, ts: now - 30 * H, actor: 'Jonas', action: 'proposal.fix', title: T('Sommer in Südtirol', 'Summer in South Tyrol'), start: '2027-08-07', end: '2027-08-20', persons: [1, 2, 3, 6] },
    { id: 1, ts: now - 52 * H, actor: 'Oma Ruth', action: 'join', title: '', persons: [6] }],
  calendars: [{ id: 1, name: 'Google', link: true, persons: [1], impact: 'blocked', titles: true, timed: false, synced: now - 12 * 6e4, error: null, skipped: 41, count: 3 }],
  admin: { users: [{ id: 1, email: 'jonas@example.org', role: 'admin', person: 1, seen: now }, { id: 2, email: 'mia@example.org', role: 'member', person: 2, seen: now - 9 * H }, { id: 3, email: 'anna@example.org', role: 'member', person: 4, seen: now - 2 * H }, { id: 4, email: 'tobias@example.org', role: 'member', person: 5, seen: now - 5 * H }, { id: 5, email: 'ruth@example.org', role: 'member', person: 6, seen: now - 50 * H }, { id: 6, email: 'lukas@example.org', role: 'member', person: 7, seen: now - H }, { id: 7, email: 'sarah@example.org', role: 'member', person: 8, seen: now - 30 * H }],
    invites: [], requests: [{ id: 1, email: 'lena@example.org', name: 'Lena', message: T('Darf ich auch rein?', 'Can I join too?'), lang: 'de' }] },
};
let rev = 1, uid = 1;
const views = {}; // the user's own display settings
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const P1 = (id) => S.persons.find((x) => x.id === id), G = (id) => S.groups.find((g) => g.id === id) || fail('not_found');

/* The same rules as in server/api.js, for the person chosen in the bar at the top. */
const me = () => {
  const u = S.admin.users.find((x) => x.id === uid);
  views[uid] ||= { view: { states: [...S.settings.states], school: true, public: true } };
  return { id: uid, email: u.email, role: u.role, person: u.person, household: P1(u.person).household, hasPassword: false, passkeys: [], lang: speak, ...views[uid] };
};
const admin = () => me().role === 'admin';
const mine = (id) => { const m = me(); return id === m.person || (!!m.household && P1(id)?.household === m.household); };
const mayVote = (id) => id === me().person || (mine(id) && !P1(id).login);
const runs = (g) => g.owner === uid || ((admin() || !g.owner) && g.persons.includes(me().person));
const ownGroups = () => S.groups.filter((g) => g.persons.includes(me().person));
const some = (ps, set) => ps.some((p) => set.has(p));
function state() {
  const m = me(), own = ownGroups(), house = new Set(S.persons.filter((p) => mine(p.id)).map((p) => p.id)), people = new Set(house), titled = new Set();
  for (const g of own) for (const p of g.persons) { people.add(p); if (g.titles) titled.add(p); }
  const seen = (ps) => ps.filter((p) => people.has(p)), name = (u) => P1(S.admin.users.find((x) => x.id === u)?.person)?.name || '';
  const entries = S.entries.filter((e) => seen(e.persons).length && !(e.hidden && e.by !== m.person)).map((e) => {
    const close = some(e.persons, house), show = close || (!e.private && some(e.persons, titled));
    return { ...e, cal: e.src === 'cal' && e.by === m.person ? 1 : 0, title: show ? e.title : '', note: show ? e.note : '', persons: seen(e.persons), editable: e.src === 'own' && (close || (admin() && show)) };
  });
  for (const p of S.proposals) if (p.status === 'fixed' && !own.some((g) => g.id === p.group)) {
    const vis = seen(p.persons.filter((x) => p.votes[x] !== 'no'));
    if (vis.length) entries.push({ id: 0, src: 'trip', title: '', note: '', start: p.start, end: p.end, impact: 'blocked', private: true, yearly: false, persons: vis, editable: false });
  }
  return tr({ rev, me: m, settings: S.settings, baseUrl: S.baseUrl, smtp: true, school, entries,
    groups: own.map((g) => ({ ...g, by: name(g.owner), editable: runs(g), pending: g.pending.filter((p) => admin() || people.has(p)) })),
    invited: S.groups.filter((g) => g.pending.includes(m.person)).map((g) => ({ id: g.id, title: g.title, titles: g.titles, by: name(g.owner), count: g.persons.length })),
    persons: S.persons.filter((p) => admin() || people.has(p.id)).map((p) => ({ ...p, editable: admin() || house.has(p.id) })),
    proposals: S.proposals.filter((p) => own.some((g) => g.id === p.group)).map((p) => ({ ...p, editable: p.owner === uid || runs(G(p.group)) })),
    activity: S.activity.filter((a) => (a.group ? own.some((g) => g.id === a.group) : seen(a.persons).length)).map((a) => ({ ...a, title: a.group || some(a.persons, house) || some(a.persons, titled) ? a.title : '', persons: seen(a.persons) })),
    calendars: uid === 1 ? S.calendars : [], ...(admin() ? { admin: S.admin } : {}) });
}
const log = (action, o, group = 0) => S.activity.unshift({ id: S.activity[0].id + 1, group, ts: Date.now(), actor: P1(me().person).name, action, title: o.private ? '' : o.title || '', start: o.start, end: o.end, persons: o.persons || [] });
const valid = (b) => { if (!b.title?.trim()) fail('no_title'); if (!b.start || !b.end) fail('bad_dates'); if (b.end < b.start) fail('end_before_start'); if (!b.persons?.length) fail('no_persons'); };
const drop = (g, ps) => { g.persons = g.persons.filter((p) => !ps.includes(p)); g.pending = g.pending.filter((p) => !ps.includes(p)); for (const v of S.proposals) if (v.group === g.id) { v.persons = v.persons.filter((p) => !ps.includes(p)); for (const p of ps) delete v.votes[p]; } S.proposals = S.proposals.filter((v) => v.persons.length); };
const add = (g, ps) => { for (const p of ps) if (!g.persons.includes(p) && !g.pending.includes(p)) (P1(p).login && p !== me().person ? g.pending : g.persons).push(p); };
const bring = (g, ps) => { const kids = S.persons.map((p) => p.id).filter((p) => p !== me().person && mayVote(p)); drop(g, kids.filter((k) => !ps.includes(k))); add(g, kids.filter((k) => ps.includes(k))); };

globalThis.ufDemo = async (method, path, body = {}) => {
  const [p, id, sub] = path.split('?')[0].slice(1).split('/'), num = +id;
  if (method === 'GET') return path.endsWith('rev=' + rev) ? { same: true } : state();
  rev++;
  if (p === 'entries') {
    const i = S.entries.findIndex((e) => e.id === num && e.src === 'own'), old = S.entries[i];
    if (old && !admin() && !old.persons.some(mine)) fail('not_allowed');
    if (method === 'DELETE') { log('entry.delete', old); S.entries.splice(i, 1); return {}; }
    valid(body); if (!old && !admin() && !body.persons.some(mine)) fail('not_yours');
    if (method === 'POST') { S.entries.push({ ...E(body.persons, body.title, body.start, body.end), ...body }); log('entry.add', body); } else { Object.assign(old, body); log('entry.edit', body); }
    return {};
  }
  if (p === 'groups') {
    const g = id ? G(num) : null, m = me();
    if (!g || method !== 'POST') {
      if (g && !runs(g)) fail('not_allowed');
      if (method === 'DELETE') { S.groups = S.groups.filter((x) => x !== g); S.proposals = S.proposals.filter((v) => v.group !== num); S.activity = S.activity.filter((a) => a.group !== num); return {}; }
      if (!body.title?.trim()) fail('no_name');
      const x = g || { id: ++n, owner: uid, persons: [m.person], pending: [], sharedUpTo: 0 };
      x.title = body.title.trim(); x.titles = body.titles;
      drop(x, [...x.persons, ...x.pending].filter((q) => !body.persons.includes(q) && q !== m.person)); add(x, body.persons);
      if (!g) S.groups.push(x);
      return { id: x.id };
    }
    if (sub === 'answer') { g.pending = g.pending.filter((q) => q !== m.person); if (body.join) { g.persons.push(m.person); bring(g, body.with || []); log('group.join', { persons: [m.person] }, g.id); } return {}; }
    if (sub === 'household') { bring(g, body.persons); return {}; }
    if (sub === 'leave') { drop(g, g.persons.filter(mayVote)); if (g.owner === uid) g.owner = null; S.groups = S.groups.filter((x) => x.persons.length); return {}; }
    if (sub === 'invite') { if (!runs(g)) fail('not_allowed'); if (!body.name?.trim()) fail('no_name'); if (!/^\S+@\S+\.\S+$/.test(body.email || '')) fail('bad_email'); if (admin()) return { sent: true }; S.admin.requests.push({ id: ++n, name: body.name, email: body.email, message: `${P1(m.person).name}: ${g.title}`, lang: body.lang, group: g.id, groupTitle: g.title }); return { asked: true }; }
    g.sharedUpTo = Math.max(g.sharedUpTo, body.id); return {};
  }
  if (p === 'proposals') {
    const v = S.proposals.find((x) => x.id === num);
    if (sub === 'vote') { if (!mayVote(body.person)) fail('not_allowed'); if (body.value) v.votes[body.person] = body.value; else delete v.votes[body.person]; return {}; }
    if (v && v.owner !== uid && !runs(G(v.group))) fail('not_allowed');
    if (method === 'DELETE') { log('proposal.delete', { ...v, persons: [] }, v.group); S.proposals.splice(S.proposals.indexOf(v), 1); return {}; }
    if (method === 'PUT') { v.status = body.status; if (body.status === 'fixed') log('proposal.fix', v, v.group); return {}; }
    valid(body); const id2 = ++n, my = me().person; S.proposals.push({ ...body, id: id2, status: 'open', owner: uid, by: P1(my).name, votes: body.persons.includes(my) ? { [my]: 'yes' } : {} }); log('proposal.add', body, body.group); return { id: id2 };
  }
  if (p === 'persons') {
    if (method !== 'POST' && !admin() && !mine(num)) fail('not_allowed');
    if (method === 'DELETE') { for (const g of S.groups) drop(g, [num]); S.persons = S.persons.filter((x) => x.id !== num); for (const e of S.entries) e.persons = e.persons.filter((x) => x !== num); S.entries = S.entries.filter((e) => e.persons.length); return {}; }
    if (!body.name?.trim()) fail('no_name');
    if (method === 'POST') S.persons.push({ ...P(++n, '', '', '', ''), ...body, login: false }); else Object.assign(P1(num), body);
    return {};
  }
  if (p === 'calendars') {
    if (sub === 'rule') { for (const e of S.entries) if (e.uid === body.uid) { e.hidden = body.impact === 'hidden'; e.impact = e.hidden ? 'info' : body.impact === 'default' ? 'blocked' : body.impact; } return {}; }
    if (method === 'DELETE') { S.calendars = S.calendars.filter((c) => c.id !== num); S.entries = S.entries.filter((e) => e.src !== 'cal' || e.by !== 1); return {}; }
    if (method === 'PUT') { Object.assign(S.calendars.find((c) => c.id === num), body); return {}; }
    if (sub === 'sync') { S.calendars.find((c) => c.id === num).synced = Date.now(); return {}; }
    fail('demo');
  }
  if (p === 'me' && !id) { if (body.lang) speak = body.lang; if (body.view) views[uid].view = body.view; return {}; }
  if (p === 'admin' && !admin()) fail('not_allowed');
  if (p === 'admin' && id === 'settings') { Object.assign(S.settings, body); return {}; }
  if (p === 'admin' && id === 'invites') { S.admin.requests = S.admin.requests.filter((r) => r.email !== body.email); return { sent: true }; }
  if (p === 'admin' && id === 'requests') { S.admin.requests = S.admin.requests.filter((r) => r.id !== +sub); return {}; }
  fail('demo');
};
await import('./js/main.js');

// The switch at the top: shows the demo as another person.
const { refresh, onChange } = await import('./js/store.js'), sel = document.getElementById('as');
const names = () => {
  const l = speak === 'en' ? 1 : 0;
  sel.replaceChildren(...S.admin.users.map((u) => new Option(`${P1(u.person).name} (${u.role === 'admin' ? 'Admin' : ['Mitglied', 'Member'][l]})`, u.id, false, u.id === uid)));
  document.getElementById('asl').textContent = ['Demo ansehen als', 'View demo as'][l];
};
names(); onChange(names);
sel.onchange = async () => { uid = +sel.value; rev++; location.hash = ''; await refresh(true); };
