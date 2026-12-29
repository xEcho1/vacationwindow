// The introduction: dims the page and explains one part after the other, on the real pages of the user.
import { h } from './ui.js';
import { t } from './i18n.js';
import { S, ui, act } from './store.js';

// at: the first visible one is highlighted. Steps whose part is not on the page are left out.
const STEPS = [
  { part: 'home', page: 'home', key: 'welcome' },
  { part: 'home', page: 'home', key: 'wait', at: ['.home .invites'], when: () => S.all.invited.length + S.all.householdInvites.length + S.all.householdAsks.length > 0 },
  { part: 'home', page: 'home', key: 'groups', at: ['.groups > li'], when: () => S.all.groups.length > 0 },
  { part: 'home', page: 'home', key: 'newg', at: ['.newg button'] },
  { part: 'cal', page: 'year', key: 'year', at: ['.month.cur', '.month'] },
  { part: 'cal', page: 'year', key: 'legend', at: ['.legend'] },
  { part: 'cal', page: 'year', key: 'free', at: ['.freebar'] },
  { part: 'cal', page: 'year', key: 'add', at: ['.tacts .sun', '.fab'] },
  { part: 'cal', page: 'year', key: 'vote', at: ['.tabs', '.dock button:nth-child(2)'] },
  { part: 'cal', page: 'year', key: 'group', at: ['.tacts .ghost:not(.gear)'] },
  { part: 'set', page: 'any', key: 'gear', at: ['.gear'] },
  { part: 'set', page: 'setup', key: 'cals', at: ['#s-calendars'] },
  { part: 'set', page: 'setup', key: 'house', at: ['#s-household'] },
  { part: 'set', page: 'setup', key: 'share', at: ['#s-sharing'] },
  { part: 'set', page: 'setup', key: 'hol', at: ['#s-holidays'] },
  { part: 'set', page: 'setup', key: 'login', at: ['#s-account'] },
  { part: 'set', page: 'setup', key: 'end', at: ['.setfind'] },
];
const visible = (list) => list?.map((q) => document.querySelector(q)).find((el) => el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');

/** Starts by itself: everything on the first visit, the calendar later for those who had no group then. */
export function maybeTour() {
  if (!S.all || document.querySelector('dialog[open]')) return; // one that just closed may still be on the page
  const seen = S.all.me.view.tour;
  if (ui.view === 'home' && !seen.includes('home')) startTour();
  else if (ui.view === 'year' && seen.includes('home') && !seen.includes('cal')) startTour(['cal']);
}

export function startTour(parts = ['home', 'cal', 'set']) {
  const from = location.hash, group = S.group?.id || S.all.groups[0]?.id;
  if (!group) parts = parts.filter((p) => p !== 'cal');
  // On the way to the settings the gear is shown on whatever page comes before it.
  const steps = STEPS.filter((s) => parts.includes(s.part) && (!s.when || s.when())), url = { home: '', year: 'g-' + group, setup: 'settings', any: group ? 'g-' + group : '' };
  const spot = h('i.spot'), tip = h('section.tip', { 'aria-live': 'polite' }), d = h('dialog.tour', { 'aria-label': t('tourStart') }, spot, tip);
  let target = null, turn = 0;

  const place = () => {
    const vw = innerWidth, vh = innerHeight, r = target?.isConnected ? target.getBoundingClientRect() : null, set = (el, o) => { for (const k in o) el.style.setProperty(k, Math.round(o[k]) + 'px'); };
    spot.classList.toggle('none', !r);
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    if (!r) { set(spot, { '--x': vw / 2, '--y': vh / 2, '--w': 0, '--h': 0 }); set(tip, { '--tx': (vw - w) / 2, '--ty': Math.max(12, (vh - hh) / 2) }); return; }
    const x = Math.max(4, r.left - 6), y = Math.max(4, r.top - 6), x2 = Math.min(vw - 4, r.right + 6), y2 = Math.min(vh - 4, r.bottom + 6);
    set(spot, { '--x': x, '--y': y, '--w': Math.max(0, x2 - x), '--h': Math.max(0, y2 - y) });
    // Below the part, above it, beside it, or over its lower end when it fills the screen.
    const mid = Math.min(Math.max(12, (x + x2 - w) / 2), vw - w - 12), at = (tx, ty) => set(tip, { '--tx': tx, '--ty': ty });
    if (y2 + 14 + hh <= vh - 8) at(mid, y2 + 14);
    else if (y - 14 - hh >= 8) at(mid, y - 14 - hh);
    else if (x2 + 14 + w <= vw - 8) at(x2 + 14, Math.max(12, Math.min(y, vh - hh - 12)));
    else if (x - 14 - w >= 8) at(x - 14 - w, Math.max(12, Math.min(y, vh - hh - 12)));
    else at(mid, vh - hh - 12);
  };
  const open = async (page) => {
    if (page === 'any' ? ui.view !== 'setup' : ui.view === page) return;
    location.hash = url[page];
    for (let i = 0; i < 60 && (page === 'any' ? ui.view === 'setup' : ui.view !== page); i++) await new Promise((ok) => setTimeout(ok, 16));
  };
  const show = async (i, dir = 1) => {
    const s = steps[i], mine = ++turn;
    if (!s) { d.close(); return; }
    await open(s.page);
    if (mine !== turn || !d.open) return;
    target = visible(s.at) || null;
    if (s.at && !target) { show(i + dir, dir); return; }
    const last = i === steps.length - 1, first = i === 0, next = h('button.main', { type: 'button', onclick: () => show(i + 1) }, t(first && s.key === 'welcome' ? 'tourGo' : last ? 'tourDone' : 'tourNext'));
    tip.replaceChildren(h('h2', t('tour.' + s.key, { t: S.all.settings.title })), h('p', t(`tour.${s.key}H`)),
      h('div.acts', h('small', t('tourStep', { a: i + 1, b: steps.length })), !last && h('button.quiet.slim', { type: 'button', onclick: () => d.close() }, t('tourLater')), !first && h('button.slim', { type: 'button', onclick: () => show(i - 1, -1) }, t('tourBack')), next));
    next.classList.add('slim');
    if (target && getComputedStyle(target).position !== 'fixed' && !target.closest('.dock')) target.scrollIntoView({ block: target.offsetHeight + tip.offsetHeight + 40 > innerHeight ? 'start' : 'center' });
    place(); next.focus({ preventScroll: true });
    d.nextStep = () => show(i + 1); d.lastStep = () => !first && show(i - 1, -1);
  };
  d.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') d.nextStep?.(); else if (e.key === 'ArrowLeft') d.lastStep?.(); });
  const watch = new ResizeObserver(place);
  addEventListener('scroll', place, true); addEventListener('resize', place);
  d.addEventListener('close', async () => {
    turn++; watch.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place); d.remove();
    const seen = [...new Set([...S.all.me.view.tour, ...parts])];
    if (seen.length !== S.all.me.view.tour.length) { try { await act('POST', '/me', { view: { ...S.all.me.view, tour: seen } }); } catch { /* it starts again next time */ } }
    if (location.hash !== from) location.hash = from;
  });
  document.body.append(d);
  d.showModal();
  watch.observe(document.getElementById('app'));
  show(0);
}
