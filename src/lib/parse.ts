import type { Priority } from './types';

/**
 * Pure natural-language parser: plain text in, structured draft out.
 * No I/O and no implicit clock — `now` is always passed in so this is testable.
 */
export interface ParsedDraft {
  title: string;
  due: string | null;
  priority: Priority;
  project: string | null;
  tags: string[];
  note: string | null;
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const WEEKDAY_ALIASES: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/** Format a Date as a local `YYYY-MM-DD` string (never UTC-shifted). */
export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Midnight-local copy of `date`, shifted by `days`. */
export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Add calendar months, clamping the day to the target month's length, so
 * "next month" on 31 January is 28 (or 29) February rather than 3 March.
 */
export function addMonths(date: Date, months: number): Date {
  const year = date.getFullYear();
  const month = date.getMonth() + months;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(date.getDate(), lastDay));
}

/**
 * The local calendar day of a stored date, as `YYYY-MM-DD`.
 *
 * Notion returns a full timestamp when "Include time" is on
 * (`2026-11-06T14:00:00.000+02:00`); the app works in whole days, so a
 * timestamp becomes the day it falls on *here*. That is not always its first
 * ten characters: a UTC time can belong to a different local day.
 */
export function localDateOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](.+))?$/.exec(text);
  if (!m) return null;
  // An impossible day is refused with or without a time, never rolled over.
  if (!makeDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return day;
  // "2026-11-20 09:30" (a hand-edited backup) parses once the space is a T. A
  // time that still does not parse leaves the day itself, rather than nothing.
  const parsed = new Date(`${day}T${m[4]}`);
  return Number.isNaN(parsed.getTime()) ? day : toISODate(parsed);
}

/**
 * Days from `now` to the next occurrence of `weekday`.
 * Today counts as an occurrence, so on a Friday "friday" means today.
 */
function daysUntilWeekday(now: Date, weekday: number): number {
  return (weekday - now.getDay() + 7) % 7;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** A real calendar date, or null for 31/02 or month 13 — never a silent rollover. */
function makeDate(year: number, month: number, day: number): Date | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const date = new Date(year, month, day);
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day
    ? date
    : null;
}

/**
 * A day and month with no year: this year, or the first later year in which
 * that day exists and has not passed — so 29/02 waits for the next leap year.
 */
function nextDayMonth(now: Date, month: number, day: number): Date | null {
  const today = startOfDay(now);
  for (let year = now.getFullYear(); year <= now.getFullYear() + 4; year++) {
    const date = makeDate(year, month, day);
    if (date && date >= today) return date;
  }
  return null;
}

/** `26` means 2026; only two- or four-digit years are accepted at all. */
function fullYear(raw: string): number {
  const n = Number(raw);
  return raw.length === 2 ? 2000 + n : n;
}

/* ------------------------------------------------------------------ *
 * Matching
 *
 * `\b` treats `/`, `-`, `'` and `?` as word edges, which made "today" inside
 * a link or "today's" count as a date. These edges are stricter.
 * ------------------------------------------------------------------ */

/**
 * Start and end of a word: not inside a longer word, a path, or a possessive,
 * nor half of a hyphenated English one ("urgent-care", "friday-night"). A
 * Hebrew prefix may still touch it with a hyphen: "ב-friday".
 */
const WS = "(?<![\\p{L}\\p{N}_'’/])(?<!\\p{Script=Latin}-)";
const WE = "(?![\\p{L}\\p{N}_/]|['’]\\p{L}|-\\p{Script=Latin})";
/**
 * Start and end of a number. A Hebrew prefix letter or a hyphen may touch the
 * start (ב10.11, ב-10/11); a Latin letter, another digit or a decimal point
 * may not (v3.12, 1.5.2).
 */
const NS = "(?<![\\p{N}A-Za-z_/.,'’])(?<!\\p{N}:)";
const NE = "(?![\\p{N}A-Za-z_]|[./:,]\\p{N})";

const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const WEEKDAY_NAMES = WEEKDAYS.join('|');

/** Words after a number that make it a quantity, not a date: "1.5 ליטר", "1/2 kg". */
const UNITS = [
  'kg', 'g', 'gr', 'gram', 'grams', 'mg', 'l', 'lt', 'liter', 'liters', 'litre', 'litres',
  'ml', 'km', 'm', 'cm', 'mm', 'inch', 'inches', 'ft', 'feet', 'foot', 'lb', 'lbs',
  'oz', 'kilo', 'kilos', 'cup', 'cups', 'tbsp', 'tsp', 'teaspoon', 'teaspoons',
  'tablespoon', 'tablespoons', 'spoon', 'spoons', 'dozen', 'pcs', 'pieces', 'packs',
  'hrs', 'hours', 'min', 'mins', 'minute', 'minutes', 'sec', 'days', 'weeks', 'months', 'years',
  'percent', 'pct', 'x', 'nis', 'ils', 'usd', 'eur',
  'euro', 'euros', 'dollar', 'dollars', 'shekel', 'shekels', 'bucks',
  'ליטר', 'ליטרים', 'קילו', 'קילוגרם', 'ק"ג', 'קג', 'גרם', 'גר', 'מ"ל', 'מל', 'ק"מ', 'קמ',
  'מטר', 'מטרים', 'ס"מ', 'סמ', 'מ"מ', 'אינץ\'', 'שעות', 'דקות', 'ימים',
  'שבועות', 'חודשים', 'שנים', 'ש"ח', 'שח', 'שקל', 'שקלים', 'דולר', 'דולרים', 'יורו',
  'אחוז', 'אחוזים', 'יחידות', 'כוס', 'כוסות', 'כף', 'כפות', 'כפית', 'כפיות', 'מנות',
  'קופסאות', 'בקבוק', 'בקבוקים', 'חבילות',
];
const UNIT_AFTER = new RegExp(`^\\s*(?:[%₪$€£]|(?:${UNITS.join('|')})${WE})`, 'u');

