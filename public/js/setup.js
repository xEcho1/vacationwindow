import { h, dialog, field, check, choice, form, toast, ask, guard, copyText, icon } from './ui.js';
import { t, lang, HELP, stamp, dateOnly } from './i18n.js';
import { COLORS } from './shared/colors.js';
import { STATES, abbr } from './shared/holidays.js';
import { api } from './api.js';
import { S, act, households, person } from './store.js';
import { householdSelect, householdSection } from './households.js';
import { startTour } from './tour.js';
import { peoplePicker, chips, shareChoice, shareLevels, openSharing } from './entries.js';

export const stateSelect = (v) => h('select', h('option', { value: '' }, t('noState')), Object.entries(STATES).map(([k, n]) => h('option', { value: k, selected: k === v }, n)));
const isAdmin = () => S.all.me.role === 'admin';

function openPerson(p) {
  const me = S.all.me;
  dialog(t(p ? 'editPerson' : 'addPerson'), (close) => {
    const name = h('input', { type: 'text', maxlength: 60, value: p?.name || '' }), state = stateSelect(p?.state ?? person(me.person)?.state ?? '');
    let color = (COLORS.includes(p?.color) && p.color) || COLORS.find((c) => !S.all.persons.some((x) => x.color === c)) || COLORS[S.all.persons.length % COLORS.length];
    const swatches = h('fieldset.swatches', h('legend', t('color')), COLORS.map((c) => h('label', { '--c': c }, h('input', { type: 'radio', name: 'col', checked: c === color, 'aria-label': c, onchange: () => { color = c; } }), h('i'))));
    // People with an account choose their household themselves. New ones start in the user's own.
    const hh = isAdmin() && !p?.login && householdSelect(p ? p.householdId : S.all.household?.id);
    const school = check(t('school'), !!p?.school), works = check(t('works'), p ? p.works : true);
    return form([field(t('name'), name), hh || (p?.login && p.id !== me.person && h('p.dim', t('hhOwn', { n: p.name }))), field(t('state'), state, t('stateH')), works, school, swatches], t('save'), async () => {
      await act(p ? 'PUT' : 'POST', '/persons' + (p ? '/' + p.id : ''), { name: name.value, ...(hh ? hh.get() : {}), state: state.value, school: school.input.checked, works: works.input.checked, color });
      close(); toast(t('saved'));
    }, p && !p.login && h('button.quiet.red', { type: 'button', onclick: guard(async () => { if (await ask(t('delPersonQ', { n: p.name }), t('del'))) { await act('DELETE', '/persons/' + p.id); close(); } }) }, t('del')));
  });
}

function openCalendar(c) {
  const me = S.all.me, mine = (p) => isAdmin() || p.editable;
  dialog(t(c ? 'editCal' : 'addCal'), (close) => {
    const url = h('input', { type: 'url', placeholder: 'https://…/basic.ics', autocomplete: 'off', spellcheck: 'false' }), file = h('input', { type: 'file', accept: '.ics,text/calendar' }), name = h('input', { type: 'text', maxlength: 80, value: c?.name || '' });
    const who = peoplePicker(c ? c.persons : me.person ? [me.person] : [], t('calWho'), null, mine);
    const imp = choice(t('impact'), ['blocked', 'movable', 'info'].map((k) => [k, t(k), t(k + 'H')]), c?.impact || 'blocked', null, 'imp');
    const sh = shareChoice(c?.share || 'house'), timed = check(t('calTimed'), !!c?.timed, t('calTimedH'));
    const help = h('details', h('summary', t('whereLink')), h('dl.help', HELP.map(([n, de, en]) => [h('dt', lang === 'en' ? n.replace(/^.* \/ /, '') : n.replace(/ \/ .*$/, '')), h('dd', lang === 'en' ? en : de)])));
    const f = form([!c && [field(t('calLink'), url), help, field(t('orFile'), file)], field(t('calName'), name), who, imp, sh, (!c || c.link) && timed], t(c ? 'save' : 'connect'), async () => {
      const b = { name: name.value || (file.files[0]?.name ?? '').replace(/\.ics$/i, '') || (/google/.test(url.value) ? 'Google' : /icloud/.test(url.value) ? 'iCloud' : /outlook|office/.test(url.value) ? 'Outlook' : t('calendars').replace(/^.* /, '')), persons: who.get(), impact: imp.value, share: sh.value, timed: timed.input.checked };
      if (!c) { if (file.files[0]) b.file = await file.files[0].text(); else b.url = url.value; }
      await act(c ? 'PUT' : 'POST', '/calendars' + (c ? '/' + c.id : ''), b);
      close(); toast(t('saved'));
    });
    return f;
  });
}

