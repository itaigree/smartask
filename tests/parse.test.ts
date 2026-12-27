import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTask, toISODate, addDays, addMonths, localDateOf } from '../src/lib/parse.ts';

/** Wednesday 2026-11-04, so weekday maths is deterministic. */
const NOW = new Date(2026, 10, 4, 9, 0, 0);
const iso = (days: number) => toISODate(addDays(NOW, days));

test('plain text with no tokens becomes a Normal, undated task', () => {
  const d = parseTask('write the quarterly summary', NOW);
  assert.equal(d.title, 'write the quarterly summary');
  assert.equal(d.due, null);
  assert.equal(d.priority, 'Normal');
  assert.equal(d.project, null);
  assert.deepEqual(d.tags, []);
  assert.equal(d.note, null);
});

test('the PLAN.md acceptance case', () => {
  const d = parseTask('pay rent friday !! #home @bills', NOW);
  assert.equal(d.title, 'pay rent');
  assert.equal(d.due, iso(2)); // Wed -> Fri
  assert.equal(d.priority, 'Urgent');
  assert.equal(d.project, 'home');
  assert.deepEqual(d.tags, ['bills']);
});

test('relative dates', () => {
  assert.equal(parseTask('x today', NOW).due, iso(0));
  assert.equal(parseTask('x tomorrow', NOW).due, iso(1));
  assert.equal(parseTask('x day after tomorrow', NOW).due, iso(2));
  assert.equal(parseTask('x in 3 days', NOW).due, iso(3));
  assert.equal(parseTask('x in 2 weeks', NOW).due, iso(14));
  assert.equal(parseTask('x next week', NOW).due, iso(7));
});

test('weekday names resolve to the next occurrence, today included', () => {
  assert.equal(parseTask('x wednesday', NOW).due, iso(0), 'today is Wednesday');
  assert.equal(parseTask('x on monday', NOW).due, iso(5));
  assert.equal(parseTask('x next monday', NOW).due, iso(12));
});

test('explicit date formats', () => {
  assert.equal(parseTask('x 2026-12-25', NOW).due, '2026-12-25');
  assert.equal(parseTask('x 25/12', NOW).due, '2026-12-25');
  assert.equal(parseTask('x dec 25', NOW).due, '2026-12-25');
  assert.equal(parseTask('x 25 dec', NOW).due, '2026-12-25');
});

test('a bare day/month that already passed rolls to next year', () => {
  assert.equal(parseTask('x 3/1', NOW).due, '2027-01-03');
});

test('priority notation', () => {
  assert.equal(parseTask('x !', NOW).priority, 'High');
  assert.equal(parseTask('x !!', NOW).priority, 'Urgent');
  assert.equal(parseTask('fix this asap', NOW).priority, 'Urgent');
  assert.equal(parseTask('read it someday', NOW).priority, 'Low');
});

test('bang notation is stripped from the title', () => {
  assert.equal(parseTask('ship the release !!', NOW).title, 'ship the release');
});

test('multiple tags, de-duplicated, last project wins', () => {
  const d = parseTask('plan trip @travel @budget @travel #q4 #holiday', NOW);
  assert.deepEqual(d.tags, ['travel', 'budget']);
  assert.equal(d.project, 'holiday');
  assert.equal(d.title, 'plan trip');
});

test('text after a newline or " // " becomes the note', () => {
  assert.equal(parseTask('call plumber\nring the side door', NOW).note, 'ring the side door');
  assert.equal(parseTask('call plumber // ring the side door', NOW).note, 'ring the side door');
});

test('a date phrase does not leave dangling filler in the title', () => {
  assert.equal(parseTask('call the bank about the overdraft tomorrow', NOW).title,
    'call the bank about the overdraft');
  assert.equal(parseTask('send invoice by friday', NOW).title, 'send invoice');
});

test('tokens are never mistaken for dates', () => {
  assert.equal(parseTask('review notes #dec', NOW).due, null);
  assert.equal(parseTask('review notes @monday', NOW).due, null);
});

test('an empty-ish input still yields a title', () => {
  assert.equal(parseTask('tomorrow', NOW).title, 'tomorrow');
});

/* ---- Bug-hunt regressions (docs/bug-hunt-2026-11-06.md) ---- */

