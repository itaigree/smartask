# SmartTask

## Goal
A personal task capture-and-review app. You type a task in plain language
("call the bank about the overdraft tomorrow !!"), it parses out the due date,
priority, project and tags, assigns a category, and writes it to a Notion
database. Notion is the single source of truth, so you can also edit tasks
in Notion itself. The web app then reads those tasks back and shows them in
smart views (Focus, Today, Upcoming, By Category) rather than one flat list.
Single user, phone-first.

## Stack
> **Revised 2026-11-05 (see Status log):** the app is now a *static* site hosted
> on GitHub Pages. There is no server. The Notion token is entered once and kept
> in the browser's local storage, and the browser calls the Notion API directly
> (the Notion API sends CORS headers, so this works).

- **Next.js 16 (App Router) + React 19 + TypeScript**, built with
  `output: 'export'` to plain HTML/CSS/JS — no server to run or pay for.
- **Plain CSS (CSS variables, no framework)** — zero build risk, full control of
  the mobile layout, and the app is small enough not to need utility classes.
- **Notion API via `@notionhq/client`** — the database. No second datastore to
  host, back up, or keep in sync.
- **In-memory TTL cache (server)** — Notion costs ~500ms per query and rate
  limits around 3 req/s; a 20s cache keeps navigation instant.
- **`node:test` (built-in)** — the pure logic (parser, rules, views, scoring) is
  tested without network or a test framework dependency.
- **Vercel** — free, zero-config for Next.js, env vars for the Notion token.

## Architecture

```
smartask/
  PLAN.md
  README.md                  setup + deploy instructions
  .env.example
  package.json  tsconfig.json  next.config.mjs
  scripts/
    setup-notion.mjs         one-off: creates the Notion DB with the right schema
  src/
    app/
      layout.tsx  globals.css
      page.tsx                 server component: loads tasks, renders the board
      manifest.ts              installable-on-phone metadata
    components/
      QuickAdd.tsx   TaskBoard.tsx   TaskCard.tsx   ViewTabs.tsx
    lib/
      types.ts        Task, NewTask, Category, Priority, ViewId
      parse.ts        plain text -> structured draft (date/priority/project/tags)
      categorize/
        index.ts      Categorizer interface + getCategorizer()
        rules.ts      keyword rules implementation (v1)
      views.ts        focus scoring + grouping into views
      config.ts       token + database id in localStorage
      notion.ts       browser Notion client (dangerouslyAllowBrowser)
      tasks.ts        repository factory over a config
      cache.ts        TTL cache + invalidation on write
  tests/
    parse.test.ts  rules.test.ts  views.test.ts
```

### Data model (`Task`)
| field | type | notes |
|---|---|---|
| `id` | `string` | Notion page id |
| `title` | `string` | Notion title property `Name` |
| `category` | `Category` | select: Work, Personal, Errands, Health, Finance, Learning, Home, Inbox |
| `priority` | `Priority` | select: Urgent, High, Normal, Low |
| `status` | `Status` | select: Todo, Doing, Done |
| `due` | `string \| null` | ISO date (`YYYY-MM-DD`), Notion date property |
| `project` | `string \| null` | rich text, from `#project` in the input |
| `tags` | `string[]` | multi-select, from `@tag` in the input |
| `note` | `string \| null` | rich text, leftover detail |
| `createdAt` | `string` | ISO datetime, Notion `created_time` |
| `completedAt` | `string \| null` | date |

### Views (`views.ts`)
- **Focus** — top 5 by score: `priorityWeight*10 + urgency(due) + ageDays*0.5`
- **Today** — overdue + due today, priority-sorted
- **Upcoming** — due in the next 7 days, grouped by day
- **Categories** — everything open, grouped by category
- **Done** — completed in the last 14 days

## Decisions & constraints
Later phases must not violate these:
1. ~~**The Notion token is server-side only.**~~ **Superseded 2026-11-05.** The
   token lives in the browser's local storage on the user's own device. It is
   never committed, never in the built bundle, and never sent anywhere but
   `api.notion.com`. The connect screen must say plainly where it is stored.
2. **Notion is the source of truth.** No local database, no local task JSON. The
   cache is a read optimisation only and is cleared on every write.
3. **Categorization goes through the `Categorizer` interface** in
   `src/lib/categorize/index.ts`. Swapping rules for Claude must mean adding one
   file and changing `getCategorizer()` — nothing else.
4. **`parse.ts`, `views.ts`, `categorize/rules.ts` stay pure** — no I/O, no
   `Date.now()` at call sites (a `now` argument is passed in) — so they are testable.
5. **The app degrades without Notion configured**: if the env vars are missing,
   the UI shows a setup screen instead of crashing.
6. **No framework CSS.** Styling is `globals.css` + CSS variables, light/dark.
6b. **Nothing may require a server.** No API routes, no server-side data
   fetching, no dynamic functions — `next build` must produce a clean static
   export or the deploy breaks.
7. **Out of v1 scope:** recurring tasks, ~~notifications~~ (reminders added
   2026-11-17, see Status log), multi-user, Notion->app webhooks, offline mode.
8. **The service worker (`public/sw.js`) has no `fetch` handler and caches
   nothing.** It exists only so Android can show a reminder notification. A
   caching worker could serve a stale app after a deploy.
9. **`Reminder` is an optional Notion property.** It is never sent unless a
   reminder is being set or removed, and it stays out of `SCHEMA`, so a database
   made before reminders existed keeps working and still passes `check:notion`.

