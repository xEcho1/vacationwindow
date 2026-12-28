import { ymd, weekday } from './dates.js';

export const STATES = {
  BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg',
  HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern',
  NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland',
  SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen',
};

/** Common abbreviations for display. The keys above are the official two-letter codes used in the holiday data. */
const ABBR = { NW: 'NRW', RP: 'RLP', NI: 'NDS', ST: 'LSA' };
export const abbr = (code) => ABBR[code] || code;

export function easter(y) { // Gauss / Butcher, Gregorian calendar
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30;
  const i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 19 * l) / 433);
  const mo = Math.floor((h + l - 7 * m + 90) / 25);
  return ymd(y, mo - 1, (h + l - 7 * m + 33 * mo + 19) % 32);
}

/** Short forms for narrow day cells: [German, English]. */
export const SHORT = {
  'Neujahr': ['Neuj', 'New Year'], 'Heilige Drei Könige': ['3 Kön', 'Epiph'], 'Internationaler Frauentag': ['Frau Tag', 'Wom Day'],
  'Karfreitag': ['Karfr', 'Good Fri'], 'Ostersonntag': ['Ost So', 'East Sun'], 'Ostermontag': ['Ost Mo', 'East Mon'], 'Tag der Arbeit': ['1. Mai', 'May Day'],
  'Christi Himmelfahrt': ['Chr. Hf.', 'Asc Day'], 'Pfingstsonntag': ['Pfi So', 'Whit Sun'], 'Pfingstmontag': ['Pfi Mo', 'Whit Mon'], 'Fronleichnam': ['Fron', 'Corp Chr'],
  'Mariä Himmelfahrt': ['Mar. Hf.', 'Asmp'], 'Weltkindertag': ['Kind Tag', 'Kids Day'], 'Tag der Deutschen Einheit': ['TdE', 'Uni Day'], 'Reformationstag': ['Ref Tag', 'Ref Day'],
  'Allerheiligen': ['Allh', 'All Sts'], 'Buß- und Bettag': ['Buß Bet', 'Pray Day'], '1. Weihnachtstag': ['1. Wei', 'Chr Day'], '2. Weihnachtstag': ['2. Wei', 'Box Day'],
  '75. Jahrestag des 17. Juni 1953': ['17. Juni', '17 June'],
};

const cache = new Map();
// states: null means all of Germany. partial: only some municipalities of the state.
export function publicHolidays(y) {
  if (cache.has(y)) return cache.get(y);
  const E = easter(y);
  let bb = ymd(y, 10, 22); // Buß- und Bettag: last Wednesday before 23 November
  while (weekday(bb) !== 2) bb--;
  const L = [
    [ymd(y, 0, 1), 'Neujahr', "New Year's Day"],
    [ymd(y, 0, 6), 'Heilige Drei Könige', 'Epiphany', 'BW BY ST'],
    [ymd(y, 2, 8), 'Internationaler Frauentag', "International Women's Day", y >= 2023 ? 'BE MV' : 'BE'],
    [E - 2, 'Karfreitag', 'Good Friday'],
    [E, 'Ostersonntag', 'Easter Sunday', 'BB'],
    [E + 1, 'Ostermontag', 'Easter Monday'],
    [ymd(y, 4, 1), 'Tag der Arbeit', 'Labour Day'],
    [E + 39, 'Christi Himmelfahrt', 'Ascension Day'],
    [E + 49, 'Pfingstsonntag', 'Whit Sunday', 'BB'],
    [E + 50, 'Pfingstmontag', 'Whit Monday'],
    [E + 60, 'Fronleichnam', 'Corpus Christi', 'BW BY HE NW RP SL', 'SN TH'],
    [ymd(y, 7, 15), 'Mariä Himmelfahrt', 'Assumption Day', 'SL', 'BY'],
    [ymd(y, 8, 20), 'Weltkindertag', "World Children's Day", 'TH'],
    [ymd(y, 9, 3), 'Tag der Deutschen Einheit', 'Day of German Unity'],
    [ymd(y, 9, 31), 'Reformationstag', 'Reformation Day', 'BB HB HH MV NI SH SN ST TH'],
    [ymd(y, 10, 1), 'Allerheiligen', "All Saints' Day", 'BW BY NW RP SL'],
    [bb, 'Buß- und Bettag', 'Day of Repentance and Prayer', 'SN'],
    [ymd(y, 11, 25), '1. Weihnachtstag', 'Christmas Day'],
    [ymd(y, 11, 26), '2. Weihnachtstag', 'Boxing Day'],
  ];
  if (y === 2028) L.push([ymd(y, 5, 17), '75. Jahrestag des 17. Juni 1953', '75 years since 17 June 1953', 'BE']);
  const out = L.map(([day, de, en, st, pa]) => ({
    day, de, en, states: st ? st.split(' ') : null, partial: pa ? pa.split(' ') : [],
  })).sort((a, b) => a.day - b.day);
  cache.set(y, out);
  return out;
}

/** True if the day is a statutory holiday in the whole of the given state. */
export function isPublicHoliday(day, state) {
  const y = new Date(day * 864e5).getUTCFullYear();
  return publicHolidays(y).some((h) => h.day === day && (!h.states || (state && h.states.includes(state))));
}
