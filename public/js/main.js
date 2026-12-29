import { h, icon, toast, errorText, guard } from './ui.js';
import { t, lang, setLang, deviceLang } from './i18n.js';
import { S, ui, act, refresh, onChange, changed, short, at, openGroup } from './store.js';
import { yearView, legend } from './year.js';
import { freeBar } from './free.js';
import { openEntry } from './entries.js';
import { votesPanel, changesPanel } from './panels.js';
import { setupView, resetFind } from './setup.js';
import { maybeTour } from './tour.js';
import { homeView, openGroupInfo } from './groups.js';
import { signInView, tokenView } from './auth.js';

const app = document.getElementById('app');
const TABS = ['votes', 'changes'];
let tab = 'votes', focusId = null, back = 0;

function route() {
  // g-3 is a group's calendar, g-3-2028, g-3-votes and g-3-changes its pages, p-7 a vote. Everything else is the main page.
  const x = location.hash.slice(1), g = /^g-(\d+)(?:-(\w+))?$/.exec(x), p = /^p-(\d+)$/.exec(x), v = p && S.all.proposals.find((q) => q.id === +p[1]);
  focusId = v ? v.id : null;
  openGroup(v ? v.group : g ? +g[1] : 0);
  if (['settings', 'setup', 'members'].includes(x)) ui.view = 'setup'; // setup: links from before 1.5
  else if (!S.group) ui.view = 'home';
  else if (v) { ui.view = tab = 'votes'; ui.year = +v.start.slice(0, 4); }
  else if (TABS.includes(g[2])) ui.view = tab = g[2];
  else { ui.view = 'year'; if (/^\d{4}$/.test(g[2])) ui.year = +g[2]; }
}
const go = (x) => { if (location.hash.slice(1) === x) { route(); render(); } else location.hash = x; };
const setYear = (y) => { ui.year = y; ui.mark = null; if (/^#g-\d+-\d{4}$/.test(location.hash)) history.replaceState(null, '', '#' + at()); render(); };

/** Switches the language here and in the user's account, so emails follow as well. */
const langToggle = () => h('div.lang', { role: 'group', 'aria-label': t('language') }, [['de', 'Deutsch'], ['en', 'English']].map(([l, name]) => h('button', { type: 'button', lang: l, 'aria-label': name, title: name, 'aria-pressed': String(l === lang), onclick: guard(async () => {
  if (l === lang) return;
  await act('POST', '/me', { lang: l });
  try { localStorage.setItem('uf-lang', l); } catch { /* optional */ }
  document.querySelector('.lang [aria-pressed=true]')?.focus();
}) }, l.toUpperCase())));

/** Who has which colour and which initials in the calendar. */
const peopleKey = () => h('ul.pkey', { 'aria-label': t('people') }, S.data.persons.map((p) => h('li', h('b', { '--c': p.color, 'aria-hidden': 'true' }, short(p.id)), p.name)));
const openVotes = () => S.data.proposals.filter((p) => p.status === 'open' && p.persons.includes(S.data.me.person) && !p.votes[S.data.me.person]).length;
const tabs = () => h('div.tabs', { role: 'tablist' }, TABS.map((k) => { const n = k === 'votes' ? openVotes() : 0; return h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), onclick: () => go(at(k)) }, t(k), n > 0 && h('em', String(n))); }));
const panel = () => (tab === 'changes' ? changesPanel() : votesPanel(focusId));

