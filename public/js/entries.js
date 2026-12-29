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

/** Who sees what a date is. The household only appears for people who are in one. */
export const shareLevels = (now) => ['all', 'house', 'me'].filter((k) => k !== 'house' || k === now || S.all.me.household);
const SHARE_HINT = { all: 'shareAllH', house: 'shareHouseH', me: 'shareMeH' };
export function shareChoice(value) {
  const line = h('p.dim.phoneonly', t(SHARE_HINT[value])); // narrow screens have no room for the hints in the buttons
  const el = choice(t('shareQ'), shareLevels(value).map((k) => [k, t('share.' + k), t(SHARE_HINT[k])]), value, (k) => { line.textContent = t(SHARE_HINT[k]); el.onpick?.(); }, 'imp');
  el.append(line);
  return el;
}
/** The same as a list that saves at once. e: an own entry, or an event from one of the user's calendars. */
export function shareSelect(e, after) {
  const cal = e.src === 'cal' && S.all.calendars.find((c) => c.id === e.cal), now = cal && !e.shareSet ? 'default' : e.share;
  return h('select', { 'aria-label': t('shareQ'), onchange: guard(async (x) => {
    await act('POST', cal ? `/calendars/${cal.id}/share` : `/entries/${e.id}/share`, { uid: e.uid, share: x.target.value });
    toast(t('saved')); after?.();
  }) }, cal && h('option', { value: 'default', selected: now === 'default' }, t('shareCal', { s: t('share.' + cal.share) })), shareLevels(e.share).map((k) => h('option', { value: k, selected: k === now }, t('share.' + k))));
}

/** Checkboxes for people. Every household is a block, the checkbox in its header stands for all of its members. */
export function peoplePicker(selected, legend, hint, allowed = () => true, from = S.data.persons, locked = () => false) {
  const set = new Set(selected), el = h('fieldset.people', h('legend', legend), hint && h('small', hint));
  const syncs = [], sync = () => syncs.forEach((f) => f());
  const pick = (p) => {
    const b = h('input', { type: 'checkbox', disabled: locked(p), onchange: () => { if (b.checked) set.add(p.id); else set.delete(p.id); sync(); } });
    syncs.push(() => { b.checked = set.has(p.id); });
    return h('label.pick', { '--c': p.color }, b, h('span', p.name));
  };
  const block = (name, ps) => {
    const free = ps.filter((p) => !locked(p)), count = h('small'), on = () => ps.filter((p) => set.has(p.id)).length;
    const all = h('input', { type: 'checkbox', disabled: !free.length, onchange: () => { const add = !free.every((p) => set.has(p.id)); for (const p of free) if (add) set.add(p.id); else set.delete(p.id); sync(); } });
    syncs.push(() => { all.checked = on() === ps.length; all.indeterminate = on() > 0 && on() < ps.length; count.textContent = t('someOf', { a: on(), n: ps.length }); });
    return h('div.hh', h('label.hhn', all, h('b', name), count), h('div', ps.map(pick)));
  };
  const blocks = [], single = [];
  for (const [name, list] of households(from)) { const ps = list.filter(allowed); if (name && ps.length > 1) blocks.push(block(name, ps)); else single.push(...ps); }
  // People on their own share the last block. It needs no header if there is nothing to set it apart from.
  if (single.length) blocks.push(single.length > 1 ? block(t(blocks.length ? 'others' : 'everyone'), single) : h('div.hh', blocks.length > 0 && h('p.hhn', h('b', t('others'))), h('div', pick(single[0]))));
  el.append(h('div.hhs', blocks)); sync();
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

export const entryText = (e, a = toDay(e.start), b = toDay(e.end)) => `${(e.share ?? 'all') === 'all' && e.title ? e.title : t('privEntry')}: ${rangeText(a, b, true)} (${names(e.all || e.persons)})\n${shareUrl(at(e.start.slice(0, 4)))}`;

export function openEntry(entry, preset = {}) {
  const me = S.data.me, d0 = preset.start ?? today();
  const e = entry || { title: '', start: toIso(d0), end: toIso(preset.end ?? d0), impact: 'blocked', persons: me.person ? [me.person] : [], note: '', yearly: false, share: S.all.me.view.share, own: true, assign: 'any' };
  dialog(t(entry ? 'editEntry' : 'addEntry'), (close) => {
    const title = h('input', { type: 'text', value: e.title, maxlength: 120, placeholder: t('titlePh'), autocomplete: 'off' });
    const dates = dateFields(toDay(e.start), toDay(e.end)), own = mine(), group = new Set([...S.data.persons.map((p) => p.id), ...own]), known = e.all || e.persons;
    const from = S.all.persons.filter((p) => group.has(p.id) || known.includes(p.id)), who = peoplePicker(known, t('who'), from.length > 1 && t('whoHint'), undefined, from, lockFor(e));
    const imp = choice(t('impact'), ['blocked', 'movable', 'info'].map((k) => [k, t(k), t(k + 'H')]), e.impact, () => more(), 'imp');
    const yearly = check(t('yearly'), e.yearly), sh = e.own && shareChoice(e.share), note = h('textarea', { rows: 2, maxlength: 1000, value: e.note });
    const hidden = h('p.dim', t('shareInfo')), more = () => { hidden.hidden = !sh || imp.value !== 'info'; };
    if (sh) sh.onpick = more;
    more();
    return form([field(t('title'), title), dates.el, who, e.assign === 'self' && h('p.dim', t('assignSelf')), imp, sh ? [sh, hidden] : h('p.dim', t('shareFixedH', { s: t('share.' + e.share) })), yearly, field(t('note'), note)], t('save'), async () => {
      const b = { title: title.value, ...dates.get(), persons: who.get(), impact: imp.value, yearly: yearly.input.checked, share: sh ? sh.value : e.share, note: note.value };
      await act(entry ? 'PUT' : 'POST', '/entries' + (entry ? '/' + entry.id : ''), b);
      close();
      toast(t('saved'), waLink(entryText(b), t('shareShort')));
    }, entry && [h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (!(await ask(t('delEntryQ', { n: e.title }), t('del')))) return; await act('DELETE', '/entries/' + entry.id); close(); toast(t('deleted')); }) }, t('del')), waLink(entryText(e), t('shareShort'))]);
  });
}