/**
 * Units that are everyday words too: "1/2 יום חופש" is half a day, but "15.1 יום
 * הולדת" and "dinner on 5/11 in haifa" are dates. They only count as a unit
 * after a number that people use for amounts (see `isAmount`).
 */
const WORD_UNIT_AFTER = new RegExp(`^\\s*(in|day|week|month|year|יום|דקה|חבילה)${WE}`, 'u');
/** "יום" as part of a day's name, never half of one. */
const NAMED_DAY_AFTER = new RegExp(
  `^\\s*יום\\s+(?:הולדת|ההולדת|הורים|ההורים|נישואין|נישואים|האישה|המשפחה|הזיכרון|העצמאות|ראשון|שני|שלישי|רביעי|חמישי|שישי)${WE}`,
  'u',
);
/** Not "by", which also introduces a measure: "hem the pants by 1.5 in". */
const ENGLISH_DATE_LEAD_IN = /(?:^|\s)(?:on|due|before|until|till)\s+$/u;
/** Something measured in inches: "test the site on 13.3 in laptop". */
const SCREEN_AFTER = /^\s*in\s+(?:laptop|screen|monitor|tablet|display|tv|phone|macbook|ipad)s?(?![\p{L}\p{N}])/u;

/** A sign that opens an amount: "₪5.10", "2 $5.10 pens". In "50 ₪ 25/12" it closes the one before it. */
const MONEY_BEFORE = /(?:(?<!\p{N}\s*)[₪$€£]\s*|[₪$€£])$/u;
/** A clock time, not a date: "at 9.05", "בשעה 9.30". */
const TIME_BEFORE = /(?:^|\s)(?:at|@|בשעה|שעה)\s*$/u;

/**
 * The unit of "1.5-2.5 ליטר" and "1/2 - 3/4 cup" stands after the second number.
 * In "1/3 - 500 ₪" that number is something else, with a unit of its own.
 */
const REST_OF_DECIMALS = /^[-–—־]\d{1,2}(?:\.\d+)?(?![\d./])/;
const REST_OF_FRACTIONS = /^(?:\s*[-–—־]\s*\d{1,2}\/\d{1,2}|[-–—־]\d{1,2})(?![\d./])/;

/** English words that can sit right before a date: "pay rent by 25.12". */
const DATE_WORDS_BEFORE = new Set(['on', 'by', 'due', 'before', 'until', 'till', 'til', 'for']);

/** What follows a fraction: "2/3 of the book". */
const PART_OF = new RegExp(`^\\s*of${WE}`, 'u');
/**
 * "של" says whose it is as often as of what: "פגישה 5/11 של ועד הבית" is a
 * date. It makes a fraction only after something that is counted.
 */
const PART_OF_HE = new RegExp(`^\\s*של${WE}`, 'u');
const COUNTED_BEFORE = /(?:^|[^\p{L}])ו?ה?(?:תשלום|תשלומים|מספר|חלק|פרק|שיעור|לקרוא|לסיים|להוסיף|לשלם|להעביר|להחזיר)\s+$/u;

/** Is the number before an everyday word an amount: "1/2 day", "1.5 יום", "15.6 in laptop"? */
function isAmount(
  text: string,
  start: number,
  end: number,
  separator: string,
  day: number,
  month: number,
): boolean {
  const after = text.slice(end);
  const word = WORD_UNIT_AFTER.exec(after)?.[1];
  if (!word || NAMED_DAY_AFTER.test(after)) return false;
  if (separator === '.' && SCREEN_AFTER.test(after)) return true;
  if (ENGLISH_DATE_LEAD_IN.test(text.slice(0, start))) return false;
  // A range or a fraction, whatever the month: "clothes 6/9 month", "5/7 day pass".
  if (separator === '/' && /^(?:day|week|month|year)$/.test(word)) return day < month;
  // Inches come in any decimal and in eighths: "13.3 in laptop", "3/8 in bolt".
  if (separator === '.') return month === 5 || word === 'in';
  return day < month && (month <= 4 || (month === 8 && word === 'in'));
}

/**
 * Is a day/month with no year really meant as a date?
 *
 * A bare `1.5` is far more often a quantity, a version or a price than the
 * first of May, and a wrong date is worse than a missed one: a missed date
 * keeps the text in the title, and Gemini can still read it. So when in doubt,
 * this says no.
 */
