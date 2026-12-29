import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import crypto from 'node:crypto';
import { cfg, seal } from './config.js';
import { all, get, run, tx, settings, setSetting } from './db.js';
import { token, hash, hashPassword, checkPassword, startSession, endSession, sessionHash, allow, admins } from './auth.js';
import { sendInvite, sendAdded, sendHouseholdInvite, sendHouseholdRequest, sendLogin, sendRequestNotice, sendTest } from './mail.js';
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
/** Who sees what a date is: everyone in the user's groups, the household, or only the people on it. */
const SHARES = ['all', 'house', 'me'];
/** Parts of the introduction a user can have seen. */
const TOUR = ['home', 'cal', 'set'];
const share = (v) => (SHARES.includes(v) ? v : bad('bad_input'));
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
const houseOf = (pid) => get('SELECT household_id AS h FROM persons WHERE id = ?', pid)?.h ?? null;
const hasLogin = (pid) => !!get('SELECT 1 FROM users WHERE person_id = ?', pid);
const mine = (me, pid) => pid === me.person_id || (!!me.household_id && houseOf(pid) === me.household_id);
/** The household's admin. If nobody was named or that person is gone, it is the longest-standing account in it. */
const headOf = (hid) => get('SELECT u.* FROM households h JOIN persons p ON p.household_id = h.id JOIN users u ON u.person_id = p.id WHERE h.id = ? ORDER BY u.id IS h.admin_id DESC, u.id LIMIT 1', hid);
/** Households without any account are looked after by the admins of the site. */
const runsHousehold = (me, hid) => { const u = headOf(hid); return u ? u.id === me.id : isAdmin(me); };
const actorName = (me) => (me.person_id && get('SELECT name FROM persons WHERE id = ?', me.person_id)?.name) || me.email;
const log = (me, action, title, start, end, persons, group, entry) =>
  run('INSERT INTO activity (ts, actor, action, title, start, end, persons, group_id, entry_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', Date.now(), actorName(me), action, title, start ?? null, end ?? null, JSON.stringify(persons || []), group ?? null, entry ?? null);
/** Changes to a date, without its title unless everyone may see it. Info that is kept private leaves no trace. */
const logEntry = (me, action, e, persons) => { if (e.share !== 'me' || e.impact !== 'info') log(me, action, e.share === 'all' ? e.title : '', e.start, e.end, persons, null, action === 'entry.delete' ? null : e.id); };
/** After a date became less visible, older lines about it must not tell its title either. */
const hush = (e) => { if (e.share === 'me' && e.impact === 'info') run('DELETE FROM activity WHERE entry_id = ?', e.id); else if (e.share !== 'all') run("UPDATE activity SET title = '' WHERE entry_id = ?", e.id); };

/**
 * What a user can reach. Appointments belong to people, groups only decide who sees whom:
 * house: the user and their household, people: those plus everyone in the user's groups,
 * titled: people in groups that show the titles of appointments.
 */