/** All coming dates of the user, each with who sees what it is. */
export function openSharing() {
  const now = today(), seen = new Set();
  const list = S.all.entries.filter((e) => (e.src === 'own' ? e.own : e.cal && !e.hidden) && (e.yearly || toDay(e.end) >= now)).sort((a, b) => (a.start < b.start ? -1 : 1))
    .filter((e) => { const k = e.src === 'cal' && `${e.cal}|${e.uid}`; return !k || (!seen.has(k) && seen.add(k)); }); // a series counts once
  dialog(t('sharePick'), () => (list.length ? [h('p.dim', t('shareInfo')), h('ul.cals.shares', list.map((e) => h('li', h('div', h('b', e.title), ' ', chips(e.persons), h('p.dim', e.yearly ? t('yearly') : rangeText(toDay(e.start), toDay(e.end), true))), shareSelect(e))))] : h('p.dim', t('shareNone'))));
}

/** Without the right to put others on a date, only the user's own names can be changed. */
const lockFor = (e) => (p) => e.assign === 'self' && !answersFor().includes(p.id);
const assign = (e, persons) => act('POST', e.src === 'cal' ? `/calendars/${e.of}/assign` : `/entries/${e.id}/assign`, { uid: e.uid, persons });
/** Buttons to join or leave a date, or to change who is on it. */
function assignButtons(e, close) {
  if (!e.assign || (e.src !== 'cal' && e.src !== 'own')) return null;
  const me = S.all.me.person, on = e.all || e.persons, there = on.includes(me), own = mine();
  const from = S.all.persons.filter((p) => on.includes(p.id) || own.includes(p.id) || (e.src === 'own' && e.assign === 'any' && S.data.persons.some((x) => x.id === p.id)));
  const more = from.some((p) => p.id !== me && !lockFor(e)(p));
  const change = () => { close(); dialog(t('assignQ'), (shut) => {
    const who = peoplePicker(on, t('who'), null, undefined, from, lockFor(e));
    return form([e.title && h('p', h('b', e.title)), who, e.assign === 'self' && h('p.dim', t('assignSelf')), e.src === 'cal' && h('p.dim', t('assignCal'))], t('save'), async () => { await assign(e, who.get()); shut(); toast(t('saved')); });
  }, 'small'); };
  return h('div.acts.left.assign',
    me && !(there && on.length === 1) && h('button', { type: 'button', onclick: guard(async () => { await assign(e, there ? on.filter((p) => p !== me) : [...on, me]); close(); toast(t(there ? 'leftDate' : 'joinedDate')); }) }, t(there ? 'leaveDate' : 'joinDate')),
    more && h('button', { type: 'button', onclick: change }, icon('group'), t('assignBtn')));
}
/** Why a date has no edit button. */
const whyNot = (e) => e.src !== 'trip' && !e.editable && h('p.dim', !e.title ? t('whyHidden') : e.src !== 'cal' ? t('whyOther') : e.cal ? t('whyCal', { n: S.all.calendars.find((c) => c.id === e.cal)?.name }) : t('whyCalOther'));