function plausibleDayMonth(
  text: string,
  start: number,
  end: number,
  separator: string,
  day: number,
  month: number,
): boolean {
  const before = text.slice(0, start);
  const introduced = DATE_LEAD_IN.test(before);
  const after = text.slice(end).replace(separator === '/' ? REST_OF_FRACTIONS : REST_OF_DECIMALS, '');
  if (separator === '/' && day === 24 && month === 7) return false; // "24/7 pharmacy"
  // "read 2/3 of the book", "תשלום 3/12 של המשכנתא", but not "ב-5/12 של אמא"
  if (separator === '/' && day <= month && !introduced
    && (PART_OF.test(after) || (PART_OF_HE.test(after) && COUNTED_BEFORE.test(before)))) return false;
  // A unit after a quantity-like number: "1.5 ליטר", "ב-1.5 חודשים", "1/2 kg" —
  // but "15/11 חבילה" (a day after a month cannot be a fraction) is still a date.
  const quantityLike = separator === '.' || day < month;
  if (quantityLike && UNIT_AFTER.test(after)) return false;
  if (isAmount(text, start, end, separator, day, month)) return false;
  // "by", "עד", "ב-" right before it: otherwise, this is a date.
  if (introduced) return true;
  if (MONEY_BEFORE.test(before)) return false;
  if (separator === '.') {
    if (TIME_BEFORE.test(before)) return false;
    // "python 3.12", "pay 5.10": a dotted number right after an English word is
    // a version or an amount. Hebrew writes dates this way (פגישה 25.12), English rarely does.
    const word = /(?:^|\s)([a-z][a-z0-9'’]*)\s*$/.exec(before);
    if (word && !DATE_WORDS_BEFORE.has(word[1])) return false;
  }
  return true;
}

const COUNTS: Record<string, number> = {
  a: 1, one: 1, the: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10,
};
/** "two weeks from", "3 days after", right before a day: counted from that day. */
const OFFSET_BEFORE = new RegExp(
  `(?<![\\p{L}\\p{N}_'’/.,:–-])(?<!\\d\\s+(?:to|or)\\s+)(?:in\\s+)?(\\d{1,3}|${Object.keys(COUNTS).join('|')})\\s+(day|week|month)s?\\s+(?:from|after)\\s+$`,
  'u',
);
/**
 * The same with a count this can't add: "a few weeks from friday", "2-3 weeks
 * after", "3 business days from", "a year from". Tried when OFFSET_BEFORE fails.
 */
const VAGUE_OFFSET_BEFORE = new RegExp(
  `${WS}(?:few|couple(?:\\s+of)?|several|some|many|eleven|twelve|fifteen|twenty|thirty|dozen|\\d+(?:[.,/–-]\\d+)*|${Object.keys(COUNTS).join('|')})` +
    '\\s+(?:(?:business|working|work|calendar)\\s+)?(?:day|week|month|year)s?\\s+(?:from|after)\\s+(?:(?:this|next|the|on)\\s+)*$',
  'u',
);
/**
 * What makes "a week from" or "3 days from" a rate or a length of time that starts
 * on the day, not a count from it: "once a week from sunday", "2 liters a day
 * from", "every 3 days from", "for 3 days from friday".
 */
const RATE_BEFORE = new RegExp(
  '(?:^|\\s)(?:once|twice|thrice|for|every|each|per|all|\\d+\\s?x|[₪$€£]\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?[₪$€£]|' +
    `(?:\\d[\\d.,/–-]*|${Object.keys(COUNTS).join('|')}|few|several)\\s+(?:times?|liters?|litres?|glasses|cups?|pills?|tablets?|drops?|hours?|hrs?|h|minutes?|mins?|min|pages?|chapters?|words|km|kms|miles?|steps|reps|sets|meals?|lessons?|class(?:es)?|sessions?|workouts?|nis|ils|shekels?|dollars?|euros?|usd|eur|mg|ml|kg|g))\\s+$`,
  'u',
);
/** "in 3 days from friday" counts from friday, not from today. */
const NOT_FROM_WEEKDAY = `(?!\\s+(?:from|after)\\s+(?:(?:this|next)\\s+)?(?:${WEEKDAY_NAMES})${WE})`;

type Builder = (m: RegExpExecArray, text: string) => Date | null;

/** Ordered date matchers. The first one that yields a real date wins. */
function dateMatchers(now: Date): Array<[RegExp, Builder]> {
  const re = (source: string) => new RegExp(source, 'gu');
  return [
    ...rangeMatchers(now),

    // Explicit ISO date: 2026-12-25
    [re(`${NS}(\\d{4})-(\\d{2})-(\\d{2})${NE}`), (m) =>
      makeDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]))],

    // Day/month with a year: 25/12/2026, 25.12.26 — but not a version such as
    // "update app to 1.5.20", whose "year" is long past.
    [re(`${NS}(\\d{1,2})([./])(\\d{1,2})\\2(\\d{4}|\\d{2})${NE}`), (m) => {
      const year = fullYear(m[4]);
      return plausibleYear(year, now) ? makeDate(year, Number(m[3]) - 1, Number(m[1])) : null;
    }],

    // "december 25th, 2027", "3rd of march 2028" — the year only when it is a
    // believable one and not an amount ("dec 3 2000 nis"); otherwise the
    // matchers below take the day and month alone.
    [re(`${WS}(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})${NE}`), (m, text) =>
      yearFits(m, text, Number(m[3]), now)
        ? makeDate(Number(m[3]), MONTHS[m[1]], Number(m[2]))
        : null],
    [re(`${NS}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_NAMES})\\.?,?\\s+(\\d{4})${NE}`), (m, text) =>
      yearFits(m, text, Number(m[3]), now)
        ? makeDate(Number(m[3]), MONTHS[m[2]], Number(m[1]))
        : null],
    // "dec 25", "25 dec"
    [re(`${WS}(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${NE}`), (m) =>
      nextDayMonth(now, MONTHS[m[1]], Number(m[2]))],
    [re(`${NS}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_NAMES})\\.?${WE}`), (m) =>
      nextDayMonth(now, MONTHS[m[2]], Number(m[1]))],

    // Relative words for the next two days beat a bare day/month ("at 9.05 tomorrow").
    [re(`${WS}(?:the\\s+)?day after tomorrow${WE}`), () => addDays(now, 2)],
    [re(`${WS}(?:today|tonight|this evening)${WE}`), () => addDays(now, 0)],
    [re(`${WS}(?:tomorrow|tmrw?|tmw)${WE}`), () => addDays(now, 1)],
    // "two weeks from now". On its own "now" is not a date, nor is "from now on".
    [re(`${WS}now${WE}(?!\\s+on\\s*(?:$|[,.;:!?]))`), (m, text) => {
      const offset = OFFSET_BEFORE.exec(text.slice(0, m.index));
      return offset && !startsOnTheDay(text, offset) ? addDays(now, 0) : null;
    }],

    // Day/month with no year: 25/12, 25.12, ב-10/11. More specific than a
    // weekday, so "dentist monday 16/11" is the 16th; refused when it looks
    // like a quantity, a version, a price or a time.
    [re(`${NS}(\\d{1,2})([./])(\\d{1,2})${NE}`), (m, text) => {
      const day = Number(m[1]);
      const month = Number(m[3]);
      // The end of what was no range of days above: "python 3.10-3.12".
      if (JOINED_BEFORE.exec(text.slice(0, m.index))?.[1] === m[2]) return null;
      if (!plausibleDayMonth(text, m.index, m.index + m[0].length, m[2], day, month)) return null;
      return nextDayMonth(now, month - 1, day);
    }],

    // "friday next week", "next week on monday": that day of the week that
    // starts next Sunday, not seven days from now.
    [re(`${WS}(?:(?:on|by|due)\\s+)?(${WEEKDAY_NAMES})\\s+(?:of\\s+)?next week${WE}`), (m) =>
      addDays(now, 7 - now.getDay() + WEEKDAY_ALIASES[m[1]])],
    [re(`${WS}next week,?\\s+(?:on\\s+)?(${WEEKDAY_NAMES})${WE}`), (m) =>
      addDays(now, 7 - now.getDay() + WEEKDAY_ALIASES[m[1]])],
    [re(`${WS}next week${WE}`), () => addDays(now, 7)],
    [re(`${WS}next month${WE}`), () => addMonths(startOfDay(now), 1)],
    [re(`${WS}in (\\d{1,3}) (days?|weeks?|months?)${WE}${NOT_FROM_WEEKDAY}`), (m) => {
      const n = Number(m[1]);
      if (m[2].startsWith('day')) return addDays(now, n);
      if (m[2].startsWith('week')) return addDays(now, n * 7);
      return addMonths(startOfDay(now), n);
    }],
    [re(`${WS}in a (day|week|month)${WE}${NOT_FROM_WEEKDAY}`), (m) => {
      if (m[1] === 'day') return addDays(now, 1);
      if (m[1] === 'week') return addDays(now, 7);
      return addMonths(startOfDay(now), 1);
    }],

    // "next friday" = the following occurrence plus a week.
    [re(`${WS}next (sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday)?${WE}`), (m) => {
      const wd = WEEKDAY_ALIASES[m[1]];
      return wd === undefined ? null : addDays(now, daysUntilWeekday(now, wd) + 7);
    }],

    // "friday" / "on friday" / "by this friday" = next occurrence, today
    // included. "this" leaves with the day: it was left dangling in the title.
    [re(`${WS}(?:(?:on|by|due)\\s+)?(?:this\\s+(?:coming\\s+)?)?(${WEEKDAY_NAMES})${WE}`), (m) => {
      const wd = WEEKDAY_ALIASES[m[1]];
      return wd === undefined ? null : addDays(now, daysUntilWeekday(now, wd));
    }],
  ];
}

