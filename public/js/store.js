import { api } from './api.js';
import { today, parts, toDay, ymd } from './shared/dates.js';
import { publicHolidays, SHORT } from './shared/holidays.js';
import { spans } from './shared/busy.js';
import { schoolRanges } from './shared/suggest.js';
import { pick, lang, setLang, deviceLang } from './i18n.js';

export const S = {
  all: null,   // what the server sent
  data: null,  // the part of it that belongs to the open group, or all of it on the main page and in the setup
  group: null, // the open group
};
const now = parts(today());
export const ui = {                       // what this browser currently shows
  year: now.m === 11 ? now.y + 1 : now.y, // in December everyone plans the next year
  view: 'year', mark: null, search: null,
};
const listeners = new Set();
export const onChange = (f) => listeners.add(f);
export const offChange = (f) => listeners.delete(f);
/** The data of one group: its people, their dates, its votes. Trips of the user's other groups count as dates. */
export function scope(g) {
  const a = S.all;
  if (!g) return a;
  const has = new Set(g.persons), part = (x) => ({ ...x, all: x.persons, persons: x.persons.filter((p) => has.has(p)) });
  const trips = a.proposals.filter((p) => p.group !== g.id && p.status === 'fixed').map((p) => ({ id: 0, src: 'trip', title: p.title, note: '', start: p.start, end: p.end, impact: 'blocked', yearly: false, editable: false,
    persons: p.persons.filter((x) => p.votes[x] !== 'no'), of: a.groups.find((x) => x.id === p.group)?.title }));
  return { ...a, persons: a.persons.filter((p) => has.has(p.id)), entries: [...a.entries, ...trips].map(part).filter((e) => e.persons.length), proposals: a.proposals.filter((p) => p.group === g.id),
    activity: a.activity.filter((x) => (x.group ? x.group === g.id : x.persons.some((p) => has.has(p)))), sharedUpTo: g.sharedUpTo };
}
export function openGroup(id) {
  const g = S.all.groups.find((x) => x.id === id) || null;
  if (g?.id !== S.group?.id) { ui.mark = null; ui.search = null; }
  S.group = g; S.data = scope(g);
}
/** Runs f as if this group were open, to show it on the main page. */
export function inGroup(g, f) {
  const keep = [S.group, S.data, ui.search];
  S.group = g; S.data = scope(g); ui.search = null;
  try { return f(); } finally { [S.group, S.data, ui.search] = keep; }
}
/** Address of a page of the open group, for links and for sharing. */
export const at = (page) => (S.group ? `g-${S.group.id}${page ? '-' + page : ''}` : '');
export const shareUrl = (hash) => `${S.all.baseUrl}/${hash ? '#' + hash : ''}`;
export const changed = () => listeners.forEach((f) => f());

/** The language chosen in the account, on every device. Until someone chooses one it is the language of the device. */
let told = false;
function useLang(me) {
  if (me.langSet) { setLang(me.lang); return; }
  let l = null; try { l = localStorage.getItem('uf-lang'); } catch { /* optional */ }
  setLang(l || deviceLang());
  if (told || (!l && me.lang === lang)) return;
  told = true; // chosen before signing in, or only the language for emails
  api('POST', '/me', l ? { lang } : { lang, device: true }).catch(() => { told = false; });
}

export async function refresh(force) {
  const d = await api('GET', '/state' + (S.all && !force ? '?rev=' + S.all.rev : ''));
  if (d.same) return false;
  S.all = d; openGroup(S.group?.id);
  useLang(d.me);
  shorts = null;
  changed();
  return true;
}
/** Sends a change and loads the new state. */
export async function act(method, path, body) { const r = await api(method, path, body); await refresh(true); return r; }

export const person = (id) => S.all.persons.find((p) => p.id === id);
export const names = (ids) => S.all.persons.filter((p) => ids.includes(p.id)).map((p) => p.name).join(', ');
/** People grouped by household. */
export function households(list = S.data.persons) {
  const m = new Map();
  for (const p of list) { const k = p.household || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(p); }
  return [...m];
}

let shorts = null; // unique two-letter abbreviations
export function short(id) {
  if (!shorts) {
    shorts = new Map(); const used = new Set();
    for (const p of S.all.persons) {
      const words = p.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean), L = [...words.join('')];
      const tries = words.length > 1 ? [([...words[0]][0] + [...words.at(-1)][0]).toUpperCase()] : [];
      tries.push(...L.slice(1).map((c) => L[0].toUpperCase() + c.toLowerCase()));
      for (let i = 2; i < 100; i++) tries.push((L[0] || '?').toUpperCase() + i);
      const s = tries.find((x) => !used.has(x)) || '?';
      used.add(s); shorts.set(p.id, s);
    }
  }
  return shorts.get(id) || '?';
}

/** Everyone's entries between two days. */
export const shown = (from, to) => spans(S.data, from, to).filter((s) => s.persons.length);

const range = (a, b, f) => { for (let d = a; d <= b; d++) f(d); };
/** School holidays only show while they matter: not when the setting above the calendar is "Any time". */
export const showSchool = () => S.data.me.view.school && !(S.data.persons.length && ui.search?.school === 'any');
/** Public and school holidays for the chosen federal states: day -> { pub:[], school:[] } */
export function calendarInfo(from, to) {
  const v = S.data.me.view, out = new Map();
  const on = (d) => out.get(d) || out.set(d, { pub: [], school: [] }).get(d);
  if (v.public) for (let y = parts(from).y; y <= parts(to).y; y++) for (const p of publicHolidays(y)) {
    if (p.day < from || p.day > to) continue;
    const full = p.states ? v.states.filter((s) => p.states.includes(s)) : null, part = v.states.filter((s) => p.partial.includes(s));
    if (!p.states || full.length || part.length) on(p.day).pub.push({ name: pick(p), short: SHORT[p.de] ? pick({ de: SHORT[p.de][0], en: SHORT[p.de][1] }) : pick(p), states: p.states ? full : null, partial: part });
  }
  if (showSchool()) for (const s of v.states) for (const r of schoolRanges(S.data, s)) range(Math.max(r.start, from), Math.min(r.end, to), (d) => on(d).school.push({ state: s, name: pick(r) }));
  return out;
}
/** School holidays per state that touch a span, for the text below a month. */
export function schoolIn(from, to) {
  const v = S.data.me.view;
  return showSchool() ? v.states.map((s) => [s, schoolRanges(S.data, s).filter((r) => r.start <= to && r.end >= from).map((r) => ({ ...r, start: Math.max(r.start, from), end: Math.min(r.end, to) }))]).filter((x) => x[1].length) : [];
}
export const vacations = (from, to) => S.data.proposals.map((p) => ({ ...p, a: toDay(p.start), b: toDay(p.end) })).filter((p) => p.a <= to && p.b >= from);
export const yearSpan = (y) => [ymd(y, 0, 1), ymd(y, 11, 31)];
export const remember = (k, v) => { try { localStorage.setItem('uf-' + k, JSON.stringify(v)); } catch { /* private mode */ } };
export const recall = (k) => { try { return JSON.parse(localStorage.getItem('uf-' + k)); } catch { return null; } };
