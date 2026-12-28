// Households: who is in it, who runs it, requests and invitations. Everyone decides for themselves, its admin decides who gets in.
import { h, dialog, field, form, toast, ask, guard, icon } from './ui.js';
import { t, lang } from './i18n.js';
import { S, act, person } from './store.js';
import { inviteResult } from './setup.js';

/** The list of existing households with "+ Add household" at the end. get() returns what the server expects. */
export function householdSelect(value, none = t('noHousehold'), skip = 0) {
  const name = h('input', { type: 'text', maxlength: 60, placeholder: t('hhPh'), autocomplete: 'off' }), extra = field(t('hhName'), name);
  const sel = h('select', { onchange: () => { extra.hidden = sel.value !== 'new'; if (!extra.hidden) name.focus(); el.onpick?.(sel.value); } },
    h('option', { value: '' }, none), S.all.households.filter((x) => x.id !== skip).map((x) => h('option', { value: x.id, selected: x.id === value }, x.name)), h('option', { value: 'new' }, t('newHousehold')));
  extra.hidden = true;
  const el = h('div.hhsel', field(none === t('hhChoose') ? t('hhPick') : t('household'), sel), extra);
  el.get = () => (sel.value === 'new' ? { household: null, newHousehold: name.value.trim() || ' ' } : { household: +sel.value || null });
  el.name = name;
  return el;
}

/** Pick an existing household and ask to join, or create one. */
function pickForm() {
  const own = S.all.household, sel = householdSelect(0, t('hhChoose'), own?.id);
  const f = form([sel, own && h('p.dim', t('hhSwitchH'))], t('hhAsk'), async () => {
    const v = sel.get();
    if (v.newHousehold) { await act('POST', '/household', { name: v.newHousehold }); toast(t('hhMoved', { t: v.newHousehold })); }
    else if (v.household) { await act('POST', `/households/${v.household}/join`); toast(S.all.household?.id === v.household ? t('hhMoved', { t: S.all.household.name }) : t('hhAsked')); }
  });
  const btn = f.querySelector('.main');
  btn.disabled = true;
  sel.onpick = (v) => { btn.disabled = !v; btn.textContent = t(v === 'new' ? 'hhCreate' : 'hhAsk'); };
  return f;
}

/** Invitations for the user and requests they decide about. Shown on the main page and in the setup. */
export function householdCards() {
  const { householdInvites: inv, householdAsks: asks, household: own } = S.all;
  return [
    ...inv.map((i) => { const answer = (join) => guard(async () => { await act('POST', `/households/${i.id}/answer`, { join }); if (join) toast(t('hhMoved', { t: i.title })); });
      return h('li.invited', h('h2', i.by ? t('hhInvitesYou', { a: i.by, t: i.title }) : t('hhInvitedTo', { t: i.title })), h('p', t('householdH'), own && ' ' + t('hhLeaves', { t: own.name })),
        h('div.acts', h('button.quiet', { type: 'button', onclick: answer(false) }, t('decline')), h('button.main', { type: 'button', onclick: answer(true) }, t('joinGroup')))); }),
    ...asks.map((r) => { const answer = (join) => guard(async () => { await act('POST', `/household/requests/${r.person}`, { household: r.household, join }); toast(t('done')); });
      return h('li.invited', h('h2', t('hhWants', { n: r.who, t: r.title })), h('p', r.email, r.with.length > 0 && `. ${t('hhWith', { n: r.with.join(', ') })}`), h('p', t('hhWantsH')),
        h('div.acts', h('button.quiet', { type: 'button', onclick: answer(false) }, t('decline')), h('button.main', { type: 'button', onclick: answer(true) }, t('hhAccept')))); }),
  ];
}

function rename() {
  dialog(t('hhRename'), (close) => {
    const n = h('input', { type: 'text', maxlength: 60, value: S.all.household.name });
    return form([field(t('hhName'), n)], t('save'), async () => { await act('PUT', '/household', { name: n.value }); close(); toast(t('saved')); });
  }, 'small');
}