/** Longer than this, "15/1-10/1" is not one stretch of days. */
const MAX_RANGE_DAYS = 183;

/**
 * The day a range means: its first one, or its last once it has begun ("חופשה
 * 20/12-27/12", written on the 23rd). `year` is the one written after the last
 * day; without it, the range is the next one still to end. Null when the two
 * days are no range.
 */
function rangeDue(
  now: Date,
  [firstDay, firstMonth]: [number, number],
  [lastDay, lastMonth]: [number, number],
  year: number | null,
): Date | null {
  const last = year === null ? nextDayMonth(now, lastMonth, lastDay) : makeDate(year, lastMonth, lastDay);
  if (!last) return null;
  let first = makeDate(last.getFullYear(), firstMonth, firstDay);
  if (first && first > last) first = makeDate(last.getFullYear() - 1, firstMonth, firstDay); // 28/12-3/1
  if (!first || first >= last || addDays(first, MAX_RANGE_DAYS) < last) return null;
  return first < startOfDay(now) && last >= startOfDay(now) ? last : first;
}

/**
 * Two days joined by a hyphen are one date: "10/1-15/1", "10-15/1", "20-27 dec",
 * "dec 28 - jan 3". A day alone counts only when it touches the hyphen, so the
 * 3 of "chapter 3 - 15/1" is no day. Tried before single dates, which would
 * take one end and leave the other in the title.
 */
