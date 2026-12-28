// Days are handled as whole numbers (days since 1970-01-01), so there are no
// time zone or daylight saving surprises. ISO strings are used for storage.
export const toDay = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);
export const toIso = (day) => new Date(day * 864e5).toISOString().slice(0, 10);
export const ymd = (y, m, d) => Math.round(Date.UTC(y, m, d) / 864e5); // m = 0..11
export const parts = (day) => {
  const t = new Date(day * 864e5);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
};
export const weekday = (day) => (((day + 3) % 7) + 7) % 7; // 0 = Monday
export const isWeekend = (day) => weekday(day) > 4;
export const daysInMonth = (y, m) => ymd(y, m + 1, 1) - ymd(y, m, 1);
export const today = () => {
  const n = new Date();
  return ymd(n.getFullYear(), n.getMonth(), n.getDate());
};
export const isIso = (s) =>
  typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && toIso(toDay(s)) === s;
