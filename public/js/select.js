// Choosing several days in a calendar: drag with the mouse, or press and hold a day and then move on a touch screen.
import { h } from './ui.js';
import { rangeText, plural } from './i18n.js';

const HOLD = 400, SLACK = 10; // ms until a press counts as holding, px a finger may move before that

/** root: the calendar, cell: selector of its days (with data-d), pick(start, end): called with the chosen days. */
export function selectDays(root, cell, pick) {
  let start = null, end = null, moved = false, skip = false;
  // Bars lie on top of the days, so look through them.
  const dayAt = (x, y) => { const c = document.elementsFromPoint(x, y).map((e) => e.closest(cell)).find((e) => e && root.contains(e)); return c ? +c.dataset.d : null; };
  const paint = (on) => {
    root.classList.toggle('selecting', on);
    const a = Math.min(start, end), b = Math.max(start, end);
    root.querySelectorAll(cell).forEach((c) => c.classList.toggle('sel', on && +c.dataset.d >= a && +c.dataset.d <= b));
  };
  const finish = (ok) => { const a = Math.min(start, end), b = Math.max(start, end); paint(false); start = end = null; if (ok) pick(a, b); };

  /* mouse */
  root.addEventListener('pointerdown', (e) => {
    skip = false;
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    start = end = dayAt(e.clientX, e.clientY); moved = false;
    if (start === null) return;
    const move = (m) => { if (!(m.buttons & 1)) return stop(); const d = dayAt(m.clientX, m.clientY); if (d !== null && d !== end) { end = d; moved = true; paint(true); } };
    const stop = (u) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', stop);
      if (start === null) return;
      skip = moved; finish(moved && u?.type === 'pointerup' && start !== end);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', stop);
  });
  // The click that follows a selection must not open a day as well.
  root.addEventListener('click', (e) => { if (skip) { skip = false; e.stopPropagation(); e.preventDefault(); } }, true);

  /* touch: scrolling and tapping stay as they are until a day is held */
  let timer = 0, holding = false, x0 = 0, y0 = 0, x = 0, y = 0, pill = null, scroll = 0;
  const update = () => {
    const d = dayAt(x, y);
    if (d !== null && d !== end) { end = d; paint(true); }
    const a = Math.min(start, end), b = Math.max(start, end);
    pill.textContent = `${rangeText(a, b)}, ${plural('days', b - a + 1)}`;
  };
  const release = () => { clearTimeout(timer); clearInterval(scroll); pill?.remove(); pill = null; holding = false; };
  const scroller = () => { let e = root.parentElement; while (e && !(e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e || document.scrollingElement; };
  root.addEventListener('touchstart', (e) => {
    if (holding) { release(); finish(false); return; } // a second finger
    release();
    if (e.touches.length !== 1) return;
    x0 = x = e.touches[0].clientX; y0 = y = e.touches[0].clientY;
    const d = dayAt(x, y);
    if (d === null) return;
    timer = setTimeout(() => {
      holding = true; start = end = d; paint(true); navigator.vibrate?.(15);
      // Shows the dates, as the finger covers them.
      pill = h('div.selpill', { role: 'status' }); (root.closest('dialog') || document.body).append(pill); update();
      const box = scroller();
      scroll = setInterval(() => { const step = y < 80 ? -7 : y > innerHeight - 110 ? 7 : 0; if (step) { box.scrollBy(0, step); update(); } }, 16);
    }, HOLD);
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    x = e.touches[0].clientX; y = e.touches[0].clientY;
    if (holding) { e.preventDefault(); update(); } else if (Math.hypot(x - x0, y - y0) > SLACK) clearTimeout(timer);
  }, { passive: false });
  root.addEventListener('touchend', (e) => { const on = holding; release(); if (on) { e.preventDefault(); finish(true); } }, { passive: false });
  root.addEventListener('touchcancel', () => { const on = holding; release(); if (on) finish(false); });
  root.addEventListener('contextmenu', (e) => { if (holding || e.pointerType === 'touch') e.preventDefault(); });
}