function rangeMatchers(now: Date): Array<[RegExp, Builder]> {
  const re = (source: string) => new RegExp(source, 'gu');
  const TO = '\\s*[-–—־]\\s*';
  const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
  const FIRST = `${NS}(?<!\\p{N}[-–—־])`;
  const YEAR = '(?:,?\\s+(\\d{4}))?';
  const n = Number;
  const month = (name: string) => MONTHS[name];

  /** The year after a month-name range, when it is one and not an amount. */
  const named = (m: RegExpExecArray, text: string, first: [number, number], last: [number, number], raw?: string) => {
    if (UNIT_AFTER.test(text.slice(m.index + m[0].length))) return null;
    if (raw && !plausibleYear(n(raw), now)) return null;
    return rangeDue(now, first, last, raw ? n(raw) : null);
  };

  return [
    // 2026-12-25 - 2026-12-28
    [re(`${FIRST}(\\d{4})-(\\d{2})-(\\d{2})\\s*[-–—]\\s*(\\d{4})-(\\d{2})-(\\d{2})${NE}`), (m) => {
      const first = makeDate(n(m[1]), n(m[2]) - 1, n(m[3]));
      const last = makeDate(n(m[4]), n(m[5]) - 1, n(m[6]));
      return first && last && first < last ? first : null;
    }],
    // 10/1-15/1, 28/12/26 - 3/1/27
    [re(`${FIRST}(\\d{1,2})([./])(\\d{1,2})(?:\\2(\\d{4}|\\d{2}))?${TO}(\\d{1,2})\\2(\\d{1,2})(?:\\2(\\d{4}|\\d{2}))?${NE}`), (m, text) => {
      const [firstDay, firstMonth, lastDay, lastMonth] = [n(m[1]), n(m[3]), n(m[5]), n(m[6])];
      // Written after the first day alone ("10/1/2028-15/1"), the year is the last day's too, or the one before it
      const turns = lastMonth < firstMonth || (lastMonth === firstMonth && lastDay < firstDay);
      const fromFirst = m[4] ? fullYear(m[4]) + (turns ? 1 : 0) : null;
      const year = m[7] ? fullYear(m[7]) : fromFirst;
      if (fromFirst !== null && fromFirst !== year) return null;
      if (year !== null && !plausibleYear(year, now)) return null;
      const end = m.index + m[0].length;
      if (year === null && !(plausibleDayMonth(text, m.index, end, m[2], firstDay, firstMonth)
        && plausibleDayMonth(text, m.index, end, m[2], lastDay, lastMonth))) return null;
      return rangeDue(now, [firstDay, firstMonth - 1], [lastDay, lastMonth - 1], year);
    }],
    // 10-15/1
    [re(`${FIRST}(\\d{1,2})[-–—־](\\d{1,2})([./])(\\d{1,2})(?:\\3(\\d{4}|\\d{2}))?${NE}`), (m, text) => {
      const [firstDay, lastDay, lastMonth] = [n(m[1]), n(m[2]), n(m[4])];
      const year = m[5] ? fullYear(m[5]) : null;
      if (firstDay >= lastDay || (year !== null && !plausibleYear(year, now))) return null;
      if (year === null && !plausibleDayMonth(text, m.index, m.index + m[0].length, m[3], lastDay, lastMonth)) return null;
      return rangeDue(now, [firstDay, lastMonth - 1], [lastDay, lastMonth - 1], year);
    }],
    // dec 28 - jan 3, 28 dec - 3 jan
    [re(`${WS}(${MONTH_NAMES})\\.?\\s+${DAY}${TO}(${MONTH_NAMES})\\.?\\s+${DAY}${YEAR}${NE}`), (m, text) =>
      named(m, text, [n(m[2]), month(m[1])], [n(m[4]), month(m[3])], m[5])],
    [re(`${FIRST}${DAY}\\s+(?:of\\s+)?(${MONTH_NAMES})\\.?${TO}${DAY}\\s+(?:of\\s+)?(${MONTH_NAMES})\\.?${YEAR}${WE}`), (m, text) =>
      named(m, text, [n(m[1]), month(m[2])], [n(m[3]), month(m[4])], m[5])],
    // dec 20-27, 20-27 dec
    [re(`${WS}(${MONTH_NAMES})\\.?\\s+${DAY}[-–—־]${DAY}${YEAR}${NE}`), (m, text) =>
      n(m[2]) < n(m[3]) ? named(m, text, [n(m[2]), month(m[1])], [n(m[3]), month(m[1])], m[4]) : null],
    // (not "team sync 10-11 dec 24", where the day comes after the month and 10-11 is a time)
    [re(`${FIRST}${DAY}[-–—־]${DAY}\\s+(?:of\\s+)?(${MONTH_NAMES})\\.?${YEAR}${WE}(?!\\s+\\d{1,2}(?:st|nd|rd|th)?(?![\\p{N}:]))`), (m, text) =>
      n(m[1]) < n(m[2]) ? named(m, text, [n(m[1]), month(m[3])], [n(m[2]), month(m[3])], m[4]) : null],
  ];
}

