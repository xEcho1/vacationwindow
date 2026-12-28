import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import crypto from 'node:crypto';
import { cfg, seal } from './config.js';
import { all, get, run, tx, settings, setSetting } from './db.js';
import { token, hash, hashPassword, checkPassword, startSession, endSession, sessionHash, allow, admins } from './auth.js';
import { sendInvite, sendAdded, sendLogin, sendRequestNotice, sendTest } from './mail.js';
import { normalizeUrl, CalError } from './ics.js';
import { syncCalendar, storeEvents, schoolData } from './sync.js';
import { bump, rev } from './rev.js';
import { isIso } from '../public/js/shared/dates.js';
import { COLORS } from '../public/js/shared/colors.js';
import { STATES } from '../public/js/shared/holidays.js';

export class Fail extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const bad = (code) => { throw new Fail(400, code); };
const denied = () => { throw new Fail(403, 'not_allowed'); };
const missing = () => { throw new Fail(404, 'not_found'); };

/* ---------- input checks ---------- */
const str = (v, max, code) => {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s || (code ? bad(code) : '');
};
const mail = (v) => { const s = str(v, 200).toLowerCase(); return /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(s) ? s : bad('bad_email'); };
const lang = (v) => (v === 'en' ? 'en' : 'de');
const impact = (v) => (['blocked', 'movable', 'info'].includes(v) ? v : bad('bad_input'));
const stateList = (v) => (Array.isArray(v) ? [...new Set(v.filter((s) => STATES[s]))] : []);
const range = (b) => {
  if (!isIso(b.start) || !isIso(b.end)) bad('bad_dates');
  if (b.end < b.start) bad('end_before_start');
  if (Date.parse(b.end) - Date.parse(b.start) > 400 * 864e5 || b.start < '2000' || b.end > '2100') bad('bad_dates');
  return [b.start, b.end];
};
/** Checked list of people. allowed: the ids this user may name. */
const personIds = (v, allowed) => {
  const l = Array.isArray(v) ? [...new Set(v)].filter((x) => allowed.has(x)) : [];
  return l.length ? l : bad('no_persons');
};
const password = (v) => (typeof v === 'string' && v.length >= 10 && v.length <= 200 ? v : bad('short_password'));

/* ---------- who may do what ---------- */
const isAdmin = (me) => me.role === 'admin';
const mine = (me, pid) => pid === me.person_id || (!!me.household && get('SELECT household FROM persons WHERE id = ?', pid)?.household === me.household);
const actorName = (me) => (me.person_id && get('SELECT name FROM persons WHERE id = ?', me.person_id)?.name) || me.email;
const log = (me, action, title, start, end, persons, group) =>
  run('INSERT INTO activity (ts, actor, action, title, start, end, persons, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', Date.now(), actorName(me), action, title, start ?? null, end ?? null, JSON.stringify(persons || []), group ?? null);

/**
 * What a user can reach. Appointments belong to people, groups only decide who sees whom:
 * house: the user and their household, people: those plus everyone in the user's groups,
 * titled: people in groups that show the titles of appointments.
 */
function reach(me) {
  const house = new Set(all("SELECT id FROM persons WHERE id = ? OR (household != '' AND household = ?)", me.person_id ?? 0, me.household || '').map((p) => p.id));
  const members = Map.groupBy(all('SELECT * FROM group_persons'), (r) => r.group_id);
  const groups = all('SELECT g.*, p.name AS by FROM groups g LEFT JOIN users u ON u.id = g.owner_id LEFT JOIN persons p ON p.id = u.person_id ORDER BY g.id').map((g) => {
    const rows = members.get(g.id) || [];
    return { ...g, persons: rows.filter((r) => !r.pending).map((r) => r.person_id), pending: rows.filter((r) => r.pending).map((r) => r.person_id) };
  });
  const own = groups.filter((g) => g.owner_id === me.id || g.persons.includes(me.person_id)), people = new Set(house), titled = new Set();
  for (const g of own) for (const p of g.persons) { people.add(p); if (g.titles) titled.add(p); }
  return { house, groups: own, others: groups.filter((g) => !own.includes(g)), people, titled };
}
const ownGroup = (me, id) => reach(me).groups.find((g) => g.id === +id) || missing();
/** The organiser may change a group, and an admin who takes part. If the organiser is gone, any member may. */
const runsGroup = (me, g) => g.owner_id === me.id || ((isAdmin(me) || !g.owner_id) && g.persons.includes(me.person_id));
const managedGroup = (me, id) => { const g = ownGroup(me, id); return runsGroup(me, g) ? g : denied(); };
const allPeople = () => new Set(all('SELECT id FROM persons').map((p) => p.id));
const nameable = (me) => (isAdmin(me) ? allPeople() : reach(me).people);
/** Who this user may add to a group: people with an account (they are asked), and their own children and others without one. */
const addable = (me) => {
  const can = nameable(me);
  return new Set(all('SELECT p.id, u.id AS uid FROM persons p LEFT JOIN users u ON u.person_id = p.id').filter((p) => can.has(p.id) && (p.uid || isAdmin(me) || mine(me, p.id))).map((p) => p.id));
};
/** An appointment concerns the user or their household, others can only be added to it. */
const ownDate = (me, ps) => { if (!isAdmin(me) && !ps.some((p) => mine(me, p))) throw new Fail(403, 'not_yours'); return ps; };
/** People vote for themselves. Children and others without an account are voted for by their household. */
const mayVote = (me, pid) => pid === me.person_id || (mine(me, pid) && !get('SELECT 1 FROM users WHERE person_id = ?', pid));

