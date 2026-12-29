import { h } from './ui.js';
import { t, monthName, weekdays, shortRange, fullDate, dayNo } from './i18n.js';
import { ymd, weekday, daysInMonth, parts, today } from './shared/dates.js';
import { busyMap } from './shared/busy.js';
import { abbr } from './shared/holidays.js';
import { S, ui, shown, showSchool, calendarInfo, schoolIn, vacations, yearSpan, short, person } from './store.js';
import { freePeriods, needsLeave, kindText } from './free.js';
import { openDay, openEntry } from './entries.js';
import { openMonth } from './month.js';
import { selectDays } from './select.js';

/** The angle between two parts of a bar, outside a quarter circle. It reaches a little into the bar so no gap can show. */
function fillet() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 1 1'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', 'M0 0A1 1 0 0 0 1 1V1.2H-.2V0Z'); s.append(p);
  return s;
}

export function yearView() {
  const y = ui.year, [from, to] = yearSpan(y), people = S.data.persons;
  const list = shown(from, to), busy = busyMap(list, people.map((p) => p.id), from, to);
  const info = calendarInfo(from, to), vac = vacations(from, to), now = today(), nStates = Math.max(1, S.data.me.view.states.length);
  const wds = weekdays();

  // Only days when everyone is free are marked. Almost free periods still show up when a day is opened.
  const free = new Map([...freePeriods(from, to)].filter(([, p]) => p.kind === 'free')), leave = needsLeave();

  // Holidays and appointments are blocks that start in one cell and reach over the following days of the week row.
  // Each day shares its height only among its own blocks, with the holiday on top. Where that share changes, a block
  // continues in a new segment, so one busy day does not flatten the whole bar. The roomiest segment (host) has the names.
  const starts = new Map(), blocks = [];
  const place = (a, b) => {
    const items = list.filter((s) => s.start <= b && s.end >= a).map((s) => ({ s, from: Math.max(s.start, a), to: Math.min(s.end, b) }));
    for (let d = a; d <= b; d++) { const p = info.get(d)?.pub[0]; if (p) items.push({ hol: p, from: d, to: d }); }
    items.sort((x, z) => x.from - z.from || z.to - x.to);
    const rows = [];
    for (const g of [...items.filter((x) => x.hol), ...items.filter((x) => !x.hol)]) {
      let r = rows.findIndex((l) => l.every((o) => o.to < g.from || o.from > g.to));
      if (r < 0) r = rows.push([]) - 1;
      rows[r].push(g); g.row = r; g.segs = [];
    }
    for (let d = a; d <= b; d++) {
      const on = items.filter((g) => g.from <= d && g.to >= d).sort((x, z) => x.row - z.row);
      on.forEach((g, j) => {
        let x = g.segs.at(-1);
        if (!x || x.j !== j || x.n !== on.length) {
          x = { g, j, n: on.length, from: d, to: d, prev: x };
          if (x.prev) x.prev.next = x;
          g.segs.push(x); starts.set(d, [...(starts.get(d) || []), x]);
        }
        x.to = d;
      });
    }
    const size = (x) => (x.to - x.from + 1) / x.n;
    for (const g of items) g.host = g.segs.reduce((m, x) => (size(x) > size(m) || (size(x) === size(m) && x.n > m.n) ? x : m));
  };
  // Distance of a block from the lines beside it: past the day's colour, its border and a gap, so nothing touches.
  const edge = (d, last) => {
    const mk = ui.mark && d >= ui.mark.start && d <= ui.mark.end, inf = info.get(d), fr = free.get(d);
    if (!mk && !fr && !inf?.pub.length && !inf?.school.length) return '3px';
    const wk = weekday(d), side = mk && (last ? d === ui.mark.end || wk === 6 || parts(d + 1).d === 1 : d === ui.mark.start || wk === 0 || parts(d).d === 1);
    return `calc(var(${side ? '--g' : '--m'}) + ${fr && leave(d) ? 3.5 : 2}px)`;
  };
  const block = (x) => {
    const { g } = x, top = (o) => o.j / o.n, foot = (o) => (o.j + 1) / o.n;
    // Only segments that share some height are joined. Otherwise each one is a rounded block of its own.
    const [prev, next] = [x.prev, x.next].map((o) => (o && top(o) < foot(x) && foot(o) > top(x) ? o : null));
    // At a step the taller segment keeps its gap to the day line and the lower one reaches over to it.
    // With an outlined (movable) bar it also covers the piece of that border between them.
    const soft = !g.hol && g.s.impact !== 'blocked', over = soft ? 1.5 : 0.3; // --q in the stylesheet
    const joinL = !!prev && x.n >= prev.n, joinR = !!next && x.n > next.n;
    const left = joinL ? `calc(-${over}px - var(--bw,1px) - ${edge(x.from - 1, true)})` : edge(x.from), right = joinR ? `calc(-${over}px - var(--bw,1px) - ${edge(x.to + 1)})` : edge(x.to, true);
    // Step at each corner (top left, top right, bottom right, bottom left): null at the end of the bar, above 0 an outer corner,
    // below 0 an inner corner. The two curves of a low step share its height, so they never run into each other.
    const steps = [prev && top(prev) - top(x), next && top(next) - top(x), next && foot(x) - foot(next), prev && foot(x) - foot(prev)];
    const curve = (s) => `min(var(--rd), var(--lh) * ${(Math.abs(s) / 2).toFixed(4)})`;
    const round = steps.map((s) => (s === null ? 'var(--rd)' : s > 0 ? curve(s) : '0px')).join(' ');
    const kid = (texts, color) => { const b = h('b', { '--c': color }, texts[0]); b.texts = texts; return b; };
    const many = !g.hol && (g.s.persons.length > 1 || g.s.kind === 'vacation');
    let kids;
    if (g.hol) { const w = g.hol.short.split(' '); kids = [kid([g.hol.name, g.hol.short, w.length > 1 ? w.map((x) => x[0]).join('') : g.hol.short.slice(0, 3)])]; }
    else kids = g.s.persons.map((id) => kid([person(id).name, short(id)], many ? person(id).color : null));
    const cls = g.hol ? 'hol' : `${soft ? 'r2' : 'r3'}${many ? ' many' : ''}${g.s.kind === 'vacation' ? ' trip' : ''}`;
    const past = g.to < now ? ' past' : '', box = { '--w': x.to - x.from + 1, '--l': left, '--e2': right, '--r': x.j + 1, '--z': x.n, '--c': !g.hol && !many ? person(g.s.persons[0]).color : null };
    const el = h('i.blk', { ...box, class: cls + past + (joinL ? ' jl' : '') + (joinR ? ' jr' : ''), '--rad': round }, x === g.host && (g.hol ? kids : h('span.nm', kids)));
    if (x === g.host) { blocks.push(el); if (!g.hol && g.s.title) { const name = kid([g.s.title]); name.className = 'ti'; el.title2 = name; } }
    // Inner corners of a step: where this segment's top or foot meets the side of a taller neighbour, a small curve fills the angle.
    const cuts = ['tl', 'tr', 'br', 'bl'].map((k, i) => (steps[i] !== null && steps[i] < 0 ? h('i', { class: k, '--cr': curve(steps[i]) }, fillet()) : null)).filter(Boolean);
    return [el, cuts.length > 0 && h('i.cut', { ...box, class: cls + past }, cuts)];
  };
  // The title is shown with full names or, for several people, with short ones, as long as that takes no more than two lines.
  // Otherwise only the names: full, short, short with less and with no padding,
  // and in the end a field in each person's colour with the short name, or its first letter, inside.
  const fit = () => {
    if (!root.offsetWidth) return;
    // Screens round the 1px day line to whole dots, so it can be thinner. Bars that cross it need its real width.
    const lane = root.querySelector('.lanes');
    if (lane) root.style.setProperty('--bw', (lane.parentElement.getBoundingClientRect().width - lane.getBoundingClientRect().width).toFixed(3) + 'px');
    const over = (el, lv) => { const r = el.getBoundingClientRect(), p = (lv > 2 ? el.clientLeft + (lv - 3) * 0.75 : parseFloat(getComputedStyle(el).paddingLeft)) - 0.5; return [...el.querySelectorAll('b')].some((b) => { const c = b.getBoundingClientRect(); return c.left < r.left + p || c.right > r.right - p || c.top < r.top - 0.5 || c.bottom > r.bottom + 0.5; }); };
    const kidsOf = (el) => [...el.querySelectorAll('b')], write = (el, n) => { for (const b of kidsOf(el)) b.textContent = b.texts[Math.min(n, b.texts.length - 1)]; };
    // A title may be cut short with dots, but only if most of it can still be read.
    const titled = (el) => { const b = el.title2; return b.clientWidth >= 0.6 * b.scrollWidth && !over(el, 0) && new Set(kidsOf(el).map((c) => Math.round(c.getBoundingClientRect().top / 4))).size < 3; };
    for (const el of blocks) { kidsOf(el).forEach((b) => b.classList.remove('no')); el.classList.remove('tiny', 'snug', 'bare', 'one'); write(el, 0); if (el.title2) el.append(el.title2); }
    let todo = blocks.filter((el) => !el.title2 || !titled(el));
    const group = todo.filter((el) => el.title2 && el.classList.contains('many'));
    group.forEach((el) => write(el, 1));
    const ok = new Set(group.filter(titled));
    todo = todo.filter((el) => !ok.has(el));
    for (const el of todo) el.title2?.remove();
    for (let lv = 0; lv < 5 && todo.length; lv++) {
      if (lv === 3) todo.forEach((el) => el.classList.add('snug'));
      if (lv === 4) todo.forEach((el) => el.classList.add('bare'));
      for (const el of todo) write(el, lv);
      todo = todo.filter((el) => over(el, lv));
    }
    todo.forEach((el) => { el.classList.remove('snug', 'bare'); el.classList.add('tiny'); write(el, 1); });
    const tight = (el) => { const r = document.createRange(); return kidsOf(el).some((b) => { r.selectNodeContents(b); return r.getBoundingClientRect().width > b.clientWidth - (el.classList.contains('one') ? 0 : 1); }); };
    const people = todo.filter((el) => !el.classList.contains('hol'));
    for (const cut of [(s) => [...s][0], () => '']) people.filter(tight).forEach((el) => { el.classList.add('one'); for (const b of kidsOf(el)) { b.textContent = cut(b.texts[1]); b.classList.toggle('no', !b.textContent); } });
    // All parts of a striped bar show one pattern that starts at the same point, so it runs on across their edges.
    const zero = root.getBoundingClientRect(), striped = [...root.querySelectorAll('.blk.r2,.cut.r2 svg')].map((el) => [el, el.getBoundingClientRect()]);
    for (const [el, r] of striped) el.style.backgroundPosition = `${((zero.left - r.left) % 8).toFixed(2)}px ${((zero.top - r.top) % 8).toFixed(2)}px`;
  };

  const cell = (d) => {
    const i = d - from, inf = info.get(d), wk = weekday(d);
    const ranks = people.map((p) => busy.get(p.id)[i]);
    const away = people.filter((_, k) => ranks[k] === 3), maybe = people.filter((_, k) => ranks[k] === 2), infos = people.filter((_, k) => ranks[k] === 1);
    const cls = ['day'], win = ui.mark && d >= ui.mark.start && d <= ui.mark.end;
    if (wk > 4) cls.push('we');
    if (inf?.pub.length) cls.push('pub');
    if (d === now) cls.push('now');
    if (d < now) cls.push('past');
    const fr = free.get(d);
    if (fr) cls.push('free', leave(d) ? 'leave' : '');
    if (win) cls.push('win', d === ui.mark.start || wk === 0 || parts(d).d === 1 ? 'ws' : '', d === ui.mark.end || wk === 6 || parts(d + 1).d === 1 ? 'we2' : '');
    for (const v of vac) if (v.status === 'open' && d >= v.a && d <= v.b) cls.push('prop');
    const label = [fullDate(d), ...(inf?.pub || []).map((p) => p.name), away.length ? `${t('blocked')}: ${away.map((p) => p.name).join(', ')}` : '', maybe.length ? `${t('movable')}: ${maybe.map((p) => p.name).join(', ')}` : '', infos.length ? `${t('info')}: ${infos.map((p) => p.name).join(', ')}` : '', fr ? kindText(fr) : '', fr && leave(d) ? t('leaveDay') : ''].filter(Boolean).join('. ');
    const gs = starts.get(d), lanes = gs && h('span.lanes', { '--n': gs[0].n }, gs.map(block));
    const props = { type: 'button', class: cls.filter(Boolean).join(' '), 'data-d': d, tabindex: d === (y === parts(now).y ? now : from) ? 0 : -1, title: label, 'aria-label': label };
    if (inf?.school.length) props['--s'] = Math.round(35 + 65 * new Set(inf.school.map((x) => x.state)).size / nStates) + '%';
    if (props['--s']) props.class += ' sch';
    return h('button', props, h('span.n', String(parts(d).d)), lanes);
  };

  const tile = (mo) => {
    const a = ymd(y, mo, 1), b = a + daysInMonth(y, mo) - 1, foot = [];
    for (let w = a; w <= b; w += 7 - weekday(w)) place(w, Math.min(b, w + 6 - weekday(w)));
    for (const v of vac.filter((v) => v.status === 'fixed' && v.a <= b && v.b >= a)) foot.push(h('div.fv', h('b', v.title), ' ' + shortRange(v.a, v.b)));
    for (const v of vac.filter((v) => v.status === 'open' && v.a <= b && v.b >= a)) foot.push(h('div.fo', h('b', v.title + '?'), ' ' + shortRange(v.a, v.b)));
    const sch = new Map(); // states with identical dates share a line
    for (const [s, rs] of schoolIn(a, b)) { const k = rs.map((r) => (r.start === r.end ? dayNo(r.start) : `${dayNo(r.start)}–${dayNo(r.end)}`)).join(', '); sch.set(k, [...(sch.get(k) || []), s]); }
    const lines = [...sch];
    for (const [k, ss] of lines.slice(0, 3)) foot.push(h('div.fs', h('b', ss.map(abbr).join(' ')), ' ' + k));
    if (lines.length > 3) foot.push(h('div.fs', '+' + (lines.length - 3)));
    const ph = [...info].filter(([d, x]) => d >= a && d <= b && x.pub.length).map(([d, x]) => `${dayNo(d)} ${x.pub[0].name}${x.pub[0].states ? ` (${[...x.pub[0].states.map(abbr), ...x.pub[0].partial.map((s) => abbr(s) + '*')].join(' ')})` : ''}`);
    if (ph.length) foot.push(h('div.fp', ph.join(', ')));
    return h('section.month', { class: y === parts(now).y && mo === parts(now).m ? 'cur' : '' },
      h('h3', h('button', { type: 'button', onclick: () => openMonth(y, mo) }, monthName(mo))),
      h('div.grid', wds.map((w, i) => h('span.wd', { class: i > 4 ? 'we' : '' }, w)), Array.from({ length: weekday(a) }, () => h('span.nil')), Array.from({ length: b - a + 1 }, (_, i) => cell(a + i)), Array.from({ length: 6 - weekday(b) }, () => h('span.nil'))),
      h('div.foot', foot));
  };

  const root = h('div.yearview', Array.from({ length: 12 }, (_, i) => tile(i)));
  new ResizeObserver(fit).observe(root);
  document.fonts?.ready.then(fit);
  const dayOf = (e) => { const b = e.target.closest?.('.day'); return b ? +b.dataset.d : null; };

  selectDays(root, '.day', (start, end) => openEntry(null, { start, end }));
  root.addEventListener('click', (e) => { const d = dayOf(e); if (d !== null) openDay(d); });
  root.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], d = dayOf(e);
    if (!step || d === null) return;
    const n = root.querySelector(`[data-d="${d + step}"]`);
    if (n) { e.preventDefault(); e.target.tabIndex = -1; n.tabIndex = 0; n.focus(); }
  });
  return root;
}

export function legend() {
  const v = S.data.me.view;
  return h('div.legend', h('span', h('i.lb'), t('blocked')), h('span', h('i.lm'), t('movableInfo')), showSchool() && v.states.length > 0 && h('span', h('i.ls'), t('holidaysIn') + ' ' + v.states.map(abbr).join(', ')), v.public && h('span', h('i.lp', '3'), t('pubDays')), h('span', h('i.lf'), t('allFree')), h('span', h('i.lv'), t('leaveDay')));
}
