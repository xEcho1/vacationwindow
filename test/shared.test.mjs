import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toDay, toIso, weekday, isIso, ymd } from '../public/js/shared/dates.js';
import { publicHolidays, easter, isPublicHoliday, STATES } from '../public/js/shared/holidays.js';
import { suggest } from '../public/js/shared/suggest.js';
import { spans } from '../public/js/shared/busy.js';
const school = JSON.parse(fs.readFileSync(new URL('../data-src/school-holidays.json', import.meta.url)));
const P = (id, x = {}) => ({ id, state: 'BY', works: true, ...x });
const E = (persons, start, end, impact = 'blocked', x = {}) => ({ persons, start, end, impact, title: 't', ...x });
const S = (persons, entries, proposals = []) => ({ persons, entries, proposals, school });

test('dates', () => {
  assert.equal(weekday(toDay('2026-12-28')), 0);
  assert.equal(toIso(toDay('2028-02-29')), '2028-02-29');
  assert.ok(!isIso('2027-02-29') && !isIso('x') && isIso('2027-02-28'));
});
test('easter', () => {
  assert.equal(toIso(easter(2027)), '2027-03-28');
  assert.equal(toIso(easter(2028)), '2028-04-16');
});
test('16 states, all with school data to mid 2030', () => {
  assert.equal(Object.keys(STATES).length, 16);
  for (const c of Object.keys(STATES)) assert.ok(school[c].at(-1)[1] > '2030-06', c);
});
test('yearly entries repeat, 29 February included', () => {
  const l = spans(S([P(1)], [E([1], '2024-02-29', '2024-02-29', 'info', { yearly: true })]), ymd(2027, 0, 1), ymd(2028, 11, 31));
  assert.deepEqual(l.map((x) => toIso(x.start)), ['2027-02-28', '2028-02-29']);
});
test('empty calendar means free, and Easter saves leave days', () => {
  const r = suggest(S([P(1), P(2)], []), { from: toDay('2027-03-01'), to: toDay('2027-04-30'), min: 9, must: [1, 2], school: 'any' });
  assert.ok(r[0].free);
  assert.ok(isPublicHoliday(toDay('2027-03-26'), 'BY') && r[0].start <= toDay('2027-03-29') && r[0].end >= toDay('2027-03-29'));
  assert.equal(r[0].leaveMax, 4);
});
test('conflicts move the window or are reported', () => {
  const st = S([P(1), P(2)], [E([1], '2027-07-01', '2027-07-20'), E([2], '2027-07-28', '2027-07-28')]);
  const r = suggest(st, { from: toDay('2027-07-01'), to: toDay('2027-07-31'), min: 9, must: [1, 2], school: 'any' });
  assert.ok(!r[0].free);
  assert.deepEqual(r[0].conflicts, [{ id: 2, days: 1, must: true }]);
});
test('school rule: only inside the holidays of every selected state', () => {
  const r = suggest(S([P(1)], []), { from: toDay('2027-01-10'), to: toDay('2027-12-31'), min: 14, must: [1], school: 'only', schoolStates: ['BY', 'NW'] });
  assert.equal(r[0].schoolDays, 0);
  for (const c of ['BY', 'NW']) for (let d = r[0].start; d <= r[0].end; d++) {
    assert.ok(weekday(d) > 4 || isPublicHoliday(d, c) || school[c].some(([a, b]) => toDay(a) <= d && toDay(b) >= d), c + toIso(d));
  }
});
test('agreed vacations block those who go', () => {
  const v = { status: 'fixed', start: '2027-07-01', end: '2027-07-10', persons: [1, 2], votes: { 2: 'no' }, title: 'v' };
  assert.deepEqual(spans(S([P(1), P(2)], [], [v]), 0, 1e6)[0].persons, [1]);
});
test('60 people and a full year stay fast', () => {
  const ps = Array.from({ length: 60 }, (_, i) => P(i)), t = Date.now();
  suggest(S(ps, ps.map((p) => E([p.id], '2027-05-01', '2027-05-09'))), { from: toDay('2027-01-01'), to: toDay('2027-12-31'), min: 14, must: ps.map((p) => p.id), school: 'avoid', schoolStates: Object.keys(STATES) });
  assert.ok(Date.now() - t < 1000);
});
test('windows can be limited to those that contain a day', () => {
  const d = toDay('2027-04-01'), r = suggest(S([P(1)], []), { from: toDay('2027-03-20'), to: toDay('2027-04-04'), include: d, min: 9, must: [1], school: 'any' });
  assert.ok(r.length && r.every((x) => x.start <= d && x.end >= d));
});
