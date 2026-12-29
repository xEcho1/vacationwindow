import { t } from './i18n.js';

/** h('button.main', { onclick, '--c': '#f00' }, 'Text', node, ...) */
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (props instanceof Node || typeof props !== 'object' || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('--')) el.style.setProperty(k, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (['value', 'checked', 'disabled', 'selected', 'open'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(5).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const ICONS = {
  plus: 'M12 5v14M5 12h14', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6L6 18', year: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  group: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 4.5a3.5 3.5 0 0 1 0 6M17 14.3c2.6.6 4 2.5 4 5.7',
  votes: 'M4 12l5 5L20 6', changes: 'M4 7h16M4 12h16M4 17h10', find: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20', settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.08l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.2 14H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-2.72l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10 3.2V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.18l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.8 10H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z', share: 'M4 20l1.3-4A8 8 0 1 1 8.5 19zM9 11h6M9 14h4', copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
};
export function icon(n) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[n]); s.append(p);
  return s;
}

export function toast(text, action) {
  const el = h('div.toast', h('span', text), action);
  document.getElementById('toasts').replaceChildren(el);
  setTimeout(() => el.remove(), action ? 12000 : 4000);
}

/** Opens a dialog. build(close) returns the content. */
export function dialog(title, build, cls = '') {
  const d = h('dialog', { class: cls, 'aria-label': title });
  const close = () => d.close();
  d.append(h('header.dh', h('h2', title), h('button.icon', { type: 'button', onclick: close, 'aria-label': t('close') }, icon('close'))), h('div.db', build(close, d)));
  // Close on a click outside, but not when a text selection merely ends there.
  let down = false;
  d.addEventListener('pointerdown', (e) => { down = e.target === d; });
  d.addEventListener('click', (e) => { if (e.target === d && down) close(); });
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}
export const ask = (text, yes, danger = true) => new Promise((ok) => {
  let r = false;
  dialog(yes, (close) => [h('p', text), h('div.acts', h('button.quiet', { type: 'button', onclick: close }, t('cancel')), h('button', { type: 'button', class: danger ? 'danger' : 'main', onclick: () => { r = true; close(); } }, yes))], 'small')
    .addEventListener('close', () => ok(r));
});

let ids = 0;
export function field(label, input, hint) {
  const id = input.id || (input.id = 'f' + ++ids);
  if (hint) input.setAttribute('aria-describedby', id + 'h');
  return h('div.field', h('label', { for: id }, label), input, hint && h('small', { id: id + 'h' }, hint));
}
export const check = (label, checked, hint, onchange) => {
  const input = h('input', { type: 'checkbox', checked, onchange: onchange && ((e) => onchange(e.target.checked)) });
  const el = h('label.check', input, h('span', label, hint && h('small', hint)));
  el.input = input;
  return el;
};
/** Radio buttons shown as one bar. options: [value, label, hint] */
export function choice(legend, options, value, onchange, cls = '') {
  const name = 'c' + ++ids;
  const el = h('fieldset.choice', { class: cls }, h('legend', legend), h('div.opts', options.map(([v, label, hint]) =>
    h('label', h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => { el.value = v; onchange?.(v); } }), h('span', h('b', label), hint && h('small', hint))))));
  el.value = value;
  return el;
}
/** Form that shows the error of its action next to the buttons. */
export function form(kids, submitLabel, action, extra) {
  const err = h('p.err', { role: 'alert' }), btn = h('button.main', { type: 'submit' }, submitLabel);
  return h('form', { novalidate: true, async onsubmit(e) {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await action(); } catch (x) { err.textContent = errorText(x); err.scrollIntoView({ block: 'nearest' }); } finally { btn.disabled = false; }
  } }, kids, err, h('div.acts', extra, btn));
}
export const errorText = (e) => { const s = t('e.' + (e.code || '')); return s.startsWith('e.') ? t('e.server_error') : s; };
export const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (!e.code) console.error(e); toast(errorText(e)); } };

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast(t('copied')); } catch {
    dialog(t('copy'), () => { const a = h('textarea', { rows: 6, readonly: true, value: text }); setTimeout(() => a.select()); return a; }, 'small');
  }
}
export const waLink = (text, label = t('share'), cls = 'quiet', onclick) =>
  h('a.btn', { class: cls, href: 'https://wa.me/?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener noreferrer', onclick }, icon('share'), label);
