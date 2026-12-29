import { h, dialog, icon } from './ui.js';
import { t, monthName, weekdays, shortRange } from './i18n.js';
import { ymd, weekday, daysInMonth, parts, today } from './shared/dates.js';
import { abbr } from './shared/holidays.js';
import { shown, person, short, calendarInfo, schoolIn, onChange, offChange } from './store.js';
import { titleOf, openSpan, openDay, openEntry, spanRow } from './entries.js';
import { selectDays } from './select.js';

export function openMonth(y, m) {
  let close, heading;
  const box = h('div.monthview');
  // A title that would be cut to a few letters is left out, then the people who do not fit are counted.
  const fit = () => {
    const bars = [...box.querySelectorAll('.bar')], wide = (el) => el.scrollWidth > el.clientWidth + 1;
    for (const el of bars) {
      const [nm, ti] = el.children, all = nm.children.length;
      const trim = (keep) => { while (wide(el) && nm.querySelectorAll('b').length > keep) { nm.querySelector('em')?.remove(); nm.lastChild.remove(); nm.append(h('em', '+' + (all - nm.children.length))); } };
      if (ti) { trim(4); if (ti.clientWidth < Math.min(ti.scrollWidth, 48)) ti.remove(); }
      trim(1);
      if (wide(el)) nm.querySelector('em')?.remove();
    }
  };
  const draw = () => {
    const a = ymd(y, m, 1), b = a + daysInMonth(y, m) - 1, first = a - weekday(a), last = b + 6 - weekday(b);
    const list = shown(first, last), info = calendarInfo(first, last), now = today(), weeks = [];
    for (let w = first; w <= last; w += 7) {
      const lanes = [], bars = [];
      for (const s of list.filter((s) => s.start <= w + 6 && s.end >= w)) {
        const from = Math.max(s.start, w), to = Math.min(s.end, w + 6);
        let row = lanes.findIndex((end) => end < from);
        if (row < 0) row = lanes.push(0) - 1;
        lanes[row] = to;
        const full = s.persons.length <= (to - from + 1) / 2; // short names where the bar is too narrow for all of them
        const el = h('button.bar', { type: 'button', class: s.impact + (s.kind === 'vacation' ? ' vac' : '') + (s.ref.hidden ? ' hid' : ''), title: titleOf(s), onclick: () => { close(); openSpan(s); } }, h('span.nm', s.persons.map((id) => h('b', { '--c': person(id).color }, full ? person(id).name : short(id)))), s.title && h('b.ti', s.title));
        el.style.gridColumn = `${from - w + 1} / ${to - w + 2}`; el.style.gridRow = String(row + 2);
        bars.push(el);
      }
      weeks.push(h('div.week', { '--r': String(Math.max(1, lanes.length)) }, Array.from({ length: 7 }, (_, i) => {
        const d = w + i, x = info.get(d), el = h('button.md', { type: 'button', class: [parts(d).m !== m && 'off', i > 4 && 'we', x?.pub.length && 'pub', x?.school.length && 'sch', d === now && 'now'].filter(Boolean).join(' '), 'data-d': d, onclick: () => openDay(d) }, h('b', String(parts(d).d)), x?.pub.length ? h('small', x.pub[0].name) : null);
        el.style.gridColumn = String(i + 1); el.style.gridRow = '1 / -1';
        return el;
      }), bars));
    }
    const inMonth = list.filter((s) => s.start <= b && s.end >= a);
    heading.textContent = `${monthName(m)} ${y}`;
    box.replaceChildren(
      h('div.mgrid', h('div.mwd', weekdays().map((x) => h('span', x))), weeks),
      ...schoolIn(a, b).map(([s, rs]) => h('p.scht', `${abbr(s)}: ` + rs.map((r) => `${t('holidaysIn')} ${shortRange(r.start, r.end)}`).join(', '))),
      inMonth.length ? h('ul.rows', inMonth.map((s) => spanRow(s, close))) : h('p.dim', t('monthEmpty')));
    fit();
  };
  const go = (n) => { m += n; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } draw(); };
  const d = dialog(t('month'), (c) => { close = c; return box; }, 'wide');
  heading = d.querySelector('h2');
  heading.setAttribute('aria-live', 'polite');
  heading.after(h('div.mnav', h('button.icon', { type: 'button', 'aria-label': t('prev'), onclick: () => go(-1) }, icon('left')), h('button.icon', { type: 'button', 'aria-label': t('next'), onclick: () => go(1) }, icon('right'))));
  draw();
  selectDays(box, '.md', (start, end) => openEntry(null, { start, end }));
  onChange(draw); // a new entry shows up here as well
  d.addEventListener('close', () => offChange(draw));
}
