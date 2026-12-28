import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { cfg } from './config.js';

export const db = new DatabaseSync(path.join(cfg.dataDir, 'vacationwindow.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS persons (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, household TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '', school INTEGER NOT NULL DEFAULT 0, works INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'member',
  lang TEXT NOT NULL DEFAULT 'de', password TEXT, webauthn_id TEXT NOT NULL,
  person_id INTEGER UNIQUE REFERENCES persons(id) ON DELETE SET NULL,
  view TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  household TEXT NOT NULL, role TEXT NOT NULL, lang TEXT NOT NULL,
  person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_links (
  hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, message TEXT NOT NULL,
  lang TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  impact TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', private INTEGER NOT NULL DEFAULT 0,
  yearly INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS entry_persons (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE, PRIMARY KEY (entry_id, person_id));
CREATE TABLE IF NOT EXISTS calendars (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, url TEXT, persons TEXT NOT NULL, impact TEXT NOT NULL, titles INTEGER NOT NULL DEFAULT 0,
  timed INTEGER NOT NULL DEFAULT 0, etag TEXT, synced INTEGER, error TEXT, skipped INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS events (
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  uid TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  yearly INTEGER NOT NULL DEFAULT 0, timed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS events_cal ON events(calendar_id);
CREATE TABLE IF NOT EXISTS event_rules (
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  uid TEXT NOT NULL, impact TEXT NOT NULL, PRIMARY KEY (calendar_id, uid));
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proposal_persons (
  proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE, vote TEXT, PRIMARY KEY (proposal_id, person_id));
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  title TEXT NOT NULL, start TEXT, end TEXT, persons TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, titles INTEGER NOT NULL DEFAULT 1,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, shared INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS group_persons (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  pending INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (group_id, person_id));
CREATE TABLE IF NOT EXISTS school (state TEXT PRIMARY KEY, data TEXT NOT NULL, fetched INTEGER NOT NULL);
`);

const cache = new Map();
const st = (sql) => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
export const all = (sql, ...a) => st(sql).all(...a);
export const get = (sql, ...a) => st(sql).get(...a);
export const run = (sql, ...a) => st(sql).run(...a);
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Version 1.0 had a single calendar for everyone. It becomes the first group.
if (!all('PRAGMA table_info(proposals)').some((c) => c.name === 'group_id')) tx(() => {
  for (const t of ['proposals', 'activity', 'invites', 'requests']) db.exec(`ALTER TABLE ${t} ADD COLUMN group_id INTEGER REFERENCES groups(id) ON DELETE ${t === 'invites' || t === 'requests' ? 'SET NULL' : 'CASCADE'}`);
  if (!get('SELECT 1 FROM persons')) return;
  const old = Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)]));
  const id = Number(run("INSERT INTO groups (title, owner_id, shared, created) VALUES (?, (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1), ?, ?)", old.title || 'Familie', old.sharedUpTo || 0, Date.now()).lastInsertRowid);
  run('INSERT INTO group_persons (group_id, person_id) SELECT ?, id FROM persons', id);
  run('UPDATE proposals SET group_id = ?', id);
  run('UPDATE invites SET group_id = ?', id);
  run("UPDATE activity SET group_id = ? WHERE action LIKE 'proposal.%'", id);
});

const DEFAULTS = { title: 'Vacationwindow', states: [], requests: true };
export const settings = () => ({
  ...DEFAULTS, ...Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)])),
});
export const setSetting = (k, v) =>
  run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