const entryPersons = (id) => all('SELECT person_id FROM entry_persons WHERE entry_id = ?', id).map((r) => r.person_id);
const mayEditEntry = (me, e, persons) => isAdmin(me) || e.created_by === me.id || persons.some((p) => mine(me, p));
const ownProposal = (me, id) => { const p = get('SELECT * FROM proposals WHERE id = ?', +id) || missing(); return { ...p, group: ownGroup(me, p.group_id) }; };
const mayEditProposal = (me, p, g) => p.created_by === me.id || runsGroup(me, g);

/* ---------- everything a signed-in person sees ---------- */
export function buildState(me) {
  const { house, groups, others, people, titled } = reach(me), admin = isAdmin(me);
  const persons = all('SELECT p.*, u.id AS uid FROM persons p LEFT JOIN users u ON u.person_id = p.id ORDER BY p.household = \'\', p.household, p.school, p.id').filter((p) => admin || people.has(p.id));
  const seen = (ps) => ps.filter((p) => people.has(p)), some = (ps, set) => ps.some((p) => set.has(p));
  const links = Map.groupBy(all('SELECT * FROM entry_persons'), (r) => r.entry_id), entries = [];
  for (const e of all('SELECT * FROM entries')) {
    const ps = (links.get(e.id) || []).map((r) => r.person_id), vis = seen(ps);
    if (!vis.length) continue;
    const close = e.created_by === me.id || some(ps, house), show = close || (!e.private && some(ps, titled)); // even an admin does not see hidden titles
    entries.push({ id: e.id, src: 'own', title: show ? e.title : '', note: show ? e.note : '', start: e.start, end: e.end, impact: e.impact,
      private: !!e.private, yearly: !!e.yearly, persons: vis, editable: close || (admin && show) });
  }
  const rules = new Map(all('SELECT * FROM event_rules').map((r) => [r.calendar_id + '|' + r.uid, r.impact]));
  const calBy = new Map(all('SELECT * FROM calendars').map((c) => [c.id, { ...c, persons: JSON.parse(c.persons) }]));
  for (const ev of all('SELECT * FROM events')) {
    const c = calBy.get(ev.calendar_id), rule = rules.get(c.id + '|' + ev.uid), own = c.user_id === me.id, vis = seen(c.persons);
    if (!vis.length || (rule === 'hidden' && !own)) continue;
    const show = own || some(c.persons, house) || (c.titles && some(c.persons, titled));
    entries.push({ id: 0, src: 'cal', cal: own ? c.id : 0, uid: own ? ev.uid : undefined, title: show ? ev.title : '', note: '', start: ev.start, end: ev.end,
      impact: rule === 'hidden' ? 'info' : rule || (ev.yearly || ev.timed ? 'info' : c.impact), hidden: rule === 'hidden', private: !c.titles, yearly: false, persons: vis, editable: false });
  }
  const votes = Map.groupBy(all('SELECT * FROM proposal_persons'), (r) => r.proposal_id);
  // Agreed trips of groups the user is not in: only that these people are busy.
  const foreign = new Set(others.map((g) => g.id));
  for (const p of all("SELECT * FROM proposals WHERE status = 'fixed'")) {
    const vis = foreign.has(p.group_id) ? seen((votes.get(p.id) || []).filter((r) => r.vote !== 'no').map((r) => r.person_id)) : [];
    if (vis.length) entries.push({ id: 0, src: 'trip', title: '', note: '', start: p.start, end: p.end, impact: 'blocked', private: true, yearly: false, persons: vis, editable: false });
  }
  const byId = new Map(groups.map((g) => [g.id, g]));
  const proposals = all('SELECT p.*, x.name AS by FROM proposals p LEFT JOIN users u ON u.id = p.created_by LEFT JOIN persons x ON x.id = u.person_id ORDER BY p.start').filter((p) => byId.has(p.group_id)).map((p) => ({
    id: p.id, group: p.group_id, title: p.title, start: p.start, end: p.end, note: p.note, status: p.status, by: p.by || '', editable: mayEditProposal(me, p, byId.get(p.group_id)),
    persons: (votes.get(p.id) || []).map((r) => r.person_id), votes: Object.fromEntries((votes.get(p.id) || []).filter((r) => r.vote).map((r) => [r.person_id, r.vote])) }));
  const activity = [];
  for (const a of all('SELECT * FROM activity ORDER BY id DESC LIMIT 400')) {
    const ps = JSON.parse(a.persons), vis = seen(ps);
    if (a.group_id ? !byId.has(a.group_id) : !vis.length) continue;
    const show = a.group_id || some(ps, house) || some(ps, titled);
    activity.push({ id: a.id, ts: a.ts, actor: a.actor, action: a.action, group: a.group_id || 0, title: show ? a.title : '', start: a.start, end: a.end, persons: vis });
    if (activity.length >= 150) break;
  }
  const set = settings();
  const out = {
    rev: rev(),
    me: { id: me.id, email: me.email, role: me.role, lang: me.lang, person: me.person_id, household: me.household || '', view: { states: set.states, school: true, public: true, ...JSON.parse(me.view) },
      hasPassword: !!me.password, passkeys: all('SELECT id, name, created FROM passkeys WHERE user_id = ? ORDER BY created', me.id) },
    settings: { title: set.title, states: set.states, requests: set.requests }, baseUrl: cfg.baseUrl, smtp: !!cfg.smtp,
    groups: groups.map((g) => ({ id: g.id, title: g.title, titles: !!g.titles, by: g.by || '', editable: runsGroup(me, g), persons: g.persons, pending: g.pending.filter((p) => admin || people.has(p)), sharedUpTo: g.shared })),
    invited: others.filter((g) => g.pending.includes(me.person_id)).map((g) => ({ id: g.id, title: g.title, titles: !!g.titles, by: g.by || '', count: g.persons.length })),
    persons: persons.map((p) => ({ id: p.id, name: p.name, color: p.color, household: p.household, state: p.state, school: !!p.school, works: !!p.works, login: !!p.uid, editable: admin || house.has(p.id) })),
    entries, proposals, school: schoolData(), activity,
    calendars: [...calBy.values()].filter((c) => c.user_id === me.id).map((c) => ({ id: c.id, name: c.name, link: !!c.url, persons: c.persons, impact: c.impact, titles: !!c.titles, timed: !!c.timed,
      synced: c.synced, error: c.error, skipped: c.skipped, count: get('SELECT COUNT(*) AS n FROM events WHERE calendar_id = ?', c.id).n })),
  };
  if (admin) {
    out.admin = {
      users: all('SELECT u.id, u.email, u.role, u.person_id AS person, MAX(s.seen) AS seen FROM users u LEFT JOIN sessions s ON s.user_id = u.id GROUP BY u.id ORDER BY u.id'),
      invites: all('SELECT i.id, i.email, i.name, i.role, i.expires, g.title AS groupTitle FROM invites i LEFT JOIN groups g ON g.id = i.group_id ORDER BY i.created DESC'),
      requests: all('SELECT r.id, r.email, r.name, r.message, r.lang, r.group_id AS "group", g.title AS groupTitle FROM requests r LEFT JOIN groups g ON g.id = r.group_id ORDER BY r.created'),
    };
  }
  return out;
}

