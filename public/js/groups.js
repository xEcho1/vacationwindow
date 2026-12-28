// The main page with all groups, and everything about a single group: people, invitations, leaving.
import { h, dialog, field, check, form, toast, ask, guard, icon, waLink } from './ui.js';
import { t, lang, plural, rangeText, monthName } from './i18n.js';
import { toDay } from './shared/dates.js';
import { S, ui, act, person, inGroup, vacations, yearSpan, shareUrl } from './store.js';
import { freePeriods } from './free.js';
import { chips, peoplePicker, answersFor } from './entries.js';
import { inviteResult } from './setup.js';
import { householdCards } from './households.js';

const go = (hash) => { location.hash = hash; };
const waiting = (g) => S.all.proposals.filter((p) => p.group === g.id && p.status === 'open' && p.persons.includes(S.all.me.person) && !p.votes[S.all.me.person]).length;
const dependants = () => answersFor().filter((id) => id !== S.all.me.person);

/** The year of a group as one line: free periods, trips and dates being voted on. */
function strip(g) {
  const [a, b] = yearSpan(ui.year), total = b - a + 1;
  const mark = (cls, from, to) => h('i', { class: cls, '--x': `${(Math.max(from, a) - a) / total * 100}%`, '--w': `${(Math.min(to, b) - Math.max(from, a) + 1) / total * 100}%` });
  return inGroup(g, () => {
    const free = new Map(); // start -> end
    for (const p of freePeriods(a, b).values()) if (p.kind === 'free') free.set(p.start, p.end);
    const months = Array.from({ length: 12 }, (_, m) => h('span', h('span.long', monthName(m, true).replace('.', '')), h('span.short', monthName(m, true)[0])));
    return h('div.strip', { 'aria-hidden': 'true' }, h('div.track', months.map(() => h('u')), [...free].map(([x, y]) => mark('sf', x, y)), vacations(a, b).map((p) => mark(p.status === 'fixed' ? 'sv' : 'so', p.a, p.b))), h('div.sm', months));
  });
}

function card(g) {
  const [a, b] = yearSpan(ui.year), n = waiting(g), trips = S.all.proposals.filter((p) => p.group === g.id && toDay(p.start) <= b && toDay(p.end) >= a);
  return h('li', h('a.gcard', { href: '#g-' + g.id },
    h('div.gh', h('h2', g.title), n > 0 && h('span.badge.wait', plural('waitVotes', n))),
    chips(g.persons, g.persons.length < 9),
    strip(g),
    trips.length > 0 ? h('ul.trips', trips.map((p) => h('li', h('i', { class: p.status === 'fixed' ? 'sv' : 'so' }), h('b', p.title), h('span', `${rangeText(toDay(p.start), toDay(p.end))}${p.status === 'fixed' ? '' : `, ${t('inVote')}`}`)))) : h('p.dim', t('noTrips', { y: ui.year }))));
}

function invitation(g) {
  const kids = dependants(), boxes = kids.map((id) => check(person(id).name, false)), answer = (join) => guard(async () => {
    await act('POST', `/groups/${g.id}/answer`, { join, with: kids.filter((_, i) => boxes[i].input.checked) });
    if (join) { toast(t('joined', { t: g.title })); go('g-' + g.id); }
  });
  return h('li.invited', h('h2', g.by ? t('invitesYou', { a: g.by, t: g.title }) : t('invitedTo', { t: g.title })), h('p', t(g.titles ? 'joinTitles' : 'joinBusy')),
    kids.length > 0 && h('fieldset', h('legend', t('bringAlong')), boxes),
    h('div.acts', h('button.quiet', { type: 'button', onclick: answer(false) }, t('decline')), h('button.main', { type: 'button', onclick: answer(true) }, t('joinGroup'))));
}

export function homeView() {
  const { groups, invited } = S.all, cards = [...householdCards(), ...invited.map(invitation)];
  return h('main.home',
    cards.length > 0 && h('ul.invites', cards),
    groups.length > 0 ? [h('ul.groups', groups.map(card)),
      h('div.homelegend', { 'aria-hidden': 'true' }, h('span', h('i.sf'), t('allFree')), h('span', h('i.sv'), t('fixed')), h('span', h('i.so'), t('inVote')))] : !invited.length && h('p.hello', t('noGroups')),
    h('div.acts.newg', h('button', { type: 'button', class: groups.length ? '' : 'main', onclick: () => editGroup() }, icon('plus'), t('newGroup'))));
}