function reach(me) {
  const house = new Set(all('SELECT id FROM persons WHERE id = ? OR household_id = ?', me.person_id ?? 0, me.household_id ?? 0).map((p) => p.id));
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
const mayVote = (me, pid) => pid === me.person_id || (mine(me, pid) && !hasLogin(pid));

const entryPersons = (id) => all('SELECT person_id FROM entry_persons WHERE entry_id = ?', id).map((r) => r.person_id);
/** A date only of people without an account belongs to their household. */
const forKids = (me, e, persons) => persons.some((p) => mine(me, p)) && persons.every((p) => !hasLogin(p)) && (e.share !== 'me' || !e.created_by);
/** Who always sees what a date is: whoever is on it or entered it. */
const onEntry = (me, e, persons) => e.created_by === me.id || persons.includes(me.person_id) || forKids(me, e, persons);
/** Whose date it is: whoever entered it, or the people on it if someone else entered it for them. Joining a date does not make it one's own. */
const ownsEntry = (me, e, persons) => {
  const by = e.created_by && get('SELECT person_id AS p FROM users WHERE id = ?', e.created_by)?.p;
  return e.created_by === me.id || (persons.includes(me.person_id) && !persons.includes(by)) || forKids(me, e, persons);
};
const heads = (me) => !!me.household_id && runsHousehold(me, me.household_id);
/** Whom the user may put on a date or take off it. any: everyone, self: themselves and people without an account in their household. */
const assignLevel = (me, e, persons) => {
  if (ownsEntry(me, e, persons) || (isAdmin(me) && e.share === 'all')) return 'any';
  if (!onEntry(me, e, persons) && (e.share === 'me' || !persons.some((p) => mine(me, p)))) return '';
  return heads(me) ? 'any' : 'self';
};
/** The people on a date after a change. Whoever may only decide for themselves leaves the others as they were. */
function assigned(me, level, had, wanted) {
  const ps = level === 'any' ? wanted : [...had.filter((p) => !mayVote(me, p)), ...wanted.filter((p) => mayVote(me, p))];
  return ps.length ? ps : bad('no_persons');
}
const mayEditEntry = (me, e, persons) => onEntry(me, e, persons) || (e.share !== 'me' && persons.some((p) => mine(me, p))) || (isAdmin(me) && e.share === 'all');
const ownProposal = (me, id) => { const p = get('SELECT * FROM proposals WHERE id = ?', +id) || missing(); return { ...p, group: ownGroup(me, p.group_id) }; };
const mayEditProposal = (me, p, g) => p.created_by === me.id || runsGroup(me, g);

/* ---------- everything a signed-in person sees ---------- */
export function buildState(me) {
  const { house, groups, others, people, titled } = reach(me), admin = isAdmin(me);
  const persons = all('SELECT p.*, h.name AS household, u.id AS uid FROM persons p LEFT JOIN households h ON h.id = p.household_id LEFT JOIN users u ON u.person_id = p.id ORDER BY h.name IS NULL, h.name, p.school, p.id').filter((p) => admin || people.has(p.id));
  const seen = (ps) => ps.filter((p) => people.has(p)), some = (ps, set) => ps.some((p) => set.has(p));
  const links = Map.groupBy(all('SELECT * FROM entry_persons'), (r) => r.entry_id), entries = [];
  for (const e of all('SELECT * FROM entries')) {
    const ps = (links.get(e.id) || []).map((r) => r.person_id), vis = seen(ps);
    if (!vis.length) continue;
    const own = ownsEntry(me, e, ps), close = onEntry(me, e, ps) || (e.share !== 'me' && some(ps, house)), show = close || (e.share === 'all' && some(ps, titled)); // even an admin does not see hidden titles
    if (!show && e.impact === 'info') continue; // counts for nothing and may not be named
    entries.push({ id: e.id, src: 'own', title: show ? e.title : '', note: show ? e.note : '', start: e.start, end: e.end, impact: e.impact,
      share: show ? e.share : '', own, assign: show ? assignLevel(me, e, ps) : '', yearly: !!e.yearly, persons: vis, editable: close || (admin && show) });
  }
  const rules = new Map(all('SELECT * FROM event_rules').map((r) => [r.calendar_id + '|' + r.uid, r.impact]));
  const shares = new Map(all('SELECT * FROM event_shares').map((r) => [r.calendar_id + '|' + r.uid, r.share]));
  const people2 = new Map(all('SELECT * FROM event_people').map((r) => [r.calendar_id + '|' + r.uid, JSON.parse(r.persons)])), runs = heads(me);
  const calBy = new Map(all('SELECT c.*, u.person_id AS owner FROM calendars c JOIN users u ON u.id = c.user_id').map((c) => [c.id, { ...c, persons: JSON.parse(c.persons) }]));
  for (const ev of all('SELECT * FROM events')) {
    const c = calBy.get(ev.calendar_id), rule = rules.get(c.id + '|' + ev.uid), own = c.user_id === me.id, ps = people2.get(c.id + '|' + ev.uid) || c.persons, vis = seen(ps);
    if (!vis.length || (rule === 'hidden' && !own)) continue;
    const lvl = shares.get(c.id + '|' + ev.uid) || c.share, show = own || ps.includes(me.person_id) || (lvl !== 'me' && some(ps, house)) || (lvl === 'all' && some(ps, titled));
    const usual = ev.yearly || ev.timed ? 'info' : c.impact, counts = rule === 'hidden' ? 'info' : rule || usual;
    if (!show && counts === 'info') continue;
    const assign = own ? 'any' : !show || !house.has(c.owner) || rule === 'hidden' ? '' : runs ? 'any' : 'self';
    entries.push({ id: 0, src: 'cal', cal: own ? c.id : 0, of: assign ? c.id : 0, uid: assign ? ev.uid : undefined, assign, title: show ? ev.title : '', note: '', start: ev.start, end: ev.end,
      impact: counts, rule: own ? rule || '' : undefined, usual: own ? usual : undefined, hidden: rule === 'hidden', share: show ? lvl : '', shareSet: own && shares.has(c.id + '|' + ev.uid), own, yearly: false, persons: vis, editable: false });
  }
  const votes = Map.groupBy(all('SELECT * FROM proposal_persons'), (r) => r.proposal_id);
  // Agreed trips of groups the user is not in: only that these people are busy.
  const foreign = new Set(others.map((g) => g.id));
  for (const p of all("SELECT * FROM proposals WHERE status = 'fixed'")) {
    const vis = foreign.has(p.group_id) ? seen((votes.get(p.id) || []).filter((r) => r.vote !== 'no').map((r) => r.person_id)) : [];
    if (vis.length) entries.push({ id: 0, src: 'trip', title: '', note: '', start: p.start, end: p.end, impact: 'blocked', yearly: false, persons: vis, editable: false });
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
    me: { id: me.id, email: me.email, role: me.role, lang: me.lang, langSet: !!me.lang_set, person: me.person_id, household: (me.household_id && get('SELECT name FROM households WHERE id = ?', me.household_id)?.name) || '', view: { states: set.states, school: true, public: true, share: 'all', tour: [], ...JSON.parse(me.view) },
      hasPassword: !!me.password, passkeys: all('SELECT id, name, created FROM passkeys WHERE user_id = ? ORDER BY created', me.id) },
    settings: { title: set.title, states: set.states, requests: set.requests }, baseUrl: cfg.baseUrl, smtp: !!cfg.smtp,
    groups: groups.map((g) => ({ id: g.id, title: g.title, titles: !!g.titles, by: g.by || '', editable: runsGroup(me, g), persons: g.persons, pending: g.pending.filter((p) => admin || people.has(p)), sharedUpTo: g.shared })),
    invited: others.filter((g) => g.pending.includes(me.person_id)).map((g) => ({ id: g.id, title: g.title, titles: !!g.titles, by: g.by || '', count: g.persons.length })),
    ...householdState(me, people),
    persons: persons.map((p) => ({ id: p.id, name: p.name, color: p.color, household: p.household || '', householdId: p.household_id, state: p.state, school: !!p.school, works: !!p.works, login: !!p.uid, editable: admin || house.has(p.id) })),
    entries, proposals, school: schoolData(), activity,
    calendars: [...calBy.values()].filter((c) => c.user_id === me.id).map((c) => ({ id: c.id, name: c.name, link: !!c.url, persons: c.persons, impact: c.impact, share: c.share, timed: !!c.timed,
      synced: c.synced, error: c.error, skipped: c.skipped, count: get('SELECT COUNT(*) AS n FROM events WHERE calendar_id = ?', c.id).n })),
  };
  if (admin) {
    out.admin = {
      users: all('SELECT u.id, u.email, u.role, u.person_id AS person, MAX(s.seen) AS seen FROM users u LEFT JOIN sessions s ON s.user_id = u.id GROUP BY u.id ORDER BY u.id'),
      invites: all('SELECT i.id, i.email, i.name, i.role, i.expires, g.title AS groupTitle, h.name AS household FROM invites i LEFT JOIN groups g ON g.id = i.group_id LEFT JOIN households h ON h.id = i.household_id ORDER BY i.created DESC'),
      requests: all('SELECT r.id, r.email, r.name, r.message, r.lang, r.group_id AS "group", g.title AS groupTitle, r.household_id AS household FROM requests r LEFT JOIN groups g ON g.id = r.group_id ORDER BY r.created'),
    };
  }
  return out;
}

/* ---------- invitations and links by email ---------- */
// Tokens sit behind the #, so they never reach proxy logs, and opening a mail preview does not use them up.
const linkFor = (t) => `${cfg.baseUrl}/start#${t}`;
export async function issueInvite(i, by) {
  const t = 'i' + token();
  // A second invitation for the same address keeps the group and household of the first one, unless it names its own.
  run(`INSERT INTO invites (hash, email, name, role, lang, person_id, household_id, household_ok, group_id, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, name = excluded.name, household_ok = CASE WHEN excluded.household_id IS NULL THEN household_ok ELSE excluded.household_ok END, household_id = COALESCE(excluded.household_id, household_id), role = excluded.role, lang = excluded.lang, person_id = excluded.person_id, group_id = COALESCE(excluded.group_id, group_id), expires = excluded.expires`,
  hash(t), i.email, i.name, i.role, i.lang, i.person_id ?? null, i.household_id ?? null, i.household_ok ? 1 : 0, i.group_id ?? null, Date.now() + 14 * 864e5, Date.now());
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

/* ---------- households ---------- */
/** Removes households nobody is in or invited to, and requests of people who no longer have an account. */
function tidyHouseholds() {
  run('DELETE FROM household_links WHERE person_id NOT IN (SELECT person_id FROM users WHERE person_id IS NOT NULL)');
  run('DELETE FROM households WHERE id NOT IN (SELECT household_id FROM persons WHERE household_id IS NOT NULL UNION SELECT household_id FROM invites WHERE household_id IS NOT NULL UNION SELECT household_id FROM requests WHERE household_id IS NOT NULL)');
}
const newHousehold = (name, adminId) => {
  name = str(name, 60, 'no_name');
  if (get('SELECT 1 FROM households WHERE name = ?', name)) throw new Fail(409, 'household_taken');
  return Number(run('INSERT INTO households (name, admin_id) VALUES (?, ?)', name, adminId ?? null).lastInsertRowid);
};
/** The household chosen in a form: a new one by name, an existing one by id, or none. */
const pickHousehold = (b) => (b.newHousehold ? newHousehold(b.newHousehold) : get('SELECT id FROM households WHERE id = ?', +b.household || 0)?.id ?? null);
/** Others in the household who have an account, and people in it who have none. */
const housemates = (pid) => {
  const rest = all('SELECT p.id, u.id AS uid FROM persons p LEFT JOIN users u ON u.person_id = p.id WHERE p.household_id = ? AND p.id != ?', houseOf(pid) ?? 0, pid);
  return { accounts: rest.filter((p) => p.uid).map((p) => p.id), others: rest.filter((p) => !p.uid).map((p) => p.id) };
};
/** Moves someone into a household or out of theirs. The only person with an account takes along everyone who has none. */
function moveTo(pid, hid) {
  const old = houseOf(pid);
  if (old === hid) return;
  const { accounts, others } = housemates(pid), moved = [pid];
  if (old && hasLogin(pid) && !accounts.length) { if (hid) moved.push(...others); else if (others.length) bad('household_last'); }
  // Its admin is fixed before and after, so nobody becomes admin just by joining or coming back.
  const pin = (h) => run('UPDATE households SET admin_id = COALESCE(?, (SELECT id FROM users WHERE person_id = ?)) WHERE id = ?', headOf(h)?.id ?? null, h === hid ? pid : 0, h);
  if (hid && !get('SELECT 1 FROM households WHERE id = ? AND admin_id = (SELECT id FROM users WHERE person_id = ?)', hid, pid)) pin(hid);
  for (const p of moved) { run('UPDATE persons SET household_id = ? WHERE id = ?', hid, p); run('DELETE FROM household_links WHERE person_id = ?', p); }
  if (old) pin(old);
  // A connected calendar only stands for people of its owner's household.
  for (const c of old ? all('SELECT c.id, c.persons, u.person_id AS owner FROM calendars c JOIN users u ON u.id = c.user_id') : []) {
    const keep = (ps) => (moved.includes(c.owner) ? ps.filter((p) => p === c.owner || (hid && houseOf(p) === hid)) : houseOf(c.owner) === old ? ps.filter((p) => !moved.includes(p)) : ps);
    const ps = JSON.parse(c.persons), left = keep(ps);
    for (const r of all('SELECT * FROM event_people WHERE calendar_id = ?', c.id)) {
      const on = keep(JSON.parse(r.persons));
      if (on.length) run('UPDATE event_people SET persons = ? WHERE calendar_id = ? AND uid = ?', JSON.stringify(on), c.id, r.uid); else run('DELETE FROM event_people WHERE calendar_id = ? AND uid = ?', c.id, r.uid);
    }
    if (left.length !== ps.length) run('UPDATE calendars SET persons = ? WHERE id = ?', JSON.stringify(left.length ? left : [c.owner]), c.id);
  }
  tidyHouseholds();
}
/** Asks the household's admin. Someone who was invited there is in at once. */
function askHousehold(me, hid) {
  if (get("SELECT 1 FROM household_links WHERE household_id = ? AND person_id = ? AND kind = 'invite'", hid, me.person_id)) return moveTo(me.person_id, hid);
  run("DELETE FROM household_links WHERE person_id = ? AND kind = 'request'", me.person_id);
  run("INSERT INTO household_links VALUES (?, ?, 'request')", hid, me.person_id);
  const h = get('SELECT * FROM households WHERE id = ?', hid), u = headOf(hid);
  for (const a of u ? [u] : admins()) sendHouseholdRequest(a, h.name, actorName(me), me.email, cfg.baseUrl).catch((e) => console.error('Mail failed:', e.message));
}
const ownHousehold = (me) => { if (!me.household_id) missing(); if (!runsHousehold(me, me.household_id)) denied(); return get('SELECT * FROM households WHERE id = ?', me.household_id); };
function householdState(me, people) {
  const list = all('SELECT id, name FROM households ORDER BY name'), nameOf = (pid) => get('SELECT name FROM persons WHERE id = ?', pid)?.name || '';
  const links = all('SELECT l.*, h.name, p.name AS who, u.email FROM household_links l JOIN households h ON h.id = l.household_id JOIN persons p ON p.id = l.person_id JOIN users u ON u.person_id = p.id ORDER BY l.rowid');
  const own = list.find((h) => h.id === me.household_id), run2 = new Set(list.filter((h) => links.some((l) => l.household_id === h.id) && runsHousehold(me, h.id)).map((h) => h.id));
  return {
    households: list,
    household: own ? { ...own, head: headOf(own.id)?.person_id || 0, editable: runsHousehold(me, own.id),
      invited: links.filter((l) => l.kind === 'invite' && l.household_id === own.id && people.has(l.person_id)).map((l) => l.person_id) } : null,
    householdAsks: links.filter((l) => l.kind === 'request' && run2.has(l.household_id)).map((l) => { const m = housemates(l.person_id); return { household: l.household_id, title: l.name, person: l.person_id, who: l.who, email: l.email, with: m.accounts.length ? [] : m.others.map(nameOf) }; }),
    householdInvites: links.filter((l) => l.kind === 'invite' && l.person_id === me.person_id).map((l) => ({ id: l.household_id, title: l.name, by: nameOf(headOf(l.household_id)?.person_id ?? 0) })),
    householdRequest: links.filter((l) => l.kind === 'request' && l.person_id === me.person_id).map((l) => ({ id: l.household_id, title: l.name }))[0] || null,
  };
}
/** Someone without admin rights invited a new person: the admins of the site decide. Tells the user nothing about who has an account. */
function passOn(me, r, about) {
  const message = `${actorName(me)}: ${about}`, had = get('SELECT * FROM requests WHERE email = ?', r.email);
  if (had) run('UPDATE requests SET group_id = COALESCE(group_id, ?), household_id = COALESCE(household_id, ?) WHERE id = ?', r.group_id ?? null, r.household_id ?? null, had.id);
  else {
    run('INSERT INTO requests (email, name, message, lang, created, group_id, household_id) VALUES (?, ?, ?, ?, ?, ?, ?)', r.email, r.name, message, r.lang, Date.now(), r.group_id ?? null, r.household_id ?? null);
    for (const a of admins()) sendRequestNotice(a, { ...r, message }, `${cfg.baseUrl}/#members`).catch((e) => console.error('Mail failed:', e.message));
  }
  bump();
  return { asked: true };
}

const personInput = (b) => [str(b.name, 60, 'no_name'), COLORS.includes(b.color) ? b.color : nextColor(), STATES[b.state] ? b.state : '', b.school ? 1 : 0, b.works ? 1 : 0];
const calInput = (b, me) => {
  const persons = personIds(b.persons, allPeople());
  if (!isAdmin(me) && !persons.every((p) => mine(me, p))) denied();
  return [str(b.name, 80, 'no_name'), JSON.stringify(persons), impact(b.impact), share(b.share ?? 'house'), b.timed ? 1 : 0];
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
    return { kind: t.kind, email: t.email, name: p?.name || t.name, state: p?.state || '', lang: t.lang, title: settings().title, smtp: !!cfg.smtp,
      ...(t.household_id && !p ? { household: get('SELECT name FROM households WHERE id = ?', t.household_id)?.name, householdAsk: !t.household_ok && !!headOf(t.household_id) } : {}) };
  } },
  'POST /api/token/accept': { open: true, fn({ body, ip, res }) {
    if (!allow('tk' + ip, 40, 15)) slow();
    const t = findToken(body.token);
    if (t.kind === 'login') { run('DELETE FROM login_links WHERE hash = ?', t.hash); startSession(res, t.user_id); return { kind: 'login' }; }
    const name = str(body.name, 60, 'no_name'), state = STATES[body.state] ? body.state : '';
    let fresh = false;
    const id = tx(() => {
      let pid = t.person_id;
      if (pid && !get('SELECT 1 FROM users WHERE person_id = ?', pid)) run('UPDATE persons SET name = ?, state = ? WHERE id = ?', name, state, pid);
      else { pid = Number(run('INSERT INTO persons (name, color, state) VALUES (?, ?, ?)', name, nextColor(), state).lastInsertRowid); fresh = true; }
      const uid = Number(run('INSERT INTO users (email, role, lang, webauthn_id, person_id, created) VALUES (?, ?, ?, ?, ?, ?)', t.email, t.role, lang(body.lang), crypto.randomBytes(32).toString('base64url'), pid, Date.now()).lastInsertRowid);
      if (t.group_id) run('INSERT OR REPLACE INTO group_persons VALUES (?, ?, 0)', t.group_id, pid);
      // Into the household directly if its admin invited, otherwise that admin is asked now.
      if (fresh && t.household_id) { if (t.household_ok || !headOf(t.household_id)) moveTo(pid, t.household_id); else askHousehold({ person_id: pid, email: t.email }, t.household_id); }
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
    // device: the language of the device, only used for emails and only until the user chooses one
    if (body.lang) run(`UPDATE users SET lang = ?, lang_set = ? WHERE id = ?${body.device ? ' AND lang_set = 0' : ''}`, lang(body.lang), body.device ? 0 : 1, me.id);
    if (body.view) run('UPDATE users SET view = ? WHERE id = ?', JSON.stringify({ states: stateList(body.view.states), school: !!body.view.school, public: !!body.view.public, share: SHARES.includes(body.view.share) ? body.view.share : 'all', tour: TOUR.filter((k) => (Array.isArray(body.view.tour) ? body.view.tour : JSON.parse(me.view).tour || []).includes(k)) }), me.id);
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
    const x = { title, start: s, end: e, impact: impact(body.impact), share: share(body.share ?? (body.private ? 'house' : 'all')) }; // private: from a page still open since 1.2
    const id = tx(() => {
      const id = Number(run('INSERT INTO entries (title, start, end, impact, note, share, yearly, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', title, s, e, x.impact, str(body.note, 1000), x.share, body.yearly ? 1 : 0, me.id).lastInsertRowid);
      for (const p of ps) run('INSERT INTO entry_persons VALUES (?, ?)', id, p);
      logEntry(me, 'entry.add', { ...x, id }, ps);
      return id;
    });
    bump();
    return { id };
  } },
  'PUT /api/entries/:id': { fn({ me, id, body }) {
    const old = get('SELECT * FROM entries WHERE id = ?', +id) || missing(), had = entryPersons(old.id);
    if (!mayEditEntry(me, old, had)) denied();
    const can = nameable(me), title = str(body.title, 120, 'no_title'), [s, e] = range(body);
    const ps = assigned(me, assignLevel(me, old, had), had, [...personIds(body.persons, can), ...had.filter((p) => !can.has(p))]); // people this user cannot see stay on the entry
    // Others in the household may edit the date, but who sees it stays the choice of the people it belongs to.
    const x = { id: old.id, title, start: s, end: e, impact: impact(body.impact), share: ownsEntry(me, old, had) ? share(body.share ?? old.share) : old.share };
    tx(() => {
      run('UPDATE entries SET title = ?, start = ?, end = ?, impact = ?, note = ?, share = ?, yearly = ? WHERE id = ?', title, s, e, x.impact, str(body.note, 1000), x.share, body.yearly ? 1 : 0, old.id);
      run('DELETE FROM entry_persons WHERE entry_id = ?', old.id);
      for (const p of ps) run('INSERT INTO entry_persons VALUES (?, ?)', old.id, p);
      logEntry(me, 'entry.edit', x, ps); hush(x);
    });
    bump();
  } },
  'DELETE /api/entries/:id': { fn({ me, id }) {
    const old = get('SELECT * FROM entries WHERE id = ?', +id) || missing(), had = entryPersons(old.id);
    if (!mayEditEntry(me, old, had)) denied();
    tx(() => { run('DELETE FROM entries WHERE id = ?', old.id); logEntry(me, 'entry.delete', old, had); run('UPDATE activity SET entry_id = NULL WHERE entry_id = ?', old.id); });
    bump();
  } },
  /** Joining a date of someone in the household, leaving it, or putting others on it. */
  'POST /api/entries/:id/assign': { fn({ me, id, body }) {
    const e = get('SELECT * FROM entries WHERE id = ?', +id) || missing(), had = entryPersons(e.id), level = assignLevel(me, e, had), can = nameable(me);
    if (!level) denied();
    const ps = assigned(me, level, had, [...(Array.isArray(body.persons) ? [...new Set(body.persons)].filter((p) => can.has(p)) : []), ...had.filter((p) => !can.has(p))]);
    tx(() => {
      run('DELETE FROM entry_persons WHERE entry_id = ?', e.id);
      for (const p of ps) run('INSERT INTO entry_persons VALUES (?, ?)', e.id, p);
      logEntry(me, 'entry.edit', e, ps);
    });
    bump();
  } },
  'POST /api/entries/:id/share': { fn({ me, id, body }) {
    const e = get('SELECT * FROM entries WHERE id = ?', +id) || missing();
    if (!ownsEntry(me, e, entryPersons(e.id))) denied();
    tx(() => { run('UPDATE entries SET share = ? WHERE id = ?', share(body.share), e.id); hush({ ...e, share: body.share }); });
    bump();
  } },

  /* ----- connected calendars ----- */
  'POST /api/calendars': { async fn({ me, body }) {
    if (get('SELECT COUNT(*) AS n FROM calendars WHERE user_id = ?', me.id).n >= 20) bad('too_many_calendars');
    const v = calInput(body, me), file = typeof body.file === 'string';
    let url = null;
    if (!file) try { url = seal(normalizeUrl(body.url)); } catch (e) { bad(e.code || 'bad_url'); }
    const id = Number(run('INSERT INTO calendars (user_id, name, persons, impact, share, timed, url) VALUES (?, ?, ?, ?, ?, ?, ?)', me.id, ...v, url).lastInsertRowid);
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
    run('UPDATE calendars SET name = ?, persons = ?, impact = ?, share = ?, timed = ? WHERE id = ?', ...v, c.id);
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
  'POST /api/calendars/:id/share': { fn({ me, id, body }) {
    const c = ownCal(me, id), uid = str(body.uid, 300, 'bad_input');
    if (body.share === 'default') run('DELETE FROM event_shares WHERE calendar_id = ? AND uid = ?', c.id, uid);
    else run('INSERT INTO event_shares VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET share = excluded.share', c.id, uid, share(body.share));
    bump();
  } },

  /** The same for an event of a connected calendar in the household. Only people of that household can be on it. */
  'POST /api/calendars/:id/assign': { fn({ me, id, body }) {
    const c = get('SELECT c.*, u.person_id AS owner FROM calendars c JOIN users u ON u.id = c.user_id WHERE c.id = ?', +id) || missing(), uid = str(body.uid, 300, 'bad_input'), own = c.user_id === me.id;
    if (!get('SELECT 1 FROM events WHERE calendar_id = ? AND uid = ?', c.id, uid) || (!own && !mine(me, c.owner))) missing();
    const all0 = JSON.parse(c.persons), row = get('SELECT persons FROM event_people WHERE calendar_id = ? AND uid = ?', c.id, uid), had = row ? JSON.parse(row.persons) : all0;
    const lvl = get('SELECT share FROM event_shares WHERE calendar_id = ? AND uid = ?', c.id, uid)?.share || c.share, hidden = get("SELECT 1 FROM event_rules WHERE calendar_id = ? AND uid = ? AND impact = 'hidden'", c.id, uid);
    if (!own && (hidden || (lvl === 'me' && !had.includes(me.person_id)))) missing();
    const { house } = reach(me), wanted = Array.isArray(body.persons) ? [...new Set(body.persons)].filter((p) => house.has(p) || had.includes(p)) : [];
    const ps = assigned(me, own || heads(me) ? 'any' : 'self', had, wanted);
    if (ps.length === all0.length && ps.every((p) => all0.includes(p))) run('DELETE FROM event_people WHERE calendar_id = ? AND uid = ?', c.id, uid);
    else run('INSERT INTO event_people VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET persons = excluded.persons', c.id, uid, JSON.stringify(ps));
    bump();
  } },

  /* ----- people ----- */
  'POST /api/persons': { fn({ me, body }) {
    if (!isAdmin(me) && !me.household_id) bad('need_household');
    if (get('SELECT COUNT(*) AS n FROM persons').n >= 500) slow();
    const v = personInput(body), id = tx(() => Number(run('INSERT INTO persons (name, color, state, school, works, household_id) VALUES (?, ?, ?, ?, ?, ?)', ...v, isAdmin(me) ? pickHousehold(body) : me.household_id).lastInsertRowid));
    bump();
    return { id };
  } },
  'PUT /api/persons/:id': { fn({ me, id, body }) {
    const p = get('SELECT * FROM persons WHERE id = ?', +id) || missing();
    if (!isAdmin(me) && !mine(me, p.id)) denied();
    const v = personInput(body);
    tx(() => {
      run('UPDATE persons SET name = ?, color = ?, state = ?, school = ?, works = ? WHERE id = ?', ...v, p.id);
      // People with an account decide about their household themselves, the others can be moved by an admin.
      if (isAdmin(me) && !hasLogin(p.id) && ('household' in body || body.newHousehold)) moveTo(p.id, pickHousehold(body));
    });
    bump();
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
      tidyHouseholds();
    });
    bump();
  } },

  /* ----- households ----- */
  'POST /api/household': { fn({ me, body }) {
    if (!me.person_id) denied();
    if (!allow('hn' + me.id, 20, 60)) slow();
    tx(() => moveTo(me.person_id, newHousehold(body.name, me.id)));
    bump();
  } },
  /** Rename, or hand over to another member with an account. */
  'PUT /api/household': { fn({ me, body }) {
    const h = ownHousehold(me);
    if ('name' in body) {
      const name = str(body.name, 60, 'no_name');
      if (get('SELECT 1 FROM households WHERE name = ? AND id != ?', name, h.id)) throw new Fail(409, 'household_taken');
      run('UPDATE households SET name = ? WHERE id = ?', name, h.id);
    }
    if ('head' in body) {
      const u = get('SELECT u.id FROM users u JOIN persons p ON p.id = u.person_id WHERE p.id = ? AND p.household_id = ?', +body.head, h.id) || missing();
      run('UPDATE households SET admin_id = ? WHERE id = ?', u.id, h.id);
    }
    bump();
  } },
  'POST /api/household/leave': { fn({ me }) { if (!me.household_id) missing(); tx(() => moveTo(me.person_id, null)); bump(); } },
  'DELETE /api/household/members/:id': { fn({ me, id }) {
    const h = ownHousehold(me);
    if (+id === me.person_id || houseOf(+id) !== h.id || !hasLogin(+id)) missing();
    tx(() => moveTo(+id, null)); bump();
  } },
  /** A known person, or anyone by email. */
  'POST /api/household/invite': { async fn({ me, body }) {
    const h = ownHousehold(me);
    if (!allow('hi' + me.id, 30, 60)) slow();
    let u;
    if (body.person) u = (reach(me).people.has(+body.person) && get('SELECT * FROM users WHERE person_id = ?', +body.person)) || missing();
    else {
      const email = mail(body.email), name = str(body.name, 60, 'no_name'), l = lang(body.lang);
      u = get('SELECT * FROM users WHERE email = ?', email);
      if (!u?.person_id) return isAdmin(me) ? issueInvite({ email, name, role: 'member', lang: l, household_id: h.id, household_ok: 1 }, actorName(me)) : passOn(me, { email, name, lang: l, household_id: h.id }, h.name);
    }
    if (houseOf(u.person_id) === h.id) return { asked: true };
    if (get("SELECT 1 FROM household_links WHERE household_id = ? AND person_id = ? AND kind = 'request'", h.id, u.person_id)) tx(() => moveTo(u.person_id, h.id)); // both want it
    else if (run("INSERT OR IGNORE INTO household_links VALUES (?, ?, 'invite')", h.id, u.person_id).changes) sendHouseholdInvite(u, h.name, actorName(me), cfg.baseUrl).catch((e) => console.error('Mail failed:', e.message));
    bump();
    return { asked: true };
  } },
  'DELETE /api/household/invites/:id': { fn({ me, id }) { run("DELETE FROM household_links WHERE household_id = ? AND person_id = ? AND kind = 'invite'", ownHousehold(me).id, +id); bump(); } },
  /** The admin's answer to a request. */
  'POST /api/household/requests/:id': { fn({ me, id, body }) {
    const r = get("SELECT * FROM household_links WHERE household_id = ? AND person_id = ? AND kind = 'request'", +body.household || 0, +id) || missing();
    if (!runsHousehold(me, r.household_id)) missing();
    tx(() => { if (body.join) moveTo(r.person_id, r.household_id); else run('DELETE FROM household_links WHERE household_id = ? AND person_id = ?', r.household_id, r.person_id); });
    bump();
  } },
  'DELETE /api/household/request': { fn({ me }) { run("DELETE FROM household_links WHERE person_id = ? AND kind = 'request'", me.person_id ?? 0); bump(); } },
  'POST /api/households/:id/join': { fn({ me, id }) {
    if (!me.person_id) denied();
    const h = get('SELECT id FROM households WHERE id = ?', +id) || missing();
    if (h.id === me.household_id) return;
    if (!allow('hr' + me.id, 10, 60)) slow();
    tx(() => askHousehold(me, h.id)); bump();
  } },
  'POST /api/households/:id/answer': { fn({ me, id, body }) {
    const r = get("SELECT * FROM household_links WHERE household_id = ? AND person_id = ? AND kind = 'invite'", +id, me.person_id ?? 0) || missing();
    tx(() => { if (body.join) moveTo(r.person_id, r.household_id); else run('DELETE FROM household_links WHERE household_id = ? AND person_id = ?', r.household_id, r.person_id); });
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
    if (isAdmin(me)) return issueInvite({ email, name, role: 'member', lang: l, group_id: g.id }, actorName(me));
    return passOn(me, { email, name, lang: l, group_id: g.id }, g.title);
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
    const i = { email: mail(body.email), name: p?.name || str(body.name, 60, 'no_name'), role: body.role === 'admin' ? 'admin' : 'member', lang: lang(body.lang), person_id: p?.id, group_id: get('SELECT id FROM groups WHERE id = ?', +body.group || 0)?.id };
    if (get('SELECT 1 FROM users WHERE email = ?', i.email)) bad('already_member');
    // The household's own admin has to agree, unless the invitation came from there.
    if (!p) { i.household_id = tx(() => pickHousehold(body)); i.household_ok = !!i.household_id && (runsHousehold(me, i.household_id) || !!get('SELECT 1 FROM requests WHERE email = ? AND household_id = ?', i.email, i.household_id)); }
    const r = await issueInvite(i, actorName(me));
    run('DELETE FROM requests WHERE email = ?', i.email); bump();
    return r;
  } },
  'POST /api/admin/invites/:id/resend': { admin: true, fn: ({ me, id }) => issueInvite(get('SELECT * FROM invites WHERE id = ?', +id) || missing(), actorName(me)) },
  'DELETE /api/admin/invites/:id': { admin: true, fn({ id }) { run('DELETE FROM invites WHERE id = ?', +id); tidyHouseholds(); bump(); } },
  'DELETE /api/admin/requests/:id': { admin: true, fn({ id }) { run('DELETE FROM requests WHERE id = ?', +id); tidyHouseholds(); bump(); } },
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
    run('DELETE FROM users WHERE id = ?', u.id); tidyHouseholds(); bump();
  } },
  'POST /api/admin/testmail': { admin: true, async fn({ me }) {
    if (!cfg.smtp) bad('no_smtp');
    try { await sendTest(me); } catch (e) { console.error('Mail failed:', e); return { error: String(e.message).slice(0, 300) }; }
    return {};
  } },
};
