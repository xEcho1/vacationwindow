// Reads calendar links (ICS) from Google, Apple, Outlook, Nextcloud and others.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import ICAL from 'ical.js';
import { cfg } from './config.js';

const MAX_BYTES = 15 * 1024 * 1024;
export class CalError extends Error { constructor(code) { super(code); this.code = code; } }

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(a, p, 'ipv6');
export function isPrivate(ip) {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (m) ip = m[1];
  if (/^::ffff:/i.test(ip)) return true;
  return blocked.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}
// The address is checked at connection time, so a DNS answer cannot change in between.
function lookup(host, opts, cb) {
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(new CalError('unreachable'));
    if (!cfg.privateHosts.includes(host.toLowerCase()) && list.some((a) => isPrivate(a.address))) return cb(new CalError('private_address'));
    return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}

export function normalizeUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim().replace(/^webcals?:\/\//i, 'https://')); } catch { throw new CalError('bad_url'); }
  if (!/^https?:$/.test(u.protocol) || u.href.length > 2000) throw new CalError('bad_url');
  return u.href;
}

function request(url, etag) {
  return new Promise((ok, no) => {
    const u = new URL(url), host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isPrivate(host) && !cfg.privateHosts.includes(host)) return no(new CalError('private_address'));
    const headers = { 'user-agent': 'Vacationwindow/1.0', accept: 'text/calendar, */*;q=0.5', 'accept-encoding': 'gzip' };
    if (etag) headers['if-none-match'] = etag;
    if (u.username) headers.authorization = 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
    const req = (u.protocol === 'https:' ? https : http).get(u, { lookup, headers, signal: AbortSignal.timeout(30000) }, ok);
    req.on('error', (e) => no(e instanceof CalError ? e : new CalError('unreachable')));
  });
}

export async function fetchIcs(raw, etag) {
  let url = normalizeUrl(raw);
  for (let hop = 0; hop < 6; hop++) {
    const res = await request(url, etag);
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      url = normalizeUrl(new URL(res.headers.location, url).href);
      continue;
    }
    if (res.statusCode === 304) { res.resume(); return null; }
    if (res.statusCode !== 200) { res.resume(); throw new CalError([401, 403, 404, 410].includes(res.statusCode) ? 'no_access' : 'unreachable'); }
    const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
    const chunks = []; let size = 0;
    try {
      for await (const c of stream) { size += c.length; if (size > MAX_BYTES) { res.destroy(); throw new CalError('too_big'); } chunks.push(c); }
    } catch (e) { throw e instanceof CalError ? e : new CalError('unreachable'); }
    return { text: Buffer.concat(chunks).toString('utf8'), etag: res.headers.etag || null };
  }
  throw new CalError('unreachable');
}

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const pad = (n) => String(n).padStart(2, '0');
const dayBefore = (iso) => new Date(Date.parse(iso + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
function local(t) { // -> [iso date, minutes since midnight] in the configured time zone
  if (t.isDate || t.zone === ICAL.Timezone.localTimezone) return [`${t.year}-${pad(t.month)}-${pad(t.day)}`, t.hour * 60 + t.minute];
  const p = Object.fromEntries(fmt.formatToParts(t.toJSDate()).map((x) => [x.type, x.value]));
  return [`${p.year}-${p.month}-${p.day}`, +p.hour * 60 + +p.minute];
}

/** Returns { events, skipped }. Timed appointments shorter than a day are only kept with opts.timed. */
export function parseIcs(text, opts) {
  let root;
  try { root = ICAL.parse(text.replace(/^\uFEFF/, '')); } catch { throw new CalError('not_a_calendar'); }
  if (Array.isArray(root[0])) root = root.find((c) => c[0] === 'vcalendar') || root[0];
  if (root[0] !== 'vcalendar') throw new CalError('not_a_calendar');
  const cal = new ICAL.Component(root);
  ICAL.TimezoneService.reset();
  for (const z of cal.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(z); } catch { /* broken zone: its times are read as local time */ }
  }
  const from = `${opts.year - 1}-01-01`, to = `${opts.year + 3}-12-31`;
  const groups = new Map();
  for (const c of cal.getAllSubcomponents('vevent')) {
    const uid = String(c.getFirstPropertyValue('uid') || '') || `x-${c.getFirstPropertyValue('summary')}-${c.getFirstPropertyValue('dtstart')}`;
    const g = groups.get(uid) || groups.set(uid, { main: null, ex: [] }).get(uid);
    if (c.hasProperty('recurrence-id')) g.ex.push(c); else g.main = c;
  }
  const events = []; let skipped = 0;
  const deadline = Date.now() + 8000;
  const add = (uid, ev, start, end, yearly) => {
    if (String(ev.component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') return;
    let [s, sm] = local(start), [e, em] = local(end || start);
    const allDay = start.isDate;
    if (allDay ? e > s : e > s && em === 0) e = dayBefore(e);
    if (e < s) e = s;
    if (e < from || s > to) return;
    const long = allDay || (end && end.toUnixTime() - start.toUnixTime() >= 86400);
    if (!long && !opts.timed) { skipped++; return; }
    const clock = long ? '' : `${pad(Math.floor(sm / 60))}:${pad(sm % 60)} `;
    events.push({ uid: uid.slice(0, 300), title: (clock + String(ev.summary || '')).slice(0, 200), start: s, end: e, yearly: yearly ? 1 : 0, timed: long ? 0 : 1 });
  };
  for (const [uid, g] of groups) {
    if (events.length > 20000) break;
    try {
      if (!g.main) { for (const c of g.ex) { const e = new ICAL.Event(c, { exceptions: [] }); add(uid, e, e.startDate, e.endDate); } continue; }
      const ev = new ICAL.Event(g.main, { exceptions: g.ex });
      if (!ev.isRecurring()) { add(uid, ev, ev.startDate, ev.endDate); continue; }
      const rule = g.main.getFirstPropertyValue('rrule');
      const yearly = rule?.freq === 'YEARLY' && ev.startDate.isDate && ev.duration.toSeconds() <= 86400;
      const it = ev.iterator();
      for (let n = 0, t; n < 60000 && (t = it.next()); n++) {
        if (t.year > opts.year + 3 || (n % 500 === 0 && Date.now() > deadline)) break;
        if (t.year < opts.year - 2) continue;
        const o = ev.getOccurrenceDetails(t);
        add(uid, o.item, o.startDate, o.endDate, yearly);
      }
    } catch { skipped++; }
  }
  return { events, skipped };
}
