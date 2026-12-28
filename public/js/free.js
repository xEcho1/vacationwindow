// Free periods: the settings above the calendar, the green days, and the best dates shown for a tapped day.
import { h, waLink } from './ui.js';
import { t, plural, rangeText } from './i18n.js';
import { parts, today, isWeekend } from './shared/dates.js';
import { busyMap, spans } from './shared/busy.js';
import { isPublicHoliday, abbr } from './shared/holidays.js';
import { suggest, schoolRanges } from './shared/suggest.js';
import { S, ui, person, changed, remember, recall, households, at, shareUrl } from './store.js';
import { openProposal } from './panels.js';

function search() {
  if (!ui.search) {
    const kids = S.data.persons.some((p) => p.school && p.state), old = recall('search-' + S.group?.id) || {};
    ui.search = { min: old.min || 9, school: old.school || (kids ? 'only' : 'any'), role: old.role || {} };
  }
  return ui.search;
}
const role = (id) => search().role[id] || 'must';
const freeOn = () => (ui.free ??= recall('free') !== false);
const coming = () => S.data.persons.filter((p) => role(p.id) !== 'out');
function schoolStates(rule = search().school) { // the states of the school children who come along, otherwise the displayed ones
  const kids = S.data.persons.filter((p) => p.school && p.state && role(p.id) !== 'out').map((p) => p.state);
  return rule === 'only' && kids.length ? [...new Set(kids)] : S.data.me.view.states;
}

/**
 * day -> { kind, missing, start, end } for stretches of at least the chosen length.
 * 'free': nobody who comes along has anything, not even something movable. Only these days are green.
 * 'almost': everyone who must come could, but something would have to be moved or a "nice to have" person is busy;
 *           or exactly one person who must come is missing (then missing holds that person).
 */
export function freePeriods(from, to) {
  const out = new Map(), s = search(), all = coming().map((p) => p.id), need = all.filter((id) => role(id) === 'must'), must = need.length ? need : all;
  if (!freeOn() || !all.length) return out;
  const a = Math.max(today(), from - 40), b = to + 40; // look past New Year, so stretches across it count in full
  if (b < a) return out;
  const busy = busyMap(spans(S.data, a, b), all, a, b), codes = s.school === 'any' ? [] : schoolStates();
  const off = codes.map((c) => { const x = new Set(); for (const r of schoolRanges(S.data, c)) for (let d = Math.max(r.start, a); d <= Math.min(r.end, b); d++) x.add(d); return x; });
  const season = (d) => (s.school === 'only' ? codes.every((c, i) => off[i].has(d) || isWeekend(d) || isPublicHoliday(d, c)) : !off.some((x) => x.has(d)));
  const runs = (ok, put) => {
    let start = a;
    for (let d = a; d <= b + 1; d++) if (d > b || !season(d) || !ok(d - a)) {
      if (d - start >= s.min) for (let k = start; k < d; k++) put(k, start, d - 1);
      start = d + 1;
    }
  };
  runs((i) => all.every((id) => busy.get(id)[i] < 2), (d, start, end) => out.set(d, { kind: 'free', missing: 0, start, end }));
  runs((i) => must.every((id) => busy.get(id)[i] < 3), (d, start, end) => { if (!out.has(d)) out.set(d, { kind: 'almost', missing: 0, start, end }); });
  // With fewer than three people, "one is missing" would leave nobody to travel with.
  if (must.length > 2) for (const one of must) runs((i) => must.every((id) => id === one || busy.get(id)[i] < 3), (d, start, end) => {
    const old = out.get(d);
    if (!old || (old.missing && old.end - old.start < end - start)) out.set(d, { kind: 'almost', missing: one, start, end });
  });
  return out;
}
/** True if someone who comes along has to take this day off work. */
export function needsLeave() {
  const states = [...new Set(coming().filter((p) => p.works).map((p) => p.state || ''))];
  return (d) => !isWeekend(d) && states.some((c) => !isPublicHoliday(d, c));
}

