import { toDay, ymd, parts, daysInMonth } from './dates.js';

/** All occurrences between two days, from entries (manual + imported) and agreed vacations. */
export function spans(state, from, to) {
  const out = [];
  for (const e of state.entries) {
    const s = toDay(e.start), len = toDay(e.end) - s;
    if (!e.yearly) {
      if (s <= to && s + len >= from) out.push({ kind: 'entry', ref: e, title: e.title, persons: e.persons, impact: e.impact, start: s, end: s + len });
      continue;
    }
    const p = parts(s);
    for (let y = Math.max(p.y, parts(from).y - 1); y <= parts(to).y; y++) {
      const a = ymd(y, p.m, Math.min(p.d, daysInMonth(y, p.m)));
      if (a <= to && a + len >= from) out.push({ kind: 'entry', ref: e, title: e.title, persons: e.persons, impact: e.impact, start: a, end: a + len });
    }
  }
  for (const v of state.proposals) {
    if (v.status !== 'fixed') continue;
    const s = toDay(v.start), en = toDay(v.end);
    const going = v.persons.filter((p) => v.votes[p] !== 'no');
    if (s <= to && en >= from) out.push({ kind: 'vacation', ref: v, title: v.title, persons: going, impact: 'blocked', start: s, end: en });
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

export const RANK = { info: 1, movable: 2, blocked: 3 };

/** personId -> array with the strongest impact (0 to 3) for each day from..to. */
export function busyMap(list, personIds, from, to) {
  const m = new Map(personIds.map((id) => [id, new Uint8Array(to - from + 1)]));
  for (const s of list) for (const id of s.persons) {
    const a = m.get(id);
    if (!a) continue;
    for (let d = Math.max(s.start, from); d <= Math.min(s.end, to); d++) a[d - from] = Math.max(a[d - from], RANK[s.impact]);
  }
  return m;
}
