import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { all, get, run } from './db.js';
import { cfg } from './config.js';

const scrypt = promisify(crypto.scrypt);
const DAY = 864e5;
export const token = () => crypto.randomBytes(32).toString('base64url');
export const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 64, { N: 32768, r: 8, maxmem: 128e6 })).toString('hex')}`;
}
const DUMMY = '00'.repeat(16) + ':' + '00'.repeat(64);
export async function checkPassword(pw, stored) { // takes equally long for unknown accounts
  const [salt, want] = (stored || DUMMY).split(':');
  const got = await scrypt(String(pw), Buffer.from(salt, 'hex'), 64, { N: 32768, r: 8, maxmem: 128e6 });
  return crypto.timingSafeEqual(got, Buffer.from(want, 'hex')) && !!stored;
}

const COOKIE = cfg.secure ? '__Host-uf' : 'uf';
const LIFE = 180 * DAY; // renewed whenever the app is used
const setCookie = (res, v, age) =>
  res.setHeader('set-cookie', `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${cfg.secure ? '; Secure' : ''}`);
const readCookie = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);

export function startSession(res, userId) {
  const t = token(), now = Date.now();
  run('INSERT INTO sessions VALUES (?, ?, ?, ?)', hash(t), userId, now, now);
  setCookie(res, t, LIFE / 1000);
}
export function endSession(req, res) {
  run('DELETE FROM sessions WHERE hash = ?', hash(readCookie(req) || ''));
  setCookie(res, '', 0);
}
export const sessionHash = (req) => hash(readCookie(req) || '');
export function currentUser(req, res) {
  const t = readCookie(req);
  if (!t) return null;
  const s = get('SELECT * FROM sessions WHERE hash = ?', hash(t));
  if (!s || Date.now() - s.seen > LIFE) return null;
  if (Date.now() - s.seen > DAY) { run('UPDATE sessions SET seen = ? WHERE hash = ?', Date.now(), s.hash); setCookie(res, t, LIFE / 1000); }
  return get('SELECT u.*, p.household_id FROM users u LEFT JOIN persons p ON p.id = u.person_id WHERE u.id = ?', s.user_id);
}

const buckets = new Map();
/** Returns false once a key was used more than max times within the window. */
export function allow(key, max, minutes) {
  const now = Date.now(), b = buckets.get(key);
  if (!b || b.until < now) { buckets.set(key, { n: 1, until: now + minutes * 6e4 }); return true; }
  return ++b.n <= max;
}
export function cleanup() {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.until < now) buckets.delete(k);
  run('DELETE FROM sessions WHERE seen < ?', now - LIFE);
  run('DELETE FROM login_links WHERE expires < ?', now);
  run('DELETE FROM activity WHERE ts < ?', now - 400 * DAY);
}
export const admins = () => all("SELECT * FROM users WHERE role = 'admin'");