/** The day and month a match ends with, for what is joined to it: "15/1", "15/1/27". */
const ENDS_AS_DATE = /\d([./])\d{1,2}(?:\1\d{2,4})?$/u;
const DATE_AFTER = /^\s*[-–—־]\s*\d{1,2}([./])(\d{1,2})(?:\1\d{2,4})?(?![\p{L}\p{N}])/u;

/** Is another full date joined to this one, that makes no range with it ("15/1-10/1")? Not the time in "25/12 - 10.30". */
function joinedAfter(match: string, after: string): boolean {
  const next = DATE_AFTER.exec(after);
  return next !== null && next[1] === ENDS_AS_DATE.exec(match)?.[1] && Number(next[2]) >= 1 && Number(next[2]) <= 12;
}

/** A number like the one after it, joined to it: the "3.10-" of "python 3.10-3.12", not the time in "10.30 - 25/12". */
const JOINED_BEFORE = /\p{N}([./])\p{N}+[-–—־]$/u;

/** A typed year a task could mean: last year up to ten years ahead. */
function plausibleYear(year: number, now: Date): boolean {
  return year >= now.getFullYear() - 1 && year <= now.getFullYear() + 10;
}

/** Is the four-digit number after a month-name date its year, or an amount? */
function yearFits(m: RegExpExecArray, text: string, year: number, now: Date): boolean {
  return plausibleYear(year, now) && !UNIT_AFTER.test(text.slice(m.index + m[0].length));
}

const HEBREW_LEAD_IN =
  '(?:(?:עד|לפני)\\s+(?:[בל]תאריך|[בל]?יום)|עד|לפני|[בל]?תאריך|[בל]?יום)\\s*(?:[הל]\\s*[-־–—]?\\s*)?|ו?[בלמה]\\s*[-־–—]?\\s*';

/**
 * Words that introduce a date and should leave with it: "by 25/12", "(due
 * 25/12)", "עד 10/11", "ב-10/11", "ב10.11", "עד ה-15/11", "עד ליום 10/11".
 * Matched against the text just before the date, so a title that merely *ends*
 * in "on" keeps it.
 */
const LEAD_IN = new RegExp(`(?<=^|[\\s(])(?:(?:by|on|at|due|before|until|till)\\s+|${HEBREW_LEAD_IN})$`, 'u');

/**
 * What else introduces a date that closes the task or its clause: "a table for
 * friday", "meeting on the 3rd of march". Not in "slides for tomorrow meeting",
 * where the word belongs to what comes after the date.
 */
const LEAD_IN_AT_END = new RegExp(
  '(?<=^|[\\s(])(?:(?:by|on|at|due|before|until|till|for)\\s+(?:the\\s+)?)$',
  'u',
);
const CLAUSE_ENDS = /^\s*(?:$|[\p{P}\p{N}\uFFFF]|(?:at|with|and|or|in|to|from|if|then|please|asap|urgent|important)(?![\p{L}\p{N}]))/u;

/** The same words minus "at", which introduces a time ("at 9.05") as often as a date. */
const DATE_LEAD_IN = new RegExp(`(?<=^|[\\s(])(?:(?:by|on|due|before|until|till)\\s+|${HEBREW_LEAD_IN})$`, 'u');

/** Is "3 days from" / "a week from" the length or the rate of something that starts on that day? */
function startsOnTheDay(text: string, count: RegExpExecArray): boolean {
  // "plan the week from sunday" — but "the day after friday" is a count.
  return RATE_BEFORE.test(text.slice(0, count.index)) || /^the\s.*from\s+$/u.test(count[0]);
}

interface DateMatch {
  due: string;
  start: number;
  end: number;
}

