import { toDay, isWeekend } from './dates.js';
import { isPublicHoliday } from './holidays.js';
import { spans, busyMap } from './busy.js';

const prefix = (n, f) => {
  const p = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) p[i + 1] = p[i] + f(i);
  return p;
};

/** School holiday ranges of a state as day numbers. */
export const schoolRanges = (state, code) =>
  (state.school[code] || []).map(([a, b, de, en]) => ({ start: toDay(a), end: toDay(b), de, en }));

/**
 * Finds the best vacation windows. A person without entries counts as free.
 * o: { from, to (days), min (days), must:[personId], optional:[personId],
 *      school:'any'|'only'|'avoid', schoolStates:[code], limit,
 *      include: only windows that contain this day }
 */
export function suggest(state, o) {
  const { from, to, min } = o;
  const must = o.must || [], optional = (o.optional || []).filter((p) => !must.includes(p));
  const everyone = [...must, ...optional];
  const n = to - from + 1;
  if (!everyone.length || n < min || min < 1) return [];
  const person = new Map(state.persons.map((p) => [p.id, p]));
  const busy = busyMap(spans(state, from, to), everyone, from, to);

  const blocked = new Map(), movable = new Map();
  for (const id of everyone) {
    const a = busy.get(id);
    blocked.set(id, prefix(n, (i) => a[i] === 3));
    movable.set(id, prefix(n, (i) => a[i] === 2));
  }
  // Working days per Bundesland, so public holidays save the right people a leave day.
  const workers = everyone.map((id) => person.get(id)).filter((p) => p?.works);
  const leave = {};
  for (const c of new Set(workers.map((p) => p.state || ''))) {
    leave[c] = prefix(n, (i) => !isWeekend(from + i) && !isPublicHoliday(from + i, c));
  }
  // School days: 1 where school is on. Free: 1 where school holidays are running.
  const schoolOn = {}, schoolFree = {};
  for (const c of o.schoolStates || []) {
    const off = new Uint8Array(n);
    for (const r of schoolRanges(state, c)) for (let d = Math.max(r.start, from); d <= Math.min(r.end, to); d++) off[d - from] = 1;
    schoolFree[c] = prefix(n, (i) => off[i]);
    schoolOn[c] = prefix(n, (i) => !off[i] && !isWeekend(from + i) && !isPublicHoliday(from + i, c));
  }
  const codes = Object.keys(schoolOn);
  const mustSet = new Set(must);
  const all = [];

  for (let s = 0; s + min <= n; s++) for (let len = min; len <= min + 3 && s + len <= n; len++) {
    const e = s + len;
    if (o.include !== undefined && (from + s > o.include || from + e - 1 < o.include)) continue;
    const sum = (p) => p[e] - p[s];
    let cost = 0;
    const conflicts = [], moves = [];
    for (const id of everyone) {
      const w = mustSet.has(id) ? 1 : 0.4;
      const b = sum(blocked.get(id)), m = sum(movable.get(id));
      if (b) { conflicts.push({ id, days: b, must: mustSet.has(id) }); cost += w * (40 + 60 * b / len); }
      if (m) { moves.push({ id, days: m }); cost += w * (6 + 14 * m / len); }
    }
    let schoolDays = 0;
    if (o.school === 'only') for (const c of codes) {
      const k = sum(schoolOn[c]);
      if (k) { schoolDays = Math.max(schoolDays, k); cost += 45 + 60 * k / len; }
    }
    if (o.school === 'avoid' && codes.length) cost += 45 * Math.max(...codes.map((c) => sum(schoolFree[c]))) / len;
    const days = Object.fromEntries(Object.entries(leave).map(([c, p]) => [c, sum(p)]));
    const avg = workers.length ? workers.reduce((t, p) => t + days[p.state || ''], 0) / workers.length : 0;
    if (workers.length) cost += 45 * avg / len;
    cost += (len - min) * 0.3 + s * 0.002; // ties: the shorter, then the earlier window
    all.push({ start: from + s, end: from + e - 1, len, cost, conflicts, moves, schoolDays, leave: days });
  }
  all.sort((a, b) => a.cost - b.cost);

  // Keep results apart from each other, so the list shows real alternatives.
  const pick = [];
  for (const c of all) {
    if (pick.length >= (o.limit || 8)) break;
    // More than half of the required people missing is not a suggestion any more.
    if (must.length && c.conflicts.filter((x) => x.must).length > must.length / 2) continue;
    const near = pick.some((p) => Math.min(p.end, c.end) - Math.max(p.start, c.start) + 1 > 0.3 * Math.min(p.len, c.len));
    if (!near) pick.push(c);
  }
  return pick.map((c) => ({
    ...c,
    free: !c.conflicts.length && !c.moves.length && !c.schoolDays,
    leaveMin: Math.min(...Object.values(c.leave)), leaveMax: Math.max(...Object.values(c.leave)),
    hasWorkers: workers.length > 0,
    schoolIn: codes.filter((k) => schoolFree[k][c.end - from + 1] - schoolFree[k][c.start - from] > 0),
  }));
}