test('R1-1: tokens before a date no longer shift the cut and corrupt the title', () => {
  const cases: Array<[string, string, string]> = [
    ['#home pay rent friday', 'pay rent', iso(2)],
    ['!! call the bank tomorrow', 'call the bank', iso(1)],
    ['urgent call bank tomorrow', 'call bank', iso(1)],
    ['call mom @family tomorrow', 'call mom', iso(1)],
    ['#home @bills pay rent next monday', 'pay rent', iso(12)],
    ['#בית לשלם חשבון 25/12', 'לשלם חשבון', '2026-12-25'],
    ['!! לשלם ארנונה 15/11', 'לשלם ארנונה', '2026-11-15'],
  ];
  for (const [input, title, due] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('R1-10: a priority word written as a tag or project sets priority without eating text', () => {
  const a = parseTask('call bank @urgent tomorrow', NOW);
  assert.equal(a.title, 'call bank');
  assert.equal(a.due, iso(1));
  assert.equal(a.priority, 'Urgent');
  assert.deepEqual(a.tags, ['urgent']);
  assert.equal(parseTask('call bank #asap please', NOW).title, 'call bank please');
  assert.equal(parseTask('fix the sink @important tomorrow', NOW).priority, 'High');
});

test('R1-19: links and possessives are left alone', () => {
  for (const input of [
    'read https://news.com/today/article',
    'read https://site.com/2024/12/01/post',
    'read https://site.com/urgent-care-tips',
    'לקרוא https://www.haaretz.co.il/news/politics/2026-11-05/ty-article/x',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, input);
    assert.equal(d.due, null, input);
    assert.equal(d.priority, 'Normal', input);
  }
  const possessive = parseTask("review today's agenda", NOW);
  assert.equal(possessive.title, "review today's agenda");
  assert.equal(possessive.due, null);
});

test('R1-4: quantities, versions, prices and times are not dates', () => {
  for (const input of [
    'לקנות 1.5 ליטר חלב', 'buy 3.5 liters milk', 'upgrade python 3.12', 'pay 5.10 for parking',
    'buy 1/2 kg cheese', 'install node 22.11', 'meeting at 9.05', 'בשעה 9.30 פגישה',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, input);
  }
  const both = parseTask('meeting at 9.05 tomorrow', NOW);
  assert.equal(both.due, iso(1), '"tomorrow" beats a time');
  assert.equal(both.title, 'meeting at 9.05');
});

test('R1-9: a real date later in the text is still found', () => {
  const cases: Array<[string, string, string]> = [
    ['buy 2 eggs dec 25', 'buy 2 eggs', '2026-12-25'],
    ['call 3 clients on dec 5', 'call 3 clients', '2026-12-05'],
    ['buy 6 eggs 25 dec', 'buy 6 eggs', '2026-12-25'],
    ['book table for 4 on may 12', 'book table for 4', '2027-05-12'],
    ['pay 12.50 to dan by 25/12', 'pay 12.50 to dan', '2026-12-25'],
    ['dentist at 8.30 on 25/12', 'dentist at 8.30', '2026-12-25'],
  ];
  for (const [input, title, due] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('R1-20: a year after a month name is honoured', () => {
  const a = parseTask('renew passport by 3 march 2028', NOW);
  assert.equal(a.due, '2028-03-03');
  assert.equal(a.title, 'renew passport');
  assert.equal(parseTask('x dec 25 2027', NOW).due, '2027-12-25');
  assert.equal(parseTask('x december 25th, 2027', NOW).due, '2027-12-25');
});

test('R1-21: impossible dates are rejected instead of rolling over', () => {
  for (const input of ['pay rent 31/02', 'x 2026-02-31', 'x 2026-13-45', 'x 25/12/202', 'x 31.04.2027']) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, 'the text stays in the title');
  }
  assert.equal(parseTask('x 29/02', NOW).due, '2028-02-29', 'the next real 29 February');
  assert.equal(parseTask('x 29/02', new Date(2027, 10, 6)).due, '2028-02-29');
  assert.equal(parseTask('x 25/12/26', NOW).due, '2026-12-25');
});

test('R1-22: adding months clamps to the end of a shorter month', () => {
  assert.equal(toISODate(addMonths(new Date(2026, 0, 31), 1)), '2026-02-28');
  assert.equal(toISODate(addMonths(new Date(2026, 4, 31), 1)), '2026-06-30');
  assert.equal(toISODate(addMonths(new Date(2027, 2, 31), 3)), '2027-06-30');
  assert.equal(parseTask('x next month', new Date(2026, 0, 31)).due, '2026-02-28');
  assert.equal(parseTask('x in 3 months', new Date(2027, 2, 31)).due, '2027-06-30');
});

test('R1-17/R1-18/R1-45: priority words in any case, only as markers, negation, now! and !!!!', () => {
  const cases: Array<[string, string, string]> = [
    ['Urgent call the bank', 'call the bank', 'Urgent'],
    ['ASAP fix the sink', 'fix the sink', 'Urgent'],
    ['Call the bank ASAP', 'Call the bank', 'Urgent'],
    ['URGENT: fix the server', 'fix the server', 'Urgent'],
    ['Important: renew insurance', 'renew insurance', 'High'],
    ['call the plumber, not urgent', 'call the plumber', 'Low'],
    ['not important, read later', 'read later', 'Low'],
    ['buy emergency kit', 'buy emergency kit', 'Normal'],
    ['file important documents', 'file important documents', 'Normal'],
    ['groom the backlog', 'groom the backlog', 'Normal'],
    ['call me as soon as possible', 'call me', 'Urgent'],
    ['call bank now!', 'call bank', 'Urgent'],
    ['x !!!!', 'x', 'Urgent'],
    ['clean the garage eventually', 'clean the garage', 'Low'],
  ];
  for (const [input, title, priority] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.priority, priority, input);
  }
});

test('R1-44: a title that merely ends in on/by/at keeps it', () => {
  for (const input of ['turn the heating on', 'put the kettle on', 'ask dan to stop by', 'follow up on']) {
    assert.equal(parseTask(input, NOW).title, input);
  }
  assert.equal(parseTask('call bank by 10/11', NOW).title, 'call bank', 'but leaves with a date');
});

test('R2-2: a Hebrew preposition before a date leaves with it', () => {
  const cases: Array<[string, string, string]> = [
    ['לשלם ארנונה עד 10/11', 'לשלם ארנונה', '2026-11-10'],
    ['לשלם ארנונה ב-10/11', 'לשלם ארנונה', '2026-11-10'],
    ['פגישה עם יוסי ב10.11', 'פגישה עם יוסי', '2026-11-10'],
    ['לשלם ארנונה עד ה-15/11 #בית', 'לשלם ארנונה', '2026-11-15'],
    ['מבחן ב 20/11 !!', 'מבחן', '2026-11-20'],
    ['פגישה עם רופא ב-10.11 בשעה 9', 'פגישה עם רופא בשעה 9', '2026-11-10'],
    ['פגישה 25.12', 'פגישה', '2026-12-25'],
  ];
  for (const [input, title, due] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('R2-10: Hebrew acronyms typed with a plain quote stay whole', () => {
  const a = parseTask('משימה #ביה"ס', NOW);
  assert.equal(a.project, 'ביה"ס');
  assert.equal(a.title, 'משימה');
  const b = parseTask('להתקשר @עו"ד', NOW);
  assert.deepEqual(b.tags, ['עו"ד']);
  assert.equal(b.title, 'להתקשר');
  assert.deepEqual(parseTask("call @dan's office", NOW).tags, ['dan'], 'English possessive unchanged');
});

test('localDateOf turns a Notion timestamp into the local day', () => {
  assert.equal(localDateOf('2026-11-06'), '2026-11-06');
  assert.equal(localDateOf('2026-02-31'), null);
  assert.equal(localDateOf('not a date'), null);
  assert.equal(localDateOf(null), null);
  const stamp = '2026-11-06T14:00:00.000+02:00';
  assert.equal(localDateOf(stamp), toISODate(new Date(stamp)));
});

/* ---- Review of the chunk-1 fixes ---- */

test('a link between a lead-in word and a date stays in the title', () => {
  const cases: Array<[string, string]> = [
    ['comment on https://github.com/acme/app/pull/42 by friday', 'comment on https://github.com/acme/app/pull/42'],
    ['buy tickets at www.eventim.co.il/show/123 tomorrow', 'buy tickets at www.eventim.co.il/show/123'],
    ['להירשם ב-https://forms.gle/x 15/11', 'להירשם ב-https://forms.gle/x'],
  ];
  for (const [input, title] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.notEqual(d.due, null, input);
  }
});

test('an explicit day/month beats a weekday or "next week" in the same text', () => {
  assert.equal(parseTask('dentist monday 16/11', NOW).due, '2026-11-16');
  assert.equal(parseTask('party friday 25/12', NOW).due, '2026-12-25');
  assert.equal(parseTask('dentist 16/11 next week', NOW).due, '2026-11-16');
  assert.equal(parseTask('meeting at 9.05 tomorrow', NOW).due, iso(1), 'but not a time over "tomorrow"');
});

test('an amount after a month-name date is not its year', () => {
  const a = parseTask('pay plumber dec 3 2000', NOW);
  assert.equal(a.due, '2026-12-03');
  assert.equal(a.title, 'pay plumber 2000');
  assert.equal(parseTask('pay landlord 5 dec 2000 nis', NOW).due, '2026-12-05');
  assert.equal(parseTask('pay rent dec 1 6000', NOW).due, '2026-12-01');
  assert.equal(parseTask('update app to 1.5.20', NOW).due, null, 'a past two-digit year is a version');
});

test('a Hebrew date followed by a time or a noun is still a date; quantities are not', () => {
  assert.equal(parseTask('תור לרופא ב-15/11 שעה 9:30', NOW).due, '2026-11-15');
  assert.equal(parseTask('פגישה עם דני 20/11 שעה 14:00', NOW).due, '2026-11-20');
  assert.equal(parseTask('ישיבה ב-25.12 שעה 10', NOW).due, '2026-12-25');
  assert.equal(parseTask('לשלוח ב-15/11 חבילה לאמא', NOW).due, '2026-11-15');
  for (const input of [
    'להאריך מנוי ב-1.5 חודשים', 'לקנות 1.5 ק״ג בשר', 'לשלם 12.10 ש״ח', 'buy 1/2 dozen eggs',
    'add 1/4 teaspoon salt', 'rent bike for 1.5 days', 'upgrade python to 3.12', 'find 24/7 pharmacy',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, input);
  }
});

test('a date before "יום", "in" or "חבילה" is a date, unless the number is an amount', () => {
  for (const [input, due, title] of [
    ['15.1 יום הולדת לדנה', '2027-01-15', 'יום הולדת לדנה'],
    ['5/12 יום הולדת לאמא', '2026-12-05', 'יום הולדת לאמא'],
    ['3/11 יום הורים בגן', '2027-11-03', 'יום הורים בגן'],
    ['1/2 יום הולדת לאבא', '2027-02-01', 'יום הולדת לאבא'],
    ['5/12 חבילה מאמזון', '2026-12-05', 'חבילה מאמזון'],
    ['dinner on 5/11 in haifa', '2026-11-05', 'dinner in haifa'],
    ['dinner on 1/2 in haifa', '2027-02-01', 'dinner in haifa'],
    ['fly to paris dec 25 2027 in the morning', '2027-12-25', 'fly to paris in the morning'],
    ['flight 3 march 2028 in the morning', '2028-03-03', 'flight in the morning'],
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, due, input);
    assert.equal(d.title, title, input);
  }
  for (const input of [
    '1/2 יום חופש', 'לעבוד 1.5 יום', 'ב-1.5 יום', '1/2 חבילה חמאה', 'buy 1/2 in pipe',
    '3/8 in bolt', '13.3 in laptop', '3/4 day trip',
    'hem the pants by 1.5 in', 'extend the deadline by 1/2 day', 'test the site on 13.3 in laptop',
    'baby clothes 6/9 month', '5/7 day ski pass', '3/6 month checkup',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, input);
  }
});

test('"two weeks from friday" counts from that day', () => {
  for (const [input, days, title] of [
    ['pay the deposit two weeks from today', 14, 'pay the deposit'],
    ['pay rent a week from tomorrow', 8, 'pay rent'],
    ['submit report a week from friday', 9, 'submit report'],
    ['party two weeks from next friday', 23, 'party'],
    ['call mom in 2 weeks from now', 14, 'call mom'],
    ['in 3 days from friday call dan', 5, 'call dan'],
    ['call dan the day after friday', 3, 'call dan'],
    ['call dan day after tomorrow', 2, 'call dan'],
    ['call dan in 3 days after the meeting', 3, 'call dan after the meeting'],
  ] as const) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, iso(days), input);
    assert.equal(d.title, title, input);
  }
  assert.equal(parseTask('renew it 2 months from today', NOW).due, '2027-01-04');
  assert.equal(parseTask('pay a week after dec 25', NOW).due, '2027-01-01');
  // Without a count it can read: no date, rather than that friday itself.
  for (const input of [
    'call a few weeks from friday', 'call a few weeks from next friday', 'call 2-3 weeks from today',
    'call 1.5 weeks from tomorrow',
  ]) {
    assert.equal(parseTask(input, NOW).due, null, input);
    assert.equal(parseTask(input, NOW).title, input, input);
  }
  assert.equal(parseTask('do it now', NOW).due, null);
});

test('a rate or a length of time "from" a day starts on that day', () => {
  for (const [input, days, title] of [
    ['gym 3 times a week from sunday', 4, 'gym 3 times a week'],
    ['rent a car for 3 days from friday', 2, 'rent a car for 3 days'],
    ['take vitamin D once a day from tomorrow', 1, 'take vitamin D once a day'],
    ['clean the filter every 3 days from sunday', 4, 'clean the filter every 3 days'],
    ['swim 3x a week from sunday', 4, 'swim 3x a week'],
    ['walk 5 km a day from tomorrow', 1, 'walk 5 km a day'],
    ['plan the week from sunday', 4, 'plan the week'],
    ['book 2 tickets a week from friday', 9, 'book 2 tickets'],
  ] as const) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, iso(days), input);
    assert.equal(d.title, title, input);
  }
  assert.equal(parseTask('pay 500 nis a month from 1/1', NOW).due, '2027-01-01');
  for (const [input, days] of [
    ['take antibiotics every day from tomorrow', 1],
    ['walk the dog every day from sunday', 4],
    ['remote work this week from friday', 2],
  ] as const) {
    assert.equal(parseTask(input, NOW).due, iso(days), input);
  }
  // "from now on" is no date, and neither is a count that can't be added.
  for (const input of [
    'call mom once a week from now on', 'drink 2 liters a day from now on', 'renew it 5 years from today',
    'deliver 3 business days from friday', 'call 2 to 3 weeks from friday',
  ]) {
    assert.equal(parseTask(input, NOW).due, null, input);
    assert.equal(parseTask(input, NOW).title, input, input);
  }
});

test('a weekday with "next week" is that day of the week starting next Sunday', () => {
  for (const [input, due, title] of [
    ['call dan friday next week', '2026-11-13', 'call dan'],
    ['call dan next week friday', '2026-11-13', 'call dan'],
    ['meet dana next week on monday', '2026-11-09', 'meet dana'],
    ['meet dana on sunday next week', '2026-11-08', 'meet dana'],
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, due, input);
    assert.equal(d.title, title, input);
  }
  const saturday = new Date(2026, 10, 7, 9);
  const sunday = new Date(2026, 10, 8, 9);
  assert.equal(parseTask('hike friday next week', saturday).due, '2026-11-13');
  assert.equal(parseTask('hike friday next week', sunday).due, '2026-11-20');
});

test('slash dates after "at", a colon or a link are found', () => {
  assert.equal(parseTask('party at 25/12', NOW).due, '2026-12-25');
  assert.equal(parseTask('deadline:25/12', NOW).due, '2026-12-25');
  assert.equal(parseTask('buy tickets at www.x.com/y 25/12', NOW).due, '2026-12-25');
});

test('titles keep their own punctuation when nothing was cut', () => {
  for (const input of ['add api key to .env file', 'learn .NET core', 'add !important to button', 'call mom :)']) {
    assert.equal(parseTask(input, NOW).title, input);
  }
});

test('more negations, emoji edges and noun phrases', () => {
  const cases: Array<[string, string, string]> = [
    ['review PR - not top priority', 'review PR', 'Low'],
    ['call the plumber, not really urgent', 'call the plumber', 'Low'],
    ['call the plumber (non-urgent)', 'call the plumber', 'Low'],
    ['call plumber, it isn’t urgent', 'call plumber', 'Low'],
    ['call plumber, not high priority', 'call plumber', 'Low'],
    ['call mom urgent ❤️', 'call mom ❤️', 'Urgent'],
    ['emergency room follow up', 'emergency room follow up', 'Normal'],
    ['buy first aid kit for emergency', 'buy first aid kit for emergency', 'Normal'],
  ];
  for (const [input, title, priority] of cases) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.priority, priority, input);
  }
  const care = parseTask('urgent care appointment tomorrow', NOW);
  assert.equal(care.title, 'urgent care appointment');
  assert.equal(care.priority, 'Normal');
});