/* ---------- invitations and links by email ---------- */
// Tokens sit behind the #, so they never reach proxy logs, and opening a mail preview does not use them up.
const linkFor = (t) => `${cfg.baseUrl}/start#${t}`;
export async function issueInvite(i, by) {
  const t = 'i' + token();
  run(`INSERT INTO invites (hash, email, name, household, role, lang, person_id, group_id, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, name = excluded.name, household = excluded.household, role = excluded.role, lang = excluded.lang, person_id = excluded.person_id, group_id = excluded.group_id, expires = excluded.expires`,
  hash(t), i.email, i.name, i.household, i.role, i.lang, i.person_id ?? null, i.group_id ?? null, Date.now() + 14 * 864e5, Date.now());
  bump();
  let sent = false;
  try { sent = await sendInvite(i, linkFor(t), by, i.group_id && get('SELECT title FROM groups WHERE id = ?', i.group_id)?.title); } catch (e) { console.error('Mail failed:', e.message); }
  return { sent, link: linkFor(t) };
}
const nextColor = () => {
  const used = Map.groupBy(all('SELECT color FROM persons'), (r) => r.color);
  return COLORS.reduce((a, c) => ((used.get(c)?.length || 0) < (used.get(a)?.length || 0) ? c : a), COLORS[0]);
};
/** Gives people with a colour that is no longer allowed a free one. Runs at every start. */
export function repairColors() {
  for (const p of all('SELECT id, color FROM persons ORDER BY id')) if (!COLORS.includes(p.color)) run('UPDATE persons SET color = ? WHERE id = ?', nextColor(), p.id);
}
const findToken = (t) => {
  t = str(t, 100);
  if (t[0] === 'i') { const r = get('SELECT * FROM invites WHERE hash = ? AND expires > ?', hash(t), Date.now()); if (r) return { kind: 'invite', ...r }; }
  if (t[0] === 'l') { const r = get('SELECT l.*, u.email, u.lang FROM login_links l JOIN users u ON u.id = l.user_id WHERE l.hash = ? AND l.expires > ?', hash(t), Date.now()); if (r) return { kind: 'login', ...r }; }
  throw new Fail(410, 'link_expired');
};

const challenges = new Map();
const remember = (c, data) => { for (const [k, v] of challenges) if (v.until < Date.now()) challenges.delete(k); challenges.set(c, { data, until: Date.now() + 3e5 }); };
const recall = (c, data) => { const x = challenges.get(c); challenges.delete(c); return !!x && x.until > Date.now() && x.data === data; };
const slow = () => { throw new Fail(429, 'too_many'); };