/** People the user may add: those with an account are asked first, others belong to their own household. */
const addable = (g) => { const own = answersFor(), had = g ? [...g.persons, ...g.pending] : []; return S.all.persons.filter((p) => p.id !== S.all.me.person && (S.all.me.role === 'admin' || p.login || own.includes(p.id) || had.includes(p.id))); };

function editGroup(g) {
  dialog(t(g ? 'groupSetup' : 'newGroup'), (close) => {
    const title = h('input', { type: 'text', maxlength: 60, value: g?.title || '', placeholder: t('groupPh'), autocomplete: 'off' });
    const from = addable(g), who = peoplePicker(g ? [...g.persons, ...g.pending] : dependants(), t('withWhom'), t('withWhomH'), undefined, from);
    const titles = check(t('showTitles'), g ? g.titles : true, t('showTitlesH'));
    return [form([field(t('groupName'), title), from.length > 0 && who, g?.pending.length > 0 && h('p.dim', t('notYet', { n: g.pending.map((p) => person(p)?.name).filter(Boolean).join(', ') })), titles], t(g ? 'save' : 'create'), async () => {
      const r = await act(g ? 'PUT' : 'POST', '/groups' + (g ? '/' + g.id : ''), { title: title.value, persons: [...new Set([S.all.me.person, ...who.get()])], titles: titles.input.checked });
      close(); toast(t(g ? 'saved' : 'groupMade'));
      if (!g) go('g-' + r.id);
    }), g && h('section.onday', h('div.acts.left',
      h('button', { type: 'button', onclick: () => { close(); inviteMail(g); } }, icon('plus'), t('inviteMail')),
      waLink(`${g.title}\n${shareUrl('g-' + g.id)}`, t('shareLink'), 'quiet'),
      leaveButton(g, close),
      h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (await ask(t('delGroupQ', { t: g.title }), t('delGroup'))) { close(); await act('DELETE', '/groups/' + g.id); go(''); } }) }, t('delGroup'))))];
  });
}
const leaveButton = (g, close) => h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (await ask(t('leaveQ', { t: g.title }), t('leaveGroup'))) { close(); await act('POST', `/groups/${g.id}/leave`); go(''); } }) }, t('leaveGroup'));

function inviteMail(g) {
  dialog(t('inviteMail'), (close) => {
    const name = h('input', { type: 'text', maxlength: 60 }), email = h('input', { type: 'email', autocomplete: 'off' }), ml = h('select', [['de', 'Deutsch'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: v === lang }, l)));
    return form([h('p.dim', t(S.all.me.role === 'admin' ? 'inviteMailA' : 'inviteMailH')), field(t('name'), name), field(t('email'), email), field(t('mailLang'), ml)], t('inviteSend'), async () => {
      const r = await act('POST', `/groups/${g.id}/invite`, { name: name.value, email: email.value, lang: ml.value });
      close(); if (r.asked) toast(t('invitePassed', { n: name.value })); else inviteResult(r, email.value);
    });
  }, 'small');
}

/** Settings for whoever runs the group, otherwise who is in it. */
export function openGroupInfo() {
  const g = S.group;
  if (g.editable) return editGroup(g);
  dialog(g.title, (close) => {
    const kids = dependants(), who = kids.length > 0 && peoplePicker(kids.filter((k) => g.persons.includes(k)), t('bringAlong'), null, undefined, S.all.persons.filter((p) => kids.includes(p.id)));
    return [h('p', g.by ? t('runBy', { n: g.by }) : ''), h('p', chips(g.persons, true)), h('p.dim', t(g.titles ? 'joinTitles' : 'joinBusy')),
      who && form([who], t('save'), async () => { await act('POST', `/groups/${g.id}/household`, { persons: who.get() }); close(); toast(t('saved')); }),
      h('section.onday', h('div.acts.left', waLink(`${g.title}\n${shareUrl('g-' + g.id)}`, t('shareLink'), 'quiet'), leaveButton(g, close)))];
  });
}
