import { h, dialog, field, check, choice, form, toast, waLink, ask, guard, icon } from './ui.js';
import { t, fullDate, rangeText, shortRange } from './i18n.js';
import { toDay, toIso, today } from './shared/dates.js';
import { busyMap } from './shared/busy.js';
import { abbr } from './shared/holidays.js';
import { periodBlock } from './free.js';
import { S, ui, changed, act, person, shown, calendarInfo, households, short, names, at, shareUrl } from './store.js';

export const chip = (id, full) => { const p = person(id); return p && h('span.pc', { '--c': p.color, title: p.name }, full ? p.name : short(id)); };
export const chips = (ids, full) => h('span.pcs', ids.slice(0, 12).map((i) => chip(i, full)), ids.length > 12 && h('em', '+' + (ids.length - 12)));
/** Says how an entry counts, in the same patterns as the calendar. */
export const badge = (kind) => h('span.badge', { class: kind }, t(kind));
export const titleOf = (s) => s.title || t('busy');

/** The user and their household. */
export const mine = () => S.all.persons.filter((p) => p.id === S.all.me.person || (S.all.me.household && p.household === S.all.me.household)).map((p) => p.id);
/** People the user answers for: themselves, and whoever in their household has no account. */
export const answersFor = () => mine().filter((id) => id === S.all.me.person || !person(id).login);

/** Checkboxes for people, grouped by household. */
export function peoplePicker(selected, legend, hint, allowed = () => true, from = S.data.persons) {
  const set = new Set(selected), el = h('fieldset.people', h('legend', legend), hint && h('small', hint));
  const boxes = new Map();
  const sync = () => { for (const [id, b] of boxes) b.checked = set.has(id); };
  for (const [name, list] of households(from)) {
    const ps = list.filter(allowed);
    if (!ps.length) continue;
    el.append(h('div.hh', name && ps.length > 1 && h('button.hhn', { type: 'button', onclick: () => { const on = !ps.every((p) => set.has(p.id)); ps.forEach((p) => (on ? set.add(p.id) : set.delete(p.id))); sync(); } }, name),
      ps.map((p) => { const b = h('input', { type: 'checkbox', checked: set.has(p.id), onchange: () => (b.checked ? set.add(p.id) : set.delete(p.id)) }); boxes.set(p.id, b); return h('label.pick', { '--c': p.color }, b, h('span', p.name)); })));
  }
  el.get = () => [...set];
  return el;
}

export function dateFields(a, b) {
  const s = h('input', { type: 'date', value: toIso(a), required: true }), e = h('input', { type: 'date', value: toIso(b), required: true });
  let len = b - a;
  s.addEventListener('change', () => { if (s.value) e.value = toIso(toDay(s.value) + len); }); // moving the start keeps the length
  e.addEventListener('change', () => { if (s.value && e.value) len = Math.max(0, toDay(e.value) - toDay(s.value)); });
  return { el: h('div.two', field(t('from'), s), field(t('to'), e)), get: () => ({ start: s.value, end: e.value }) };
}

export const entryText = (e, a = toDay(e.start), b = toDay(e.end)) => `${e.private ? t('privEntry') : e.title}: ${rangeText(a, b, true)} (${names(e.all || e.persons)})\n${shareUrl(at(e.start.slice(0, 4)))}`;

export function openEntry(entry, preset = {}) {
  const me = S.data.me, d0 = preset.start ?? today();
  const e = entry || { title: '', start: toIso(d0), end: toIso(preset.end ?? d0), impact: 'blocked', persons: me.person ? [me.person] : [], note: '', yearly: false, private: false };
  dialog(t(entry ? 'editEntry' : 'addEntry'), (close) => {
    const title = h('input', { type: 'text', value: e.title, maxlength: 120, placeholder: t('titlePh'), autocomplete: 'off' });
    const dates = dateFields(toDay(e.start), toDay(e.end)), own = mine(), group = new Set([...S.data.persons.map((p) => p.id), ...own]), known = e.all || e.persons;
    const from = S.all.persons.filter((p) => group.has(p.id) || known.includes(p.id)), who = peoplePicker(known, t('who'), from.length > 1 && t('whoHint'), undefined, from);
    const imp = choice(t('impact'), ['blocked', 'movable', 'info'].map((k) => [k, t(k), t(k + 'H')]), e.impact, null, 'imp');
    const yearly = check(t('yearly'), e.yearly), priv = check(t('priv'), e.private, t('privH')), note = h('textarea', { rows: 2, maxlength: 1000, value: e.note });
    return form([field(t('title'), title), dates.el, who, imp, yearly, priv, field(t('note'), note)], t('save'), async () => {
      const b = { title: title.value, ...dates.get(), persons: who.get(), impact: imp.value, yearly: yearly.input.checked, private: priv.input.checked, note: note.value };
      await act(entry ? 'PUT' : 'POST', '/entries' + (entry ? '/' + entry.id : ''), b);
      close();
      toast(t('saved'), waLink(entryText(b), t('shareShort')));
    }, entry && [h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (!(await ask(t('delEntryQ', { n: e.title }), t('del')))) return; await act('DELETE', '/entries/' + entry.id); close(); toast(t('deleted')); }) }, t('del')), waLink(entryText(e), t('shareShort'))]);
  });
}

