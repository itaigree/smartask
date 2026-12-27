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

/** 'unclear': as likely one day as another, so the text gets no date at all. Null: not a date, and the search goes on. */
type Builder = (m: RegExpExecArray, text: string) => Date | null | 'unclear';
/** What to look for, the date it means, and the words before it that leave with it when they are not LEAD_IN. */
type Matcher = [RegExp, Builder, RegExp?];

/** Ordered date matchers. The first one that yields a real date wins. */
function dateMatchers(now: Date): Matcher[] {
  const re = (source: string) => new RegExp(source, 'gu');
  // Each group of Hebrew words stands right after the English one it matches, but for today and tomorrow.
  const hebrew = hebrewMatchers(now);
  return [
    // "לקנות היום כרטיס לטיסה ב-12 במרץ" is for today.
    ...hebrew.near,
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
    ...hebrew.months,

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
      const date = nextDayMonth(now, month - 1, day);
      return date && dateOrTime(m, text, date, now);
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
    ...hebrew.weeks,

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
    ...hebrew.weekdays,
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
function rangeMatchers(now: Date): Matcher[] {
  const re = (source: string) => new RegExp(source, 'gu');
  const TO = '\\s*[-–—־]\\s*';
  const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
  const FIRST = `${NS}(?<!\\p{N}[-–—־])`;
  const YEAR = '(?:,?\\s+(\\d{4}))?';
  const n = Number;
  const month = (name: string) => MONTHS[name] ?? hebrewMonth(name);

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
      const date = rangeDue(now, [firstDay, firstMonth - 1], [lastDay, lastMonth - 1], year);
      // "ביום שלישי 9.05-10.05" is a lesson
      return date && year === null && MINUTES_AND_MONTH.has(m[6]) ? dateOrTime(m, text, date, now) : date;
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
    // 28 בדצמבר - 3 בינואר, 28 בדצמבר עד 3 בינואר, 20-27 בדצמבר
    [re(`${FIRST}(\\d{1,2})\\s+(${HEBREW_MONTH})(?:${TO}|\\s+ו?עד\\s+(?:[הל]\\s*[-–—־]?\\s*)?)(\\d{1,2})\\s+(${HEBREW_MONTH})${YEAR}${WE}`), (m, text) =>
      isNotWhen(text, m) ? null : named(m, text, [n(m[1]), month(m[2])], [n(m[3]), month(m[4])], m[5])],
    [re(`${FIRST}(\\d{1,2})[-–—־](\\d{1,2})\\s+(${HEBREW_MONTH})${YEAR}${WE}`), (m, text) =>
      n(m[1]) < n(m[2]) && !isNotWhen(text, m) ? named(m, text, [n(m[1]), month(m[3])], [n(m[2]), month(m[3])], m[4]) : null],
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
  '(?:לא\\s+יאוחר|החל)\\s+מה?\\s*[-־–—]?\\s*|(?:(?:עד|לפני)\\s+(?:[בל]תאריך|[בל]?יום)|עד|לפני|[בל]?תאריך|[בל]?יום)\\s*(?:[הל]\\s*[-־–—]?\\s*)?|ו?מה[-־–—]?|ו?[בלמה]\\s*[-־–—]?\\s*';

/**
 * Words that introduce a date and should leave with it: "by 25/12", "(due
 * 25/12)", "עד 10/11", "ב-10/11", "ב10.11", "עד ה-15/11", "מה-10/11", "עד ליום 10/11".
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
  for (const [re, build, ownLeadIn] of dateMatchers(now)) {
    for (const m of text.matchAll(re)) {
      let date = build(m as RegExpExecArray, text);
      if (date === 'unclear') return null;
      if (!date || Number.isNaN(date.getTime())) continue;
      let start = m.index ?? 0;
      const end = start + m[0].length;
      const before = text.slice(0, start);
      if (HEBREW_OFFSET_BEFORE.test(before)) continue; // "שבוע לפני 25/12" is another day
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
      const leadIn = (CLAUSE_ENDS.test(text.slice(end)) && LEAD_IN_AT_END.exec(lead)) || (ownLeadIn ?? LEAD_IN).exec(lead);
      return { due: toISODate(date), start: leadIn ? leadIn.index : start, end };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Hebrew date words
 *
 * The rule of this file is harder to keep here. "היום" is "today" and also "the
 * day", "יום שני" is Monday and also a second day, "לשבת" is "for Saturday" and
 * also "to sit", and "in", "from" and "and" are glued to the word. So every
 * phrase is looked at together with what stands around it, and one that may be
 * something else, or half of something longer, is left whole in the title.
 * ------------------------------------------------------------------ */

const HEBREW_MONTHS: Record<string, number> = {
  ינואר: 0, פברואר: 1, מרץ: 2, מרס: 2, אפריל: 3, מאי: 4, יוני: 5, יולי: 6, אוגוסט: 7,
  ספטמבר: 8, אוקטובר: 9, נובמבר: 10, דצמבר: 11,
};
/** Also names or words of their own, so "לתת 3 יוני" is not enough to be a date. */
const MONTHS_ALSO_WORDS = new Set(['מרס', 'מאי', 'יוני', 'יולי']);
/** A month as it stands after its day: "25 בדצמבר", "ה-1 לינואר", "25 דצמבר". */
const HEBREW_MONTH = `[בל]?(?:${Object.keys(HEBREW_MONTHS).join('|')})`;
const hebrewMonth = (word: string): number => HEBREW_MONTHS[word.replace(/^[בל]/, '')];

const HEBREW_WEEKDAYS: Record<string, number> = {
  ראשון: 0, שני: 1, שלישי: 2, רביעי: 3, חמישי: 4, שישי: 5, ששי: 5, שבת: 6,
  א: 0, ב: 1, ג: 2, ד: 3, ה: 4, ו: 5, ש: 6,
};
const HEBREW_COUNTS: Record<string, number> = {
  שני: 2, שלושה: 3, שלוש: 3, ארבעה: 4, ארבע: 4, חמישה: 5, חמש: 5, שישה: 6, ששה: 6, שש: 6,
  שבעה: 7, שבע: 7, שמונה: 8, תשעה: 9, תשע: 9, עשרה: 10, עשר: 10,
};

/** Space-separated words as one alternation. */
const oneOf = (words: string) => `(?:${words.trim().split(/\s+/).join('|')})`;

/**
 * Start and end of a Hebrew word. Letters it is glued to make it another word
 * (מהיום, שמחר, למחרת), and so does a hyphen on either side ("סדר-היום").
 */
const HS = "(?<![\\p{L}\\p{N}_'’/])(?<![\\p{L}\\p{N}][-–—־])";
const HE = "(?![\\p{L}\\p{N}_/]|['’\"]\\p{L}|[-–—־]\\p{L})";
/** The start of a word that only sets the scene for a date. */
const BEFORE = '(?:^|[^\\p{L}\\p{N}])';

/** Monday as "שני" or "ב'". (A geresh of any kind; `scanText` has already made one of them "'".) */
const DAY_NAME = `(?:${oneOf('ראשון שני שלישי רביעי חמישי שישי ששי שבת')}|[א-וש]['’])`;
const THIS_DAY = `(?:\\s+${oneOf('הקרוב הקרובה הזה הזו הזאת')})?`;
const NEAR_DAY = '(?:היום|הערב|הלילה|מחרתיי?ם|מחר)';
const FULL_DAY = `(?:${NEAR_DAY}|יום\\s+${DAY_NAME})`;
/** "יום שלישי", "ביום ג'", "ליום שבת", "בשבת". Not "לשבת", to sit; "עד שבת" and "לפני שבת" are no verb. */
const WEEKDAY = `(?:[בל]?יום\\s+(${DAY_NAME})|(?:ב|(?<=(?:עד|לפני)\\s+))(שבת))`;

const COUNT_WORDS = Object.keys(HEBREW_COUNTS).join('|');
/** "בעוד 3 ימים", "בעוד 14 יום", "בעוד שבועיים". Never "עוד שבוע", which is another week. */
const COUNT = `בעוד\\s+(?:(\\d{1,3}|${COUNT_WORDS})\\s+${oneOf('ימים יום שבועות שבוע חודשים חודש')}` +
  `|יומיי?ם|שבועיי?ם|חודשיים|${oneOf('יום שבוע חודש')}(?:\\s+אחד|(?<!יום)\\s+ימים)?)`;

const WEEKS = '(?:שבועיי?ם|שבועות|שבוע|חודשיים|חודשים|חודש)';

/** The words that leave with a Hebrew date word. LEAD_IN has more, for numbers: "לקבוע תאריך מחר" keeps its "תאריך". */
const HEBREW_WORD_LEAD_IN = /(?<=^|[\s(])(?:עד|לפני|במהלך|by|on|at|due|before|until|till)\s+$/u;

/** Little words that make the day something other than when the task is due: "כל יום שלישי", "אחרי יום שני", "לא היום", "לגבי מחר". */
const NOT_AFTER = new RegExp(
  `${BEFORE}(?:[ושבלמ]{0,2}(?:כל|כול)|[וש]?(?:מדי|מידי|של|על|את|עם|בין|לא|אלא|או|גם|לאחר|אחרי|לקראת|במקום|חוץ|בעוד|לגבי|בנוגע|בעניי?ן|בנושא|אודות)` +
    `|[ושבהלמ]{0,2}(?:אותו|איזה|נכון|ליל|מוצאי|סוף|תחילת|התחלת|אמצע|צהרי))\\s+$`,
  'u',
);
/** "בקשר ליום שלישי" is about that day; "להיות בקשר ביום שלישי" is when. */
const ABOUT_BEFORE = new RegExp(`${BEFORE}בקשר\\s+$`, 'u');
/** "ערב" is the eve of the day right after it ("בערב יום ראשון"), unless it closes a name of its own: "ארוחת ערב יום שישי". */
const EVE_BEFORE = new RegExp(
  `(?<!${BEFORE}[ושבהלמכ]{0,2}${oneOf('ארוחת ארוחות שמלת חליפת נעלי בגדי תיק חדשות מהדורת משמרת תפילת קורס לימודי שיעורי')}\\s*)${BEFORE}[ושבהלמ]{0,2}ערב\\s+$`,
  'u',
);
/** Is the day `said` right after `before` some other day, or not when the task is due? Also with "עד" or "לפני" in between: "לא לפני יום שני". */
const isOtherDay = (before: string, said: string) =>
  NOT_AFTER.test(before) || NOT_AFTER.test(before.replace(/(?<![^\s(])(?:עד|לפני)\s+$/u, ''))
  || (said.startsWith('ל') && ABOUT_BEFORE.test(before)) || (/^(?:יום|ה?\d)/.test(said) && EVE_BEFORE.test(before));
/** A noun that takes the day as its own: "פגישת מחר" is tomorrow's meeting, and "פגישת" alone is half a word. */
const NOUN_OF_DAY = new RegExp(
  `${BEFORE}(?!שמנת\\s)[ושבהלמכ]{0,2}${oneOf('פגישת ישיבת ארוחת ארוחות תפילת מסיבת הרצאת הופעת הצגת שיחת טיסת בדיקת רשימת משימת מנת אירועי שיעורי')}\\s+$`,
  'u',
);
/** The same for "היום" as "the day": "סדר היום", "במשך היום", "בשעות היום", and the newspaper. */
const NOUN_OF_THE_DAY = new RegExp(
  `(?:${BEFORE}(?:[ושבהלמכ]{0,2}${oneOf('ישראל סדרי עצם משך מהלך אורך רוב חצי מרבית שארית יתרת שגרת מילת שאלת תמונת חיי חצות ראשית')}` +
    `|[ושבהמכ]{0,2}סדר|לסדר(?<=\\p{L}[^\\p{L}]+לסדר)|(?<!(?:\\d|${COUNT_WORDS}|כמה|מספר)\\s+)[ושבהלמכ]{0,2}שעות|באור|בתום|בסיום)\\s+)$`,
  'u',
);
/**
 * The same for "הערב" and "הלילה": names of something that is there every night
 * ("שוק הלילה", "מצב הלילה") and nouns that belong to the next word ("משמרת
 * הלילה"), by a list. With "the" of its own the noun stands alone, and the day
 * is when: "לסיים את המשמרת הלילה".
 */
const NOUN_OF_THE_NIGHT = new RegExp(
  `${BEFORE}[ושבלמכ]{0,2}${oneOf(`שוק מצב שירות שירותי שעון שעוני שומר שומרי משמר סיור אוטובוס אוטובוסי קו קווי רכבת רכבות
    מועדון מועדוני מוקד מרוץ חדשות כותרות עיתון תוכנית תכנית תוכניות תורן תורנות תורנית אחות משמרת משמרות
    מנורת מנורות קורס לימודי חוגי התעמלות הופעות הצגות הסעות אנשי אורחי משתתפי בגדי הרגלי גלי חיי שמי שירי סרטי ציפורי ינשוף ינשופי
    ארוחת סעודת מהדורת הופעת הצגת הרצאת הקרנת הדרכת סדנת מסיבת חגיגת ישיבת פגישת אסיפת תפילת קריאת שמלת חליפת חולצת
    מחלקת הנקת האכלת הרדמת השכבת שינת שנת לינת שגרת אווירת עבודת שמירת טיסת נסיעת הסעת הליכת ריצת צעדת הנחת הכנת הגשת משימת רשימת שעת תאורת טמפרטורת תרופת שמיכת שמורת אבטחת רדת חשכת מלכת מקהלת להקת קבוצת`)}\\s+$`,
  'u',
);
/** "את X הלילה" with no ה in X: only a name like "את אור הלילה" can stand there. ("את דני הערב" is as often a person.) */
const NAME_OF_THE_NIGHT = new RegExp(`${BEFORE}את\\s+(?!ה|(?:זה|זאת|זו|כולם)\\s)[\\p{L}"']+\\s+$`, 'u');

const ORDINALS = 'הראשון הראשונה השני השנייה השלישי הרביעי החמישי השישי השביעי השמיני התשיעי העשירי האחרון האחרונה';
/** "היום הראשון", "היום הפתוח", "היום הבינלאומי", "היום ה-100", "היום שאחרי": a day, not today. */
const THE_DAY_AFTER = new RegExp(
  `^\\s+(?:${oneOf(`${ORDINALS} הזה ההוא הבא הקודם הגדול הארוך הקצר הקשה היפה הטוב הרגיל הפנוי הפתוח החופשי המיוחד
    המושלם השמח העמוס המרוכז המהנה הירוק הנכון הנוסף הקובע הלבן הכי הולדת שבו שלפני שאחרי שלאחר יומי יומית`)}${HE}|ה\\p{L}{3,}י${HE}` +
    `|ה\\s*[-–—־]?\\s*\\d{1,3}(?!\\d|[./]\\d)|יום\\s*(?:$|\\p{P}))`,
  'u',
);
/** After "עד היום", which is as often "so far": only a time makes it a deadline. */
const TIME_AFTER = /^\s*,?\s*(?:ב?[-–—־]?\d|ב(?:בוקר|צהריי?ם|ערב|לילה|חצות|שעה)(?!\p{L})|אחרי?\s+ה?צ)/u;

/** "יום ראשון ללימודים", "יום שני של החג", "יום ה' באייר": the first, second or fifth day of something. */
const ORDINAL_AFTER = new RegExp(
  `^\\s+(?:של(?!\\p{L})|[בלד]${oneOf('לימודים חופשה חופש חופשת חג חודש טיול כנס קורס סמינר סמסטר פסטיבל סדנה סדנת מסע מחנה שבעה צום רמדאן חנוכה פסח סוכות שבועות ראש חול מלחמה מחזור הריון דיאטה מילואים שנה שנת תחרות אליפות טורניר')}${HE}|ב${oneOf('תשרי חשוון חשון כסלו טבת שבט אדר ניסן אייר סיוון סיון תמוז אב אלול')}${HE}|חול\\s|ברציפות|ברצף)`,
  'u',
);
/** "יום ראשון בגן": as likely the first day there, unless "ביום ראשון" follows the rest of the task. Only Sunday is also "first". */
const FIRST_DAY_AT = new RegExp(`^\\s+ב(?:${oneOf('גן מעון כיתה תיכון אוניברסיטה עבודה תפקיד צבא')}|בית\\s+ה?ספר)${HE}`, 'u');
/**
 * Which one it is, in a way this can't tell: "הבא" is this Tuesday to some and
 * the one after to others. And "יום שישי השחור" is a sale.
 */
const OTHER_DAY_AFTER = new RegExp(
  `^\\s+(?:${oneOf(`${ORDINALS} הבא הבאה הקודם הקודמת השחור הגדול שעבר שעברה שחלף שבו שלפני שאחרי שלאחר אחד אחת אחרון אחרונה אחרת חתן כלה פרשת`)}${HE}|אחר(?!\\s+ה)${HE}|ב?שבוע\\s)`,
  'u',
);
/** Opening hours, not a day to do it on: "חנות פתוחה בשבת". */
const OPEN_BEFORE = new RegExp(`${BEFORE}[הוש]{0,2}(?:פתוח|סגור)(?:ה|ים|ות)?\\s+$`, 'u');

/** Moving something *to* a day: that day is what to change, not when: "לדחות את הפגישה ליום שלישי". */
const MOVE_BEFORE = new RegExp(
  `${BEFORE}[וש]?${oneOf('לדחות להעביר להזיז להקדים לשנות דחיית העברת הזזת הקדמת שינוי נדחה נדחתה נדחו הוקדם הוקדמה הוקדמו הועבר הועברה הועברו עבר עברה עברו')}${HE}`,
  'u',
);
/** The same for a date with a month's name, "ל-25 בדצמבר", also after its weekday. "עד ל-25 בדצמבר" is a deadline. */
const MOVED_TO = new RegExp(`(?<!עד\\s+)(?<=\\s)ל(?:תאריך|יום(?:\\s+${DAY_NAME}\\s*,?)?)?\\s*[הב]?\\s*[-–—־]?\\s*$`, 'u');
const isMovedTo = (before: string) => MOVED_TO.test(before) && MOVE_BEFORE.test(before);

const PART_OF_DAY = `(?:ב${oneOf('בוקר צהריים צהרים ערב לילה')}|אחה["”']צ|(?:אחרי?|לפני)\\s+ה?צהריי?ם)`;
/** A time of that day, in between: "היום בערב או מחר בבוקר", "מיום ראשון ב-9 ליום שני". */
const TIME_OF_DAY = `(?:\\s+(?:${PART_OF_DAY}|(?:בשעה\\s+|ב[-־]?)?\\d{1,2}(?:[:.]\\d{2})?))?`;
/** Joined to another day by a hyphen, "or", "and" or "until": a stretch of days or a choice, not one day. */
const JOINED_TO_NEXT = new RegExp(
  `^${TIME_OF_DAY}(?:(?:[-–—־]|\\s+(?:או|ו?עד|וגם)\\s+|\\s+ו[-־]?)[בלה]?[-־]?(?:יום\\s+)?(?:${DAY_NAME}|${NEAR_DAY})${HE}` +
    `|\\s+[-–—־/]\\s*[בל]?${FULL_DAY}${HE}|\\s+(?:או\\s+[בלה]?(?:זה|שבוע|חודש|עוד)|ו[בלה]?(?:שבוע|חודש))(?!\\p{L})|\\s+מחר(?:תיי?ם)?${HE})`,
  'u',
);
const JOINED_TO_LAST = new RegExp(
  `(?:(?:${FULL_DAY}|${BEFORE}(?:מ|ימים\\s+)${DAY_NAME})${TIME_OF_DAY}(?:\\s*[-–—־/]\\s*|\\s+ו?עד\\s+)|${HS}(?:היום|מחר)\\s+)$`,
  'u',
);
/** "ביום ראשון, שלישי וחמישי" */
const LIST_AFTER = new RegExp(`^\\s*,\\s*[בו]?${DAY_NAME}\\s*(?:,|ו)`, 'u');
/** The "from" of "מיום ראשון ליום שלישי" and "בין היום למחר". */
const FROM_BEFORE = new RegExp(`${BEFORE}(?:מ|בין\\s+)(?:${FULL_DAY}|${DAY_NAME})${TIME_OF_DAY}\\s+$`, 'u');

/** "היום בעוד שבוע": counted from that day. */
const COUNT_AFTER = new RegExp(`^\\s*,?\\s*${COUNT}${HE}`, 'u');
const DAY_RIGHT_BEFORE = new RegExp(`${FULL_DAY}\\s*,?\\s*$`, 'u');
/** "יומיים לפני יום שישי", "שבוע אחרי 25/12", "בעוד שבוע מ-10/11": some other day than the one named. */
const HEBREW_OFFSET_BEFORE = new RegExp(
  `(?:${BEFORE}${oneOf('יום יומיים ימים שבוע שבועיים שבועות חודש חודשיים חודשים שעה שעתיים שעות דקות רגע קצת ערב לילה בוקר')}(?:\\s+אחד)?\\s+(?:לפני|אחרי)` +
    `|${COUNT}\\s+(?:מ|אחרי|לפני|לאחר))\\s*(?:[הל]?[-־–—]?\\s*)?$`,
  'u',
);
/** What makes a count longer or vaguer: "בעוד שבוע וחצי", "בעוד יומיים שלושה", "בעוד שבוע-שבועיים". */
const COUNT_GOES_ON = new RegExp(
  `^(?:(?:[-–—־]|\\s+(?:או|עד)\\s+|\\s+ו[-־]?)(?:\\d|(?:חצי|רבע|עוד|${COUNT_WORDS}|יומיי?ם|שבועיי?ם|חודשיים|שבוע|חודש|יום)(?!\\p{L}))` +
    `|\\s+(?:(?:${COUNT_WORDS}|יומיי?ם|שבועיי?ם|חודשיים|שבוע|חודש)(?!\\p{L})|הבאה?(?!\\p{L})|מ[-־]?\\d|מ?${HEBREW_MONTH}(?!\\p{L}))` +
    `|\\s*,?\\s*[במל]?[-־]?${FULL_DAY}${HE})`,
  'u',
);
/** "בעוד יום ההולדת מתקרב": here "בעוד" is "while". */
const WHILE_THE_DAY = new RegExp(`^\\s+(?:ה\\p{L}|הולדת|${DAY_NAME})`, 'u');

const NEXT_WEEK = 'שבוע\\s+הבא';
/** "דבר ראשון בשבוע הבא", "שלישי בשבוע הבא", "בשבוע הבא ברביעי": which day of it is said in a way this does not read. */
const DAY_OF_WEEK_BEFORE = new RegExp(`(?:^|[^\\p{L}])ב?${DAY_NAME}\\s*,?\\s*$`, 'u');
const DAY_OF_WEEK_AFTER = new RegExp(`^\\s*,?\\s*(?:ב[-־]?)?${DAY_NAME}${HE}`, 'u');
/** The same for a day of next month: "ב-10 בחודש הבא", "בחודש הבא, ב-10". */
const DAY_OF_MONTH_BEFORE = /\d\s*$/u;
const DAY_OF_MONTH_AFTER = /^\s*,?\s*[בה]\s*[-–—־]?\s*\d{1,2}(?![\d:.])/u;

/** A number that is no day of the month ("בן 5 במאי"), or only the last one of several ("מ-20 עד 27 בדצמבר", and "28 בדצמבר - 3 בינואר" when it is not read as a range). */
const NO_DAY_BEFORE = new RegExp(`${BEFORE}[ושבהלמ]?${oneOf("בן בת גיל כיתה פרק מספר מס'")}\\s+$`, 'u');
const DAY_NUMBER = '(?<![\\d.,:])(?:[12]?\\d|3[01])';
const OTHER_DAY_BEFORE = new RegExp(
  `(?:${DAY_NUMBER}(?:[-–—־]|\\s+(?:ו?עד|או)\\s+(?:ה[-־–—]?)?|\\s+ו[בה]?[-־–—]?)|(?:מה?[-־–—]?|בין\\s+(?:ה[-־–—]?)?)${DAY_NUMBER}\\s+ל[-־–—]?|\\d\\s+${HEBREW_MONTH}(?:\\s*[-–—־]\\s*|\\s+ו?עד\\s+(?:ה[-־–—]?)?))$`,
  'u',
);

/** The day a weekday falls on, "ביום שלישי ה-12", "ביום שני 11 לחודש", when no month is said with it. */
const ITS_DAY = '\\s*,?\\s+(?:ה\\s*[-–—־]?\\s*(\\d{1,2})(?:\\s+[בל]חודש)?|[בל]?[-–—־]?(\\d{1,2})\\s+[בל]חודש)(?!(?:\\s+[בל]חודש)?\\s+הבא|[.:]\\d)';
const MONTH_OR_DAY_AFTER = new RegExp(`^\\s*(?:${HEBREW_MONTH}${HE}|(?:או|ו?עד|ו)\\s*[בהל]?[-–—־]?\\s*\\d|[-–—־]\\s*\\d)`, 'u');
/** A day of the month right after a weekday or a week, that was not read: that day, and not the coming one, is meant. */
const DATE_NEXT = new RegExp(
  `^\\s*,?\\s*(?:ה\\s*[-–—־]?\\s*\\d{1,2}(?![\\d:])` +
    `|[בל]?\\s*[-–—־]?\\s*\\d{1,2}(?:(?:\\s*[-–—־]\\s*|\\s+(?:או|ו?עד)\\s+|\\s+ו)[בהל]?[-–—־]?\\d{1,2})?\\s+(?:${HEBREW_MONTH}|[בל]חודש)${HE})`,
  'u',
);
/** "ביום חמישי, 17 יוני" and "17 יוני, ביום חמישי": with its weekday, a month that is also a name is a month. */
const WEEKDAY_BEFORE = new RegExp(`${HS}${WEEKDAY}${THIS_DAY}\\s*,?\\s*$`, 'u');
const WEEKDAY_AFTER = new RegExp(`^\\s*,?\\s*${WEEKDAY}${HE}`, 'u');

/** Somewhere in the quotes of a name: 'לקרוא את "נתראה מחר"'. Not when the whole task is in quotes. */
const IN_NAME_BEFORE = /\S\s+["“”„][^"“”„]*$/u;
const IN_NAME_AFTER = /^[^"“”„]*["“”„](?!\p{L})/u;

/** Is the date `m`, that starts with a number, what the task is about or moved to? Its "ל-" or "ה-" stands before the number. */
function isNotWhen(text: string, m: RegExpExecArray): boolean {
  const before = text.slice(0, m.index);
  const prefix = /[הבל]?[-–—־]?$/u.exec(before)![0];
  return isMovedTo(before) || isOtherDay(before.slice(0, before.length - prefix.length), prefix.replace(/[-–—־]/u, '') + m[0]);
}

/** Does the text end with a day, and `how` it leads on? Not the "היום" of "לשלוח את סדר היום עד מחר". */
function isDayBefore(before: string, how = DAY_RIGHT_BEFORE): boolean {
  const day = how.exec(before);
  return day !== null && !NOUN_OF_THE_DAY.test(before.slice(0, day.index));
}

/** Is this Hebrew phrase, from `start` to `end`, a date of its own? */
function standsAlone(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (isOtherDay(before, text.slice(start, end)) || NOUN_OF_DAY.test(before)) return false;
  if (isDayBefore(before, JOINED_TO_LAST) || JOINED_TO_NEXT.test(after) || COUNT_AFTER.test(after)) return false;
  // "to" a day: the end of a stretch of days, or where something is moved. "עד ליום" is a deadline.
  if (text[start] === 'ל' && !/עד\s+$/.test(before) && (FROM_BEFORE.test(before) || MOVE_BEFORE.test(before))) return false;
  return !(/["“”„]$/.test(before) && /^["“”„]/.test(after)) && !(IN_NAME_BEFORE.test(before) && IN_NAME_AFTER.test(after));
}

const FROM_THE_DAY = /(?:^|[\s(])מה?[-–—־]?\s*$/u;

/** The weekday of a WEEKDAY match: its first group, or the "שבת" of its second. */
function hebrewWeekday(m: RegExpExecArray): number {
  return HEBREW_WEEKDAYS[(m[1] ?? m[2]).replace(/['’]$/, '')];
}

/** The day of a COUNT match: what was said, and the number in it when there is one. */
function afterCount(said: string, number: string | undefined, now: Date): Date {
  const n = number ? HEBREW_COUNTS[number] ?? Number(number) : /יומיי?ם|שבועיי?ם|חודשיים/.test(said) ? 2 : 1;
  if (/חודש/.test(said)) return addMonths(startOfDay(now), n);
  return addDays(now, /שבוע/.test(said) ? n * 7 : n);
}

/** Hebrew date words, in the groups the English rules are ordered in. */
function hebrewMatchers(now: Date): Record<'months' | 'near' | 'weeks' | 'weekdays', Matcher[]> {
  const today = startOfDay(now);
  /** A phrase that has to stand alone. */
  const phrase = (
    source: string,
    build: (m: RegExpExecArray, before: string, after: string, text: string) => Date | null,
  ): Matcher => [
    new RegExp(`${HS}${source}${HE}`, 'gu'),
    (m, text) => {
      const end = m.index + m[0].length;
      return standsAlone(text, m.index, end) ? build(m, text.slice(0, m.index), text.slice(end), text) : null;
    },
    HEBREW_WORD_LEAD_IN,
  ];
  /** A phrase that names a week or a day of it, and no other day right after it. */
  const ofWeek = (source: string, build: (m: RegExpExecArray, before: string, after: string, text: string) => Date | null) =>
    phrase(source, (m, before, after, text) => (DATE_NEXT.test(after) ? null : build(m, before, after, text)));
  const isWeekday = (said: string, before: string, after: string, weekday: number) => !(
    ORDINAL_AFTER.test(after) || OTHER_DAY_AFTER.test(after) || LIST_AFTER.test(after)
    || OPEN_BEFORE.test(before) || (weekday === 0 && FIRST_DAY_AT.test(after) && !(said.startsWith('ב') && /\p{L}/u.test(before)))
  );
  const ofNextWeek = (weekday: number) => addDays(now, 7 - now.getDay() + weekday);

  /** The day of "25 בדצמבר" when it is one: see NO_DAY_BEFORE and MONTHS_ALSO_WORDS. */
  const dayOfMonth = (m: RegExpExecArray, text: string): boolean => {
    const before = text.slice(0, m.index);
    if (TIME_BEFORE.test(before) || NO_DAY_BEFORE.test(before) || OTHER_DAY_BEFORE.test(before) || isNotWhen(text, m)) return false;
    if (m[2].startsWith('ב') || DATE_LEAD_IN.test(before)) return true;
    return !MONTHS_ALSO_WORDS.has(m[2].replace(/^ל/, '')) || m[3] !== undefined
      || WEEKDAY_BEFORE.test(before) || WEEKDAY_AFTER.test(text.slice(m.index + m[0].length));
  };
  /** The next day that is the `n`th of a month, if it falls on `weekday`. */
  const nthOn = (n: number, weekday: number): Date | null => {
    for (let i = 0; i < 62; i++) {
      const date = addDays(now, i);
      if (date.getDate() === n) return date.getDay() === weekday ? date : null;
    }
    return null;
  };

  return {
    // "25 בדצמבר 2027", "ה-3 במרץ"
    months: [
      [new RegExp(`${NS}(\\d{1,2})\\s+(${HEBREW_MONTH}),?\\s+(\\d{4})${NE}`, 'gu'), (m, text) =>
        yearFits(m, text, Number(m[3]), now) && dayOfMonth(m, text)
          ? makeDate(Number(m[3]), hebrewMonth(m[2]), Number(m[1]))
          : null],
      [new RegExp(`${NS}(\\d{1,2})\\s+(${HEBREW_MONTH})${WE}`, 'gu'), (m, text) => {
        const date = dayOfMonth(m, text) ? nextDayMonth(now, hebrewMonth(m[2]), Number(m[1])) : null;
        // "החשבון מ-15 בדצמבר", said after the 15th, is the day it was written, and not next year's.
        return date && FROM_THE_DAY.test(text.slice(0, m.index)) && date > addDays(now, MAX_RANGE_DAYS) ? null : date;
      }],
    ],

    near: [
      // "עוד היום" is "by today yet"; alone, the "עוד" would say "more".
      phrase('(?:(?:עוד|כבר)\\s+)?ל?(היום|הערב|הלילה)', (m, before, after) => {
        if (THE_DAY_AFTER.test(after) || NOUN_OF_THE_DAY.test(before)) return null;
        if (m[1] === 'הלילה' && NAME_OF_THE_NIGHT.test(before)) return null;
        if (m[1] !== 'היום') return NOUN_OF_THE_NIGHT.test(before) || THAT_NIGHT.test(before) ? null : today;
        return /עד\s+$/.test(before) && !TIME_AFTER.test(after) ? null : today;
      }),
      phrase('(?:כבר\\s+)?(?:[בל]יום\\s+|ל)?מחר', () => addDays(now, 1)),
      phrase('ל?מחרתיי?ם', () => addDays(now, 2)),
    ],

    weeks: [
      // "יום שלישי בשבוע הבא", "בשבוע הבא ביום ג'"
      ofWeek(`${WEEKDAY}\\s*,?\\s+(?:של\\s+ה|ב)?${NEXT_WEEK}`, (m) => ofNextWeek(hebrewWeekday(m))),
      ofWeek(`ב?${NEXT_WEEK}\\s*,?\\s+${WEEKDAY}`, (m) => ofNextWeek(hebrewWeekday(m))),
      // "בשבוע הבא פגישה ביום שלישי" is that Tuesday, and only one of the two could be cut: both stay.
      ofWeek(`(?:ב|(?<=עד\\s+)ה)?${NEXT_WEEK}`, (m, before, after, text) =>
        DAY_OF_WEEK_BEFORE.test(before) || DAY_OF_WEEK_AFTER.test(after) || WEEKDAY_ANYWHERE.test(text)
          ? null
          : addDays(now, 7)),
      phrase('(?:ב|(?<=עד\\s+)ה)?חודש\\s+הבא', (m, before, after, text) =>
        DAY_OF_MONTH_BEFORE.test(before) || DAY_OF_MONTH_AFTER.test(after) || WEEKDAY_ANYWHERE.test(text)
          ? null
          : addMonths(today, 1)),
      // "בעוד שבועיים", "בעוד 3 ימים", "בעוד שבוע מהיום"
      phrase(`${COUNT}(?:\\s+מהיום)?`, (m, before, after, text) => {
        if (WEEKDAY_ANYWHERE.test(text) || isDayBefore(before) || COUNT_GOES_ON.test(after)) return null;
        if (/^בעוד\s+יום$/.test(m[0]) && WHILE_THE_DAY.test(after)) return null;
        return afterCount(m[0], m[1], now);
      }),
    ],

    weekdays: [
      phrase(`${WEEKDAY}${THIS_DAY}${ITS_DAY}`, (m, before, after) =>
        MONTH_OR_DAY_AFTER.test(after) ? null : nthOn(Number(m[3] ?? m[4]), hebrewWeekday(m))),
      ofWeek(`${WEEKDAY}${THIS_DAY}`, (m, before, after, text) => {
        const weekday = hebrewWeekday(m);
        // "ביום שני השבוע", said on a Wednesday, is gone.
        if (/^\s+השבוע(?!\p{L})/u.test(after) && weekday < now.getDay()) return null;
        if (LATER_WEEK_ANYWHERE.test(text) || OTHER_WEEK_BEFORE.test(before) || OTHER_WEEK_AFTER.test(after)) return null;
        return isWeekday(m[0], before, after, weekday)
          ? addDays(now, daysUntilWeekday(now, weekday))
          : null;
      }),
    ],
  };
}

/** "מחר לעבוד עד הלילה", "כנס ב-12 במרץ עד הערב": until the night of the day that was said, not tonight. */
const THAT_NIGHT = new RegExp(
  `${HS}(?:ל?מחר(?:תיי?ם)?|${WEEKDAY}|ב?${NEXT_WEEK}|ב[-–—־]?\\d{1,2}(?:[./]\\d{1,2}|\\s+${HEBREW_MONTH}))${HE}.*\\s(?:עד|לפני)\\s+$`,
  'su',
);
const WEEKDAY_ANYWHERE = new RegExp(`${HS}${WEEKDAY}`, 'u');
const LATER_WEEK_ANYWHERE = new RegExp(`${HS}(?:ב?${oneOf('שבוע חודש')}\\s+הבא|${COUNT})${HE}`, 'u');
/**
 * Another week right beside the weekday, in words that elsewhere say nothing about it: "לשבוע הבא ביום שלישי", "ביום
 * שלישי עוד שבועיים". Not "להגיש משמרות לשבוע הבא עד יום רביעי".
 */
const OTHER_WEEK = `(?:ל${oneOf('שבוע חודש')}\\s+הבא|עוד\\s+(?:(?:\\d{1,3}|${COUNT_WORDS})\\s+)?${WEEKS}|${WEEKS}\\s+מהיום)`;
const OTHER_WEEK_BEFORE = new RegExp(`${HS}${OTHER_WEEK}\\s*,?\\s*$`, 'u');
const OTHER_WEEK_AFTER = new RegExp(`^${TIME_OF_DAY}\\s*,?\\s*${OTHER_WEEK}${HE}`, 'u');

/** A day that a time can stand next to: a weekday, "בשבוע הבא" or "בעוד שבוע". */
const DAY_WITH_TIME = `(?:${WEEKDAY}(?:\\s+ה\\p{L}+)?|ב?${NEXT_WEEK}|${COUNT})`;
/** "ביום שלישי ב-9.10", "ביום שלישי בבוקר, בשעה 9.10" */
const DAY_BEFORE_TIME = new RegExp(`${HS}${DAY_WITH_TIME}(?:\\s+${PART_OF_DAY})?\\s*,?\\s*(?:בשעה\\s*)?ב?\\s*[-–—־]?\\s*$`, 'u');
/** "ב-9.10 ביום שלישי" */
const DAY_AFTER_TIME = new RegExp(`^\\s*,?\\s*(?:${PART_OF_DAY}\\s+)?${DAY_WITH_TIME}${HE}`, 'u');
/** The minutes of an appointment that are a month as well: "9.10" may be ten past nine, but "9.12" and "15.04" are dates. */
const MINUTES_AND_MONTH = new Set(['05', '10']);

/**
 * The `date` of a day and month next to a Hebrew day, unless it is the time of
 * that day. "ביום שלישי ב-9.10" is a time when 9 October is no Tuesday. When it
 * is one, but months away, it can be either, and a guess would hide the task
 * until then or have it done too early.
 */
function dateOrTime(m: RegExpExecArray, text: string, date: Date, now: Date): Date | null | 'unclear' {
  if (m[2] !== '.' || !MINUTES_AND_MONTH.has(m[3]) || Number(m[1]) > 23) return date;
  const said = DAY_BEFORE_TIME.exec(text.slice(0, m.index)) ?? DAY_AFTER_TIME.exec(text.slice(m.index + m[0].length));
  if (!said) return date;
  if (said[1] ?? said[2]) {
    if (hebrewWeekday(said) !== date.getDay()) return null;
    return date > addDays(now, 90) ? 'unclear' : date;
  }
  // "בעוד חודשיים ב-12.10" is that day when it comes to about two months.
  const day = said[0].includes('בעוד') ? afterCount(said[0], said[3], now) : addDays(now, 7);
  const about = said[0].includes('חודש') ? 31 : 7;
  return date < addDays(day, -about) || date > addDays(day, about) ? null : date;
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

const DIRECTION_MARK = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

/**
 * The text as the matchers see it: lowercased, and with Hebrew gershayim and
 * geresh as the plain quotes phone keyboards usually type (ק״ג = ק"ג), and the
 * invisible direction marks that come with copied Hebrew as spaces — every
 * character mapped to exactly one, so indexes still line up with the original.
 */
function scanText(text: string): string {
  return text
    .split('')
    .map((c) => {
      if (c === '״') return '"';
      if (c === '׳') return "'";
      if (DIRECTION_MARK.test(c)) return ' ';
      const lower = c.toLowerCase();
      return lower.length === 1 ? lower : c;
    })
    .join('');
}

/** Hebrew vowel points and cantillation marks; not the maqaf, which joins two words. */
const NIQQUD = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/;

/**
 * The text without its Hebrew vowel points, so "מָחָר" is read as "מחר", and for
 * every index into it (its length included) the index in the original. Cutting
 * by those takes a letter's points with it and leaves all others as they were.
 */
function withoutNiqqud(text: string): { bare: string; at: number[] } {
  let bare = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (NIQQUD.test(text[i])) continue;
    bare += text[i];
    at.push(i);
  }
  at.push(text.length);
  return { bare, at };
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

/** Not only invisible marks: "מחר", copied with one on each side, is all date and still needs a title. */
const SHOWS_SOMETHING = /[^\s\p{Cf}]/u;

/** Tidy what is left once tokens and the date are gone. */
function tidyTitle(raw: string): string {
  return raw
    .replace(/[([]\s*[)\]]/g, ' ') // brackets a cut left empty: "(non-urgent)"
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;:.!?]+)(?=\s|$)/g, '$1') // "call bank , please", but not "to .env"
    .replace(/^[\s,;:\-–—־]+/, '')
    .replace(/[\s,;:\-–—־]+$/, '')
    .replace(/(?:\s+[\u061C\u200E\u200F]+)+$/, '') // a direction mark that stood after the date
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
 * dates are recognised in plain English, in common Hebrew words and in numeric
 * form, and anything after a newline (or ` // `) becomes the note.
 */
export function parseTask(input: string, now: Date = new Date()): ParsedDraft {
  const [headRaw, ...noteParts] = input.split(/\n|\s\/\/\s/);
  const note = noteParts.join('\n').trim() || null;
  const head = headRaw ?? '';
  const { bare, at } = withoutNiqqud(head);
  /** What was typed there, given a place in `bare`. */
  const typed = (start: number, end: number) => head.slice(at[start], at[end]);

  // Everything is matched against `scan`: the bare head lowercased and, step by
  // step, with already-claimed text blanked — always the same length as `bare`.
  let scan = scanText(bare);
  scan = blank(
    scan,
    [...scan.matchAll(LINK)].map((m) => [m.index!, m.index! + m[0].length]),
    OPAQUE,
  );

  const cut: Span[] = [];

  // #project — last one wins.
  let project: string | null = null;
  for (const m of scan.matchAll(new RegExp(`(?:^|\\s)#${TOKEN}`, 'gu'))) {
    const mark = m.index! + m[0].indexOf('#');
    project = typed(mark + 1, mark + 1 + m[1].length);
    cut.push([mark, mark + m[1].length + 1]);
  }

  // @tag — all of them, de-duplicated, order preserved.
  const tags: string[] = [];
  for (const m of scan.matchAll(new RegExp(`(?:^|\\s)@${NOT_A_TIME}${TOKEN}`, 'gu'))) {
    const mark = m.index! + m[0].indexOf('@');
    const tag = typed(mark + 1, mark + 1 + m[1].length);
    if (!tags.includes(tag)) tags.push(tag);
    cut.push([mark, mark + m[1].length + 1]);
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

  const title = tidyTitle(cutSpans(head, cut.map(([start, end]) => [at[start], at[end]])));

  return {
    title: SHOWS_SOMETHING.test(title) ? title : tidyTitle(head) || 'Untitled task',
    due: dateMatch?.due ?? null,
    priority,
    project,
    tags,
    note,
  };
}