/** What an appointment's page shows under its name: people, dates, how it counts. */
function details(s, close) {
  const e = s.ref, trip = s.kind === 'vacation', going = trip ? e.persons.filter((p) => e.votes[p] !== 'no') : e.persons;
  return [
    h('p', chips(going, true)),
    !trip && assignButtons(e, close),
    h('p.big', rangeText(s.start, s.end, true)),
    h('p.how', badge(trip ? 'fixed' : e.impact), !trip && t(e.impact + 'H')),
    e.note && h('p', e.note),
    !trip && whyNot(e),
    e.src === 'trip' && h('p.dim', e.of ? t('ofGroup', { t: e.of }) : t('otherTrip')),
    e.cal ? field(t('ruleQ'), h('select', { onchange: guard(async (x) => { await act('POST', `/calendars/${e.cal}/rule`, { uid: e.uid, impact: x.target.value }); close(); toast(t('saved')); }) },
      [['default', t('shareCal', { s: t(e.usual) })], ['blocked', t('blocked')], ['movable', t('movable')], ['info', t('info')], ['hidden', t('ruleHidden')]].map(([v, l]) => h('option', { value: v, selected: v === (e.rule || 'default') }, l)))) : null,
    e.cal && !e.hidden ? field(t('shareQ'), shareSelect(e, close)) : null,
  ];
}

/** Shows the appointment's name on a band in the colour it has in the calendar. Several people share the neutral petrol. */
const named = (d, s) => { d.classList.add('named'); if (s.kind !== 'vacation' && s.ref.persons.length === 1) d.style.setProperty('--hc', person(s.ref.persons[0]).color); };

/** Opens an entry, an imported event or an agreed vacation. */
export function openSpan(s) {
  if (s.kind === 'vacation') location.hash = 'p-' + s.ref.id;
  else named(dialog(titleOf(s), (close) => [details(s, close), s.ref.editable && h('div.acts', h('button.main', { type: 'button', onclick: () => { close(); openEntry(s.ref); } }, t('edit')))], 'small'), s);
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
      h('div.acts', add, (one.ref.editable || one.kind === 'vacation') && h('button.main', { type: 'button', onclick: () => { close(); if (one.kind === 'vacation') openSpan(one); else openEntry(one.ref); } }, t(one.kind === 'vacation' ? 'votes' : 'edit'))),
    ];
    const period = periodBlock(d, close);
    return [day, list.length ? h('ul.rows', list.map((s) => spanRow(s, close))) : !period && h('p.dim', t('dayEmpty')), who, period, h('div.acts', add)];
  });
  if (one) named(box, one);
}