## Phases
- [x] Phase 1: Scaffold & Notion schema — Next.js project boots, `npm run setup:notion` creates the database in Notion, `.env.example` documented — Done when: `npm run dev` serves a page and the setup script prints a database id that is visible in Notion.
- [x] Phase 2: Parser & categorizer — `parse.ts`, `categorize/rules.ts`, `types.ts` + tests — Done when: `npm test` passes and `"pay rent friday !! #home @bills"` parses to due=next Friday, priority=Urgent, project=home, tags=[bills], category=Finance.
- [x] Phase 3: Notion data layer — `notion.ts`, `notion-mapping.ts`, `tasks.ts`, `cache.ts` — Done when: a script can create a task and list it back from the real Notion database. **Code complete and unit-tested; the live round-trip needs your integration token — see Status log.**
- [x] Phase 4: API routes — `api/tasks` GET/POST, `api/tasks/[id]` PATCH/DELETE — Done when: `curl -X POST /api/tasks -d '{"text":"buy milk tomorrow"}'` returns the created task and it appears in Notion. **Routes built and every error path exercised with curl; the Notion write itself is unverified — see Status log.**
- [x] Phase 5: Views engine — `views.ts` + tests — Done when: `npm test` passes, including focus-score ordering and overdue handling.
- [x] Phase 6: UI — layout, QuickAdd, ViewTabs, TaskBoard, TaskCard, globals.css — Done when: on a phone-width screen you can add a task, see it land in the right view, and tick it done.
- [x] Phase 7: Docs & deploy — README with Notion + Vercel setup — Done when: a stranger can follow README.md from zero to a deployed app.
- [x] Phase 9: Static data layer — `config.ts`, browser `notion.ts`, `tasks.ts` repository factory; API routes and `http.ts` deleted — Done when: `npm test` passes and nothing under `src/` reads `process.env` for Notion.
- [x] Phase 10: Connect screen & client-side board — `App.tsx`, `ConnectForm.tsx`, `TaskBoard` loads through the repository — Done when: with no token the app shows a connect form, and saving one renders the board.
- [x] Phase 11: Static build & GitHub Pages deploy — `output: 'export'`, basePath, `.github/workflows/deploy.yml` — Done when: `next build` emits `out/` and pushing to `main` publishes the site.
- [x] Phase 12: Dates in any language — Gemini returns a due date and a date-free title; the local parser's date always wins, the AI's only fills the gap — Done when: "לשלם חשבון חשמל מחר" saves as Finance, due tomorrow, titled "לשלם חשבון חשמל".
- [x] Phase 13: Voice input — browser speech recognition, Hebrew or English, transcript into the capture box for review — Done when: speaking a task fills the box and Add saves it; where the browser cannot, the user is pointed at the keyboard's dictation key.
- [x] Phase 14: Phone-only mode — tasks kept in the browser with no account; Notion becomes optional; backup and restore — Done when: a new user can choose "On this phone only" and use every feature with zero Notion requests, and a user with saved Notion credentials sees no change.
- [x] Phase 15: Editable and custom categories — tap a task's category to move it, or create a new category — Done when: a new category is applied, survives a reload in both stores, gets its own group in All, and Gemini can file into it.
- [x] Phase 16: Reminders, and categories gone through first — one optional reminder per task, stored with the task; the rules check the user's own categories; Gemini sees what each holds — Done when: a reminder set on a task shows on it, rings at its time with the app open, is still waiting after a reload, and round-trips through both stores; and with AI off a task naming one of the user's categories is filed there.
- [x] Phase 8: AI categorizer — `categorize/gemini.ts` behind a user-supplied Google AI Studio key — Done when: with a key set, free-text tasks get categories the rules miss, and with no key the app still works. **Built with Gemini rather than Claude at the user's request; the `Categorizer` seam took it unchanged.**

## Status log

**2026-12-26: Hebrew date words in the parser.**

With AI off, "מחר" stayed in the title and the task had no date. `parse.ts` now
reads the common Hebrew date words itself: today and its evening and night,
tomorrow and the day after, weekdays by name and by letter, "in N days, weeks or
months", next week and next month, and a day with a Hebrew month name. The
README lists them. Each means what its English twin means.

- **A wrong date is worse than a missed one, and more so in Hebrew**, where the
  weekdays are also "first", "second", "third", and "the day" and "this evening"
  are parts of ordinary nouns. A phrase is read only when nothing beside it says
  otherwise, and one that is not read stays whole, so that it can still be read
  by a person or by Gemini. "יום שלישי הבא" is left alone on purpose: people do
  not agree on which Tuesday it is.
- **Today and tomorrow come first.** "לקנות היום כרטיס לטיסה ב-12 במרץ" is for
  today; in English "buy ticket today for flight on march 12" still gets 12 March.
  The other Hebrew words sit next to their English twins in the order of the rules.
- **A weekday with a day of the month** ("ביום שלישי ה-12") is the next 12th, if
  that is a Tuesday. If it is not, one of the two is a mistake, and nothing is read.
- **"every" sets no date in Hebrew.** In English "every monday" is due on Monday
  and "every" stays in the title. "כל" on its own would make no sense there.
- **"A week before 25/12" sets no date**, in Hebrew, also with a number: it used to
  give the 25th.
- **"ביום שלישי ב-9.10" is a time** when 9 October is no Tuesday, also with "בבוקר"
  between them, and so is "בשבוע הבא ב-9.10" when 9 October is not about then. Only
  .05 and .10 are looked at: no other minutes are a month too, so "ביום חמישי
  ב-15.04" is always 15 April. When 9 October *is* a Tuesday, but over three months
  away, it can be either, and nothing is read.