function render() {
  const setup = ui.view === 'setup', home = ui.view === 'home', keep = document.querySelector('.side')?.scrollTop || 0;
  if (S.group) back = S.group.id;
  if (!setup) resetFind();
  document.title = S.group ? `${S.group.title}, ${S.all.settings.title}` : S.all.settings.title;
  app.replaceChildren(h('div.shell', { 'data-view': setup ? 'setup' : ui.view },
    h('header.top',
      h('div.brand', h('a.tohome', { href: '#', title: t('allGroups') }, S.group ? h('span.btn.icon', { role: 'img', 'aria-label': t('allGroups') }, icon('left')) : h('i.logo', { 'aria-hidden': 'true' }), h('h1', S.group?.title || S.all.settings.title))),
      !setup && h('div.ynav', h('button.icon', { type: 'button', 'aria-label': t('prevYear'), onclick: () => setYear(ui.year - 1) }, icon('left')), h('b', { 'aria-live': 'polite' }, String(ui.year)), h('button.icon', { type: 'button', 'aria-label': t('nextYear'), onclick: () => setYear(ui.year + 1) }, icon('right'))),
      h('div.tacts', langToggle(), setup ? h('button.ghost.back', { type: 'button', 'aria-label': t('back'), title: t('back'), onclick: () => go(S.all.groups.some((g) => g.id === back) ? 'g-' + back : '') }, icon('close'), h('span', t('back'))) : [S.group && h('button.sun', { type: 'button', onclick: () => openEntry() }, icon('plus'), t('addEntry')), S.group && h('button.ghost', { type: 'button', 'aria-label': t('group'), onclick: openGroupInfo }, icon('group'), h('span', t('group'))), h('button.ghost.gear', { type: 'button', 'aria-label': t('setup'), title: t('setup'), onclick: () => go('settings') }, icon('settings'), h('span', t('setup')))])),
    S.group && !setup && peopleKey(),
    setup ? setupView() : home ? homeView() : h('div.cols',
      h('main.cal', S.data.persons.length > 0 && freeBar(), legend(), !S.data.entries.length && h('p.hello', t('hello')), yearView()),
      h('aside.side', tabs(), panel())),
    ui.view === 'year' && h('button.sun.fab', { type: 'button', onclick: () => openEntry() }, icon('plus'), t('addEntry')),
    S.group && !setup && h('nav.dock', [['year', at(), 'year'], ['votes', at('votes'), 'votes'], ['changes', at('changes'), 'changes']].map(([k, to, ic]) => h('button', { type: 'button', 'aria-label': t(k), 'aria-current': ui.view === k ? 'page' : null, onclick: () => go(to) }, icon(ic), h('span', t(k)), k === 'votes' && openVotes() > 0 && h('em', String(openVotes())))))));
  const side = document.querySelector('.side'); if (side) side.scrollTop = keep;
}

/** Redraws only the calendar and its legend, so the list next to it keeps its place. */
changed.mark = (jump) => {
  const cal = document.querySelector('.yearview'); if (!cal) return;
  cal.replaceWith(yearView());
  document.querySelector('.legend')?.replaceWith(legend());
  if (!jump) return;
  const hidden = getComputedStyle(document.querySelector('.cal')).display === 'none';
  if (hidden) go(at()); // on a phone the list and the calendar are separate pages
  setTimeout(() => document.querySelector(`[data-d="${ui.mark?.start}"]`)?.closest('.month').scrollIntoView({ block: hidden ? 'center' : 'nearest', behavior: hidden || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), hidden ? 60 : 0);
};
onChange(() => { if (!S.data) return; if (!S.group && !['setup', 'home'].includes(ui.view)) route(); render(); }); // the open group may be gone by now

async function load() {
  try {
    await refresh(true);
    route(); render();
    if (location.hash === '#members') document.getElementById('s-members')?.scrollIntoView();
    if (focusId) document.getElementById('p-' + focusId)?.scrollIntoView({ block: 'center' });
    maybeTour();
  } catch (e) {
    if (e.status === 401) { await signInView(load); return; }
    app.replaceChildren(h('main.gate', h('div.pane'), h('div.gbox', h('p.err', errorText(e)), h('div.acts', h('button.main', { type: 'button', onclick: load }, 'OK')))));
    if (!e.code) throw e;
  }
}
addEventListener('hashchange', () => { if (!S.data) return; route(); render(); if (ui.view !== 'year') scrollTo(0, 0); if (focusId) document.getElementById('p-' + focusId)?.scrollIntoView({ block: 'center' }); maybeTour(); });

// Others may have changed something: look every minute and when the page is opened again.
const poll = async () => {
  if (!S.data || document.hidden || document.querySelector('dialog, .selecting') || document.activeElement?.closest?.('.side, .setup, .freebar') && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  try { await refresh(); } catch (e) { if (e.status === 401) location.reload(); }
};
setInterval(poll, 60000);
document.addEventListener('visibilitychange', poll);

let l = null; try { l = localStorage.getItem('uf-lang'); } catch { /* optional */ }
setLang(l || deviceLang());
const token = location.pathname === '/start' && location.hash.slice(1);
if (token) { history.replaceState(null, '', '/start'); tokenView(token, () => { history.replaceState(null, '', '/'); load(); }).catch((e) => toast(errorText(e))); } else load();