test('more Hebrew lead-ins leave with the date', () => {
  assert.equal(parseTask('לשלם ארנונה עד ל-15/11', NOW).title, 'לשלם ארנונה');
  assert.equal(parseTask('לסיים את הדוח לפני 15/11', NOW).title, 'לסיים את הדוח');
  assert.equal(parseTask('בדיקה ב–25/12', NOW).title, 'בדיקה');
});

test('localDateOf keeps the day of a hand-written timestamp and refuses impossible ones', () => {
  assert.equal(localDateOf('2026-11-20 09:30'), '2026-11-20');
  assert.equal(localDateOf('2026-11-20T09'), '2026-11-20');
  assert.equal(localDateOf('2026-11-31T10:00'), null);
  assert.equal(localDateOf('2026-02-29T08:00:00Z'), null);
});

test('a dotted date with a year is a date even after an English word', () => {
  assert.equal(parseTask('renew passport 25.12.2027', NOW).due, '2027-12-25');
  assert.equal(parseTask('renew 25.12.27', NOW).due, '2027-12-25');
  assert.equal(parseTask('update library 1.12.10', NOW).due, null, 'a past year is a version');
});

test('"this friday" is the date, and "this" leaves the title with it', () => {
  const d = parseTask('send the report this friday', NOW);
  assert.equal(d.title, 'send the report');
  assert.equal(d.due, iso(2));
  assert.equal(parseTask('review by this coming monday', NOW).title, 'review');
  assert.equal(parseTask('review by this coming monday', NOW).due, iso(5));
  // "this" with no day after it is an ordinary word.
  assert.equal(parseTask('fix this bug', NOW).title, 'fix this bug');
});

/** Wednesday 2026-12-23. */
const DEC = new Date(2026, 11, 23, 9, 0, 0);
const read = (text: string) => {
  const d = parseTask(text, DEC);
  return [d.title, d.due, d.priority];
};

test('the words that introduce a date leave with it', () => {
  assert.deepEqual(read('book a table for friday'), ['book a table', '2026-12-25', 'Normal']);
  assert.deepEqual(read('book a table for friday at 8'), ['book a table at 8', '2026-12-25', 'Normal']);
  assert.deepEqual(read('call mom the day after tomorrow'), ['call mom', '2026-12-25', 'Normal']);
  assert.deepEqual(read('meeting on the 3rd of march'), ['meeting', '2027-03-03', 'Normal']);
  assert.deepEqual(read('report (due 25/12) to dana'), ['report to dana', '2026-12-25', 'Normal']);
  for (const lead of ['עד ליום', 'עד יום', 'עד לתאריך', 'ליום', 'עד ה-']) {
    assert.deepEqual(read(`להגיש דוח ${lead} 25/12`), ['להגיש דוח', '2026-12-25', 'Normal'], lead);
  }
  // The word belongs to what comes after the date.
  assert.equal(read('prepare slides for tomorrow meeting')[0], 'prepare slides for meeting');
  assert.equal(read('cancel the friday meeting')[0], 'cancel the meeting');
});

test('a currency sign that closes an amount does not hide the date after it', () => {
  assert.deepEqual(read('לשלם לדני 50 ₪ 25/12'), ['לשלם לדני 50 ₪', '2026-12-25', 'Normal']);
  assert.deepEqual(read('לשלם לדני 50₪ 25.12'), ['לשלם לדני 50₪', '2026-12-25', 'Normal']);
  assert.deepEqual(read('buy gum ₪5.10'), ['buy gum ₪5.10', null, 'Normal']);
});

test('a time written with @ is not a tag', () => {
  for (const time of ['@9:30', '@9', '@9am', '@10:30pm', '@9-10', '@12']) {
    const d = parseTask(`dentist tomorrow ${time}`, DEC);
    assert.deepEqual([d.title, d.due, d.tags], [`dentist ${time}`, '2026-12-24', []], time);
  }
  const d = parseTask('print it @3d-print @2027 @בית', DEC);
  assert.deepEqual([d.title, d.tags], ['print it', ['3d-print', '2027', 'בית']]);
});