/* ---------- settings above the calendar ---------- */
const LENGTHS = [3, 4, 5, 7, 9, 10, 12, 14, 16, 21, 28];
export function freeBar() {
  const s = search(), cyc = { must: 'optional', optional: 'out', out: 'must' };
  const redraw = () => { remember('search-' + S.group?.id, s); remember('free', ui.free); ui.mark = null; changed.mark(); };
  const min = h('select', { onchange: (e) => { const n = +e.target.value; ui.free = n > 0; if (n) s.min = n; redraw(); } },
    [...new Set([...LENGTHS, s.min])].sort((a, b) => a - b).map((n) => h('option', { value: n, selected: freeOn() && n === s.min }, t('days', { n }))), h('option', { value: 0, selected: !freeOn() }, t('freeOff')));
  const school = h('select', { onchange: (e) => { s.school = e.target.value; redraw(); } }, ['any', 'only', 'avoid'].map((v) => h('option', { value: v, selected: v === s.school })));
  const sum = h('summary');
  const label = () => {
    for (const o of school.options) { const c = o.value === 'any' ? [] : schoolStates(o.value); o.textContent = t(o.value) + (c.length && c.length < 4 ? ` (${c.map(abbr).join(', ')})` : ''); }
    sum.textContent = `${t('whoCome')} ${S.data.persons.filter((p) => role(p.id) !== 'out').length} / ${S.data.persons.length}`;
  };
  label();
  const names = households().map(([, ps]) => ps.map((p) => {
    const b = h('button', { type: 'button', '--c': p.color, onclick: () => { s.role = { ...s.role, [p.id]: cyc[role(p.id)] }; paint(); label(); redraw(); } }, p.name);
    const paint = () => { const r = role(p.id); b.className = 'role ' + r; b.setAttribute('aria-label', `${p.name}: ${t(r)}`); b.title = t(r); };
    paint();
    return b;
  }));
  return h('div.freebar',
    h('label', h('span', t('freeFrom')), min), h('label', h('span', t('schoolRule')), school),
    h('details', { open: !!ui.searchOpen, ontoggle: (e) => { ui.searchOpen = e.target.open; } }, sum,
      h('small', t('whoComeH')), h('ul.rolekey', ['must', 'optional', 'out'].map((r) => h('li', h('i.role', { class: r, 'aria-hidden': 'true' }), t(r)))), h('div.roles', names)));
}

/* ---------- best dates for a tapped day ---------- */
export const kindText = (p) => (p.kind === 'free' ? t('allFree') : p.missing ? t('misses', { n: person(p.missing).name }) : t('almost'));
const leaveText = (r) => (!r.hasWorkers ? '' : r.leaveMin !== r.leaveMax ? t('leaveR', { a: r.leaveMin, b: r.leaveMax }) : r.leaveMax ? plural('leave', r.leaveMax) : t('leave0'));
const notes = (r) => [
  ...r.conflicts.map((c) => `${t('misses', { n: person(c.id).name })} (${t('ofDays', { n: c.days, m: r.len })})`),
  r.moves.length ? t('wouldMove', { n: r.moves.map((c) => person(c.id).name).join(', ') }) : '',
].filter(Boolean);

export function periodBlock(d, close) {
  const p = freePeriods(d, d).get(d);
  if (!p) return null;
  const s = search(), ids = (r) => coming().filter((x) => role(x.id) === r).map((x) => x.id), must = ids('must'), optional = ids('optional');
  const list = suggest(S.data, { from: p.start, to: p.end, include: d, min: s.min, must: must.length ? must : optional, optional, school: s.school, schoolStates: s.school === 'any' ? [] : schoolStates(), limit: 3 });
  return h('section.period',
    h('h3', h('span.badge', { class: p.kind === 'free' ? 'allfree' : 'nearly' }, kindText(p)), h('span', `${rangeText(p.start, p.end, true)}, ${t('days', { n: p.end - p.start + 1 })}`)),
    list.length > 0 && h('p.dim', t('bestDates')),
    h('ol.wins', list.map((r) => {
      const n = notes(r), facts = [t('days', { n: r.len }), leaveText(r)].filter(Boolean).join(', ');
      const text = `${t('shareWindow')}: ${rangeText(r.start, r.end, true)}\n${facts}\n${n.length ? n.join('\n') : t('allFree')}\n${shareUrl(at(parts(r.start).y))}`;
      return h('li', h('b', rangeText(r.start, r.end)), h('span', facts), n.map((x) => h('span.warn', x)),
        h('div.acts', waLink(text, t('shareShort'), 'quiet slim'),
          h('button.quiet.slim', { type: 'button', onclick: () => { close(); ui.mark = { start: r.start, end: r.end }; changed.mark(true); } }, t('showIn')),
          h('button.slim', { type: 'button', onclick: () => { close(); openProposal(r, [...new Set([...must, ...optional])]); } }, t('toVote'))));
    })));
}