function openInvite(pre = {}) {
  dialog(t('invite'), (close) => {
    const email = h('input', { type: 'email', value: pre.email || '', autocomplete: 'off' }), name = h('input', { type: 'text', maxlength: 60, value: pre.name || '' }), hh = householdSelect(pre.household);
    const free = S.all.persons.filter((p) => !p.login), fresh = h('div', field(t('name'), name), hh);
    const as = h('select', { onchange: () => { fresh.hidden = !!as.value; } }, h('option', { value: '' }, t('newPerson')), free.map((p) => h('option', { value: p.id }, p.name)));
    const gr = h('select', h('option', { value: '' }, t('noGroup')), [...S.all.groups, ...(pre.group && !S.all.groups.some((g) => g.id === pre.group) ? [{ id: pre.group, title: pre.groupTitle }] : [])].map((g) => h('option', { value: g.id, selected: g.id === pre.group }, g.title))), ml = h('select', h('option', { value: 'de', selected: (pre.lang || lang) === 'de' }, 'Deutsch'), h('option', { value: 'en', selected: (pre.lang || lang) === 'en' }, 'English')), adm = check(t('roleAdmin'), false);
    return form([field(t('email'), email), free.length > 0 && field(t('inviteFor'), as), fresh, field(t('intoGroup'), gr), field(t('mailLang'), ml), adm], t('inviteSend'), async () => {
      const r = await act('POST', '/admin/invites', { email: email.value, person: +as.value || null, group: +gr.value || null, name: name.value, ...hh.get(), lang: ml.value, role: adm.input.checked ? 'admin' : 'member' });
      close(); inviteResult(r, email.value);
    });
  });
}
export const inviteResult = (r, e) => (r.sent ? toast(t('inviteSent', { e })) : dialog(t('invite'), () => [h('p', t('inviteLink')), h('p.link', r.link), h('div.acts', h('button.main', { type: 'button', onclick: () => copyText(r.link) }, icon('copy'), t('copyLink')))], 'small'));

export async function addPasskey() {
  const W = globalThis.SimpleWebAuthnBrowser;
  const optionsJSON = await api('POST', '/me/passkey/options');
  let response;
  try { response = await W.startRegistration({ optionsJSON }); } catch { throw Object.assign(new Error(), { code: 'passkey_cancel' }); }
  const ua = navigator.userAgent, name = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Passkey';
  await api('POST', '/me/passkey', { response, name });
}
export function passwordForm(done) {
  const has = S.all?.me.hasPassword, cur = h('input', { type: 'password', autocomplete: 'current-password' }), pw = h('input', { type: 'password', autocomplete: 'new-password' });
  return form([has && field(t('curPassword'), cur), field(t('newPassword'), pw, t('pwH'))], t(has ? 'changePassword' : 'setPassword'), async () => { await api('POST', '/me/password', { password: pw.value, current: cur.value }); toast(t('saved')); await done?.(); });
}

const sec = (id, title, hint, ...kids) => h('section.sec', { id }, h('div.sh', h('h2', title), hint && h('p', hint)), h('div.sb', kids));

/** More words people may look for, in both languages. */
const WORDS = {
  's-calendars': 'google icloud apple outlook nextcloud ics import link synchronisieren sync termine dates', 's-household': 'familie family partner admin einladen invite wechseln switch',
  's-people': 'kinder kind child children farbe color colour bundesland state schule school', 's-sharing': 'privat private sichtbar verbergen hide belegt busy privatsphäre privacy',
  's-holidays': 'schulferien school feiertag public bundesland state', 's-members': 'benutzer user zugang access einladung invitation mail smtp admin', 's-account': 'login anmelden abmelden sign in out logout email kennwort password fingerabdruck',
};
const plain = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let query = '';
export const resetFind = () => { query = ''; };
/** Shows only the sections that contain every word, and marks the words where the browser can. */
function find(root, none) {
  const words = plain(query).split(/\s+/).filter(Boolean), marks = [];
  let n = 0;
  for (const s of root.querySelectorAll('.sec')) {
    const text = plain(s.textContent + ' ' + WORDS[s.id]);
    s.hidden = !words.every((w) => text.includes(w));
    if (s.hidden) continue;
    n++;
    if (!words.length || !globalThis.Highlight) continue;
    const walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
    for (let x = walk.nextNode(); x; x = walk.nextNode()) {
      const v = [...x.data].map((c) => plain(c)[0] || c).join('');
      if (v.length !== x.data.length || x.parentElement.closest('option')) continue;
      for (const w of words) for (let i = v.indexOf(w); i >= 0; i = v.indexOf(w, i + w.length)) { const m = new Range(); m.setStart(x, i); m.setEnd(x, i + w.length); marks.push(m); }
    }
  }
  none.textContent = n ? '' : t('findNone', { q: query.trim() });
  if (globalThis.Highlight) CSS.highlights.set('find', new Highlight(...marks));
}