test('a range of days is one date: its first day, and all of it leaves the title', () => {
  const ranges: Record<string, string> = {
    'חופשה 10/1-15/1': '2027-01-10',
    'חופשה 10-15/1': '2027-01-10',
    'חופשה 10.1 – 15.1': '2027-01-10',
    'trip 28/12-3/1': '2026-12-28',
    'trip 24/12/2026-28/12/2026': '2026-12-24',
    'trip 2026-12-25 - 2026-12-28': '2026-12-25',
    'trip nov 5-7': '2027-11-05',
    'trip 24-27 dec': '2026-12-24',
    'trip dec 28 - jan 3': '2026-12-28',
    'trip 28 dec - 3 jan 2027': '2026-12-28',
    // It has begun: its last day is what is left of it.
    'trip 20/12-27/12': '2026-12-27',
    'trip 20-27 dec': '2026-12-27',
  };
  for (const [text, due] of Object.entries(ranges)) {
    assert.deepEqual(read(text), [text.split(' ')[0], due, 'Normal'], text);
  }
  assert.equal(read('חופשה מ-10/1-15/1 עם הילדים')[0], 'חופשה עם הילדים');
});

test('what only looks like a range is not cut in half', () => {
  assert.deepEqual(read('buy 1.5-2.5 ליטר חלב'), ['buy 1.5-2.5 ליטר חלב', null, 'Normal']);
  assert.deepEqual(read('לקנות 1.5-2 ליטר חלב'), ['לקנות 1.5-2 ליטר חלב', null, 'Normal']);
  assert.deepEqual(read('milk 1/2 - 3/4 cup'), ['milk 1/2 - 3/4 cup', null, 'Normal']);
  assert.deepEqual(read('python 3.10-3.12'), ['python 3.10-3.12', null, 'Normal']);
  assert.deepEqual(read('milk 1/2-3/4 cup'), ['milk 1/2-3/4 cup', null, 'Normal']);
  assert.deepEqual(read('חופשה 15/1-10/1'), ['חופשה 15/1-10/1', '2027-01-15', 'Normal']);
  assert.deepEqual(read('chapter 3 - 15/1'), ['chapter 3', '2027-01-15', 'Normal']);
});

test('a fraction of something is not a date', () => {
  assert.deepEqual(read('read 2/3 of the book'), ['read 2/3 of the book', null, 'Normal']);
  assert.deepEqual(read('תשלום 3/12 של המשכנתא'), ['תשלום 3/12 של המשכנתא', null, 'Normal']);
  assert.deepEqual(read('להעביר 1/3 של הסכום'), ['להעביר 1/3 של הסכום', null, 'Normal']);
  assert.deepEqual(read('1/3 פגישה עם דני'), ['פגישה עם דני', '2027-03-01', 'Normal']);
});

test('a number beside a date is not taken for a part of it', () => {
  // A time, pages or a number of people before a month and its day is no range of days.
  assert.deepEqual(read('team sync 10-11 dec 24'), ['team sync 10-11', '2026-12-24', 'Normal']);
  assert.deepEqual(read('finish pages 20-30 dec 28'), ['finish pages 20-30', '2026-12-28', 'Normal']);
  assert.deepEqual(read('trip 24-27 dec 10:00'), ['trip 10:00', '2026-12-24', 'Normal']);
  // The amount or the length after a date has a unit of its own.
  assert.deepEqual(read('לשלם ארנונה 1/3 - 500 ₪'), ['לשלם ארנונה - 500 ₪', '2027-03-01', 'Normal']);
  assert.deepEqual(read('לשלם ארנונה 1/3-500 ₪'), ['לשלם ארנונה -500 ₪', '2027-03-01', 'Normal']);
  assert.deepEqual(read('לשלם לגננת עד 15.1 - 300 ₪'), ['לשלם לגננת - 300 ₪', '2027-01-15', 'Normal']);
  assert.deepEqual(read('פגישה עם דנה ב-25.12 - 45 דקות'), ['פגישה עם דנה - 45 דקות', '2026-12-25', 'Normal']);
  assert.deepEqual(read('pay rent by 1/2 - 500 dollars'), ['pay rent - 500 dollars', '2027-02-01', 'Normal']);
  // A time, a price or a version before the date is not joined to it.
  assert.deepEqual(read('פגישה בשעה 10.30 - 25/12')[1], '2026-12-25');
  assert.deepEqual(read('לשלם 49.90 - 25/12')[1], '2026-12-25');
  assert.deepEqual(read('release 2.4 - 15/1')[1], '2027-01-15');
  // Nor is a time after it.
  assert.deepEqual(read('meeting tomorrow - 10.30'), ['meeting - 10.30', '2026-12-24', 'Normal']);
  assert.deepEqual(read('תור לרופא 25/12 - 10.30'), ['תור לרופא - 10.30', '2026-12-25', 'Normal']);
});

test('"של" after a date says whose it is', () => {
  assert.deepEqual(read('יום הולדת ב-5/12 של אמא'), ['יום הולדת של אמא', '2027-12-05', 'Normal']);
  assert.deepEqual(read('פגישה 5/11 של ועד הבית'), ['פגישה של ועד הבית', '2027-11-05', 'Normal']);
  assert.deepEqual(read('birthday party on 5/12 of my mom'), ['birthday party of my mom', '2027-12-05', 'Normal']);
});

test('a year written after the first day of a range counts', () => {
  assert.deepEqual(read('trip 10/1/2028-15/1'), ['trip', '2028-01-10', 'Normal']);
  assert.deepEqual(read('חופשה 24/12/2027-3/1'), ['חופשה', '2027-12-24', 'Normal']);
  assert.deepEqual(read('חופשה 24/12/2026-28/12'), ['חופשה', '2026-12-24', 'Normal']);
});

test('a sign that touches the next number opens a price', () => {
  assert.deepEqual(read('buy 2 $5.10 pens'), ['buy 2 $5.10 pens', null, 'Normal']);
  assert.deepEqual(read('order 2 €4.05 coffees'), ['order 2 €4.05 coffees', null, 'Normal']);
});

test('the marks right after a priority word leave with it', () => {
  assert.deepEqual(read('Urgent! call the bank'), ['call the bank', null, 'Urgent']);
  assert.deepEqual(read('ASAP!!! renew insurance'), ['renew insurance', null, 'Urgent']);
  assert.deepEqual(read('call the bank urgent!!'), ['call the bank', null, 'Urgent']);
});

test('a mark attached to a date or a tag sets no priority', () => {
  assert.deepEqual(read('call mom tomorrow!'), ['call mom!', '2026-12-24', 'Normal']);
  assert.deepEqual(read('call mom friday!!'), ['call mom!!', '2026-12-25', 'Normal']);
  assert.deepEqual(read('call mom @family!')[2], 'Normal');
  assert.deepEqual(read('call mom tomorrow !'), ['call mom', '2026-12-24', 'High']);
  assert.deepEqual(read('pay rent friday !!'), ['pay rent', '2026-12-25', 'Urgent']);
});

test('a hyphenated word is not cut in half', () => {
  for (const text of ['urgent-care appointment', 'friday-night dinner', 'offsite monday-wednesday', 'pre-friday call']) {
    assert.deepEqual(read(text), [text, null, 'Normal'], text);
  }
  assert.deepEqual(read('פגישה ב-friday'), ['פגישה', '2026-12-25', 'Normal']);
  assert.deepEqual(read('non-urgent email'), ['email', null, 'Low']);
});

test('!high, !urgent and !low name the priority, as whole words of their own', () => {
  const read = (text: string) => {
    const { title, priority } = parseTask(text, NOW);
    return [title, priority];
  };
  assert.deepEqual(read('pay rent !high'), ['pay rent', 'High']);
  assert.deepEqual(read('!Urgent call the bank'), ['call the bank', 'Urgent']);
  assert.deepEqual(read('sort photos !LOW @home'), ['sort photos', 'Low']);
  assert.deepEqual(read('לשלם חשמל !high'), ['לשלם חשמל', 'High']);
  assert.deepEqual(read('pay rent !!low'), ['pay rent', 'Low'], 'the word is what counts');
  assert.deepEqual(read('read about !highlights'), ['read about !highlights', 'Normal']);
  assert.deepEqual(read('fix a!high'), ['fix a!high', 'Normal']);
  assert.deepEqual(read('pay rent !'), ['pay rent', 'High']);
  assert.deepEqual(read('pay rent !!'), ['pay rent', 'Urgent']);
});

/* ---- Hebrew date words ---- */

