// Runs the real server against a small mail sink and a small calendar host.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COLORS } from '../public/js/shared/colors.js';

const PORT = 3210, BASE = `http://localhost:${PORT}`;
const mails = [], Y = new Date().getFullYear() + 1;
let proc, smtp, icsHost, log = '';
const wait = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } throw new Error('timeout ' + f + log); };
const decode = (m) => m.replace(/=\r\n/g, '').replace(/(=[0-9A-F]{2})+/g, (x) => Buffer.from(x.replace(/=/g, ''), 'hex').toString('utf8'));

const ICS = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//EN\r
BEGIN:VTIMEZONE\r\nTZID:America/New_York\r\nBEGIN:STANDARD\r\nDTSTART:19701101T020000\r\nTZOFFSETFROM:-0400\r\nTZOFFSETTO:-0500\r\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700308T020000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r
BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Ganztags\r\nDTSTART;VALUE=DATE:${Y}0310\r\nDTEND;VALUE=DATE:${Y}0313\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Zahnarzt\r\nDTSTART:${Y}0315T080000Z\r\nDTEND:${Y}0315T090000Z\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:Reise\r\nDTSTART;TZID=America/New_York:${Y}0401T200000\r\nDTEND;TZID=America/New_York:${Y}0403T100000\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Geburtstag\r\nDTSTART;VALUE=DATE:19600520\r\nRRULE:FREQ=YEARLY\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:e\r\nSUMMARY:Block\r\nDTSTART;VALUE=DATE:${Y}0601\r\nDTEND;VALUE=DATE:${Y}0603\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\nEXDATE;VALUE=DATE:${Y}0608\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:e\r\nRECURRENCE-ID;VALUE=DATE:${Y}0615\r\nSUMMARY:Block verschoben\r\nDTSTART;VALUE=DATE:${Y}0620\r\nDTEND;VALUE=DATE:${Y}0621\r\nEND:VEVENT\r
BEGIN:VEVENT\r\nUID:f\r\nSUMMARY:Abgesagt\r\nSTATUS:CANCELLED\r\nDTSTART;VALUE=DATE:${Y}0701\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

class Client {
  cookie = '';
  async call(method, p, body, headers = {}) {
    const r = await fetch(BASE + '/api' + p, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0];
    return { status: r.status, ...(await r.json()) };
  }
  ok = async (...a) => { const r = await this.call(...a); assert.equal(r.status, 200, a[1] + ' ' + JSON.stringify(r)); return r; };
  no = async (code, ...a) => { const r = await this.call(...a); assert.equal(r.error, code, a[1]); };
  state = () => this.ok('GET', '/state');
}
const mailTo = (to, word) => wait(() => mails.find((m) => m.to.includes(to) && (!word || m.text.includes(word))));
const tokenIn = (m) => /start#([\w-]+)/.exec(m.text)[1];
const admin = new Client(), mia = new Client(), anna = new Client(), out = new Client();
let fam; // the group that Jonas, Mia and Anna share

before(async () => {
  smtp = net.createServer((s) => {
    let data = null, to = '', buf = '';
    s.write('220 test\r\n');
    s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data !== null) { if (l === '.') { mails.push({ to, raw: data, text: decode(data) }); data = null; s.write('250 ok\r\n'); } else data += l + '\r\n'; continue; }
      if (/^RCPT/.test(l)) to = l; if (/^DATA/.test(l)) { data = ''; s.write('354 go\r\n'); } else if (/^QUIT/.test(l)) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } });
    s.on('error', () => {});
  }).listen(3225);
  icsHost = http.createServer((q, r) => { if (q.url === '/r.ics') return r.writeHead(302, { location: '/a.ics' }).end(); if (q.url === '/a.ics') return r.end(ICS); if (q.url === '/html') return r.end('<html>'); if (q.url === '/evil') return r.writeHead(302, { location: 'http://127.0.0.1:3226/a.ics' }).end(); r.writeHead(404).end(); }).listen(3226);
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env: { ...process.env, PORT, BASE_URL: BASE, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'uf-')), ADMIN_EMAIL: 'Jonas@Example.org', SMTP_HOST: 'localhost', SMTP_PORT: '3225', SMTP_REQUIRE_TLS: 'false', SMTP_FROM: 'Urlaub <urlaub@example.org>', ALLOW_PRIVATE_CALENDAR_HOSTS: 'localhost', REFRESH_HOLIDAYS: 'false', TZ: 'Europe/Berlin' } });
  proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  await wait(() => /First start/.test(log));
});
after(() => { proc.kill(); smtp.close(); icsHost.close(); });