- **Names with "היום", "הערב" or "הלילה" in them are known by short lists** ("היום
  הפתוח", "שוק הלילה", "משמרת הלילה"). Versions that worked it out from grammar,
  or from the ending of the word before, were tried and dropped: they kept rarer
  names whole, but missed everyday tasks like "לנקות את הבית הערב", "להוציא זבל
  הלילה" and "אני עובדת הערב". A name that is not on the lists is read as today, which the
  preview shows before the task is added.
- **Vowel points and invisible direction marks** are skipped when matching and
  kept in the title.
- **What the app says.** The note under the box says that the keyword rules only
  sort tasks in English, and mentions dates only when none was read. With the
  voice language set to Hebrew, the hint and the example in the box are in Hebrew.

Known misses, accepted: "עד סוף היום", a weekday without "יום" ("בחמישי"), "לשבוע
הבא", and "הלילה" after "את" and a name ("לאסוף את דני הלילה"). With other words between the
day and the time ("ביום חמישי עם דני ב-9.10") the number is still a date.

Verified: 348 unit tests, also with the clock in Auckland and Los Angeles, among
them each Hebrew phrase against its English twin on every weekday and over a
month's end, a year's end and a leap day; the parser before and after on 122,262
texts without Hebrew date words, with no difference; and in the running app, at
320, 390 and 1280 px, in both themes, with Gemini off, on and failing (a fake):
the preview, the note, Set date, and the tasks after a reload.
**Not verified:** a real phone, dictated Hebrew, and the real Gemini.

**2026-12-26 — Repairs to those fixes, after an independent review.**

The review drove the built app and found nine problems, eight of them made by
the fixes below. Each was reproduced first.

- **The Delete/Save bar hid the row the sheet was opened at.** On a small or
  narrow screen a tap on the priority chip opened a sheet with no choices in
  sight. The sheet now scrolls to stop above the bar (`scroll-padding-bottom`),
  brings the whole row into view with its name, and does the same for a message
  under a field.
- **One place for every failed save.** Of two edits that failed, only the last
  was reported, and once it was repaired nothing said that the other was still
  unsaved; a failed tick covered it just as well. `save-problems.ts` now keeps
  one place for each task with changes waiting and one for everything else. The
  newest is shown, the one before it returns, and the card itself says "Changes
  not saved" until they are saved or discarded, also after the red line is
  dismissed.
- **A double click opened the sheet and then hit it.** The second press landed on
  the dimmed area and closed it, or on a choice: in the category sheet that moved
  the task without a word. A sheet ignores presses for its first 400ms, as the
  list does after it shifts. Keys are not held up.
- **Said only what is true.** "No date was read" is not said of a date that was
  read and then taken off. Changes found when the app opens are "not saved yet":
  the app may not have closed on them, but failed to save them, or have the task
  open in another window. ⏻ says that it will drop them. The note says "due
  tomorrow", and a day gone by is named by its date.
- **Notion has one Title property and does not turn another into it**, so the
  connect form always asks for a rename, and first for the name to be given up
  where a Text property has it.
- **Focus** goes to the task's card after a save from the red line's Open: the
  line goes when the save starts, not when it ends.

A rule for later: an effect must not return what `scrollIntoView` gives. Newer
browsers return a promise there, and React calls it as a clean-up and fails.

Verified: 332 unit tests; in the built app, at eight screen sizes from 320x568 to
1280x800, with a short and a long task, that nothing in focus lies behind the
bar; two failed edits, a failed tick after a failed edit, and an edit that fails
behind a newer one; double clicks and double taps on every visible card; and the
checks of the entry below once more. **Not verified:** the same as below.

**2026-12-26 — Fixes from a design critique of the board.**

Ten findings, taken in the order of what they cost the user. No new view, no
new colour except a border for the tick, and no change to how a task is stored.

*A saved task could not be corrected.* The app rewrites the user's words on the
way in, and only the category and the reminder could be fixed afterwards.
`TaskSheet.tsx`, on the shared `Sheet.tsx`, now edits title, note, due date and
priority together. It opens from the title and from the date and priority chips;
Delete moved into it, so the bell has its corner to itself.

- **The sheet holds only the fields the user touched** (`edit-task.ts`). The rest
  follow the live task, so an edit made in Notion or in another window while the
  sheet is open is shown, and not written back over. The save is one patch
  through `writeOp`, queued behind any tick or sort on the same task.
- **Typed text is never lost.** The sheet closes at once and the card shows the
  change, as with the category; the edits stay in memory and on the device
  (`smartask.edits.v1`) until the store confirms them. A failed save says so with
  an Open button, and so does opening the app after it closed mid-edit. ⏻ forgets
  them.
- **Every way of closing goes through one question** when something is unsaved. A
  back layer whose `close` returns false gets its history entry again.
- **The category is left alone** when the title changes. Shorthand in the title
  is not parsed there: what is written is what is saved.
- **"The evening before" and "the morning it is due" follow the due date.** They
  are stored as plain moments, so they are recognised by their time; the sheet
  says whether the reminder moves or stays before anything is saved.

*A Hebrew date was dropped in silence with AI off.* The parser still does not
read Hebrew date words; Gemini does, as before. The note under the
box now says "No date was read" whenever a new task has none, whoever filed it,
and its Set date opens the task sheet at the date. The note follows the task, so
it goes once a date is set.

*A task just added was out of sight, and nothing named it.* With AI off the note
said only which rule had matched. Every variant of it now names the title, the
category and the date, as Gemini's did, and Show opens the view that has the
task (`viewFor`, in `views.ts`), scrolls to its card and puts the focus there.
The view does not change by itself: someone adding five tasks in a row is not
thrown about. The preview shows the title that is left after parsing, and
`!urgent`, `!high` and `!low` are read as priorities.

*Connecting Notion could not be finished from the app.* The form took for granted
a database a new user does not have. It is now three numbered steps, with the
property names and types read from `SCHEMA`, and a link to the README's setup
section (there is no public template to point to). Connect reads the database's
schema once (`checkDatabase`) before the form is left, and says what is missing,
misnamed or of the wrong type, under the field it is about. Everything typed
stays. Nothing is written to Notion, and the credentials are saved only once the
check has passed.

*The controls used most were the smallest.* They look as they did; a transparent
44px target now surrounds each ("targets", at the end of `globals.css`). Chips
and note actions wrap into rows closer than that, so there the target of one row
lies under the controls of the next, and a tap on one never goes to another. The
ring of the tick, its only visible part, has a token of its own at 3:1
(`--control-border`).

Verified: 327 unit tests, also with the clock in Auckland and Los Angeles; and
in the built app, in a phone-sized browser and at 320 and 1280 px, in both
themes, with Notion and Gemini replaced by fakes: edits that fail, are slow, or
are cut off by a reload; two windows on one task; a task deleted under its open
sheet; an edit during Sort with Gemini; a sheet left open over midnight; back,
Escape and the backdrop with unsaved changes; every refusal of the connect form;
backup and restore of an edited task; the size of every target.
**Not verified:** a real phone (its keyboard over the sheet, Android's own back
gesture), a screen reader, and the real Notion and Gemini.
**Not built:** Hebrew date words in the parser (built since, see the top entry), a
public Notion template, filters for projects and tags. In a narrow window the
note's buttons wrap into two rows, whose targets are about 33px high, and wrapped
rows of chips about 35.

**2026-11-17 — Bug hunt, second pass: the older code.**

Gemini, voice, views, backup, settings and the connect form were re-read, and
the model list, the voice session and the parser probed with real inputs.
Three bugs, all fixed:

1. *A recognizer that never answers "done" locked the capture box.* The mic
   stayed "listening", the box read-only and Add disabled until a reload. The
   session now ends itself 2.5 seconds after asking, with what was heard.
2. *The backup download could fail on an iPhone.* Its link was revoked in the
   same tick as the click; Safari starts the download afterwards. Revoked a
   minute later now.
3. *Image models were offered for classification.* `gemini-2.5-flash-image`
   takes `generateContent` and scored the same as the text model of its name.
   Image, live, robotics and computer-use models are now left out.

Verified: 282 unit tests; in the built app, a fake recognizer that ignores
`stop()`, and a backup download in Chromium. **Not verified:** Safari on a
real iPhone (fixes 1 and 2 are for behaviour reported there, not seen here),
and Google's real model list.

**2026-11-17 — Bug hunt after Phase 16 (reminders, own categories).**

The new code was read end to end, the parser and the rules were probed with
batches of real inputs, and the built app was driven in a phone-sized browser
with the clock controlled and Notion replaced by a fake. Seven bugs, all fixed:

1. *Setting a reminder waited for the notification prompt.* A browser may
   never answer it (Chrome's quiet prompt, a dismissed one in Firefox): the
   sheet stayed open and the reminder was not saved. The question is now asked
   without waiting.
2. *A completed task's reminder rang again when the task was reopened*, about
   a time long gone — the README says completing answers it. Reopening now
   drops a reminder whose time has passed; a tick undone at once keeps it.
3. *A tap on a notification could bring another site to the front.* The
   worker focused the first window of the origin, which on `<user>.github.io`
   includes other project sites. Only windows under its own scope now.
4. *Everyday words named categories.* With an "IT" category, "fix it now" was
   filed there; with "News", "buy a new phone". An everyday word names a
   category only in capitals, and "new" is no singular of "News". A name
   inside a link no longer counts either.
5. *"this friday" left "this" in the title.*
6. *⏻ left behind* the record of notified reminders (task ids), and the task
   titles shown to Gemini — a task added to the next store before its list
   loaded would have sent them along.
7. *A reminder read from Notion just after its time* waited up to a minute to
   ring: the wake-up timer counted from the instant, the banner from the
   board's last look at the clock.

Verified: 279 unit tests; in the built app, each fix; and an old Notion
database (faked) getting its Reminder property on the first reminder. **Not
verified:** a real notification on a real phone, real Notion, real Gemini.

Found and left alone: Hebrew dates and "this weekend" / "end of month" are
still not read by the local parser (Gemini reads Hebrew ones); "every monday"
sets the date and leaves "every" in the title — there are no recurring tasks.

**2026-11-17 — Phase 16: reminders; categories are gone through first.**

*Reminders.* Each task has one optional `reminder`, an instant in UTC, set
from a 🔔 on its card (`ReminderPicker.tsx`): one-tap times, or any date and
time. It is stored on the task — a `Reminder` date property in Notion, a field
in phone-only storage and its backups.

- **A reminder stays until it is answered.** Past its time it "rings": the
  task is listed at the top with Later / Got it, and its chip is highlighted.
  Nothing marks it as fired in the store, so one that came due while the app
  was closed is still there on opening. Done tasks never ring.
- **Notifications are best-effort, and the app says so.** With no server
  (decision 6b) nothing can wake a closed app. The board sets a timer for the
  next reminder and re-checks the clock on returning to the app; when one
  comes due it shows a notification through a service worker (Android refuses
  any other way). Each device notifies once per reminder
  (`smartask.reminders.announced.v1`); a reminder found already overdue with
  the app on screen is shown in the banner only.
- **Calendar hand-off** for an alert that must not be missed: a Google
  Calendar link and an .ics file with an alarm, both built in `reminders.ts`.
- **Old Notion databases** have no `Reminder` property. Reads treat it as
  absent; writes never mention it unless a reminder is involved. The first time
  one is set, Notion refuses, the app checks the schema, adds the property and
  sends again; if it cannot (or a `Reminder` of another type exists) the error
  says to add the property by hand.

*Categories.* The request was that the app go through the current categories
before filing, and create one only when none fits. With Gemini on that was
already the behaviour (2026-11-08). What changed:

- **With AI off, or when Gemini fails**, the rules now check the user's own
  categories first: a task whose text names one ("car" → Car, "הרכב" → רכב,
  plain plurals) is filed there, ahead of the built-in keyword lists. Built-in
  names are not matched this way — "home" and "work" are everyday words.
- **Nothing fits and no AI**: keyword rules cannot invent a sensible name, so
  the task goes to Inbox and the capture note offers "Pick or create a
  category", which opens the sheet for that task.
- **Gemini is shown what each of the user's categories holds** — up to three
  task titles each — and told to go through them one by one.
- The live preview knows the user's categories too.

`CategoryPicker`'s dialog logic moved into `Sheet.tsx`, shared with the
reminder sheet.

Verified: 274 unit tests, in four time zones; the built app in a phone-sized
Chromium — phone-only (set, move, remove, come due with a real notification,
reload, Later / Got it, calendar links, the category flows, back gesture and
focus) and Notion with the API intercepted (a database with and without the
property, and one that refuses the schema change).

**Not verified:** a real phone (Android's background timer throttling decides
how punctual a background notification is; iOS only notifies an app on the
Home Screen); the real Notion API's refusal of an unknown property and its
acceptance of the schema update (intercepted here, `api.notion.com` being
unreachable from this environment); what the real Gemini does with the
examples.

Not built: reminders from the capture text ("remind me at 5"), recurring
reminders, snooze from the notification itself.

**2026-11-08 — Bug-hunt chunk 3: the remaining findings.**

Done by five agents in parallel, each owning separate files, then merged and
checked together (251 unit tests; every browser suite and each agent's own
browser checks against the combined build).

- Notion: the list is read with a filter (open tasks plus the last ~15 days of
  done ones), so old open tasks no longer fall off the 2000-page cap, with an
  unfiltered fallback if Notion refuses the filter (R1-25). A deleted task, a
  read-only integration and a lost reply after a save each get their own
  message (R1-36, R3-3, R2-6); only real fetch failures are called connection
  problems (R1-35); tasks marked Done in Notion leave the Done view (R1-37);
  invisible characters are stripped from pasted tokens and keys (R1-49).
- Gemini and categories: one category identity rule (case, invisible marks,
  spacing, long names) used everywhere (R2-1, R2-3, R2-12, R3-9); Gemini titles
  may only cut one short run of words and never a "not" (R1-11); malformed
  replies never take a category from the reason (R1-13); a retired model shows
  as unavailable (R1-23); quota errors say what actually ran out (R1-41); the
  fallback note says whether a date was read (R2-7); a tag naming any of your
  categories wins with AI on or off (R2-9, R1-43); key-restriction advice uses
  the origin pattern that works (R1-24).
- Storage and voice: ⏻ offers to forget the Gemini key and custom categories
  too, and always forgets an unsaved draft (R1-14); restore de-duplicates ids
  and reports unreadable entries (R1-38, R1-39); blocked site data is explained
  instead of crashing (R1-40); a failed mic start no longer kills the mic
  (R1-46); the language toggle hides while listening (R1-48); an Android
  "aborted" mid-sentence is reported (R1-47).
- Layout and accessibility: the category sheet is a real modal dialog that
  keeps focus (R1-27, R1-30); Android back closes the sheet, AI settings and
  the connect form (R3-2); save errors sit in the sticky header (R1-31); dark
  dropdown and chip contrast fixed to AA (R1-32, R1-33); the Done tab shows at
  320 px (R1-53); long chips truncate (R1-54); focus is not hidden under the
  header (R1-55); ↻ and ⏻ have real names (R1-56); connect-screen wording
  (R3-11).
- Scripts and docs: README rewritten to match the app; npm start removed
  (R1-57); the deploy workflow fails clearly when Pages is not enabled (R1-29);
  the scripts' .env loader, token checks and messages fixed (R2-13, R2-14,
  R2-15, R2-17); Node >= 22.18 declared (R2-18); no hardcoded test count
  (R2-19); the note syntax is documented correctly (R3-7).

Not done, by choice: a banner when the 2000-page cap is hit (the filter makes
it unreachable for a personal list); Sort applying Gemini's date to undated
tasks (R2-7, second half); restarting the mic in a new language mid-sentence
(R1-48, hidden instead). Unverified without a real device or real Notion: the
list filter's exact behaviour (falls back if refused), Android "aborted"
timing (R1-47), back after a reload while an overlay is open.

**2026-11-08 — Bug-hunt chunk 2: board timing and saving.**

Most of these came from one cause: the board kept a single copy of the list,
and any read or failed save overwrote it wholesale. Now every write is
remembered (`board-sync.ts`): pending ones until they finish, finished ones for
25 s, and each read is merged with them instead of replacing the list.

- A read in flight no longer undoes a newer add, tick or delete (R1-5); the
  cache no longer stores a read that a write overtook (`cache.ts` epoch).
- A failed save reverts only its own task (R1-6); an older answer arriving
  after a newer save to the same task is ignored (R3-6).
- Sort with Gemini re-checks each task against the live list and skips one you
  moved, completed or deleted meanwhile (R1-7); it is cancelled when the board
  closes (⏻) or the AI settings or store change (R1-26, R3-4); its result stays
  visible until dismissed or the next capture (R1-52).
- A ticked task stays in place, struck through, for 2 s — a second tap reopens
  it instead of completing the next card (R1-16).
- The capture box keeps text typed while saving (R1-8), is read-only while the
  mic listens (R1-28), and keeps the text of a task being saved on the device
  until it is confirmed, restoring it if the app closed mid-save (R3-1).
- Gemini requests time out after 15 s and fall back to the rules with a note
  (R1-12).
- AI settings cover the board instead of replacing it, so drafts and the view
  survive (R1-26).
- Load and save errors are separate: a load error stays until a read succeeds
  and a successful save re-reads an unloaded list (R1-50); a save error names
  the task and offers dismiss, not a "retry" that only re-read (R1-51).
- Phone-only mode re-reads on return and when another open copy changes the
  tasks (R1-15); the category sheet works on the live task by id (R3-5).
- Review (two adversarial reviewers, ~20 scripted scenarios in the built app)
  found 15 issues, fixed: saves to one task are now queued (`Ledger`), so
  answers arrive in order and a failure reverts to the last confirmed state
  plus queued changes and is always reported; a failed save no longer forgets
  the task's earlier write; the merge window is 0 for device storage and 5 s
  for Notion (was 25 s, which hid changes made elsewhere); reads are numbered
  so an older one never replaces a newer one; the board is reset only for a
  new store or a restored backup, not an AI-settings change; reopening in the
  Done view settles too; settled cards move only after 2 s without a tap, and
  a ✓/✕ tap within 400 ms of that shift is ignored; ✓ is never disabled, so the
  undo tap works while saving; the box is read-only while saving (so a failed
  save leaves the text right there) and a draft restored in one copy clears
  when another copy finishes saving it; the Gemini timeout text is neutral.
  Accepted: a change made in Notion within 5 s of the app's own save to that
  task can be masked until the next refresh.

**2026-11-08 — Bug-hunt chunk 1 fixed; Gemini can create categories.**

From `docs/bug-hunt-2026-11-06.md`, the parser, date and Notion-id group:

- Parser (`parse.ts`): matching now blanks claimed text with spaces of the same
  length, so a token before a date no longer cuts the wrong letters (R1-1) and
  overlapping spans are merged (R1-10). Links are masked before matching and
  word edges are stricter (R1-19). Date patterns try every match and only real
  month names (R1-9); a year after a month name is honoured (R1-20); impossible
  dates are rejected, 29/02 waits for a leap year (R1-21); months are added with
  the day clamped (R1-22). A bare day.month with no year ranks below
  today/tomorrow but above weekdays ("dentist monday 16/11" is the 16th), and is
  refused when it looks like a quantity (unit after it), a time or price, a
  version (dotted, after an English word), or 24/7 (R1-4) — a missed date keeps
  its text and Gemini can fill it. Priority words are case-insensitive (R1-18), ambiguous ones count
  only at the start or end, "not urgent" is Low (R1-17), `now!` and `!!!!` work
  (R1-45), and `@urgent`/`#asap` set priority. A preposition is removed only
  with the date it introduces, in English and Hebrew (R1-44, R2-2). Hebrew
  acronyms with a plain quote stay whole in tags (R2-10).
- Dates: Notion timestamps and restored ones become the local day
  (`localDateOf`, R1-2); Completed and the backup file name use the local day
  (R1-34, R2-16).
- Notion ids: the last id in the link path that touches no other hex
  character, in the app and the scripts (R1-3, R2-5).
- Feature: `classifyWithGemini` lists every category, asks for the best
  existing fit, and only then a new short general one (`created: true`);
  `acceptNewCategory` rejects bad names and maps plural/case twins to the
  existing category. App remembers created names at once so quick captures
  and Sort with Gemini reuse them.
- Review: three adversarial reviewers (parser differential on 409 inputs plus a
  50k-input fuzzer; dates and ids; the feature in the built app with Playwright)
  found 19 issues, all fixed with tests: links cut out after "on/at", a weekday
  beating an explicit date, amounts read as years, Hebrew dates before
  "שעה"/nouns refused, punctuation glued, more negations, emoji edges, noun
  phrases ("urgent care"), more units and Hebrew lead-ins, hand-written
  timestamps in backups, removed categories coming back, -ies plurals, Hebrew
  names of built-ins, and a category fished out of Gemini's reason text.
  Fragmented titles in the fuzzer: 20,416 before chunk 1, 18 after.

**2026-11-06 — Phase 15: editable and custom categories.**

Tapping a task's category opens a sheet listing every category, the current
one marked, with a field to create a new one.

Categories were a closed set of eight, and that assumption was load-bearing in
places a new name would have silently fallen through: Notion and local reads
coerced any unknown name to Inbox, the All view only grouped the eight, colours
only existed for the eight, and Gemini only accepted the eight. `Category` is
now any name passing `normalizeCategoryName` — trimmed, no commas (Notion select
options cannot hold them), at most 40 characters, and a built-in in other
casing resolves to the built-in so "work" never becomes a second Work.

Making the type a plain string meant the compiler could no longer catch these
spots; the tests did. Three failed on the change. One was a real regression —
Gemini accepting an invented category — fixed by validating its answer against
the user's own list. The other two encoded the old Inbox fallback and were
updated to the new rule.

- **The list** is the built-ins, then the user's own A-Z, Inbox last. Custom
  names are saved per device *and* learned from tasks, so one created on another
  phone, or added straight in Notion, appears without setup.
- **Colour**: a custom category's hue is hashed from its name, so it is the
  same everywhere without anyone choosing it.
- **Gemini** is offered custom categories by name, read at call time, so one
  created a moment ago is already a candidate.
- **Removal**: an unused custom category can be removed from the list.
  Built-ins never can.
- The category chip is now shown in every view, including All — it is a
  control now, not just a label.

Not verified: that Notion creates a select option on first write of a new
name. Notion's documented behaviour, and what @tags already rely on, but
`api.notion.com` is unreachable from here. A refusal would show Notion's
message in the banner.

**2026-11-06 — Voice: review before adding, at the user's request.**

Auto-adding on end of speech was reverted to a review step: speech fills the
box, the user checks or corrects it, and taps Add. Everything else from the
previous change stays — `voice-session.ts` still ends the session when speech
stops, guarantees the complete final transcript, and lets nothing late through.

The one new rule is what keeps the old race closed: **Add is disabled while
listening**, and a keyboard Enter is ignored then too. Interim words are on
screen while you speak, and an early tap is exactly what used to save a cut-off
task and then refill the box. Add becomes available the moment the mic stops,
and what is in the box at that point is what is saved. A reminder under the box
asks the user to check the text; it disappears once they edit it.

**2026-11-06 — Voice is hands-free; fixes a voice race that cut tasks short.**

Requested: add the task when the user stops talking, and leave the box empty
for the next one. Reproducing it first turned up a real bug. Android delivers
its final recognition result a beat after speech ends. Tapping Add in that gap
saved the *interim* text — "לשלם חשבון" instead of "לשלם חשבון חשמל" — cleared
the box, and then the late final result wrote the full text back into it.

`voice-session.ts` now owns a session's timing, framework-free and unit-tested
with a hand-driven recognizer and clock:

- **Speech ending adds the task**, with the complete final transcript, exactly
  once. Whichever comes first ends it: the recognizer's own end-of-speech,
  tapping the mic again, or a 2-second silence backstop for when Android keeps
  listening after the user stops. The backstop restarts on every word, so a
  pause mid-sentence is not cut off, and it never starts before any speech.
- **A closed session lets nothing through.** Late results are ignored, so the
  cleared box stays clear. Tapping Add mid-speech cancels the session for the
  same reason.
- **A failure part-way never auto-adds.** Whatever was heard stays in the box
  to fix and add by hand.

Verified in the built app with an Android-timed fake microphone across six
scenarios, including the exact race above.

**2026-11-06 — Phase 14: phone-only mode; Notion becomes optional.**

The user asked that new users not need a Notion account, without changing
their own Notion setup.

`local-store.ts` implements the same `TaskRepository` interface as the Notion
store, so the board, capture, Gemini sorting, Hebrew dates and voice run on
either unchanged. Tasks live in `localStorage` under their own key.

**Existing users are protected by precedence, not by a migration.**
`resolveStorageMode` checks saved Notion credentials first, so anyone already
connected goes straight to their board as before; a leftover phone-only flag
cannot override them. The end-to-end run checks this explicitly: no choice
screen, Notion queried, refresh and open-in-Notion links still present.

A first launch with nothing saved now asks where tasks should live. Phone-only
mode makes zero Notion requests, hides the Notion refresh and links, and words
deletion as permanent — there is no trash to recover from.

The cost of phone-only is that the tasks exist in one browser on one device.
Two mitigations:

- `navigator.storage.persist()` is requested on entering phone-only mode,
  asking the browser not to evict the data. Android grants this readily for an
  installed app; a refusal is silent and just makes backups matter more.
- **Back up / Restore** sits under the board: a JSON file, restored by merging
  on task id, so restoring twice adds nothing and an old backup never deletes
  newer tasks.

Switching stores never deletes anything. Leaving phone-only returns to the
choice screen, which shows how many tasks are waiting on the device.

Not built: moving phone-only tasks into Notion when someone connects later.
They stay on the device and reappear if phone-only is chosen again, but they
are not uploaded.

**2026-11-06 — Phases 12-13: Hebrew dates through Gemini, and voice input.**

*Dates.* The same Gemini call that picks the category now returns `due` and a
`title` with the date words removed. Two rules keep it honest:

- **The local parser wins.** A date it found ("friday") is deterministic and
  tested; an AI date only fills the gap when the parser found none — which in
  practice means Hebrew.
- **`sanitizeExtraction` checks everything.** The date must be real
  (`2026-02-31` is refused) and plausible (a week overdue to three years
  ahead). The title may only *remove* words — every word must already be in the
  original — so a model that translates or rephrases is ignored and the user's
  own words are kept.

The prompt carries today's date and the next fourteen days written out with
weekday names, because models are unreliable at weekday arithmetic and
"ביום שלישי" cannot be answered without looking the date up.

*Voice.* The browser's own speech recognition, not Gemini audio: free, no key,
works with AI off, and words appear as you speak. Hebrew by default on a device
that lists Hebrew, with a one-tap language toggle that persists. The transcript
goes into the box for review; nothing saves until Add. Support is uneven —
solid on Android Chrome, present in Safari, and known to fail in iPhone apps
added to the home screen — so every failure names the cause and points at the
keyboard's own dictation key, which works everywhere.

Verified end to end with a simulated microphone and intercepted Gemini: words
stream in while speaking, recognition runs in `he-IL`, the mic stops after a
pause, and a refused recognizer explains itself. **Not verified on a real
phone or microphone**, and the real Gemini's date judgements are untested —
the intercepted one answered from the calendar in the prompt.

**2026-11-06 — Fix: every task landing in Inbox.**

Reported by the user after connecting Notion and Gemini. Diagnosed by reading
the live Notion database: both captured tasks were **Hebrew** and both were
`Inbox`. Five compounding causes, all fixed:

1. **The keyword rules are English-only**, so every Hebrew task scored zero.
   Left as is — Gemini is the real answer — but the UI now says so instead of
   silently filing to Inbox.
2. **The Gemini prompt never mentioned other languages and explicitly
   sanctioned Inbox for "vague" tasks.** Short tasks are the normal case, so it
   was invited to give up. The prompt now says tasks may be Hebrew, includes
   Hebrew worked examples, describes academic work under Work, and makes Inbox a
   stated last resort.
3. **The Gemini-failure notice rendered below the whole task list**, invisible
   on a phone. Removed; failures now show directly under the capture box.
4. **The live preview always showed the English-only rules guess** — "Inbox"
   for every Hebrew task even with Gemini on. With AI on it now says Gemini will
   decide.
5. **Nothing said who filed a task.** `CategorySignal` now carries `source` and
   `fallbackReason`, and a line under the capture box says whether Gemini or the
   rules decided, and why if Gemini failed.

Added **Sort with Gemini** for tasks already stuck in Inbox (`recategorize.ts`):
sequential with a gap for the free tier, stops on the first error with its
reason rather than hammering a refusing API, and never overwrites a task with a
fallback answer. Card titles, notes and the input use `dir="auto"` so Hebrew
reads right-to-left.

Verified end to end in the built app with Notion and Gemini intercepted at the
network layer: a Hebrew capture reaches Gemini intact, the key travels in a
header and not the URL, Notion receives Gemini's category, the two real Inbox
tasks re-sort, and a 429 still saves the task and explains itself near the top
of the screen. **Not verified: what the real Gemini decides** — the intercepted
Gemini answered with categories I chose. The plumbing is proven; the judgement
is not.

Also added **refresh on return**: the app re-reads Notion when it becomes
visible or focused again, so an edit made in Notion is on screen by the time
you switch back. Throttled to once per 10 seconds — phones fire visibility and
focus together, and the end-to-end run confirms that burst produces exactly
one read — and skipped while a capture or sort is in flight. Not a timer:
nothing is fetched while the app sits unused.

Known gap, not addressed: the date parser is English-only, so "מחר" (tomorrow)
is not recognised and Hebrew tasks get no due date.

**2026-11-05 — Phase 8: Gemini classification.**

The user asked for AI classification with a Google key stored the same way as
the Notion token. The `Categorizer` interface from Phase 2 took it without
modification — the only change to existing code was making the categorizer an
injected argument rather than a module singleton, so `capture.ts` and the
repository now receive one.

Verified against the live API rather than documentation, because
`ai.google.dev` is unreachable from this environment while
`generativelanguage.googleapis.com` is not:

- A CORS preflight from `https://itaigree.github.io` returns
  `access-control-allow-origin` echoing that origin and
  `access-control-allow-headers: content-type,x-goog-api-key`. Browser calls
  work and the key travels in a header, not the URL.
- A request with an invalid key returns the error envelope the code parses,
  with `details[].reason === 'API_KEY_INVALID'`.
- A browser driving the built app reached Google and rendered the mapped
  message, so CORS, auth transport and error handling are confirmed end to end.

What could not be verified: a *successful* classification, which needs a real
key. Two defences cover that uncertainty rather than a guess:

1. **Model ids are not hardcoded.** The app calls ListModels with the user's key
   and scores the results, so it cannot ship a model id that has since retired.
2. **A rejected request option is retried with a minimal body**, so a
   `generationConfig` field name going stale degrades instead of breaking.

`maxOutputTokens` is deliberately not sent: on a reasoning model a small budget
is consumed thinking and the reply comes back empty.

Any Gemini failure falls back to the keyword rules and the task is still saved.
A task filed in the wrong category beats a task that was never captured.

**2026-11-05 — Scope change: GitHub Pages instead of Vercel (Phases 9-11).**

The user asked whether GitHub Pages could host this. My first answer was that it
could not, for two reasons: a static site cannot hold a secret, and Notion's API
would block browser calls on CORS. **The second reason was wrong.** The Notion
SDK's own README states the API sends CORS headers and ships a
`dangerouslyAllowBrowser` flag for exactly this case. That changes the verdict:
a static, bring-your-own-token app is viable, and the user chose it.

Phases affected by the change:

- **Phase 3 and 4 are superseded.** The API routes and `src/lib/http.ts` are
  deleted; `notion.ts` and `tasks.ts` are rewritten to run in the browser against
  a config object rather than `process.env`.
- **Phase 6 is amended.** `page.tsx` is a client component; the read-only
  `SetupNotice` becomes an interactive connect form.
- **Phases 2 and 5 are untouched.** `parse.ts`, `categorize/`, `capture.ts`,
  `views.ts` and `notion-mapping.ts` are pure and moved across unchanged — the
  reason the rewrite is small.

Accepted risk, stated to the user before building: local storage is scoped to
the *origin*, so on `itaigree.github.io` every GitHub Pages project under that
domain can read the stored token. The user accepted this rather than buy a
custom domain. A custom domain remains the fix; `NEXT_PUBLIC_BASE_PATH` is
configurable so moving to one needs no code change.

**2026-11-04 — Phases 1-7 complete (v1 shipped).**
All seven v1 phases built and verified in one session. 46 unit tests pass,
`tsc --noEmit` is clean, `next build` succeeds, and the UI was checked in a real
browser at phone and desktop widths in both colour schemes, with no console errors.

Changes to the plan made while building, and why:

- **`notion.ts` was split into `notion.ts` + `notion-mapping.ts`.** The Notion
  SDK is CommonJS, so Node's test runner cannot named-import it. The pure page
  <-> Task mapping now lives in its own module and is directly tested; only the
  client wiring needs the SDK.
- **`capture.ts` was extracted from `tasks.ts`** for the same reason: the
  parse-then-categorize pipeline is pure and worth testing without a network.
- **Category naming is two-tier, not a single override.** The original rule let
  any `#project` naming a category force it, which made
  "pay the electricity bill #home" a *Home* task. Now a `@tag` that names a
  category wins outright, and a `#project` only applies when no keyword matched.
- **Relative imports carry explicit `.ts`/`.tsx` extensions,** so `node --test`
  runs the source with no build step. Verified against `next build`.

Known issues / deliberate gaps:

- Notion edits do not reach an already-open tab; the ↻ button re-reads.
- The 20s read cache lives in module scope, so a serverless platform with
  several warm instances can briefly serve different snapshots. Harmless for
  one user; a shared cache would be the fix if it ever matters.
- Phase 8 (Claude categorizer) is deliberately not built — the seam is in place
  and unused.
- The capture pipeline has not been run against a live Notion workspace; that
  needs the user's own integration token. Every error path (missing config, bad
  JSON, invalid enum) was exercised against the running server.