function matchDate(text: string, now: Date): DateMatch | null {
  for (const [re, build] of dateMatchers(now)) {
    for (const m of text.matchAll(re)) {
      let date = build(m as RegExpExecArray, text);
      if (!date || Number.isNaN(date.getTime())) continue;
      let start = m.index ?? 0;
      const end = start + m[0].length;
      const before = text.slice(0, start);
      const offset = OFFSET_BEFORE.exec(before);
      const count = offset ?? VAGUE_OFFSET_BEFORE.exec(before);
      if (count && startsOnTheDay(text, count)) {
        start = before.replace(/from\s+$/u, '').length; // the day itself
      } else if (offset) {
        const n = COUNTS[offset[1]] ?? Number(offset[1]);
        date = offset[2] === 'month' ? addMonths(date, n) : addDays(date, offset[2] === 'week' ? n * 7 : n);
        start = offset.index;
      } else if (count) {
        continue; // some time after that day: better no date than that one
      }
      // Half of something this can't read as one stretch of days: the day is
      // still useful, but cutting it would leave a scrap of the rest.
      if (joinedAfter(m[0], text.slice(end))) return { due: toISODate(date), start: end, end };
      const lead = text.slice(0, start);
      const leadIn = (CLAUSE_ENDS.test(text.slice(end)) && LEAD_IN_AT_END.exec(lead)) || LEAD_IN.exec(lead);
      return { due: toISODate(date), start: leadIn ? leadIn.index : start, end };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Priority
 * ------------------------------------------------------------------ */

/** Unambiguous wherever they appear: nobody writes "asap" by accident. */
const PRIORITY_PHRASES: Array<[RegExp, Priority]> = [
  // A negated priority is Low, wherever it is: "not really urgent", "non-urgent".
  [new RegExp(`${WS}(?:(?:it|this|that)(?:['’]s)?\\s+)?(?:not|non|isn['’]?t|is not|nothing)[\\s-]+(?:(?:very|that|so|too|really|super|particularly)\\s+)?(?:urgent|important|critical|(?:a\\s+)?(?:top|high)\\s+priority)${WE}`, 'u'), 'Low'],
  [new RegExp(`${WS}(?:asap|as soon as possible|top priority)${WE}`, 'u'), 'Urgent'],
  [new RegExp(`${WS}now!+(?=\\s|$)`, 'u'), 'Urgent'],
  [new RegExp(`${WS}high priority${WE}`, 'u'), 'High'],
  [new RegExp(`${WS}(?:low priority|no rush|no hurry)${WE}`, 'u'), 'Low'],
];

/**
 * Ordinary words that only mean a priority when they stand at the start or
 * the end of the task: "Urgent: call the bank", "call the plumber, not
 * urgent" — but not "buy emergency kit" or "file important documents".
 */
const PRIORITY_MARKERS: Array<[RegExp, Priority]> = [
  // Not when the word is part of a name for something: "urgent care",
  // "emergency room", "kit for emergency".
  [new RegExp(`${WS}(?<!(?:^|\\s)(?:for|of|in|an|the|case)\\s+)(?:urgent|critical|emergency)(?!\\s+(?:care|room|rooms|services?|kits?|contacts?|numbers?|fund|exit|vet|clinic|department|ward|line|brake)${WE})${WE}`, 'u'), 'Urgent'],
  [new RegExp(`${WS}(?:important|soon)${WE}`, 'u'), 'High'],
  [new RegExp(`${WS}(?:someday|whenever|eventually)${WE}`, 'u'), 'Low'],
];

/** A mark with the level spelled out: `!urgent`, `!high`, `!low`. */
const BANG_WORDS: Record<string, Priority> = { urgent: 'Urgent', high: 'High', low: 'Low' };

/** A #project or @tag that names a priority sets it too: `@urgent`, `#asap`. */
const PRIORITY_TOKENS: Record<string, Priority> = {
  urgent: 'Urgent', asap: 'Urgent', critical: 'Urgent', emergency: 'Urgent',
  important: 'High', high: 'High',
  low: 'Low', someday: 'Low',
};

/** Nothing but space, punctuation, symbols and emoji parts (variation selectors, ZWJ). */
const EDGE = /^[\s\p{P}\p{S}\p{M}\p{Cf}]*$/u;

/**
 * `text` with the claimed parts blanked to spaces; `bangText`, the same with
 * them still standing as something, so the mark of "call mom tomorrow!" is not
 * one that stands alone.
 */
function matchPriority(text: string, bangText: string): { priority: Priority; spans: Span[] } {
  // Bang notation wins: `!` high, `!!` or more urgent, or the level by name.
  const bang = /(?:^|\s)(!+)(urgent|high|low)?(?=\s|$)/.exec(bangText);
  if (bang) {
    const at = bang.index + bang[0].indexOf('!');
    return {
      priority: BANG_WORDS[bang[2]] ?? (bang[1].length >= 2 ? 'Urgent' : 'High'),
      spans: [[at, bang.index + bang[0].length]],
    };
  }

  // The marks right after the word leave with it: "Urgent! call the bank".
  for (const [re, level] of PRIORITY_PHRASES) {
    const m = new RegExp(`${re.source}!*`, 'u').exec(text);
    if (m) return { priority: level, spans: [[m.index, m.index + m[0].length]] };
  }

  for (const [re, level] of PRIORITY_MARKERS) {
    const global = new RegExp(`${re.source}!*`, 'gu');
    for (const m of text.matchAll(global)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (EDGE.test(text.slice(0, start)) || EDGE.test(text.slice(end))) {
        return { priority: level, spans: [[start, end]] };
      }
    }
  }
  return { priority: 'Normal', spans: [] };
}

/* ------------------------------------------------------------------ *
 * Cutting
 * ------------------------------------------------------------------ */

type Span = [number, number];

/**
 * Blank out spans with spaces of the same length, so every index into the
 * result is still an index into the original. (Replacing each span with one
 * space shifted later positions and cut dates out of the wrong place.)
 */
function blank(text: string, spans: Span[], filler = ' '): string {
  let out = text;
  for (const [start, end] of spans) {
    out = out.slice(0, start) + filler.repeat(end - start) + out.slice(end);
  }
  return out;
}

/**
 * A link is blanked with a character that is not a space, so it still stands
 * between the words around it: "on <link> by friday" must not treat "on" as
 * the word right before the date and cut the link out with it.
 */
const OPAQUE = '\uFFFF';

/**
 * The text as the matchers see it: lowercased, and with Hebrew gershayim and
 * geresh as the plain quotes phone keyboards usually type (ק״ג = ק"ג) — every
 * character mapped to exactly one, so indexes still line up with the original.
 */
function scanText(text: string): string {
  return text
    .split('')
    .map((c) => {
      if (c === '״') return '"';
      if (c === '׳') return "'";
      const lower = c.toLowerCase();
      return lower.length === 1 ? lower : c;
    })
    .join('');
}

/** Remove spans from `text`, merging any that overlap or touch first. */
function cutSpans(text: string, spans: Span[]): string {
  const merged: Span[] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  let out = text;
  for (const [start, end] of merged.reverse()) {
    out = out.slice(0, start) + ' ' + out.slice(end);
  }
  return out;
}

/** Tidy what is left once tokens and the date are gone. */
function tidyTitle(raw: string): string {
  return raw
    .replace(/[([]\s*[)\]]/g, ' ') // brackets a cut left empty: "(non-urgent)"
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;:.!?]+)(?=\s|$)/g, '$1') // "call bank , please", but not "to .env"
    .replace(/^[\s,;:\-–—־]+/, '')
    .replace(/[\s,;:\-–—־]+$/, '')
    .replace(/^(?:and|then|also)\s+/i, '')
    .trim();
}