test('first start: admin link by email, works once, and only after pressing the button', async () => {
  const token = tokenIn(await mailTo('jonas@example.org'));
  assert.equal((await admin.ok('POST', '/token/peek', { token })).kind, 'invite');
  await admin.ok('POST', '/token/peek', { token });
  await admin.ok('POST', '/token/accept', { token, name: 'Jonas', state: 'BY', lang: 'de' });
  await out.no('link_expired', 'POST', '/token/accept', { token, name: 'X' });
  const s = await admin.state();
  assert.equal(s.me.role, 'admin'); assert.equal(s.persons[0].name, 'Jonas'); assert.ok(s.admin);
});
test('without a session nothing is readable', async () => {
  await out.no('signed_out', 'GET', '/state');
  await out.no('signed_out', 'POST', '/entries', {});
  assert.deepEqual(Object.keys(await out.ok('GET', '/public')).sort(), ['https', 'requests', 'smtp', 'status', 'title']);
});
test('access request, approval and invitation for a partner and another household', async () => {
  const s = await admin.state();
  assert.deepEqual(s.groups, []);
  fam = (await admin.ok('POST', '/groups', { title: 'Familie', titles: true, persons: [] })).id;
  await admin.ok('POST', '/household', { name: 'Berger' });
  const berger = (await admin.state()).household;
  assert.deepEqual([berger.name, berger.head, berger.editable], ['Berger', s.me.person, true]);
  await admin.ok('PUT', '/persons/' + s.me.person, { name: 'Jonas', state: 'BY', works: true, color: '#2563c9' });
  await admin.ok('PUT', '/persons/' + s.me.person, { name: 'Jonas', state: 'BY', works: true, color: '#12805c' });
  assert.ok(COLORS.includes((await admin.state()).persons[0].color)); // a green one is not accepted
  await out.ok('POST', '/auth/request', { email: 'anna@example.org', name: 'Anna', message: 'Hallo', lang: 'en' });
  await mailTo('jonas@example.org', 'anna@example.org');
  assert.equal((await admin.state()).admin.requests.length, 1);
  assert.ok((await admin.ok('POST', '/admin/invites', { email: 'anna@example.org', name: 'Anna', newHousehold: 'Köln', lang: 'en', group: fam })).sent);
  assert.equal((await admin.state()).admin.requests.length, 0);
  await admin.ok('POST', '/admin/invites', { email: 'mia@example.org', name: 'Mia', household: berger.id, lang: 'de', group: fam });
  const m = await mailTo('anna@example.org'); assert.match(m.text, /Accept invitation/);
  assert.equal((await anna.ok('POST', '/token/peek', { token: tokenIn(m) })).household, 'Köln');
  await anna.ok('POST', '/token/accept', { token: tokenIn(m), name: 'Anna', state: 'NW', lang: 'en' });
  await mia.ok('POST', '/token/accept', { token: tokenIn(await mailTo('mia@example.org')), name: 'Mia', state: 'BY', lang: 'de' });
  assert.equal((await mia.state()).persons.length, 3);
  assert.equal((await mia.state()).admin, undefined);
  // Jonas runs his household, so Mia is in it directly. Anna is the first in hers and runs it.
  assert.equal((await mia.state()).household.head, s.me.person); assert.equal((await mia.state()).household.editable, false);
  assert.equal((await anna.state()).household.head, (await anna.state()).me.person);
});
test('shared entries, private titles and edit rights', async () => {
  const j = (await admin.state()).me.person, mi = (await mia.state()).me.person;
  const e = { title: 'Hochzeit', start: `${Y}-06-11`, end: `${Y}-06-13`, persons: [j, mi], impact: 'blocked' };
  const { id: shared } = await admin.ok('POST', '/entries', e);
  const { id: secret } = await mia.ok('POST', '/entries', { ...e, title: 'Überraschung', note: 'geheim', share: 'house', persons: [mi] });
  const seen = (await anna.state()).entries;
  assert.deepEqual(seen.find((x) => x.id === shared).persons, [j, mi]);
  assert.equal(JSON.stringify(await anna.state()).includes('Überraschung'), false);
  assert.equal(JSON.stringify(await anna.state()).includes('geheim'), false);
  assert.equal((await admin.state()).entries.find((x) => x.id === secret).title, 'Überraschung'); // same household
  await anna.no('not_allowed', 'PUT', '/entries/' + shared, e);
  await anna.no('not_allowed', 'DELETE', '/entries/' + shared);
  await mia.ok('PUT', '/entries/' + shared, { ...e, title: 'Hochzeit Lena' }); // partner may edit
  await admin.no('end_before_start', 'POST', '/entries', { ...e, end: `${Y}-06-01` });
  await admin.no('no_persons', 'POST', '/entries', { ...e, persons: [999] });
  await admin.no('bad_dates', 'POST', '/entries', { ...e, start: `${Y}-02-30` });
  await anna.ok('POST', '/persons', { name: 'Kind', household: (await admin.state()).household.id, state: 'NW', school: true });
  assert.equal((await anna.state()).persons.find((p) => p.name === 'Kind').household, 'Köln'); // cannot move into another household
  await anna.no('not_allowed', 'PUT', '/persons/' + j, { name: 'Hacked' });
  await anna.no('not_allowed', 'POST', '/admin/invites', { email: 'x@y.de', name: 'x' });
});
test('calendar link: dates, time zones, series, exceptions and privacy', async () => {
  const me = (await anna.state()).me.person, c = { name: 'Google', persons: [me], impact: 'blocked', share: 'house' };
  await anna.no('private_address', 'POST', '/calendars', { ...c, url: 'http://127.0.0.1:3226/a.ics' });
  await anna.no('private_address', 'POST', '/calendars', { ...c, url: 'http://localhost:3226/evil' });
  await anna.no('private_address', 'POST', '/calendars', { ...c, url: 'http://[::1]:3226/a.ics' });
  await anna.no('not_a_calendar', 'POST', '/calendars', { ...c, url: 'http://localhost:3226/html' });
  await anna.no('no_access', 'POST', '/calendars', { ...c, url: 'http://localhost:3226/none' });
  await anna.no('bad_url', 'POST', '/calendars', { ...c, url: 'file:///etc/passwd' });
  const { id } = await anna.ok('POST', '/calendars', { ...c, url: 'http://localhost:3226/r.ics' });
  const s = await anna.state(), ev = s.entries.filter((e) => e.src === 'cal' && e.start.startsWith(Y)).map((e) => [e.title, e.start.slice(5), e.end.slice(5), e.impact]);
  assert.deepEqual(ev.sort(), [['Block', '06-01', '06-02', 'blocked'], ['Block verschoben', '06-20', '06-20', 'blocked'], ['Ganztags', '03-10', '03-12', 'blocked'], ['Geburtstag', '05-20', '05-20', 'info'], ['Reise', '04-02', '04-03', 'blocked']].sort());
  assert.equal(s.calendars[0].skipped, 1);
  const other = await mia.state();
  assert.ok(other.entries.some((e) => e.src === 'cal' && e.title === '' && e.start === `${Y}-03-10`));
  assert.equal(JSON.stringify(other).includes('Ganztags') || JSON.stringify(other).includes('3226'), false);
  await anna.ok('POST', `/calendars/${id}/rule`, { uid: 'a', impact: 'hidden' });
  assert.equal((await mia.state()).entries.some((e) => e.start === `${Y}-03-10`), false);
  await mia.no('not_found', 'DELETE', '/calendars/' + id);
  await mia.no('not_allowed', 'POST', '/calendars', { ...c, url: 'http://localhost:3226/a.ics' }); // not her person
  await anna.ok('POST', '/calendars', { ...c, name: 'Datei', file: ICS, timed: true });
  assert.ok((await anna.state()).entries.some((e) => e.title === '09:00 Zahnarzt' && e.impact === 'info'));
});
test('vote on a vacation and confirm it', async () => {
  const s = await admin.state(), all = s.groups[0].persons, an = (await anna.state()).me.person, mi = (await mia.state()).me.person;
  const { id } = await admin.ok('POST', '/proposals', { group: fam, title: 'Ostsee', start: `${Y}-08-01`, end: `${Y}-08-10`, persons: all });
  await anna.ok('POST', `/proposals/${id}/vote`, { person: an, value: 'no' });
  await admin.no('not_allowed', 'POST', `/proposals/${id}/vote`, { person: mi, value: 'yes' }); // not even an admin votes for others
  await mia.ok('POST', `/proposals/${id}/vote`, { person: mi, value: 'yes' });
  await anna.no('not_allowed', 'POST', `/proposals/${id}/vote`, { person: mi, value: 'no' });
  await anna.no('not_allowed', 'PUT', `/proposals/${id}`, { status: 'fixed' });
  await admin.ok('PUT', `/proposals/${id}`, { status: 'fixed' });
  const p = (await mia.state()).proposals[0];
  assert.equal(p.status, 'fixed'); assert.equal(p.votes[an], 'no'); assert.equal(p.votes[mi], 'yes');
  const act = (await mia.state()).activity;
  assert.equal(act[0].action, 'proposal.fix');
  await mia.ok('POST', `/groups/${fam}/shared`, { id: act[0].id });
  assert.equal((await admin.state()).groups[0].sharedUpTo, act[0].id);
});
test('groups: consent, children, privacy between groups', async () => {
  const [a, m, n] = await Promise.all([admin, mia, anna].map((c) => c.state())), j = a.me.person, mi = m.me.person, an = n.me.person, kid = n.persons.find((p) => p.name === 'Kind').id;
  // Only Anna's household decides about the child, others cannot add it.
  assert.equal(m.persons.some((p) => p.id === kid), false);
  await anna.ok('POST', `/groups/${fam}/household`, { persons: [kid, j] });
  assert.ok((await mia.state()).groups[0].persons.includes(kid));
  const { id } = await mia.ok('POST', '/groups', { title: 'Wandern', titles: false, persons: [an, kid] });
  let g = (await mia.state()).groups.find((x) => x.id === id);
  assert.deepEqual([g.persons, g.pending], [[mi], [an]]);
  await mailTo('anna@example.org', 'Wandern');
  // Not in the group until accepted, and strangers see nothing of it.
  assert.equal((await anna.state()).groups.some((x) => x.id === id), false);
  assert.equal((await anna.state()).invited[0].title, 'Wandern');
  assert.equal(JSON.stringify(await admin.state()).includes('Wandern'), false);
  for (const c of [admin, anna]) { await c.no('not_found', 'PUT', '/groups/' + id, { title: 'X', persons: [mi] }); await c.no('not_found', 'POST', '/proposals', { group: id, title: 'X', start: `${Y}-09-01`, end: `${Y}-09-02`, persons: [mi] }); }
  await admin.no('not_found', 'POST', `/groups/${id}/answer`, { join: true });
  await anna.ok('POST', `/groups/${id}/answer`, { join: true, with: [kid, j] });
  g = (await mia.state()).groups.find((x) => x.id === id);
  assert.deepEqual(g.persons.sort(), [mi, an, kid].sort()); // Jonas is not hers to bring
  await anna.no('not_allowed', 'PUT', '/groups/' + id, { title: 'X', persons: [an] });
  await anna.no('not_allowed', 'DELETE', '/groups/' + fam);
  // Votes stay in the group; others only see that people are busy once it is agreed.
  const { id: trip } = await mia.ok('POST', '/proposals', { group: id, title: 'Karwendel', start: `${Y}-09-05`, end: `${Y}-09-09`, persons: [mi, an, kid, j] });
  assert.equal((await mia.state()).proposals.find((p) => p.id === trip).persons.includes(j), false);
  await admin.no('not_found', 'POST', `/proposals/${trip}/vote`, { person: j, value: 'yes' });
  await anna.ok('POST', `/proposals/${trip}/vote`, { person: kid, value: 'yes' });
  await mia.no('not_allowed', 'POST', `/proposals/${trip}/vote`, { person: kid, value: 'no' });
  await mia.ok('PUT', '/proposals/' + trip, { status: 'fixed' });
  const o = await admin.state();
  assert.equal(JSON.stringify(o).includes('Karwendel'), false);
  assert.ok(o.entries.some((e) => e.src === 'trip' && e.title === '' && e.start === `${Y}-09-05`));
  // Dates must concern the user; others can be added.
  const e = { title: 'Fremd', start: `${Y}-10-01`, end: `${Y}-10-02`, impact: 'blocked' };
  await anna.no('not_yours', 'POST', '/entries', { ...e, persons: [mi] });
  await anna.ok('POST', '/entries', { ...e, persons: [mi, an] });
  // Leaving the only shared groups hides everything again, without titles in between.
  await admin.ok('PUT', '/groups/' + fam, { title: 'Familie', titles: false, persons: [j, mi, an, kid] });
  assert.equal((await admin.state()).entries.find((x) => x.start === `${Y}-10-01`).title, 'Fremd'); // Mia is in his household
  assert.equal(JSON.stringify(await anna.state()).includes('Hochzeit Lena'), false);
  await anna.ok('POST', `/groups/${id}/leave`); await anna.ok('POST', `/groups/${fam}/leave`);
  const left = await anna.state();
  assert.equal(left.groups.length, 0); assert.equal(left.persons.some((p) => p.id === mi || p.id === j), false);
  assert.equal(left.entries.some((x) => x.persons.includes(j)), false);
  await mia.ok('DELETE', '/groups/' + id);
});
test('organisers without admin rights: new people need an admin', async () => {
  const { id } = await mia.ok('POST', '/groups', { title: 'Kegeln', persons: [] });
  const known = await mia.ok('POST', `/groups/${id}/invite`, { email: 'anna@example.org', name: 'Anna' }), fresh = await mia.ok('POST', `/groups/${id}/invite`, { email: 'neu@example.org', name: 'Neu' });
  assert.deepEqual(known, fresh); // no hint about who has an account
  const r = (await admin.state()).admin.requests.find((x) => x.email === 'neu@example.org');
  assert.deepEqual([r.group, r.groupTitle], [id, 'Kegeln']);
  assert.equal((await anna.state()).invited[0].id, id);
  await admin.ok('POST', '/admin/invites', { email: r.email, name: r.name, group: r.group });
  const neu = new Client(); await neu.ok('POST', '/token/accept', { token: tokenIn(await mailTo('neu@example.org')), name: 'Neu', state: 'BY' });
  assert.deepEqual((await neu.state()).groups.map((g) => g.title), ['Kegeln']);
});
const LVL = { impact: 'blocked', start: `${Y}-11-02`, end: `${Y}-11-04` };
const has = async (c, text) => JSON.stringify(await c.state()).includes(text);
test('sharing: each date for the groups, the household or only the people on it', async () => {
  const [a, m] = await Promise.all([admin, mia].map((c) => c.state())), j = a.me.person, mi = m.me.person;
  await admin.ok('PUT', '/groups/' + fam, { title: 'Familie', titles: true, persons: a.groups[0].persons });
  const back = (await admin.ok('POST', `/groups/${fam}/invite`, { email: 'anna@example.org', name: 'Anna' })); assert.ok(back.asked);
  await anna.ok('POST', `/groups/${fam}/answer`, { join: true });
  const { id } = await mia.ok('POST', '/entries', { ...LVL, title: 'Geschenk', note: 'Uhr', persons: [mi], share: 'all' });
  assert.ok(await has(anna, 'Geschenk')); assert.ok(await has(admin, 'Geschenk'));
  await mia.ok('POST', `/entries/${id}/share`, { share: 'house' });
  assert.equal(await has(anna, 'Geschenk'), false); assert.ok(await has(admin, 'Geschenk')); // also gone from the list of changes
  await mia.ok('POST', `/entries/${id}/share`, { share: 'me' });
  for (const c of [anna, admin]) {
    assert.equal(await has(c, 'Geschenk'), false); assert.equal(await has(c, 'Uhr'), false);
    const e = (await c.state()).entries.find((x) => x.id === id);
    assert.deepEqual([e.title, e.impact, e.editable, e.share], ['', 'blocked', false, '']); // still busy
    await c.no('not_allowed', 'PUT', '/entries/' + id, { ...LVL, title: 'X', persons: [mi] }); // not even the admin, who shares the household
    await c.no('not_allowed', 'DELETE', '/entries/' + id); await c.no('not_allowed', 'POST', `/entries/${id}/share`, { share: 'all' });
  }
  // Info counts for nothing, so without its title it does not show at all.
  await mia.ok('PUT', '/entries/' + id, { ...LVL, impact: 'info', title: 'Geschenk', persons: [mi], share: 'me' });
  for (const c of [anna, admin]) { const s = await c.state(); assert.equal(s.entries.some((x) => x.id === id), false); assert.equal(s.activity.some((x) => x.start === LVL.start), false); }
  assert.ok(await has(mia, 'Geschenk'));
  // The household may edit a shared date, but not open it up.
  await mia.ok('PUT', '/entries/' + id, { ...LVL, title: 'Geschenk', persons: [mi], share: 'house' });
  await admin.no('not_allowed', 'POST', `/entries/${id}/share`, { share: 'all' });
  await admin.ok('PUT', '/entries/' + id, { ...LVL, title: 'Geschenk 2', persons: [mi], share: 'all' });
  assert.equal((await mia.state()).entries.find((x) => x.id === id).share, 'house');
  assert.equal(await has(anna, 'Geschenk'), false);
  await mia.no('bad_input', 'POST', `/entries/${id}/share`, { share: 'everyone' });
  await mia.ok('DELETE', '/entries/' + id);
  // The same for single events of a connected calendar.
  const cal = await mia.ok('POST', '/calendars', { name: 'Datei', persons: [mi], impact: 'blocked', share: 'house', file: ICS });
  assert.ok(await has(admin, 'Ganztags')); assert.equal(await has(anna, 'Ganztags') && (await anna.state()).entries.some((e) => e.title === 'Ganztags' && e.persons.includes(mi)), false);
  await mia.ok('POST', `/calendars/${cal.id}/share`, { uid: 'a', share: 'me' });
  const jo = await admin.state();
  assert.equal(jo.entries.some((e) => e.title === 'Ganztags' && e.persons.includes(mi)), false); assert.ok(jo.entries.some((e) => e.title === 'Reise' && e.persons.includes(mi)));
  await mia.ok('POST', `/calendars/${cal.id}/share`, { uid: 'a', share: 'default' });
  assert.ok((await admin.state()).entries.some((e) => e.title === 'Ganztags' && e.persons.includes(mi)));
  await admin.no('not_found', 'POST', `/calendars/${cal.id}/share`, { uid: 'a', share: 'all' });
  await mia.ok('DELETE', '/calendars/' + cal.id);
  await mia.ok('POST', '/me', { view: { ...m.me.view, share: 'house' } }); assert.equal((await mia.state()).me.view.share, 'house');
});
test('people on a date: everyone for themselves, the household admin for anyone, calendars too', async () => {
  const [a, m] = await Promise.all([admin, mia].map((c) => c.state())), j = a.me.person, mi = m.me.person, an = (await anna.state()).me.person, hid = a.household.id;
  const { id: kid } = await mia.ok('POST', '/persons', { name: 'Emil', state: 'BY' });
  // A third household member without any admin rights.
  const tom = new Client(); await tom.ok('POST', '/token/accept', { token: (await admin.ok('POST', '/admin/invites', { email: 'tom@example.org', name: 'Tom', household: hid, group: fam })).link.split('#')[1], name: 'Tom', state: 'BY' });
  const to = (await tom.state()).me.person, one = async (c, id) => (await c.state()).entries.find((x) => x.id === id);
  const D = { title: 'Konzert', start: `${Y}-12-01`, end: `${Y}-12-01`, impact: 'blocked', persons: [mi], share: 'house' }, { id } = await mia.ok('POST', '/entries', D);
  assert.deepEqual([(await one(mia, id)).assign, (await one(tom, id)).assign, (await one(admin, id)).assign], ['any', 'self', 'any']);
  await tom.ok('POST', `/entries/${id}/assign`, { persons: [to, kid, j, an] }); // only himself and the child count, and Mia stays
  assert.deepEqual((await one(mia, id)).persons.sort(), [mi, to, kid].sort());
  // Being on it now does not make it his: no adding others, no wider sharing, not even through the form.
  assert.equal((await one(tom, id)).assign, 'self');
  await tom.no('not_allowed', 'POST', `/entries/${id}/share`, { share: 'all' });
  await tom.ok('PUT', '/entries/' + id, { ...D, title: 'Konzert Hamburg', persons: [j], share: 'all' });
  const e = await one(mia, id); assert.deepEqual([e.title, e.share, e.persons], ['Konzert Hamburg', 'house', [mi]]);
  // The household's admin puts anyone on it, the owner can undo it.
  await admin.ok('POST', `/entries/${id}/assign`, { persons: [mi, j, to] });
  assert.deepEqual((await one(mia, id)).persons.sort(), [mi, j, to].sort());
  await mia.ok('POST', `/entries/${id}/assign`, { persons: [mi] }); await mia.no('no_persons', 'POST', `/entries/${id}/assign`, { persons: [] });
  // Other households and hidden dates stay out of reach.
  await anna.no('not_allowed', 'POST', `/entries/${id}/assign`, { persons: [mi, an] });
  await mia.ok('POST', `/entries/${id}/share`, { share: 'me' });
  for (const c of [admin, tom]) { assert.equal((await one(c, id)).assign, ''); await c.no('not_allowed', 'POST', `/entries/${id}/assign`, { persons: [mi, j, to] }); }
  await mia.ok('DELETE', '/entries/' + id);
  // Someone entered a date for Tom: it is his.
  const { id: forTom } = await admin.ok('POST', '/entries', { ...D, title: 'Zahnarzt', persons: [to] }); assert.equal((await one(tom, forTom)).own, true); await tom.ok('DELETE', '/entries/' + forTom);
  // Events of a connected calendar.
  const cal = await mia.ok('POST', '/calendars', { name: 'Datei', persons: [mi], impact: 'blocked', share: 'house', file: ICS }), ev = async (c, uid) => (await c.state()).entries.find((x) => x.of === cal.id && x.uid === uid);
  const who = async (c, date) => (await c.state()).entries.filter((x) => x.src === 'cal' && x.start === `${Y}-${date}` && x.persons.includes(mi)).map((x) => x.persons)[0];
  assert.deepEqual([(await ev(mia, 'a')).assign, (await ev(tom, 'a')).assign, (await ev(admin, 'a')).assign], ['any', 'self', 'any']);
  await tom.ok('POST', `/calendars/${cal.id}/assign`, { uid: 'a', persons: [to, j] });
  assert.deepEqual((await who(admin, '03-10')).sort(), [mi, to].sort()); assert.deepEqual(await who(admin, '04-02'), [mi]); // only this event
  await admin.ok('POST', `/calendars/${cal.id}/assign`, { uid: 'a', persons: [mi, j, an, to] }); assert.deepEqual((await who(mia, '03-10')).sort(), [mi, j, to].sort()); // Anna is not in the household
  await anna.no('not_found', 'POST', `/calendars/${cal.id}/assign`, { uid: 'a', persons: [an] });
  await tom.no('not_found', 'POST', `/calendars/${cal.id}/assign`, { uid: 'nix', persons: [to] });
  await mia.ok('POST', `/calendars/${cal.id}/share`, { uid: 'c', share: 'me' }); assert.equal(await ev(admin, 'c'), undefined); await admin.no('not_found', 'POST', `/calendars/${cal.id}/assign`, { uid: 'c', persons: [mi, j] });
  // Leaving the household takes Tom off it.
  await tom.ok('POST', '/household/leave'); assert.deepEqual((await who(mia, '03-10')).sort(), [mi, j].sort());
  await mia.ok('DELETE', '/calendars/' + cal.id); await mia.ok('DELETE', '/persons/' + kid);
});
test('calendar events tell how they count, the tour remembers what was seen', async () => {
  const mi = (await mia.state()).me.person, cal = await mia.ok('POST', '/calendars', { name: 'Datei', persons: [mi], impact: 'movable', share: 'house', file: ICS });
  const ev = async (c) => (await c.state()).entries.find((x) => x.uid === 'a' && x.persons.includes(mi));
  let e = await ev(mia); assert.deepEqual([e.impact, e.rule, e.usual], ['movable', '', 'movable']);
  await mia.ok('POST', `/calendars/${cal.id}/rule`, { uid: 'a', impact: 'blocked' });
  e = await ev(mia); assert.deepEqual([e.impact, e.rule, e.usual], ['blocked', 'blocked', 'movable']);
  assert.equal((await ev(admin)).rule, undefined); // the rule is only the owner's business
  await mia.ok('POST', `/calendars/${cal.id}/rule`, { uid: 'a', impact: 'hidden' });
  e = await ev(mia); assert.deepEqual([e.hidden, e.rule], [true, 'hidden']);
  await mia.ok('POST', `/calendars/${cal.id}/rule`, { uid: 'a', impact: 'default' }); assert.equal((await ev(mia)).rule, '');
  await mia.ok('DELETE', '/calendars/' + cal.id);
  const v = (await mia.state()).me.view; assert.deepEqual(v.tour, []);
  await mia.ok('POST', '/me', { view: { ...v, tour: ['set', 'home', 'nix'] } }); assert.deepEqual((await mia.state()).me.view.tour, ['home', 'set']);
  const { tour, ...old } = v; await mia.ok('POST', '/me', { view: old }); assert.deepEqual((await mia.state()).me.view.tour, ['home', 'set']); // a page from before the tour does not reset it
});
test('language: follows the device until someone chooses one', async () => {
  const me = async () => { const m = (await mia.state()).me; return [m.lang, m.langSet]; };
  assert.equal((await me())[1], false);
  await mia.ok('POST', '/me', { lang: 'en', device: true }); assert.deepEqual(await me(), ['en', false]);
  await mia.ok('POST', '/me', { lang: 'de' }); assert.deepEqual(await me(), ['de', true]);
  await mia.ok('POST', '/me', { lang: 'en', device: true }); assert.deepEqual(await me(), ['de', true]); // a device in another language changes nothing
});
test('households: request, invitation, one admin, switching and leaving', async () => {
  const neu = new Client(), [j, mi, an] = (await Promise.all([admin, mia, anna].map((c) => c.state()))).map((s) => s.me.person), H = Object.fromEntries((await mia.state()).households.map((h) => [h.name, h.id]));
  const mk = await admin.ok('POST', '/admin/invites', { email: 'gast@example.org', name: 'Gast', household: H['Köln'] }); // not the household of the inviting admin
  assert.equal((await neu.ok('POST', '/token/peek', { token: mk.link.split('#')[1] })).householdAsk, true);
  await neu.ok('POST', '/token/accept', { token: mk.link.split('#')[1], name: 'Gast', state: 'BY' });
  let s = await neu.state(); const g = s.me.person;
  assert.deepEqual([s.household, s.householdRequest.title], [null, 'Köln']); // Anna decides, even about someone the site's admin invited
  assert.equal(s.persons.length, 1);
  await mailTo('anna@example.org', 'gast@example.org');
  assert.deepEqual((await anna.state()).householdAsks.map((r) => [r.who, r.email]), [['Gast', 'gast@example.org']]);
  assert.deepEqual((await admin.state()).householdAsks, []);
  for (const c of [admin, mia, neu]) await c.no('not_found', 'POST', '/household/requests/' + g, { household: H['Köln'], join: true });
  await anna.ok('POST', '/household/requests/' + g, { household: H['Köln'], join: false });
  assert.equal((await neu.state()).household, null);
  // One open request at a time.
  await neu.ok('POST', `/households/${H['Köln']}/join`); await neu.ok('POST', `/households/${H.Berger}/join`);
  assert.equal((await anna.state()).householdAsks.length, 0); assert.equal((await admin.state()).householdAsks.length, 1); assert.equal((await mia.state()).householdAsks.length, 0);
  await neu.no('not_found', 'POST', `/households/${H.Berger}/answer`, { join: true }); // not invited
  await admin.ok('POST', '/household/requests/' + g, { household: H.Berger, join: true });
  s = await neu.state(); assert.equal(s.household.name, 'Berger'); assert.ok(s.persons.some((p) => p.id === mi));
  // Members cannot manage it.
  for (const [m, p, b] of [['PUT', '/household', { name: 'X' }], ['PUT', '/household', { head: g }], ['DELETE', '/household/members/' + mi], ['POST', '/household/invite', { person: an }]]) await neu.no('not_allowed', m, p, b);
  await admin.no('not_found', 'DELETE', '/household/members/' + an);
  await admin.ok('DELETE', '/household/members/' + g);
  s = await neu.state(); assert.equal(s.household, null); assert.equal(s.persons.length, 1);
  // Handing over, leaving, and coming back without getting the role back.
  await admin.ok('PUT', '/household', { head: mi }); assert.equal((await admin.state()).household.editable, false);
  await admin.no('not_allowed', 'PUT', '/household', { name: 'X' });
  await mia.ok('POST', '/household/leave'); assert.equal((await admin.state()).household.head, j);
  await mia.ok('POST', `/households/${H.Berger}/join`); await admin.ok('POST', '/household/requests/' + mi, { household: H.Berger, join: true });
  assert.equal((await mia.state()).household.head, j);
  // Names are unique, in any spelling.
  await neu.no('household_taken', 'POST', '/household', { name: 'berger' }); await neu.no('no_name', 'POST', '/household', { name: ' ' });
  await neu.ok('POST', '/household', { name: 'Gasthaus' });
  await neu.ok('POST', '/persons', { name: 'Gastkind', state: 'BY' });
  await neu.no('household_last', 'POST', '/household/leave'); // the child would be left alone
  await neu.ok('POST', '/calendars', { name: 'Datei', persons: [g, (await neu.state()).persons.find((p) => p.name === 'Gastkind').id], impact: 'blocked', file: ICS });
  // Invited by the household's admin: the child comes along, the empty household is gone.
  await anna.ok('POST', '/household/invite', { email: 'gast@example.org', name: 'Gast' });
  assert.equal((await anna.state()).household.invited.length, 0); // no hint that this address has an account
  await mailTo('gast@example.org', 'Köln');
  assert.deepEqual((await neu.state()).householdInvites.map((i) => [i.title, i.by]), [['Köln', 'Anna']]);
  await neu.ok('POST', `/households/${H['Köln']}/answer`, { join: true });
  s = await neu.state(); assert.equal(s.household.name, 'Köln'); assert.equal(s.persons.find((p) => p.name === 'Gastkind').household, 'Köln');
  assert.equal(s.households.some((h) => h.name === 'Gasthaus'), false); assert.equal(s.calendars[0].persons.length, 2);
  // Out again: the calendar no longer stands for people of the old household.
  await anna.ok('DELETE', '/household/members/' + g);
  s = await neu.state(); assert.deepEqual(s.calendars[0].persons, [g]);
  // New people by email: from a household's admin without admin rights, the site's admin approves and it counts as agreed.
  assert.deepEqual(await anna.ok('POST', '/household/invite', { email: 'opa@example.org', name: 'Opa' }), { status: 200, asked: true });
  const r = (await admin.state()).admin.requests.find((x) => x.email === 'opa@example.org'); assert.equal(r.household, H['Köln']);
  const link = (await admin.ok('POST', '/admin/invites', { email: r.email, name: r.name, household: r.household })).link.split('#')[1], opa = new Client();
  assert.equal((await opa.ok('POST', '/token/peek', { token: link })).householdAsk, false);
  await opa.ok('POST', '/token/accept', { token: link, name: 'Opa', state: 'NW' }); assert.equal((await opa.state()).household.name, 'Köln');
  // An admin of the site cannot move people with an account.
  await admin.ok('PUT', '/persons/' + g, { name: 'Gast', household: H.Berger, state: 'BY' }); assert.equal((await neu.state()).household, null);
});
test('password, sign-in link, and no hints about who is a member', async () => {
  await mia.no('short_password', 'POST', '/me/password', { password: 'kurz' });
  await mia.ok('POST', '/me/password', { password: 'ein langes Passwort' });
  await mia.no('wrong_password', 'POST', '/me/password', { password: 'noch ein Passwort', current: 'falsch' });
  const c = new Client();
  await c.no('wrong_login', 'POST', '/auth/password', { email: 'mia@example.org', password: 'falsch' });
  await c.no('wrong_login', 'POST', '/auth/password', { email: 'niemand@example.org', password: 'falsch' });
  await c.ok('POST', '/auth/password', { email: 'MIA@example.org', password: 'ein langes Passwort' });
  assert.equal((await c.state()).me.email, 'mia@example.org');
  const n = mails.length;
  assert.deepEqual(await out.ok('POST', '/auth/link', { email: 'niemand@example.org' }), await out.ok('POST', '/auth/link', { email: 'mia@example.org' }));
  const token = tokenIn(await wait(() => mails.slice(n).find((m) => m.to.includes('mia'))));
  assert.equal(mails.slice(n).some((m) => m.to.includes('niemand')), false);
  const d = new Client();
  await d.ok('POST', '/token/accept', { token }); assert.equal((await d.state()).me.email, 'mia@example.org');
  await c.no('link_expired', 'POST', '/token/accept', { token });
  await d.ok('POST', '/me/logout'); d.cookie = d.cookie || 'x=1'; await d.no('signed_out', 'GET', '/state');
});
test('guessing is slowed down, foreign origins are refused', async () => {
  let last; for (let i = 0; i < 12; i++) last = await out.call('POST', '/auth/password', { email: 'jonas@example.org', password: 'x' + i });
  assert.equal(last.error, 'too_many');
  await admin.no('wrong_origin', 'POST', '/me', { lang: 'en' }, { origin: 'https://evil.example' });
  const r = await fetch(BASE + '/api/me', { method: 'POST', headers: { cookie: admin.cookie, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  for (const p of ['/../server/config.js', '/..%2fpackage.json', '/data/secret.key']) assert.equal((await fetch(BASE + p)).status, 404);
});
test('removing access keeps the person, the last admin stays', async () => {
  const s = await admin.state(), u = s.admin.users.find((x) => x.email === 'anna@example.org');
  await admin.no('last_admin', 'DELETE', '/admin/users/' + s.me.id);
  await admin.ok('DELETE', '/admin/users/' + u.id);
  await anna.no('signed_out', 'GET', '/state');
  const t = await admin.state();
  assert.ok(t.persons.some((p) => p.name === 'Anna')); assert.equal(t.entries.some((e) => e.src === 'cal'), false);
  assert.equal((await admin.ok('GET', '/state?rev=' + t.rev)).same, true);
  assert.equal(/Error|error/.test(log), false, log);
});
