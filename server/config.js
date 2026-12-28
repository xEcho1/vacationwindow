import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

export const cfg = {
  port: +env.PORT || 3000,
  baseUrl: (env.BASE_URL || `http://localhost:${+env.PORT || 3000}`).replace(/\/+$/, ''),
  dataDir: env.DATA_DIR || './data',
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  tz: env.TZ || 'Europe/Berlin',
  trustProxy: bool(env.TRUST_PROXY, true),
  syncMinutes: Math.max(5, +env.SYNC_MINUTES || 30),
  // Host names (comma separated) of calendars inside your own network, e.g. a Nextcloud.
  privateHosts: (env.ALLOW_PRIVATE_CALENDAR_HOSTS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean),
  refreshHolidays: bool(env.REFRESH_HOLIDAYS, true),
  smtp: env.SMTP_HOST ? {
    host: env.SMTP_HOST,
    port: +env.SMTP_PORT || 587,
    secure: bool(env.SMTP_SECURE, +env.SMTP_PORT === 465),
    requireTLS: bool(env.SMTP_REQUIRE_TLS, true),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || env.SMTP_USER || '',
  } : null,
};
cfg.secure = cfg.baseUrl.startsWith('https://');
cfg.origin = new URL(cfg.baseUrl).origin;
cfg.rpId = new URL(cfg.baseUrl).hostname;

fs.mkdirSync(cfg.dataDir, { recursive: true });
function key() {
  if (env.APP_SECRET) return crypto.createHash('sha256').update(env.APP_SECRET).digest();
  const f = path.join(cfg.dataDir, 'secret.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
}
const KEY = key();

// Calendar links are as good as passwords, so they are stored encrypted.
export function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
export function unseal(data) {
  const b = Buffer.from(data, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}