function invite() {
  const own = S.all.household, known = S.all.persons.filter((p) => p.login && p.householdId !== own.id && !own.invited.includes(p.id));
  dialog(t('hhInvite'), (close) => {
    const name = h('input', { type: 'text', maxlength: 60 }), email = h('input', { type: 'email', autocomplete: 'off' }), ml = h('select', [['de', 'Deutsch'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: v === lang }, l)));
    const byMail = h('div', h('p.dim', t('hhMailA'), S.all.me.role !== 'admin' && ' ' + t('inviteMailH')), field(t('name'), name), field(t('email'), email), field(t('mailLang'), ml));
    const who = h('select', { onchange: () => { byMail.hidden = !!who.value; } }, known.map((p) => h('option', { value: p.id }, p.name)), h('option', { value: '' }, t('hhMail')));
    byMail.hidden = known.length > 0;
    return form([h('p', t('householdH')), known.length > 0 && field(t('hhWho'), who), byMail], t('inviteSend'), async () => {
      const r = await act('POST', '/household/invite', who.value ? { person: +who.value } : { name: name.value, email: email.value, lang: ml.value });
      close(); if (r.asked) toast(who.value ? t('hhInvited') : t('invitePassed', { n: name.value })); else inviteResult(r, email.value);
    });
  }, 'small');
}

export function householdSection() {
  const { household: own, householdRequest: req, persons, me } = S.all, cards = householdCards();
  const open = req && h('div.acts.first.left', h('p', t('hhWaiting', { t: req.title })), h('button.quiet.slim', { type: 'button', onclick: guard(() => act('DELETE', '/household/request')) }, t('hhWithdraw')));
  if (!own) return [cards.length > 0 && h('ul.invites', cards), open, pickForm()];
  const all = persons.filter((p) => p.householdId === own.id), accounts = all.filter((p) => p.login);
  const head = own.head === me.person, next = head && accounts.find((p) => p.id !== me.person);
  return [cards.length > 0 && h('ul.invites', cards),
    h('h3', own.name),
    h('ul.cals', all.map((p) => h('li', h('div', h('span.pc', { '--c': p.color }, p.name), ' ', p.id === own.head && h('span.badge.fixed', t('hhAdmin')), !p.login && h('small', t('noLogin'))),
      own.editable && p.login && p.id !== me.person && h('div.acts',
        h('button.quiet.slim', { type: 'button', onclick: guard(async () => { if (await ask(t('hhMakeHeadQ', { n: p.name }), t('hhMakeHead'), false)) await act('PUT', '/household', { head: p.id }); }) }, t('hhMakeHead')),
        h('button.quiet.slim.red', { type: 'button', onclick: guard(async () => { if (await ask(t('hhRemoveQ', { n: p.name }), t('remove'))) await act('DELETE', '/household/members/' + p.id); }) }, t('remove'))))),
    own.editable && own.invited.map((id) => h('li', h('div', h('span.pc', { '--c': person(id).color }, person(id).name), h('p.dim', t('hhPending'))), h('div.acts', h('button.quiet.slim', { type: 'button', onclick: guard(() => act('DELETE', '/household/invites/' + id)) }, t('hhWithdraw')))))),
    open,
    h('div.acts', h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (await ask([t('hhLeaveQ', { t: own.name }), next && t('hhLeaveHead', { n: accounts.filter((p) => p.id !== me.person).length > 1 ? t('hhNext') : next.name })].filter(Boolean).join(' '), t('hhLeave'))) await act('POST', '/household/leave'); }) }, t('hhLeave')),
      own.editable && h('button', { type: 'button', onclick: rename }, t('hhRename')), own.editable && h('button', { type: 'button', onclick: invite }, icon('plus'), t('hhInvite'))),
    h('details', h('summary', t('hhSwitch')), pickForm())];
}