test('Hebrew date words are read, and leave the title with the words that introduce them', () => {
  // NOW is Wednesday 4 November 2026.
  for (const [input, title, due] of [
    ['לשלם חשבון היום', 'לשלם חשבון', '2026-11-04'],
    ['להתקשר לאמא הערב', 'להתקשר לאמא', '2026-11-04'],
    ['לסיים את הדוח עד הלילה', 'לסיים את הדוח', '2026-11-04'],
    ['לסיים את הדוח עוד היום', 'לסיים את הדוח', '2026-11-04'],
    ['לשלם חשבון מחר', 'לשלם חשבון', '2026-11-05'],
    ['מחר בבוקר לקנות חלב', 'בבוקר לקנות חלב', '2026-11-05'],
    ['להכין שיעורים למחר', 'להכין שיעורים', '2026-11-05'],
    ['לסיים את הדוח עד מחר', 'לסיים את הדוח', '2026-11-05'],
    ['לשלם חשבון מחרתיים', 'לשלם חשבון', '2026-11-06'],
    ['פגישה עם דני יום ראשון', 'פגישה עם דני', '2026-11-08'],
    ['פגישה עם דני ביום שני', 'פגישה עם דני', '2026-11-09'],
    ['תור לרופא ביום שלישי הקרוב בשעה 9', 'תור לרופא בשעה 9', '2026-11-10'],
    ['תור לרופא ביום רביעי הזה', 'תור לרופא', '2026-11-04'],
    ['להגיש עבודה עד יום חמישי', 'להגיש עבודה', '2026-11-05'],
    ['להגיש עבודה עד ליום חמישי', 'להגיש עבודה', '2026-11-05'],
    ['לקנות יין לפני יום שישי', 'לקנות יין', '2026-11-06'],
    ['להזמין שולחן ליום ששי', 'להזמין שולחן', '2026-11-06'],
    ['לטייל ביום שבת', 'לטייל', '2026-11-07'],
    ['לטייל בשבת בבוקר', 'לטייל בבוקר', '2026-11-07'],
    ['לטייל בשבת הקרובה', 'לטייל', '2026-11-07'],
    ['לקנות חלה לפני שבת', 'לקנות חלה', '2026-11-07'],
    ['לחדש מנוי בעוד 3 ימים', 'לחדש מנוי', '2026-11-07'],
    ['לחדש מנוי בעוד 14 יום', 'לחדש מנוי', '2026-11-18'],
    ['לחדש מנוי בעוד יומיים', 'לחדש מנוי', '2026-11-06'],
    ['לחדש מנוי בעוד שלושה ימים', 'לחדש מנוי', '2026-11-07'],
    ['לחדש מנוי בעוד שבוע', 'לחדש מנוי', '2026-11-11'],
    ['לחדש מנוי בעוד שבוע מהיום', 'לחדש מנוי', '2026-11-11'],
    ['לחדש מנוי בעוד שבועיים', 'לחדש מנוי', '2026-11-18'],
    ['לחדש מנוי בעוד ארבעה שבועות', 'לחדש מנוי', '2026-12-02'],
    ['לחדש מנוי בעוד חודש', 'לחדש מנוי', '2026-12-04'],
    ['לחדש מנוי בעוד חודשיים', 'לחדש מנוי', '2027-01-04'],
    ['בעוד שבוע הפגישה עם דני', 'הפגישה עם דני', '2026-11-11'],
    ['להתקשר לדני בשבוע הבא', 'להתקשר לדני', '2026-11-11'],
    ['להתקשר לדני עד השבוע הבא', 'להתקשר לדני', '2026-11-11'],
    ['לשלם חודש הבא', 'לשלם', '2026-12-04'],
    ['פגישה ביום שלישי בשבוע הבא', 'פגישה', '2026-11-10'],
    ['פגישה בשבוע הבא ביום ה׳ ב-9', 'פגישה ב-9', '2026-11-12'],
    ['מסיבה 25 בדצמבר', 'מסיבה', '2026-12-25'],
    ['מסיבה ב-25 בדצמבר', 'מסיבה', '2026-12-25'],
    ['מסיבה ב25 בדצמבר 2027', 'מסיבה', '2027-12-25'],
    ['מסיבה ה-3 במרץ', 'מסיבה', '2027-03-03'],
    ['לשלם עד ה-1 לינואר', 'לשלם', '2027-01-01'],
    ['להגיש עד ליום 25 בדצמבר', 'להגיש', '2026-12-25'],
    ['לשלם 500 עד 25 בדצמבר', 'לשלם 500', '2026-12-25'],
    ['לשלם 2000 ש״ח ב-1 בינואר', 'לשלם 2000 ש״ח', '2027-01-01'],
    ['call דני ביום ראשון at 9', 'call דני at 9', '2026-11-08'],
    ['ארוחת ערב מחר', 'ארוחת ערב', '2026-11-05'],
    ['להביא יין לארוחת ערב ביום שישי', 'להביא יין לארוחת ערב', '2026-11-06'],
    ['ארוחת ערב יום שישי', 'ארוחת ערב', '2026-11-06'],
    ['לבשל ארוחת ערב היום', 'לבשל ארוחת ערב', '2026-11-04'],
    ['ארוחת ערב ב-25 בדצמבר', 'ארוחת ערב', '2026-12-25'],
    ['אסיפת הורים ביום ראשון בגן', 'אסיפת הורים בגן', '2026-11-08'],
    ['פגישה ביום ראשון בעבודה', 'פגישה בעבודה', '2026-11-08'],
    ['היום ה-31 בדצמבר', 'היום', '2026-12-31'],
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('a Hebrew date word means what the English one does, on every day of the week, month and year', () => {
  const same: Array<[string, string]> = [
    ['היום', 'today'], ['הערב', 'this evening'], ['הלילה', 'tonight'], ['מחר', 'tomorrow'],
    ['מחרתיים', 'day after tomorrow'],
    ['ביום ראשון', 'on sunday'], ['יום שני', 'monday'], ['ליום שלישי', 'on tuesday'],
    ['עד יום רביעי', 'by wednesday'], ['יום חמישי', 'thursday'], ['ביום שישי', 'on friday'],
    ['בשבת', 'on saturday'], ['יום שבת', 'saturday'],
    ['יום א׳', 'sunday'], ["ביום ב'", 'monday'], ['ביום ג’', 'tuesday'], ['יום ד׳', 'wednesday'],
    ["ביום ה'", 'thursday'], ['יום ו׳', 'friday'], ['יום ש׳', 'saturday'],
    ['ביום שלישי הקרוב', 'this coming tuesday'],
    ['בשבוע הבא', 'next week'], ['שבוע הבא', 'next week'],
    ['בחודש הבא', 'next month'], ['חודש הבא', 'next month'],
    ['יום שישי בשבוע הבא', 'friday next week'], ['בשבוע הבא ביום ראשון', 'next week on sunday'],
    ['בעוד יום', 'in a day'], ['בעוד יומיים', 'in 2 days'], ['בעוד עשרה ימים', 'in 10 days'],
    ['בעוד 3 שבועות', 'in 3 weeks'], ['בעוד חודש', 'in a month'], ['בעוד שלושה חודשים', 'in 3 months'],
    ['29 בפברואר', '29 feb'], ['31 בדצמבר', '31 dec'], ['1 בינואר', '1 jan'], ['ב-3 ביוני 2027', '3 june 2027'],
    ['28 בדצמבר - 3 בינואר', '28 dec - 3 jan'], ['20-27 בדצמבר', '20-27 dec'],
  ];
  const starts = [
    new Date(2026, 10, 1, 9), // a week from Sunday to Saturday
    new Date(2026, 11, 26, 23, 59), // over a year's end
    new Date(2027, 0, 28, 0, 1), // over a month's end, before a short month
    new Date(2028, 1, 26, 9), // over a leap day
  ];
  for (const start of starts) {
    for (let day = 0; day < 7; day++) {
      const now = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, start.getHours(), start.getMinutes());
      for (const [hebrew, english] of same) {
        const at = `${hebrew} = ${english}, on ${toISODate(now)}`;
        const d = parseTask(`לשלם ${hebrew}`, now);
        assert.equal(d.due, parseTask(`pay ${english}`, now).due, at);
        assert.notEqual(d.due, null, at);
        assert.equal(d.title, 'לשלם', at);
      }
    }
  }
});

test('Hebrew dates over a month\'s and a year\'s end', () => {
  for (const [now, input, due] of [
    [new Date(2026, 11, 31), 'לשלם מחר', '2027-01-01'],
    [new Date(2026, 11, 31), 'לשלם ביום שלישי', '2027-01-05'],
    [new Date(2026, 11, 31), 'לשלם ביום חמישי', '2026-12-31'],
    [new Date(2026, 11, 31), 'לשלם 31 בדצמבר', '2026-12-31'],
    [new Date(2027, 0, 1), 'לשלם 31 בדצמבר', '2027-12-31'],
    [new Date(2027, 0, 31), 'לשלם בחודש הבא', '2027-02-28'],
    [new Date(2027, 0, 31), 'לשלם בעוד חודש', '2027-02-28'],
    [new Date(2027, 0, 31), 'לשלם בעוד שלושה חודשים', '2027-04-30'],
    [new Date(2028, 1, 28), 'לשלם מחר', '2028-02-29'],
    [new Date(2026, 10, 30), 'לשלם בעוד יומיים', '2026-12-02'],
  ] as const) {
    assert.equal(parseTask(input, now).due, due, `${input}, on ${toISODate(now)}`);
  }
  assert.equal(parseTask('לשלם 31 בפברואר', NOW).due, null, 'never rolled into March');
});

test('Hebrew that only looks like a date is left whole in the title', () => {
  for (const input of [
    // "The day", "the evening", "the night"
    'לנוח כל היום', 'להכין את סדר היום לישיבה', 'היום הראשון ללימודים', 'להכין את ארוחת הערב',
    'לבטל מנוי לישראל היום', 'לסיים במהלך היום', 'לנוח בסוף היום', 'לצלם בשעות הערב', 'להחליף מנורת הלילה',
    'משמרת הלילה', 'לתכנן את היום', 'שיפור חיי היום יום', 'היום-יום שלי', 'לסכם מה עשיתי עד היום',
    'לבדוק יתרה נכון להיום', 'להתכונן לפגישת מחר', 'להתכונן לפגישה של מחר', 'לחשוב על מחר', 'לא היום',
    'היום ה-100 ללימודים', 'היום ה-3 לחופשה', 'היום הפתוח', 'להכין שלטים להיום הפתוח', 'לתכנן היום הפתוח',
    'היום הבינלאומי לזכויות האדם', 'היום המשפחתי בגן', 'היום הירוק בגן', 'להזמין את אורחי הערב', 'לעבור היום הקשה', 'הלילה ה-2 בצימר',
    'שוק הלילה', 'לבקר בשוק הלילה בתאילנד', 'להפעיל מצב הלילה בטלפון', 'שירות הלילה', 'להתקשר לשומר הלילה',
    'לבדוק אוטובוסי הלילה', 'שעון הלילה', 'לתקן את אור הלילה', 'לשפר את הרגלי הלילה', 'לבדוק את הסעות הלילה',
    'להתכונן לאירועי הערב', 'לבטל את התעמלות הערב', 'לקנות עיתון הערב', 'להירשם למרוץ הלילה', 'הופעת הערב',
    'לשמור היום הזה פנוי', 'לכבוד היום הזה', 'לבלות הערב הזה', 'לקחת את כדור הלילה',
    // What it is about, not when
    'לברר לגבי יום שלישי', 'לשאול את דני בנוגע למחר', 'לברר בקשר ליום שלישי', 'לדבר בעניין יום שישי',
    'לברר בקשר ל-25 בדצמבר', 'לשאול לגבי ה-20-27 בדצמבר', 'לשאול לגבי 28 בדצמבר - 3 בינואר',
    // A weekday's name is also "second", "third"...
    'יום שני של החג', 'להכין תיק ליום ראשון ללימודים', 'טקס ביום ה\' באייר', 'יום ראשון בגן',
    'ביום ראשון לחודש', 'ביום שלישי האחרון של החודש', 'מבצע יום שישי השחור', 'שיעור שלישי',
    // Every week, or how often
    'לשטוף רצפה כל יום שלישי', 'לשטוף רצפה בכל יום ג׳', 'לקחת כדור פעמיים ביום', 'חנות פתוחה בשבת',
    // To sit, and Saturday as a part of something else
    'לשבת עם דני', 'לקנות שעון שבת', 'לנקות בערב שבת', 'בשבת חתן להביא סוכריות',
    // The day before, or a part of the day that would be left as half a word
    'ערב שבת', 'לנקות בערב יום ראשון', 'להיפגש בצהרי יום שישי',
    // How long, not when
    'לחכות עוד שבוע', 'לנוח עוד 3 ימים', 'לבדוק תוך שבוע', 'להתקשר בעוד שעתיים', 'לחדש בעוד שנה',
    'בעוד יום ההולדת מתקרב',
    // Which week or month, not when
    'לתכנן את השבוע הבא', 'טיול בסוף שבוע הבא', 'לשלם בתחילת חודש הבא',
    // A number and a month's name that is not one
    'לתת 20 ליולי', 'לקנות 5 מרס', 'מתנה לדני, בן 5 במאי', 'לקום בשעה 5 במרץ', 'מסיבה 45 בדצמבר',
    // Longer words, links and names
    'למחרת לנקות', 'מחרוזת לאמא', 'היומן של דני', 'לבדוק מה שמחר מביא',
    'לקרוא https://x.co.il/מחר/היום', 'לקרוא www.x.co.il/25-בדצמבר', 'לקרוא את "נתראה מחר"',
    'ניפגש בחמישי', 'פגישה ביום ב',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, input);
  }
});

test('a Hebrew date is never half read', () => {
  for (const input of [
    // "הבא" is the coming Tuesday to some, and the one after to others.
    'פגישה ביום שלישי הבא', 'פגישה יום ב׳ הבא', 'פגישה בשבת הבאה', 'פגישה ביום שלישי הבא ב-9.10',
    'לכתוב סיכום ביום שלישי שעבר',
    // Two days, or a stretch of them
    'עבודה מהיום למחר', 'חופשה מיום ראשון ליום שלישי', 'חופשה מיום ראשון עד יום חמישי', "משמרת יום א'-ג'",
    'משמרת ביום ראשון ושלישי', 'משמרת ביום ראשון, שלישי וחמישי', 'להתקשר היום או מחר',
    'להתקשר היום בערב או מחר בבוקר', 'היום ומחר להתאמן', 'להתקשר בין היום למחר',
    'חופשה מ-20 עד 27 בדצמבר', 'חופשה בין ה-20 ל-27 בדצמבר',
    // Counted from a day, or not a count that can be added
    'לשלם בעוד שבוע מיום ראשון', 'היום בעוד שבוע', 'פגישה בעוד שבועיים ביום ראשון', 'לשלוח יומיים לפני יום שישי',
    'לשלוח שבוע אחרי 25 בדצמבר', 'לשלוח שבוע לפני 25/12', 'לשלם בעוד שבוע וחצי', 'לשלם בעוד יומיים שלושה',
    'לשלם בעוד 3-4 ימים', 'לשלם בעוד שבוע-שבועיים', 'לשלם בעוד 10 ימי עסקים', 'לשלם בעוד כמה ימים',
    // A day of that week or month, said in a way this does not read
    'פגישה בשלישי בשבוע הבא', 'פגישה בשבוע הבא ברביעי', 'בשבוע הבא יש פגישה ביום שלישי',
    'לשלם ב-10 בחודש הבא', 'לשלם בחודש הבא, ב-10',
    // Moved to that day: when to do it is another matter.
    'לדחות את הפגישה למחר', 'להעביר את התור ליום רביעי', 'להזיז את התור ליום שלישי בשבוע הבא',
    'לדחות את הפגישה ל-25 בדצמבר', 'לדחות את הפגישה ליום שלישי ה-5 בינואר', 'לדחות את החופשה ל-20-27 בדצמבר',
    'לדחות את החופשה ל-28 בדצמבר - 3 בינואר', 'לדחות את החופשה ל-28 בדצמבר עד 3 בינואר',
    // After that day, or not on it
    'להתקשר אחרי יום ראשון', 'להתקשר לא לפני יום שני', 'מסיבה אחרי 25 בדצמבר',
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.due, null, input);
    assert.equal(d.title, input, input);
  }
});

test('what only stands near a Hebrew date does not hide it', () => {
  for (const [input, title, due] of [
    ['לשלוח את סדר היום עד מחר', 'לשלוח את סדר היום', iso(1)],
    ['לסדר היום את הארון', 'לסדר את הארון', iso(0)],
    ['לסיים הכל היום', 'לסיים הכל', iso(0)],
    ['היום יום הולדת לדני', 'יום הולדת לדני', iso(0)],
    ['לעבוד 3 שעות היום', 'לעבוד 3 שעות', iso(0)],
    ['להתקשר לרונית הערב', 'להתקשר לרונית', iso(0)],
    ['לצאת הלילה', 'לצאת', iso(0)],
    ['להגיש עד היום בחצות', 'להגיש בחצות', iso(0)],
    ['לשבת עם דני מחר', 'לשבת עם דני', iso(1)],
    ['לסיים פרק שני עד יום חמישי', 'לסיים פרק שני', iso(1)],
    ['לדחות עד יום שלישי את ההחלטה', 'לדחות את ההחלטה', iso(6)],
    ['להתקשר ביום שלישי אחרי הצהריים', 'להתקשר אחרי הצהריים', iso(6)],
    ['לתכנן ביום שישי את השבוע הבא', 'לתכנן את השבוע הבא', iso(2)],
    ['להזמין היום שולחן ליום שישי', 'להזמין שולחן ליום שישי', iso(0)],
    ['להגיש דו"ח ומע״מ מחר', 'להגיש דו"ח ומע״מ', iso(1)],
    ['לסיים את המצגת הלילה', 'לסיים את המצגת', iso(0)],
    ['לסיים את הדו"ח הלילה', 'לסיים את הדו"ח', iso(0)],
    ['לקחת את התרופות הלילה', 'לקחת את התרופות', iso(0)],
    ['לעשות כביסה הלילה', 'לעשות כביסה', iso(0)],
    ['לשטוף כלים הלילה', 'לשטוף כלים', iso(0)],
    ['לקנות חלב הערב', 'לקנות חלב', iso(0)],
    ['סרט הערב', 'סרט', iso(0)],
    ['נפגשת הערב עם מיכל ב-20:00', 'נפגשת עם מיכל ב-20:00', iso(0)],
    ['אני עובדת הלילה', 'אני עובדת', iso(0)],
    ['להתקשר לליאת הערב', 'להתקשר לליאת', iso(0)],
    ['לקנות שמנת מחר', 'לקנות שמנת', iso(1)],
    ['סרט הערב ב-20.10', 'סרט ב-20.10', iso(0)],
    ['הערב הולכים לסרט', 'הולכים לסרט', iso(0)],
    ['לעשות מקלחת הערב', 'לעשות מקלחת', iso(0)],
    ['לפגוש את דני הערב', 'לפגוש את דני', iso(0)],
    ['לנקות את הבית הערב', 'לנקות את הבית', iso(0)],
    ['לעשות את הקניות הערב', 'לעשות את הקניות', iso(0)],
    ['לסיים את שיעורי הבית הלילה', 'לסיים את שיעורי הבית', iso(0)],
    ['לנעול את הדלתות הלילה', 'לנעול את הדלתות', iso(0)],
    ['להוציא זבל הלילה', 'להוציא זבל', iso(0)],
    ['לסיים את זה הלילה', 'לסיים את זה', iso(0)],
    ['היום הפגישה עם דני', 'הפגישה עם דני', iso(0)],
    ['להתקשר לדני הערב', 'להתקשר לדני', iso(0)],
    ['לשלוח היום הצעת מחיר', 'לשלוח הצעת מחיר', iso(0)],
    ['לחזור היום הביתה', 'לחזור הביתה', iso(0)],
    ['להיות בקשר ביום שלישי', 'להיות בקשר', iso(6)],
    ['לשאול לגבי הדירה מחר', 'לשאול לגבי הדירה', iso(1)],
    ['לדחות את הפגישה עד ל-25 בדצמבר', 'לדחות את הפגישה', '2026-12-25'],
    ['לדחות את הפגישה ל-5/1', 'לדחות את הפגישה', '2027-01-05'],
  ]) {
    const d = parseTask(input, NOW);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('a Hebrew word and a number in one task follow the order of the English rules', () => {
  for (const [hebrew, english, title, due] of [
    ['רופא ביום שלישי 29/12', 'dentist tuesday 29/12', 'רופא ביום שלישי', '2026-12-29'],
    ['רופא ביום שלישי ה-29 בדצמבר', 'dentist tuesday 29 dec', 'רופא ביום שלישי', '2026-12-29'],
    ['רופא מחר ב-9.30', 'dentist tomorrow at 9.30', 'רופא ב-9.30', iso(1)],
    ['רופא מחר ב-9.10', 'dentist tomorrow at 9.10', 'רופא ב-9.10', iso(1)],
    ['רופא בשבוע הבא 16/11', 'dentist next week 16/11', 'רופא בשבוע הבא', '2026-11-16'],
    // A time on that day, unless the number names a day that is a Tuesday too.
    ['רופא ביום שלישי ב-9.10', 'dentist tuesday at 9.10', 'רופא ב-9.10', iso(6)],
    ['רופא ביום שלישי ב-10.11', 'dentist tuesday 10/11', 'רופא ביום שלישי', '2026-11-10'],
  ]) {
    const d = parseTask(hebrew, NOW);
    assert.equal(d.title, title, hebrew);
    assert.equal(d.due, due, hebrew);
    assert.equal(parseTask(english, NOW).due, due, english);
  }
});

test('a day of the month beside a Hebrew weekday is that day, or nothing is read', () => {
  const SUN = new Date(2026, 11, 27, 10);
  for (const [input, title, due] of [
    ['פגישה ביום שלישי ה-12', 'פגישה', '2027-01-12'],
    ['אסיפת הורים ביום חמישי ה-7 ב-19:00', 'אסיפת הורים ב-19:00', '2027-01-07'],
    ['בר מצווה בשבת ה-23', 'בר מצווה', '2027-01-23'],
    ["תור ביום ב' ה-11 לחודש", 'תור', '2027-01-11'],
    ['תור ביום שני 11 לחודש ב-9', 'תור ב-9', '2027-01-11'],
    ['להגיש עד יום שלישי ה-12', 'להגיש', '2027-01-12'],
    ['פגישה ביום שלישי 12 לינואר בשעה 10:00', 'פגישה ביום שלישי בשעה 10:00', '2027-01-12'],
    ['חתונה ביום חמישי, 17 יוני', 'חתונה ביום חמישי', '2027-06-17'],
    ['הופעה בשבת 15 מאי', 'הופעה בשבת', '2027-05-15'],
    ['פגישה בשבוע הבא 12 לינואר', 'פגישה בשבוע הבא', '2027-01-12'],
    // The 13th is no Tuesday, and of two days neither is the one
    ['פגישה ביום שלישי ה-12 לחודש הבא', 'פגישה ביום שלישי ה-12 לחודש הבא', null],
    ['פגישה ביום שלישי ה-13', 'פגישה ביום שלישי ה-13', null],
    ['פגישה ביום שלישי ה-12 או ה-13', 'פגישה ביום שלישי ה-12 או ה-13', null],
    ['פגישה ביום שלישי 12 או 13 בינואר', 'פגישה ביום שלישי 12 או 13 בינואר', null],
    // Another week, said right beside it
    ['לקבוע תור לשבוע הבא ביום שלישי', 'לקבוע תור לשבוע הבא ביום שלישי', null],
    ['פגישה עם דני ביום שלישי עוד שבועיים', 'פגישה עם דני ביום שלישי עוד שבועיים', null],
    ['פגישה שבוע הבא שלישי ב-10', 'פגישה שבוע הבא שלישי ב-10', null],
    ['להגיש משמרות לשבוע הבא עד יום רביעי', 'להגיש משמרות לשבוע הבא', '2026-12-30'],
    ['לקחת עוד יום חופש ביום שלישי', 'לקחת עוד יום חופש', '2026-12-29'],
    // The hours of a lesson
    ['שיעור ביום שלישי 9.05-10.05', 'שיעור 9.05-10.05', '2026-12-29'],
  ] as const) {
    const d = parseTask(input, SUN);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('"היום" or "מחר" is when, whatever date the task mentions', () => {
  const SUN = new Date(2026, 11, 27, 10);
  for (const [input, title, due] of [
    ['לקנות היום כרטיס לטיסה ב-12 במרץ', 'לקנות כרטיס לטיסה ב-12 במרץ', '2026-12-27'],
    ['להירשם מחר לקורס שמתחיל ב-1 במרץ', 'להירשם לקורס שמתחיל ב-1 במרץ', '2026-12-28'],
    ['להירשם מחר לקורס שמתחיל ב-1/3', 'להירשם לקורס שמתחיל ב-1/3', '2026-12-28'],
    ['לקנות היום מתנה למסיבה מחרתיים', 'לקנות מתנה למסיבה מחרתיים', '2026-12-27'],
    ['היום ה-31 בדצמבר מסיבה', 'היום מסיבה', '2026-12-31'],
    ['לשלם היום מחר', 'לשלם היום מחר', null],
    // Until the night of the day that was said
    ['מחר לעבוד עד הלילה', 'לעבוד עד הלילה', '2026-12-28'],
    ['כנס ב-12 במרץ עד הערב', 'כנס עד הערב', '2027-03-12'],
    ['לסיים את הדוח של 12/3 עד הלילה', 'לסיים את הדוח של 12/3', '2026-12-27'],
  ] as const) {
    const d = parseTask(input, SUN);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('a Hebrew date a paper carries is not when it is due', () => {
  const SUN = new Date(2026, 11, 27, 10);
  for (const [input, title, due] of [
    ['לשלם את החשבון מ-15 בדצמבר', 'לשלם את החשבון מ-15 בדצמבר', null],
    ['לענות למייל מה-20 בדצמבר', 'לענות למייל מה-20 בדצמבר', null],
    ['מילואים מ-3 בינואר', 'מילואים', '2027-01-03'],
    ['מילואים החל מ-3 בינואר', 'מילואים', '2027-01-03'],
    ['להגיש לא יאוחר מ-15 בינואר', 'להגיש', '2027-01-15'],
    ['חופשה 20 בדצמבר עד 3 בינואר', 'חופשה', '2027-01-03'],
    ['יום הולדת לאבא 5 לפברואר', 'יום הולדת לאבא', '2027-02-05'],
    ['חתונה 17 יוני 2027', 'חתונה', '2027-06-17'],
    ['לתת 3 ליוני', 'לתת 3 ליוני', null],
  ] as const) {
    const d = parseTask(input, SUN);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
});

test('a number with a dot next to a Hebrew day is the date, or the time of that day, or is not guessed', () => {
  const SAT = new Date(2026, 11, 26, 10);
  for (const [input, title, due] of [
    // Ten past nine: 9 October is no Tuesday.
    ['רופא ביום שלישי בבוקר ב-9.10', 'רופא בבוקר ב-9.10', '2026-12-29'],
    ['רופא ביום שלישי לפני הצהריים ב-9.10', 'רופא לפני הצהריים ב-9.10', '2026-12-29'],
    ['רופא ביום חמישי אחה"צ ב-4.10', 'רופא אחה"צ ב-4.10', '2026-12-31'],
    ["רופא ביום חמישי אחה'צ ב-4.10", "רופא אחה'צ ב-4.10", '2026-12-31'],
    ['רופא ביום חמישי אחר הצהריים, ב-4.10', 'רופא אחר הצהריים, ב-4.10', '2026-12-31'],
    ['רופא ב-9.10 ביום חמישי', 'רופא ב-9.10', '2026-12-31'],
    ['בשבוע הבא ב-9.10 פגישה', 'ב-9.10 פגישה', '2027-01-02'],
    ['פגישה ב-9.10 בשבוע הבא', 'פגישה ב-9.10', '2027-01-02'],
    ['פגישה בעוד שבוע ב-9.10', 'פגישה ב-9.10', '2027-01-02'],
    // The date of that day, near or far
    ['רופא ביום שלישי ב-29.12', 'רופא ביום שלישי', '2026-12-29'],
    ['רופא ביום שלישי ב-5.1', 'רופא ביום שלישי', '2027-01-05'],
    ['רופא ביום שלישי בבוקר ב-12.01', 'רופא ביום שלישי בבוקר', '2027-01-12'],
    ['פגישה בשבוע הבא ב-05.01', 'פגישה בשבוע הבא', '2027-01-05'],
    ['חתונה ביום חמישי ב-15.04', 'חתונה ביום חמישי', '2027-04-15'],
    ['הופעה ביום שלישי ב-20.07', 'הופעה ביום שלישי', '2027-07-20'],
    ['חתונה בעוד חודשיים ב-20.02', 'חתונה בעוד חודשיים', '2027-02-20'],
    ['פגישה בעוד שלושה שבועות ב-15.01', 'פגישה בעוד שלושה שבועות', '2027-01-15'],
    // 12 October 2027 is a Tuesday and 2 May a Sunday, but these can as well be hours on the coming one.
    ['רופא ביום שלישי ב-12.10', 'רופא ביום שלישי ב-12.10', null],
    ['בחינה ביום ראשון ב-2.05', 'בחינה ביום ראשון ב-2.05', null],
  ] as const) {
    const d = parseTask(input, SAT);
    assert.equal(d.title, title, input);
    assert.equal(d.due, due, input);
  }
  const AUGUST = new Date(2026, 7, 20, 10);
  assert.equal(parseTask('כנס ביום רביעי ב-14.10', AUGUST).due, '2026-10-14', 'near enough to be called by its weekday');
  assert.equal(parseTask('חתונה בעוד חודשיים ב-20.10', AUGUST).due, '2026-10-20', 'about two months from then');
});

test('a day and month next to its own weekday is that date, all year round', () => {
  const now = new Date(2026, 11, 26, 10);
  const names = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  for (let days = 1; days < 365; days++) {
    const date = new Date(2026, 11, 26 + days);
    const month = date.getMonth() + 1;
    if (month === 7 && date.getDate() === 24) continue; // "24/7" is never a date here
    const said = `חתונה ביום ${names[date.getDay()]} ב-${date.getDate()}`;
    assert.equal(parseTask(`${said}/${month}`, now).due, toISODate(date), `${said}/${month}`);
    const dotted = parseTask(`${said}.${String(month).padStart(2, '0')}`, now).due;
    const canBeTime = (month === 5 || month === 10) && date.getDate() <= 23;
    assert.equal(dotted, canBeTime ? null : toISODate(date), `${said}.${month}`);
  }
});

test('Hebrew with vowel points and with every kind of geresh', () => {
  for (const [input, title, due] of [
    ['לְשַׁלֵּם חֶשְׁבּוֹן מָחָר', 'לְשַׁלֵּם חֶשְׁבּוֹן', iso(1)],
    ['לָשֶׁבֶת עִם דָּנִי בְּיוֹם שְׁלִישִׁי בַּבֹּקֶר', 'לָשֶׁבֶת עִם דָּנִי בַּבֹּקֶר', iso(6)],
    ['פְּגִישָׁה בְּ-10/11', 'פְּגִישָׁה', '2026-11-10'],
    ['לָנוּחַ כָּל הַיּוֹם', 'לָנוּחַ כָּל הַיּוֹם', null],
    ['תור לד״ר לוי יום ג׳ ב-9', 'תור לד״ר לוי ב-9', iso(6)],
    ['תור לד"ר לוי יום ג\' ב-9', 'תור לד"ר לוי ב-9', iso(6)],
    ['תור לד”ר לוי יום ג’ ב-9', 'תור לד”ר לוי ב-9', iso(6)],
  ]) {
    const d = parseTask(input!, NOW);
    assert.equal(d.title, title, input!);
    assert.equal(d.due, due, input!);
  }
  const d = parseTask('לקנות ספר #בָּיִת @קְנִיּוֹת מָחָר !!', NOW);
  assert.deepEqual([d.title, d.due, d.project, d.tags, d.priority],
    ['לקנות ספר', iso(1), 'בָּיִת', ['קְנִיּוֹת'], 'Urgent'], 'tags keep the points they were typed with');
});

test('Hebrew copied with invisible direction marks', () => {
  const [RLM, LRM] = ['\u200f', '\u200e'];
  assert.deepEqual([parseTask(`${RLM}לשלם מחר${RLM}`, NOW).title, parseTask(`${RLM}לשלם מחר${RLM}`, NOW).due],
    [`${RLM}לשלם`, iso(1)]);
  assert.equal(parseTask(`כל${RLM} היום`, NOW).due, null);
  assert.match(parseTask(`${RLM}מחר${LRM}`, NOW).title, /מחר/, 'a title that can be seen');
});

test('a Hebrew date word in a project, a tag or the note is not the date', () => {
  for (const [input, title] of [
    ['לסיים #מחר', 'לסיים'], ['לסיים @היום', 'לסיים'], ['לסיים #יום-שלישי', 'לסיים'],
    ['לסיים // לא דחוף, אפשר מחר', 'לסיים'],
  ]) {
    assert.equal(parseTask(input, NOW).due, null, input);
    assert.equal(parseTask(input, NOW).title, title, input);
  }
  assert.equal(parseTask('מחר', NOW).title, 'מחר', 'a task that is only a date keeps it');
});