/** What an appointment's page shows under its name: people, dates, how it counts. */
function details(s, close) {
  const e = s.ref, trip = s.kind === 'vacation', going = trip ? e.persons.filter((p) => e.votes[p] !== 'no') : e.persons;
  return [
    h('p', chips(going, true)),
    h('p.big', rangeText(s.start, s.end, true)),
    h('p.how', badge(trip ? 'fixed' : e.impact), !trip && t(e.impact + 'H')),
    e.note && h('p', e.note),
    e.src === 'cal' && h('p.dim', t('fromCal')),
    e.src === 'trip' && h('p.dim', e.of ? t('ofGroup', { t: e.of }) : t('otherTrip')),
    e.cal ? field(t('ruleQ'), h('select', { onchange: guard(async (x) => { await act('POST', `/calendars/${e.cal}/rule`, { uid: e.uid, impact: x.target.value }); close(); toast(t('saved')); }) },
      [['', '–'], ['default', t('ruleDefault')], ['blocked', t('blocked')], ['movable', t('movable')], ['info', t('info')], ['hidden', t('ruleHidden')]].map(([v, l]) => h('option', { value: v, disabled: !v, selected: v === (e.hidden ? 'hidden' : '') }, l)))) : null,
  ];
}

/** Shows the appointment's name on a band in the colour it has in the calendar. Several people share the neutral petrol. */
const named = (d, s) => { d.classList.add('named'); if (s.kind !== 'vacation' && s.ref.persons.length === 1) d.style.setProperty('--hc', person(s.ref.persons[0]).color); };

/** Opens an entry, an imported event or an agreed vacation. */
export function openSpan(s) {
  if (s.kind === 'vacation') location.hash = 'p-' + s.ref.id;
  else if (s.ref.editable) openEntry(s.ref);
  else named(dialog(titleOf(s), (close) => details(s, close), 'small'), s);
}

export const spanRow = (s, before) => h('li', h('button.row', { type: 'button', class: (s.ref.hidden ? 'hid ' : '') + s.impact, onclick: () => { before?.(); openSpan(s); } },
  h('span.rt', h('b', titleOf(s)), chips(s.persons, true), h('small', s.start === s.end ? shortRange(s.start, s.end) : rangeText(s.start, s.end))), badge(s.kind === 'vacation' ? 'fixed' : s.impact)));

/** One appointment on the day: its own page, headed by its name. None or several: the day, with a list. */
export function openDay(d) {
  if (ui.mark && (d < ui.mark.start || d > ui.mark.end)) { ui.mark = null; changed.mark(); }
  const list = shown(d, d), one = list.length === 1 ? list[0] : null;
  const box = dialog(one ? titleOf(one) : fullDate(d), (close) => {
    const inf = calendarInfo(d, d).get(d), people = S.data.persons, busy = busyMap(list, people.map((p) => p.id), d, d);
    const free = people.filter((p) => busy.get(p.id)[0] < 2);
    const day = [
      inf?.pub.map((p) => h('p.pubt', p.name + (p.states ? ` (${[...p.states.map(abbr), ...p.partial.map((s) => `${abbr(s)} ${t('partial')}`)].join(', ')})` : ''))),
      inf?.school.length ? h('p.scht', t('holidaysIn') + ': ' + [...new Set(inf.school.map((x) => abbr(x.state)))].join(', ')) : null,
    ];
    const who = list.length > 0 && people.length > 0 && h('p', h('b', t('freeAre') + ': '), free.length === people.length ? t('allFree') : free.length ? free.map((p) => p.name).join(', ') : t('nobodyFree'));
    const add = h('button', { type: 'button', class: one ? '' : 'main', onclick: () => { close(); openEntry(null, { start: d }); } }, icon('plus'), t('addEntry'));
    if (one) return [
      details(one, close),
      h('section.onday', h('h3', fullDate(d)), day, who),
      periodBlock(d, close),
      h('div.acts', add, (one.ref.editable || one.kind === 'vacation') && h('button.main', { type: 'button', onclick: () => { close(); openSpan(one); } }, t(one.kind === 'vacation' ? 'votes' : 'edit'))),
    ];
    const period = periodBlock(d, close);
    return [day, list.length ? h('ul.rows', list.map((s) => spanRow(s, close))) : !period && h('p.dim', t('dayEmpty')), who, period, h('div.acts', add)];
  });
  if (one) named(box, one);
}