/** Adds people to a group. Whoever has an account is asked first, because new people will see when they are busy. */
function addToGroup(me, group, persons) {
  for (const p of persons) {
    const u = p === me.person_id ? null : get('SELECT * FROM users WHERE person_id = ?', p);
    if (!run('INSERT OR IGNORE INTO group_persons VALUES (?, ?, ?)', group.id, p, u ? 1 : 0).changes || !u) continue;
    sendAdded(u, group.title, actorName(me), cfg.baseUrl).catch((e) => console.error('Mail failed:', e.message));
  }
}
function dropFromGroup(id, persons) {
  for (const p of persons) {
    run('DELETE FROM group_persons WHERE group_id = ? AND person_id = ?', id, p);
    run('DELETE FROM proposal_persons WHERE person_id = ? AND proposal_id IN (SELECT id FROM proposals WHERE group_id = ?)', p, id);
  }
  run('DELETE FROM proposals WHERE group_id = ? AND id NOT IN (SELECT proposal_id FROM proposal_persons)', id);
}

function bring(me, id, persons) {
  const kids = all('SELECT id FROM persons').map((p) => p.id).filter((p) => p !== me.person_id && mayVote(me, p));
  const want = kids.filter((p) => Array.isArray(persons) && persons.includes(p));
  dropFromGroup(id, kids.filter((p) => !want.includes(p) && get('SELECT 1 FROM group_persons WHERE group_id = ? AND person_id = ?', id, p)));
  for (const p of want) run('INSERT OR REPLACE INTO group_persons VALUES (?, ?, 0)', id, p);
}

const personInput = (b, me, old) => {
  let household = str(b.household, 60);
  if (!isAdmin(me)) {
    if (me.household) household = old && !old.household && old.id === me.person_id ? household : me.household;
    else if (household && get('SELECT 1 FROM persons WHERE household = ? COLLATE NOCASE', household)) throw new Fail(403, 'household_taken');
  }
  return [str(b.name, 60, 'no_name'), COLORS.includes(b.color) ? b.color : nextColor(), household, STATES[b.state] ? b.state : '', b.school ? 1 : 0, b.works ? 1 : 0];
};
const calInput = (b, me) => {
  const persons = personIds(b.persons, allPeople());
  if (!isAdmin(me) && !persons.every((p) => mine(me, p))) denied();
  return [str(b.name, 80, 'no_name'), JSON.stringify(persons), impact(b.impact), b.titles ? 1 : 0, b.timed ? 1 : 0];
};
const ownCal = (me, id) => get('SELECT * FROM calendars WHERE id = ? AND user_id = ?', +id, me.id) || missing();