export function setupView() {
  const d = S.all, me = d.me, v = me.view, a = d.admin;
  const saveView = guard((x) => act('POST', '/me', { view: { ...v, ...x } }));
  const states = h('div.states', Object.entries(STATES).map(([k, n]) => { const c = check(n, v.states.includes(k), null, (on) => saveView({ states: on ? [...S.all.me.view.states, k] : S.all.me.view.states.filter((s) => s !== k) })); c.append(h('b', abbr(k))); return c; }));
  const none = h('p.none', { role: 'status' }), input = h('input', { type: 'search', placeholder: t('findSetting'), 'aria-label': t('findSetting'), autocomplete: 'off', value: query, oninput: () => { query = input.value; find(root, none); } });
  const root = h('div.setup',
    h('div.setfind', h('label.find', icon('find'), input), h('button', { type: 'button', onclick: () => startTour() }, t('tourStart'))), none,
    sec('s-calendars', t('calendars'), t('calendarsH'),
      h('ul.cals', d.calendars.map((c) => h('li', h('div', h('b', c.name), ' ', chips(c.persons), h('p', { class: c.error ? 'err' : 'dim' }, c.error ? `${t('calBroken')}: ${t('e.' + c.error)}` : [t('calCount', { n: c.count }), c.skipped ? t('calSkipped', { n: c.skipped }) : '', c.synced ? t(c.link ? 'synced' : 'imported', { t: stamp(c.synced) }) : ''].filter(Boolean).join(', '))),
        h('div.acts', c.link && h('button.quiet.slim', { type: 'button', onclick: guard(async () => { await act('POST', `/calendars/${c.id}/sync`); toast(t('done')); }) }, t('syncNow')), h('button.quiet.slim', { type: 'button', onclick: () => openCalendar(c) }, t('edit')), h('button.quiet.slim.red', { type: 'button', onclick: guard(async () => { if (await ask(t('calDelQ'), t('remove'))) await act('DELETE', '/calendars/' + c.id); }) }, t('remove')))))),
      h('div.acts', h('button', { type: 'button', onclick: () => openCalendar() }, icon('plus'), t('addCal')))),
    sec('s-household', t('myHousehold'), t('householdH'), householdSection()),
    sec('s-people', t('people'), t('peopleH'),
      households().map(([n, ps]) => h('div.hhs', h('h3', n || (households().length > 1 ? t('noHousehold') : '')), h('ul.rows', ps.map((p) => h('li', h('button.row', { type: 'button', disabled: !p.editable, onclick: () => openPerson(p) }, h('span.pc', { '--c': p.color }, p.name), h('span.rt', h('small', [STATES[p.state], p.school && t('school'), !p.login && t('noLogin')].filter(Boolean).join(', '))), p.editable && h('span.lk', t('edit')))))))),
      (isAdmin() || d.household) && h('div.acts', h('button', { type: 'button', onclick: () => openPerson() }, icon('plus'), t('addPerson')))),
    sec('s-sharing', t('sharing'), t('sharingH'),
      field(t('shareDefault'), h('select', { onchange: (e) => saveView({ share: e.target.value }) }, shareLevels(v.share).map((k) => h('option', { value: k, selected: k === v.share }, t('share.' + k))))),
      h('div.acts', h('button', { type: 'button', onclick: openSharing }, t('sharePick')))),
    sec('s-holidays', t('holidays'), t('holidaysH'),
      h('div.two', check(t('showSchool'), v.school, t('showSchoolH'), (on) => saveView({ school: on })), check(t('showPublic'), v.public, null, (on) => saveView({ public: on }))), states,
      isAdmin() && h('div.acts', h('button.quiet', { type: 'button', onclick: guard(async () => { await act('PUT', '/admin/settings', { states: S.all.me.view.states }); toast(t('saved')); }) }, t('asDefault'))), h('small', t('source'))),
    a && sec('s-members', t('members'), d.smtp ? null : t('noSmtp'),
      a.requests.length > 0 && [h('h3', t('requests')), h('ul.cals', a.requests.map((r) => h('li', h('div', h('b', r.name), ' ' + r.email, r.message && h('p.dim', r.message)), h('div.acts', h('button.quiet.slim', { type: 'button', onclick: guard(() => act('DELETE', '/admin/requests/' + r.id)) }, t('decline')), h('button.slim', { type: 'button', onclick: () => openInvite(r) }, t('approve'))))))],
      h('ul.cals', a.users.map((u) => h('li', h('div', h('b', person(u.person)?.name || u.email), u.person && ' ' + u.email, h('p.dim', [u.role === 'admin' && t('admin'), u.seen && t('lastSeen', { d: dateOnly(u.seen) })].filter(Boolean).join(', '))),
        u.id !== me.id && h('div.acts', h('button.quiet.slim', { type: 'button', onclick: guard(() => act('PUT', '/admin/users/' + u.id, { role: u.role === 'admin' ? 'member' : 'admin' })) }, t(u.role === 'admin' ? 'makeMember' : 'makeAdmin')), h('button.quiet.slim.red', { type: 'button', onclick: guard(async () => { if (await ask(t('removeUserQ', { e: u.email }), t('removeUser'))) await act('DELETE', '/admin/users/' + u.id); }) }, t('removeUser')))))),
      a.invites.length > 0 && [h('h3', t('pending')), h('ul.cals', a.invites.map((i) => h('li', h('div', h('b', i.name), ' ' + i.email, h('p.dim', i.expires < Date.now() ? t('expired') : [i.household && `${t('household')} ${i.household}`, i.groupTitle, t('validTo', { d: dateOnly(i.expires) })].filter(Boolean).join(', '))), h('div.acts', h('button.quiet.slim', { type: 'button', onclick: guard(async () => inviteResult(await act('POST', `/admin/invites/${i.id}/resend`), i.email)) }, t(d.smtp ? 'resend' : 'copyLink')), h('button.quiet.slim.red', { type: 'button', onclick: guard(() => act('DELETE', '/admin/invites/' + i.id)) }, t('del'))))))],
      h('div.acts', d.smtp && h('button.quiet', { type: 'button', onclick: guard(async () => { const r = await api('POST', '/admin/testmail'); toast(r.error || t('testOk')); }) }, t('testMail')), h('button', { type: 'button', onclick: () => openInvite() }, icon('plus'), t('invite'))),
      (() => { const n = h('input', { type: 'text', maxlength: 60, value: d.settings.title }); return form([field(t('siteName'), n)], t('save'), async () => { await act('PUT', '/admin/settings', { title: n.value }); toast(t('saved')); }); })(),
      check(t('allowRequests'), d.settings.requests, null, guard((on) => act('PUT', '/admin/settings', { requests: on })))),
    sec('s-account', t('account'), me.email,
      h('h3', t('passkeys')), h('p.dim', t('passkeysH')),
      me.passkeys.length > 0 && h('ul.cals', me.passkeys.map((k) => h('li', h('div', h('b', k.name), h('p.dim', dateOnly(k.created))), h('div.acts', h('button.quiet.slim.red', { type: 'button', onclick: guard(() => act('DELETE', '/me/passkey/' + encodeURIComponent(k.id))) }, t('remove')))))),
      h('div.acts', h('button', { type: 'button', onclick: guard(async () => { await addPasskey(); await act('GET', '/state'); toast(t('passkeyOk')); }) }, t('addPasskey'))),
      h('h3', t('password')), passwordForm(() => act('GET', '/state')),
      h('div.acts', h('button.quiet', { type: 'button', onclick: guard(async () => { await api('POST', '/me/logout-others'); toast(t('done')); }) }, t('signOutOthers')), h('button.quiet', { type: 'button', onclick: guard(async () => { await api('POST', '/me/logout'); location.href = '/'; }) }, t('signOut')))));
  if (query) find(root, none);
  return root;
}