/** Links stay in the title, but nothing inside them is read as a date or priority. */
const LINK = /(?:https?:\/\/|www\.)\S+|(?<![\p{L}\p{N}_@])[\p{L}\p{N}_-]+(?:\.[a-z][\w-]*)+\/\S*/giu;

/** A time after @, not a tag: "dentist @9:30", "@9am", "@10-12". */
const CLOCK = '\\d{1,2}(?:[:.]\\d{2})?(?:am|pm)?';
const NOT_A_TIME = `(?!${CLOCK}(?:-${CLOCK})?(?![\\p{L}\\p{N}_-]))`;

/**
 * A #project or @tag name. Hebrew acronyms keep their quote mark even when the
 * keyboard types a plain `"` or `'` (ביה"ס, עו"ד).
 */
const TOKEN = '((?:[\\wÀ-ɏ֐-׿-]|(?<=[֐-׿])["\'](?=[֐-׿]))+)';

/**
 * Parse free text into a task draft.
 *
 * Syntax: `#project` sets the project, `@tag` adds a tag, `!`/`!!`/`!low` set priority,
 * dates are recognised in plain English and in numeric form, and anything after
 * a newline (or ` // `) becomes the note.
 */
export function parseTask(input: string, now: Date = new Date()): ParsedDraft {
  const [headRaw, ...noteParts] = input.split(/\n|\s\/\/\s/);
  const note = noteParts.join('\n').trim() || null;
  const head = headRaw ?? '';

  // Everything is matched against `scan`: the head lowercased and, step by
  // step, with already-claimed text blanked — always the same length as `head`.
  let scan = scanText(head);
  scan = blank(
    scan,
    [...scan.matchAll(LINK)].map((m) => [m.index!, m.index! + m[0].length]),
    OPAQUE,
  );

  const cut: Span[] = [];

  // #project — last one wins.
  let project: string | null = null;
  for (const m of scan.matchAll(new RegExp(`(?:^|\\s)#${TOKEN}`, 'gu'))) {
    const at = m.index! + m[0].indexOf('#');
    project = head.slice(at + 1, at + 1 + m[1].length);
    cut.push([at, at + m[1].length + 1]);
  }

  // @tag — all of them, de-duplicated, order preserved.
  const tags: string[] = [];
  for (const m of scan.matchAll(new RegExp(`(?:^|\\s)@${NOT_A_TIME}${TOKEN}`, 'gu'))) {
    const at = m.index! + m[0].indexOf('@');
    const tag = head.slice(at + 1, at + 1 + m[1].length);
    if (!tags.includes(tag)) tags.push(tag);
    cut.push([at, at + m[1].length + 1]);
  }
  let bangs = blank(scan, cut, OPAQUE);
  scan = blank(scan, cut);

  // The date, on text with the tokens blanked, so `#dec` or `@25/12` is never a date.
  const dateMatch = matchDate(scan, now);
  if (dateMatch && dateMatch.start < dateMatch.end) {
    cut.push([dateMatch.start, dateMatch.end]);
    bangs = blank(bangs, [[dateMatch.start, dateMatch.end]], OPAQUE);
    scan = blank(scan, [[dateMatch.start, dateMatch.end]]);
  }

  // Priority last, so "urgent" inside `@urgent` or a link is never a second cut.
  const found = matchPriority(scan, bangs);
  cut.push(...found.spans);
  let priority = found.priority;
  if (priority === 'Normal') {
    for (const token of [...tags, project ?? '']) {
      const level = PRIORITY_TOKENS[token.toLowerCase()];
      if (level) {
        priority = level;
        break;
      }
    }
  }

  const title = tidyTitle(cutSpans(head, cut));

  return {
    title: title || tidyTitle(head) || 'Untitled task',
    due: dateMatch?.due ?? null,
    priority,
    project,
    tags,
    note,
  };
}
