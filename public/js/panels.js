import { h, dialog, field, form, toast, waLink, ask, guard, icon } from './ui.js';
import { t, plural, rangeText, monthName, shortRange, stamp } from './i18n.js';
import { toDay, parts, today } from './shared/dates.js';
import { S, ui, act, person, yearSpan, changed, names, at, shareUrl } from './store.js';
import { chips, dateFields, peoplePicker, answersFor } from './entries.js';

/* ---------- voting ---------- */
const voteText = (p) => p.status === 'fixed'
  ? `${t('shareFixed')}: ${p.title}\n${rangeText(toDay(p.start), toDay(p.end), true)}\n${names(p.persons.filter((x) => p.votes[x] !== 'no'))}`
  : `${p.title}: ${rangeText(toDay(p.start), toDay(p.end), true)}\n${t('askVote')}\n${shareUrl('p-' + p.id)}`;

export function openProposal(r, persons) {
  dialog(t('newVote'), (close) => {
    const title = h('input', { type: 'text', maxlength: 120, value: t('voteTitle', { m: monthName(parts(r.start).m) }) }), dates = dateFields(r.start, r.end), who = peoplePicker(persons, t('whoCome')), note = h('textarea', { rows: 2, maxlength: 1000 });
    return form([field(t('title'), title), dates.el, who, field(t('note'), note)], t('ask'), async () => {
      const b = { group: S.group.id, title: title.value, ...dates.get(), persons: who.get(), note: note.value };
      const { id } = await act('POST', '/proposals', b);
      close(); ui.mark = null; location.hash = at('votes');
      toast(t('voteStarted'), waLink(voteText({ ...b, id, votes: {} }), t('shareShort')));
    });
  });
}

const ANSWERS = ['yes', 'maybe', 'no'], MARK = { yes: '✓', maybe: '?', no: '✕' };
/** The result as one bar per answer with the names below, then the votes this user can cast. */
function result(p, own) {
  const of = (v) => p.persons.filter((x) => (p.votes[x] || 'open') === v), n = p.persons.length, open = of('open');
  const mine = p.status === 'open' ? p.persons.filter((x) => own.has(x)) : [];
  return [
    h('div.vhead', h('h3', t('result')), h('span', t('voted', { a: n - open.length, n }))),
    h('ul.tally', ANSWERS.map((v) => { const who = of(v); return h('li', { class: v }, h('span', h('i.mk', { 'aria-hidden': 'true' }, MARK[v]), t(v)), h('span.vbar', h('i', { '--w': `${who.length / n * 100}%` })), h('b', String(who.length)), who.length > 0 && h('div', chips(who, true))); })),
    open.length > 0 && h('p.missing', h('span', t('noAnswer')), chips(open, true)),
    mine.length > 0 && h('div.ballot', h('h3', t('yourVote')), mine.map((x) => h('div.mine', h('span', person(x).name), h('div.seg', { role: 'group', 'aria-label': person(x).name }, ANSWERS.map((v) => h('button', { type: 'button', class: v, 'aria-pressed': String(p.votes[x] === v), onclick: guard(() => act('POST', `/proposals/${p.id}/vote`, { person: x, value: p.votes[x] === v ? null : v })) }, t(v)))))))];
}

export function votesPanel(focusId) {
  const list = [...S.data.proposals].sort((a, b) => (a.status === b.status ? (a.start < b.start ? -1 : 1) : a.status === 'open' ? -1 : 1));
  const own = new Set(answersFor());
  const [ya] = yearSpan(ui.year), d = Math.max(today(), ya) + 30;
  return h('section.panel',
    h('div.acts.first', h('button', { type: 'button', onclick: () => openProposal({ start: d, end: d + 8 }, S.data.persons.map((p) => p.id)) }, icon('plus'), t('newVote'))),
    !list.length && h('p.dim', t('noVotes')),
    list.map((p) => {
      const a = toDay(p.start), b = toDay(p.end);
      return h('article.vote', { id: 'p-' + p.id, class: p.status + (focusId === p.id ? ' on' : '') },
        h('button.wh', { type: 'button', onclick: () => { ui.mark = { start: a, end: b }; if (parts(a).y !== ui.year) { ui.year = parts(a).y; changed(); } changed.mark?.(true); } }, h('b', p.title), h('span', rangeText(a, b, parts(a).y !== ui.year) + ', ' + t('days', { n: b - a + 1 })), p.status === 'fixed' && h('span.ok', t('fixed'))),
        p.note && h('p', p.note),
        ...result(p, own),
        h('div.acts', waLink(voteText(p), t('shareShort'), 'quiet slim'), p.editable && [
          h('button.quiet.slim.red', { type: 'button', onclick: guard(async () => { if (await ask(t('delVoteQ', { n: p.title }), t('del'))) { ui.mark = null; await act('DELETE', '/proposals/' + p.id); } }) }, t('del')),
          p.status === 'open' ? h('button.slim', { type: 'button', onclick: guard(async () => { await act('PUT', '/proposals/' + p.id, { status: 'fixed' }); toast(t('fixedT'), waLink(voteText({ ...p, status: 'fixed' }), t('shareShort'))); }) }, t('fix'))
            : h('button.quiet.slim', { type: 'button', onclick: guard(() => act('PUT', '/proposals/' + p.id, { status: 'open' })) }, t('reopen'))]));
    }));
}

/* ---------- changes ---------- */
const lineOf = (a) => {
  const joined = a.action.endsWith('join'), what = joined ? '' : a.title || t('privEntry');
  return { head: t('a.' + a.action, { a: a.actor }), body: what && `${what}${a.start ? ', ' + shortRange(toDay(a.start), toDay(a.end)) + ' ' + a.start.slice(0, 4) : ''}`, who: joined ? '' : names(a.persons) };
};
export function changesPanel() {
  const list = S.data.activity, fresh = list.filter((a) => a.id > S.data.sharedUpTo);
  const text = `${t('news', { t: S.group.title })}:\n` + fresh.slice(0, 15).reverse().map((a) => { const l = lineOf(a); return `• ${l.head}${l.body ? ': ' + l.body : ''}${l.who ? ` (${l.who})` : ''}`; }).join('\n') + (fresh.length > 15 ? `\n… +${fresh.length - 15}` : '') + '\n' + shareUrl(at());
  return h('section.panel',
    list.length > 0 && (fresh.length ? h('div.acts.first', waLink(text, plural('shareNew', fresh.length), 'main', () => { act('POST', `/groups/${S.group.id}/shared`, { id: list[0].id }).catch(() => {}); })) : h('p.dim', t('allShared'))),
    list.length ? h('ul.feed', list.map((a) => { const l = lineOf(a); return h('li', { class: a.id > S.data.sharedUpTo ? 'new' : '' }, h('span', l.head), l.body && h('b', l.body), l.who && h('span', l.who), h('time', stamp(a.ts))); })) : h('p.dim', t('noChanges')));
}
