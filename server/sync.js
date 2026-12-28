import fs from 'node:fs';
import { all, get, run, tx } from './db.js';
import { cfg, unseal } from './config.js';
import { fetchIcs, parseIcs, CalError } from './ics.js';
import { bump } from './rev.js';

export function storeEvents(cal, text) {
  const { events, skipped } = parseIcs(text, { timed: !!cal.timed, year: new Date().getFullYear() });
  tx(() => {
    run('DELETE FROM events WHERE calendar_id = ?', cal.id);
    for (const e of events) run('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?)', cal.id, e.uid, e.title, e.start, e.end, e.yearly, e.timed);
    run('UPDATE calendars SET synced = ?, error = NULL, skipped = ? WHERE id = ?', Date.now(), skipped, cal.id);
  });
  bump();
  return events.length;
}

export async function syncCalendar(id, force) {
  const cal = get('SELECT * FROM calendars WHERE id = ?', id);
  if (!cal?.url) return;
  try {
    const r = await fetchIcs(unseal(cal.url), force ? null : cal.etag);
    if (!get('SELECT 1 FROM calendars WHERE id = ?', id)) return; // removed in the meantime
    if (r) { storeEvents(cal, r.text); run('UPDATE calendars SET etag = ? WHERE id = ?', r.etag, id); }
    else run('UPDATE calendars SET synced = ?, error = NULL WHERE id = ?', Date.now(), id);
  } catch (e) {
    if (!(e instanceof CalError)) console.error('calendar', id, e);
    run('UPDATE calendars SET error = ? WHERE id = ?', e instanceof CalError ? e.code : 'unreachable', id);
  }
  bump();
}

let running = false;
export async function syncAll() {
  if (running) return;
  running = true;
  try { for (const c of all('SELECT id FROM calendars WHERE url IS NOT NULL')) await syncCalendar(c.id); } finally { running = false; }
}

// School holidays: a snapshot ships with the app, newer data is fetched once a month.
const snapshot = JSON.parse(fs.readFileSync(new URL('../data-src/school-holidays.json', import.meta.url), 'utf8'));
let school = null;
export function schoolData() {
  if (!school) {
    school = { ...snapshot };
    for (const r of all('SELECT state, data FROM school')) school[r.state] = JSON.parse(r.data);
  }
  return school;
}
export function mergeSchool(rows, a, b) {
  const out = {};
  for (const r of rows) {
    if (r.groups?.length && !r.groups.some((g) => g.code === 'DE-MV-ABS')) continue; // vocational schools
    if (r.regionalScope !== 'Regional' || r.tags?.includes('Exception') || /Inseln|Islands/.test(JSON.stringify(r.comment || ''))) continue;
    const name = (l) => r.name.find((n) => n.language === l)?.text;
    for (const s of r.subdivisions || []) {
      const c = /^DE-([A-Z]{2})$/.exec(s.code)?.[1];
      if (c && snapshot[c]) (out[c] ||= []).push([r.startDate, r.endDate, name('DE') || '', name('EN') || name('DE') || '']);
    }
  }
  for (const [c, list] of Object.entries(out)) {
    if (list.length < 6) { delete out[c]; continue; } // looks incomplete: keep what we have
    out[c] = [...list, ...snapshot[c].filter((x) => x[1] < a || x[0] > b)].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  }
  return out;
}
export async function refreshSchool() {
  if (!cfg.refreshHolidays) return;
  const last = get('SELECT MAX(fetched) AS t FROM school')?.t || 0;
  if (Date.now() - last < 30 * 864e5) return;
  const y = new Date().getFullYear(), a = `${y}-01-01`, b = `${y + 1}-12-31`;
  try {
    const r = await fetch(`https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&validFrom=${a}&validTo=${b}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = mergeSchool(await r.json(), a, b);
    for (const [c, list] of Object.entries(data)) run('INSERT INTO school VALUES (?, ?, ?) ON CONFLICT(state) DO UPDATE SET data = excluded.data, fetched = excluded.fetched', c, JSON.stringify(list), Date.now());
    school = null; bump();
  } catch (e) { console.log('School holidays: using the built-in data for now.', e.message); }
}