export const routes = {
  /* ----- open to everyone ----- */
  'GET /api/public': { open: true, fn: () => { const s = settings(); return { title: s.title, requests: s.requests, smtp: !!cfg.smtp, https: cfg.secure }; } },
  'POST /api/auth/password': { open: true, async fn({ body, ip, res }) {
    const email = str(body.email, 200).toLowerCase();
    if (!allow('pw-ip' + ip, 30, 15) || !allow('pw' + email, 10, 15)) slow();
    const u = get('SELECT * FROM users WHERE email = ?', email);
    if (!(await checkPassword(str(body.password, 200) && body.password, u?.password))) throw new Fail(401, 'wrong_login');
    startSession(res, u.id);
  } },
  'POST /api/auth/link': { open: true, fn({ body, ip }) {
    const email = mail(body.email);
    if (!cfg.smtp) bad('no_smtp');
    if (!allow('ln-ip' + ip, 15, 15) || !allow('ln' + email, 4, 15)) slow();
    const u = get('SELECT * FROM users WHERE email = ?', email);
    if (!u) return; // same answer either way, so nobody can test who is a member
    const t = 'l' + token();
    run('INSERT INTO login_links VALUES (?, ?, ?)', hash(t), u.id, Date.now() + 20 * 6e4);
    sendLogin(u, linkFor(t)).catch((e) => console.error('Mail failed:', e.message));
  } },
  'POST /api/auth/request': { open: true, fn({ body, ip }) {
    if (!settings().requests) denied();
    if (body.website) return; // hidden field, only bots fill it in
    const r = { email: mail(body.email), name: str(body.name, 60, 'no_name'), message: str(body.message, 300), lang: lang(body.lang) };
    if (!allow('rq' + ip, 5, 60)) slow();
    if (get('SELECT 1 FROM users WHERE email = ?', r.email) || get('SELECT 1 FROM requests WHERE email = ?', r.email)) return;
    if (get('SELECT COUNT(*) AS n FROM requests').n >= 50) slow();
    run('INSERT INTO requests (email, name, message, lang, created) VALUES (?, ?, ?, ?, ?)', r.email, r.name, r.message, r.lang, Date.now());
    bump();
    for (const a of admins()) sendRequestNotice(a, r, `${cfg.baseUrl}/#members`).catch((e) => console.error('Mail failed:', e.message));
  } },
  'POST /api/auth/passkey/options': { open: true, async fn({ ip }) {
    if (!allow('pk' + ip, 40, 15)) slow();
    const o = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'preferred' });
    remember(o.challenge, 'login');
    return o;
  } },
  'POST /api/auth/passkey': { open: true, async fn({ body, res }) {
    const k = get('SELECT * FROM passkeys WHERE id = ?', str(body.id, 1000));
    if (!k) throw new Fail(401, 'unknown_passkey');
    let v;
    try {
      v = await verifyAuthenticationResponse({ response: body, expectedChallenge: (c) => recall(c, 'login'), expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: false,
        credential: { id: k.id, publicKey: new Uint8Array(k.public_key), counter: k.counter, transports: JSON.parse(k.transports) } });
    } catch { throw new Fail(401, 'passkey_failed'); }
    if (!v.verified) throw new Fail(401, 'passkey_failed');
    run('UPDATE passkeys SET counter = ? WHERE id = ?', v.authenticationInfo.newCounter, k.id);
    startSession(res, k.user_id);
  } },
  'POST /api/token/peek': { open: true, fn({ body, ip }) {
    if (!allow('tk' + ip, 40, 15)) slow();
    const t = findToken(body.token), p = t.person_id && get('SELECT * FROM persons WHERE id = ?', t.person_id);
    return { kind: t.kind, email: t.email, name: p?.name || t.name, state: p?.state || '', lang: t.lang, title: settings().title, smtp: !!cfg.smtp };
  } },
  'POST /api/token/accept': { open: true, fn({ body, ip, res }) {
    if (!allow('tk' + ip, 40, 15)) slow();
    const t = findToken(body.token);
    if (t.kind === 'login') { run('DELETE FROM login_links WHERE hash = ?', t.hash); startSession(res, t.user_id); return { kind: 'login' }; }
    const name = str(body.name, 60, 'no_name'), state = STATES[body.state] ? body.state : '';
    const id = tx(() => {
      let pid = t.person_id;
      if (pid && !get('SELECT 1 FROM users WHERE person_id = ?', pid)) run('UPDATE persons SET name = ?, state = ? WHERE id = ?', name, state, pid);
      else pid = Number(run('INSERT INTO persons (name, color, household, state) VALUES (?, ?, ?, ?)', name, nextColor(), t.household, state).lastInsertRowid);
      const uid = Number(run('INSERT INTO users (email, role, lang, webauthn_id, person_id, created) VALUES (?, ?, ?, ?, ?, ?)', t.email, t.role, lang(body.lang), crypto.randomBytes(32).toString('base64url'), pid, Date.now()).lastInsertRowid);
      if (t.group_id) run('INSERT OR REPLACE INTO group_persons VALUES (?, ?, 0)', t.group_id, pid);
      run('DELETE FROM invites WHERE id = ?', t.id);
      run('DELETE FROM requests WHERE email = ?', t.email);
      log({ person_id: pid, email: t.email }, 'join', '', null, null, [pid]);
      return uid;
    });
    startSession(res, id); bump();
    return { kind: 'invite' };
  } },

  /* ----- own account ----- */
  'GET /api/state': { fn: ({ me, query }) => (query.get('rev') === rev() ? { same: true } : buildState(me)) },
  'POST /api/me': { fn({ me, body }) {
    if (body.lang) run('UPDATE users SET lang = ? WHERE id = ?', lang(body.lang), me.id);
    if (body.view) run('UPDATE users SET view = ? WHERE id = ?', JSON.stringify({ states: stateList(body.view.states), school: !!body.view.school, public: !!body.view.public }), me.id);
    bump();
  } },
  'POST /api/me/password': { async fn({ me, body, req }) {
    if (body.password === null) {
      if (!cfg.smtp && !get('SELECT 1 FROM passkeys WHERE user_id = ?', me.id)) bad('last_login');
      run('UPDATE users SET password = NULL WHERE id = ?', me.id);
    } else {
      if (me.password) {
        if (!allow('cp' + me.id, 10, 15)) slow();
        if (!(await checkPassword(body.current || '', me.password))) throw new Fail(403, 'wrong_password');
      }
      run('UPDATE users SET password = ? WHERE id = ?', await hashPassword(password(body.password)), me.id);
      run('DELETE FROM sessions WHERE user_id = ? AND hash != ?', me.id, sessionHash(req));
    }
    bump();
  } },
  'POST /api/me/passkey/options': { async fn({ me }) {
    const o = await generateRegistrationOptions({ rpName: settings().title, rpID: cfg.rpId, userName: me.email, userDisplayName: actorName(me), userID: new Uint8Array(Buffer.from(me.webauthn_id, 'base64url')), attestationType: 'none',
      excludeCredentials: all('SELECT id, transports FROM passkeys WHERE user_id = ?', me.id).map((k) => ({ id: k.id, transports: JSON.parse(k.transports) })), authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' } });
    remember(o.challenge, me.id);
    return o;
  } },
  'POST /api/me/passkey': { async fn({ me, body }) {
    let v;
    try { v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: (c) => recall(c, me.id), expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: false }); } catch { bad('passkey_failed'); }
    if (!v.verified) bad('passkey_failed');
    const c = v.registrationInfo.credential;
    run('INSERT INTO passkeys VALUES (?, ?, ?, ?, ?, ?, ?)', c.id, me.id, c.publicKey, c.counter, JSON.stringify(c.transports || []), str(body.name, 60) || 'Passkey', Date.now());
    bump();
  } },
  'DELETE /api/me/passkey/:id': { fn({ me, id }) {
    if (!me.password && !cfg.smtp && get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', me.id).n < 2) bad('last_login');
    run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', id, me.id); bump();
  } },
  'POST /api/me/logout': { fn({ req, res }) { endSession(req, res); } },
  'POST /api/me/logout-others': { fn({ me, req }) { run('DELETE FROM sessions WHERE user_id = ? AND hash != ?', me.id, sessionHash(req)); } },

  /* ----- entries ----- */
  'POST /api/entries': { fn({ me, body }) {
    const [s, e] = range(body), ps = ownDate(me, personIds(body.persons, nameable(me))), title = str(body.title, 120, 'no_title');
    const id = tx(() => {
      const id = Number(run('INSERT INTO entries (title, start, end, impact, note, private, yearly, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', title, s, e, impact(body.impact), str(body.note, 1000), body.private ? 1 : 0, body.yearly ? 1 : 0, me.id).lastInsertRowid);
      for (const p of ps) run('INSERT INTO entry_persons VALUES (?, ?)', id, p);
      log(me, 'entry.add', body.private ? '' : title, s, e, ps);
      return id;
    });
    bump();
    return { id };
  } },
  'PUT /api/entries/:id': { fn({ me, id, body }) {
    const old = get('SELECT * FROM entries WHERE id = ?', +id) || missing(), had = entryPersons(old.id);
    if (!mayEditEntry(me, old, had)) denied();
    const can = nameable(me), title = str(body.title, 120, 'no_title'), [s, e] = range(body);
    const ps = [...personIds(body.persons, can), ...had.filter((p) => !can.has(p))]; // people this user cannot see stay on the entry
    tx(() => {
      run('UPDATE entries SET title = ?, start = ?, end = ?, impact = ?, note = ?, private = ?, yearly = ? WHERE id = ?', title, s, e, impact(body.impact), str(body.note, 1000), body.private ? 1 : 0, body.yearly ? 1 : 0, old.id);
      run('DELETE FROM entry_persons WHERE entry_id = ?', old.id);
      for (const p of ps) run('INSERT INTO entry_persons VALUES (?, ?)', old.id, p);
      log(me, 'entry.edit', body.private ? '' : title, s, e, ps);
    });
    bump();
  } },
  'DELETE /api/entries/:id': { fn({ me, id }) {
    const old = get('SELECT * FROM entries WHERE id = ?', +id) || missing(), had = entryPersons(old.id);
    if (!mayEditEntry(me, old, had)) denied();
    tx(() => { run('DELETE FROM entries WHERE id = ?', old.id); log(me, 'entry.delete', old.private ? '' : old.title, old.start, old.end, had); });
    bump();
  } },

  /* ----- connected calendars ----- */
  'POST /api/calendars': { async fn({ me, body }) {
    if (get('SELECT COUNT(*) AS n FROM calendars WHERE user_id = ?', me.id).n >= 20) bad('too_many_calendars');
    const v = calInput(body, me), file = typeof body.file === 'string';
    let url = null;
    if (!file) try { url = seal(normalizeUrl(body.url)); } catch (e) { bad(e.code || 'bad_url'); }
    const id = Number(run('INSERT INTO calendars (user_id, name, persons, impact, titles, timed, url) VALUES (?, ?, ?, ?, ?, ?, ?)', me.id, ...v, url).lastInsertRowid);
    if (file) {
      try { storeEvents(ownCal(me, id), body.file); } catch (e) { run('DELETE FROM calendars WHERE id = ?', id); bad(e instanceof CalError ? e.code : 'not_a_calendar'); }
    } else {
      await syncCalendar(id, true);
      const err = ownCal(me, id).error;
      if (err) { run('DELETE FROM calendars WHERE id = ?', id); bump(); bad(err); }
    }
    return { id };
  } },
  'PUT /api/calendars/:id': { async fn({ me, id, body }) {
    const c = ownCal(me, id), v = calInput(body, me);
    run('UPDATE calendars SET name = ?, persons = ?, impact = ?, titles = ?, timed = ? WHERE id = ?', ...v, c.id);
    bump();
    if (c.url && !!c.timed !== !!body.timed) await syncCalendar(c.id, true);
  } },
  'POST /api/calendars/:id/sync': { async fn({ me, id }) { const c = ownCal(me, id); if (!allow('sy' + c.id, 6, 5)) slow(); await syncCalendar(c.id, true); } },
  'DELETE /api/calendars/:id': { fn({ me, id }) { run('DELETE FROM calendars WHERE id = ?', ownCal(me, id).id); bump(); } },
  'POST /api/calendars/:id/rule': { fn({ me, id, body }) {
    const c = ownCal(me, id), uid = str(body.uid, 300, 'bad_input');
    if (body.impact === 'default') run('DELETE FROM event_rules WHERE calendar_id = ? AND uid = ?', c.id, uid);
    else run('INSERT INTO event_rules VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET impact = excluded.impact', c.id, uid, body.impact === 'hidden' ? 'hidden' : impact(body.impact));
    bump();
  } },

  /* ----- people ----- */
  'POST /api/persons': { fn({ me, body }) {
    if (!isAdmin(me) && !me.household) bad('need_household');
    if (get('SELECT COUNT(*) AS n FROM persons').n >= 500) slow();
    const id = Number(run('INSERT INTO persons (name, color, household, state, school, works) VALUES (?, ?, ?, ?, ?, ?)', ...personInput(body, me)).lastInsertRowid);
    bump();
    return { id };
  } },
  'PUT /api/persons/:id': { fn({ me, id, body }) {
    const p = get('SELECT * FROM persons WHERE id = ?', +id) || missing();
    if (!isAdmin(me) && !mine(me, p.id)) denied();
    run('UPDATE persons SET name = ?, color = ?, household = ?, state = ?, school = ?, works = ? WHERE id = ?', ...personInput(body, me, p), p.id); bump();
  } },
  'DELETE /api/persons/:id': { fn({ me, id }) {
    const p = get('SELECT * FROM persons WHERE id = ?', +id) || missing();
    if (!isAdmin(me) && !mine(me, p.id)) denied();
    if (get('SELECT 1 FROM users WHERE person_id = ?', p.id)) bad('person_has_login');
    tx(() => {
      run('DELETE FROM persons WHERE id = ?', p.id);
      run('DELETE FROM entries WHERE id NOT IN (SELECT entry_id FROM entry_persons)');
      run('DELETE FROM proposals WHERE id NOT IN (SELECT proposal_id FROM proposal_persons)');
      run('DELETE FROM groups WHERE id NOT IN (SELECT group_id FROM group_persons)');
    });
    bump();
  } },

  /* ----- groups ----- */
  'POST /api/groups': { fn({ me, body }) {
    if (!me.person_id) denied();
    if (get('SELECT COUNT(*) AS n FROM groups WHERE owner_id = ?', me.id).n >= 100) slow();
    const title = str(body.title, 60, 'no_name'), can = addable(me), persons = (Array.isArray(body.persons) ? body.persons : []).filter((p) => can.has(p) && p !== me.person_id);
    const id = tx(() => {
      const id = Number(run('INSERT INTO groups (title, titles, owner_id, created) VALUES (?, ?, ?, ?)', title, body.titles === false ? 0 : 1, me.id, Date.now()).lastInsertRowid);
      addToGroup(me, { id, title }, [me.person_id, ...new Set(persons)]);
      return id;
    });
    bump();
    return { id };
  } },
  'PUT /api/groups/:id': { fn({ me, id, body }) {
    const g = managedGroup(me, id), title = str(body.title, 60, 'no_name'), had = [...g.persons, ...g.pending], known = nameable(me);
    const want = personIds(body.persons, new Set([...addable(me), ...had]));
    tx(() => {
      run('UPDATE groups SET title = ?, titles = ? WHERE id = ?', title, body.titles ? 1 : 0, g.id);
      dropFromGroup(g.id, had.filter((p) => !want.includes(p) && known.has(p) && p !== me.person_id)); // whoever this user cannot see stays invited
      addToGroup(me, { id: g.id, title }, want.filter((p) => !had.includes(p)));
    });
    bump();
  } },
  'DELETE /api/groups/:id': { fn({ me, id }) { run('DELETE FROM groups WHERE id = ?', managedGroup(me, id).id); bump(); } },
  /** Answer to an invitation from someone who already has an account. */
  'POST /api/groups/:id/answer': { fn({ me, id, body }) {
    const r = get('SELECT * FROM group_persons WHERE group_id = ? AND person_id = ? AND pending = 1', +id, me.person_id ?? 0) || missing();
    if (body.join) { run('UPDATE group_persons SET pending = 0 WHERE group_id = ? AND person_id = ?', r.group_id, r.person_id); bring(me, r.group_id, body.with || []); log(me, 'group.join', '', null, null, [me.person_id], r.group_id); }
    else run('DELETE FROM group_persons WHERE group_id = ? AND person_id = ?', r.group_id, r.person_id);
    bump();
  } },
  /** Every member decides which people without an account from their household take part. */
  'POST /api/groups/:id/household': { fn({ me, id, body }) { const g = ownGroup(me, id); tx(() => bring(me, g.id, body.persons)); bump(); } },
  'POST /api/groups/:id/leave': { fn({ me, id }) {
    const g = ownGroup(me, id);
    tx(() => {
      dropFromGroup(g.id, g.persons.filter((p) => mayVote(me, p))); // with the children
      if (g.owner_id === me.id) run('UPDATE groups SET owner_id = NULL WHERE id = ?', g.id);
      run('DELETE FROM groups WHERE id = ? AND id NOT IN (SELECT group_id FROM group_persons WHERE pending = 0)', g.id);
    });
    bump();
  } },
  /** By email. The answer is the same for known and unknown addresses, so nobody can test who has an account. */
  'POST /api/groups/:id/invite': { async fn({ me, id, body }) {
    const g = managedGroup(me, id), email = mail(body.email), name = str(body.name, 60, 'no_name'), l = lang(body.lang);
    if (!allow('gi' + me.id, 30, 60)) slow();
    const u = get('SELECT * FROM users WHERE email = ?', email);
    if (u?.person_id) { addToGroup(me, g, [u.person_id]); bump(); return { asked: true }; }
    if (isAdmin(me)) return issueInvite({ email, name, household: '', role: 'member', lang: l, group_id: g.id }, actorName(me));
    if (!get('SELECT 1 FROM requests WHERE email = ?', email) && !get('SELECT 1 FROM invites WHERE email = ?', email)) {
      const r = { email, name, message: `${actorName(me)}: ${g.title}`, lang: l };
      run('INSERT INTO requests (email, name, message, lang, created, group_id) VALUES (?, ?, ?, ?, ?, ?)', email, name, r.message, l, Date.now(), g.id); bump();
      for (const a of admins()) sendRequestNotice(a, r, `${cfg.baseUrl}/#members`).catch((e) => console.error('Mail failed:', e.message));
    }
    return { asked: true };
  } },
  'POST /api/groups/:id/shared': { fn({ me, id, body }) { const g = ownGroup(me, id); if (Number.isInteger(body.id)) { run('UPDATE groups SET shared = MAX(shared, ?) WHERE id = ?', body.id, g.id); bump(); } } },

  /* ----- vacation proposals and votes ----- */
  'POST /api/proposals': { fn({ me, body }) {
    const g = ownGroup(me, body.group), [s, e] = range(body), ps = personIds(body.persons, new Set(g.persons)), title = str(body.title, 120, 'no_title');
    const id = tx(() => {
      const id = Number(run('INSERT INTO proposals (title, start, end, note, created_by, created, group_id) VALUES (?, ?, ?, ?, ?, ?, ?)', title, s, e, str(body.note, 1000), me.id, Date.now(), g.id).lastInsertRowid);
      for (const p of ps) run('INSERT INTO proposal_persons VALUES (?, ?, ?)', id, p, p === me.person_id ? 'yes' : null);
      log(me, 'proposal.add', title, s, e, ps, g.id);
      return id;
    });
    bump();
    return { id };
  } },
  'PUT /api/proposals/:id': { fn({ me, id, body }) {
    const p = ownProposal(me, id);
    if (!mayEditProposal(me, p, p.group)) denied();
    if (!['open', 'fixed'].includes(body.status)) bad('bad_input');
    run('UPDATE proposals SET status = ? WHERE id = ?', body.status, p.id);
    if (body.status === 'fixed' && p.status !== 'fixed') log(me, 'proposal.fix', p.title, p.start, p.end, all("SELECT person_id FROM proposal_persons WHERE proposal_id = ? AND vote IS NOT 'no'", p.id).map((r) => r.person_id), p.group_id);
    bump();
  } },
  'DELETE /api/proposals/:id': { fn({ me, id }) {
    const p = ownProposal(me, id);
    if (!mayEditProposal(me, p, p.group)) denied();
    log(me, 'proposal.delete', p.title, p.start, p.end, [], p.group_id);
    run('DELETE FROM proposals WHERE id = ?', p.id); bump();
  } },
  'POST /api/proposals/:id/vote': { fn({ me, id, body }) {
    ownProposal(me, id);
    if (!mayVote(me, body.person)) denied();
    const v = ['yes', 'maybe', 'no'].includes(body.value) ? body.value : null;
    if (!run('UPDATE proposal_persons SET vote = ? WHERE proposal_id = ? AND person_id = ?', v, +id, body.person).changes) missing();
    bump();
  } },

  /* ----- admin ----- */
  'POST /api/admin/invites': { admin: true, async fn({ me, body }) {
    const p = body.person ? get('SELECT * FROM persons WHERE id = ?', +body.person) || missing() : null;
    if (p && get('SELECT 1 FROM users WHERE person_id = ?', p.id)) bad('already_member');
    const i = { email: mail(body.email), name: p?.name || str(body.name, 60, 'no_name'), household: p?.household || str(body.household, 60), role: body.role === 'admin' ? 'admin' : 'member', lang: lang(body.lang), person_id: p?.id, group_id: get('SELECT id FROM groups WHERE id = ?', +body.group || 0)?.id };
    if (get('SELECT 1 FROM users WHERE email = ?', i.email)) bad('already_member');
    const r = await issueInvite(i, actorName(me));
    run('DELETE FROM requests WHERE email = ?', i.email); bump();
    return r;
  } },
  'POST /api/admin/invites/:id/resend': { admin: true, fn: ({ me, id }) => issueInvite(get('SELECT * FROM invites WHERE id = ?', +id) || missing(), actorName(me)) },
  'DELETE /api/admin/invites/:id': { admin: true, fn({ id }) { run('DELETE FROM invites WHERE id = ?', +id); bump(); } },
  'DELETE /api/admin/requests/:id': { admin: true, fn({ id }) { run('DELETE FROM requests WHERE id = ?', +id); bump(); } },
  'PUT /api/admin/settings': { admin: true, fn({ body }) {
    if ('title' in body) setSetting('title', str(body.title, 60, 'no_name'));
    if ('requests' in body) setSetting('requests', !!body.requests);
    if ('states' in body) setSetting('states', stateList(body.states));
    bump();
  } },
  'PUT /api/admin/users/:id': { admin: true, fn({ id, body }) {
    const u = get('SELECT * FROM users WHERE id = ?', +id) || missing(), role = body.role === 'admin' ? 'admin' : 'member';
    if (u.role === 'admin' && role !== 'admin' && admins().length < 2) bad('last_admin');
    run('UPDATE users SET role = ? WHERE id = ?', role, u.id); bump();
  } },
  'DELETE /api/admin/users/:id': { admin: true, fn({ id }) {
    const u = get('SELECT * FROM users WHERE id = ?', +id) || missing();
    if (u.role === 'admin' && admins().length < 2) bad('last_admin');
    run('DELETE FROM users WHERE id = ?', u.id); bump();
  } },
  'POST /api/admin/testmail': { admin: true, async fn({ me }) {
    if (!cfg.smtp) bad('no_smtp');
    try { await sendTest(me); } catch (e) { console.error('Mail failed:', e); return { error: String(e.message).slice(0, 300) }; }
    return {};
  } },
};
