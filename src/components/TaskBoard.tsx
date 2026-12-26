'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { maskToken, notionDatabaseUrl } from '../lib/config.ts';
import { ValidationError } from '../lib/capture.ts';
import { LocalStoreError, TASKS_KEY } from '../lib/local-store.ts';
import { describeNotionError, UnconfirmedSaveError } from '../lib/notion.ts';
import { rulesCanRead, type CategorySignal, type RuleInput } from '../lib/categorize/index.ts';
import { inboxTasks, sortInbox, type SortProgress } from '../lib/recategorize.ts';
import { categoryList, learnCategories } from '../lib/categories.ts';
import {
  answeredByCompleting, isRinging, loadAnnounced, nextReminderAt, reminderLabel, reminderTime, rememberAnnounced, ringingTasks,
  saveAnnounced, unannounced,
} from '../lib/reminders.ts';
import { showReminder } from '../lib/notify.ts';
import { unsavedWarning } from '../lib/forget.ts';
import {
  addProblem, currentProblem, dismissProblem, type SaveProblem,
} from '../lib/save-problems.ts';
import {
  EDITS_KEY, editPatch, loadUnsavedEdits, storeUnsavedEdits,
  type TaskEdits, type TaskField, type UnsavedEdits,
} from '../lib/edit-task.ts';
import CategoryPicker from './CategoryPicker.tsx';
import ReminderPicker from './ReminderPicker.tsx';
import { createThrottle } from '../lib/throttle.ts';
import type { TaskRepository } from '../lib/tasks.ts';
import { categoryKey, type Task, type TaskPatch } from '../lib/types.ts';
import {
  forgetOldWrites, ledgerTask, mergeRead, replaceTask, restoreTask,
  type Ledger, type RecentWrite,
} from '../lib/board-sync.ts';
import {
  buildView, countTasks, daysUntilDue, holds, shortTitle, viewFor, type ViewId,
} from '../lib/views.ts';
import { dueInSentence } from './Chips.tsx';
import QuickAdd from './QuickAdd.tsx';
import { trackHeaderHeight } from './stickyHeader.ts';
import TaskCard from './TaskCard.tsx';
import TaskSheet from './TaskSheet.tsx';
import ViewTabs from './ViewTabs.tsx';

/** Coming back to the app re-reads Notion, but no more often than this. */
const RETURN_REFRESH_MIN_MS = 10_000;

/**
 * How long after the last tap a just-ticked task stays in place, struck
 * through, before it moves. Every tap on the list restarts it.
 */
const SETTLE_MS = 2_000;

/**
 * When settled cards finally move, the list shifts. A tap on ✓ or a title landing this
 * soon after was aimed at the old layout, so it is ignored rather than allowed
 * to hit whatever card slid under the finger.
 */
const SHIFT_GUARD_MS = 400;
/** How long the card that Show went to stays marked. */
const FOUND_MS = 2_500;

/**
 * A reminder that came due this recently is announced with a notification even
 * while the app is on screen: it is happening now. An older one — found on
 * opening the app — is only shown in the banner; buzzing the phone for
 * something already in front of its owner helps nobody.
 */
const JUST_DUE_MS = 90_000;

/** The longest wait a browser timer can hold (about 24 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** A task's title inside a message: its own direction, and never a screenful. */
const named = (title: string) => (
  <>
    “<bdi>{shortTitle(title)}</bdi>”
  </>
);

/** See `graceMs` below: how far Notion's query may lag behind a confirmed write. */
const NOTION_READ_GRACE_MS = 5_000;

/**
 * Holds the task list client-side so an edit feels instant, and writes straight
 * to Notion, which stays the source of truth (PLAN.md decision 2 — the local
 * array is only ever a copy of what came back).
 */
export default function TaskBoard({
  repo,
  storage,
  aiEnabled,
  classify,
  onLeave,
  onOpenAi,
  customCategories,
  onCustomCategoriesChange,
  onTasksChange,
}: {
  repo: TaskRepository;
  /** Where tasks live; changes wording, and whether there is anything to re-read. */
  storage: { kind: 'notion'; token: string; databaseId: string } | { kind: 'local' };
  aiEnabled: boolean;
  /** Direct Gemini call that throws on failure; null when AI is off. */
  classify: ((input: RuleInput) => Promise<CategorySignal>) | null;
  /** Leave this store for the first-launch choice. Never deletes tasks. */
  onLeave: () => void;
  onOpenAi: () => void;
  /** Categories the user created, beyond the built-ins. */
  customCategories: string[];
  onCustomCategoriesChange: (next: string[]) => void;
  /** Told the task list whenever it changes, for what Gemini is shown of each category. */
  onTasksChange?: (tasks: readonly Task[]) => void;
}) {
  const isLocal = storage.kind === 'local';

  /** Local errors already read well; Notion's need translating. */
  const describeError = (e: unknown) =>
    e instanceof LocalStoreError || e instanceof ValidationError
      ? e.message
      : describeNotionError(e);

  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [view, setView] = useState<ViewId>('focus');
  /** Reading the list failed. Stays until a read succeeds; "retry" re-reads. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The saves that failed (see save-problems.ts). A later save that works says nothing about them. */
  const [problems, setProblems] = useState<SaveProblem<React.ReactNode>[]>([]);
  const report = useCallback((next: SaveProblem<React.ReactNode>) => {
    setProblems((current) => addProblem(current, next));
  }, []);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  /** What happened to the last capture — who filed it, and why if it fell back. */
  const [lastCapture, setLastCapture] = useState<{ task: Task; signal: CategorySignal } | null>(
    null,
  );
  const [sorting, setSorting] = useState<SortProgress | null>(null);
  /**
   * The id of the task whose category picker is open. The id, not the task:
   * a sort or a refresh may change that task while the sheet is open, and the
   * sheet must show and save against the task as it is now.
   */
  const [editingId, setEditingId] = useState<string | null>(null);
  /** The id of the task whose reminder sheet is open — the id, for the same reason. */
  const [remindingId, setRemindingId] = useState<string | null>(null);
  /**
   * The task whose own sheet is open, and the field it was opened at. The task
   * as it was then is only for when it is deleted elsewhere meanwhile: what was
   * typed must not vanish with it.
   */
  const [opened, setOpened] = useState<{ task: Task; start: TaskField } | null>(null);
  const [sortNote, setSortNote] = useState<string | null>(null);
  /**
   * Tasks just ticked (or reopened), kept where they were for a moment instead
   * of jumping to their new place: otherwise the next card slides under the
   * finger and a double tap completes it too. The card shows its new state
   * (struck through); a second tap on it undoes the first. They all leave
   * together once the user has stopped tapping for a moment, so the list never
   * shifts under a finger that is about to tap.
   */
  const [settling, setSettling] = useState<ReadonlyMap<string, { copy: Task; view: ViewId }>>(
    new Map(),
  );
  /**
   * Reminders just answered in the rows above the box, as they were. Their rows
   * stay for the same moment, greyed out: otherwise the next reminder's "Got
   * it", or the Add button, slides under the finger and a double tap hits it.
   */
  const [answered, setAnswered] = useState<ReadonlyMap<string, Task>>(new Map());
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  /** The latest list, for callbacks that run after a wait (a sort, a save). */
  const tasksRef = useRef<Task[] | null>(null);
  tasksRef.current = tasks;

  /** This device's recent writes, merged into every read (see board-sync.ts). */
  const recentWrites = useRef(new Map<string, RecentWrite>());
  /** Per-task save queues (see `Ledger`). */
  const ledgers = useRef(new Map<string, Ledger>());
  const writeCounter = useRef(0);
  /** Whether a read has ever succeeded; until then, the list on screen is not the list. */
  const everLoaded = useRef(false);
  /** Reads are numbered so an older one landing late never replaces a newer one. */
  const readCounter = useRef(0);
  const appliedRead = useRef(0);
  /**
   * How long a finished write outranks a read that started after it. Notion's
   * query can lag a moment behind a write it has confirmed; device storage
   * never does, so there a newer read always wins — it may hold a change made
   * in another open copy of the app.
   */
  const graceMs = isLocal ? 0 : NOTION_READ_GRACE_MS;

  /**
   * Views depend on the local date, which is only knowable in the browser, so
   * `now` is set after mount and refreshed each minute.
   */
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
  }, []);

  const load = useCallback(
    async (fresh = false) => {
      const mine = ++readCounter.current;
      const startedAt = Date.now();
      try {
        const loaded = await repo.listTasks({ fresh });
        if (mine < appliedRead.current) return; // a newer read already landed
        appliedRead.current = mine;
        forgetOldWrites(recentWrites.current, Date.now());
        // Merged, not replaced: a read that started before a tick, an add or a
        // delete must not land afterwards and undo it.
        setTasks(mergeRead(loaded, recentWrites.current, startedAt, graceMs));
        everLoaded.current = true;
        setLoadError(null);
      } catch (e) {
        if (mine < appliedRead.current) return;
        setLoadError(describeError(e));
        setTasks((current) => current ?? []);
      }
    },
    [repo, graceMs],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** A save went through. If the list never loaded, now is a good time to try again. */
  const savedOk = useCallback(() => {
    if (!everLoaded.current) void load(true);
  }, [load]);

  /** Show what a task's ledger says, and record it for merging into reads. */
  const publish = useCallback((id: string) => {
    const ledger = ledgers.current.get(id);
    if (!ledger) return;
    const shownTask = ledgerTask(ledger);
    recentWrites.current.set(
      id,
      ledger.pending.length
        ? { task: shownTask, at: Date.now(), pending: true }
        : { task: ledger.confirmed, at: ledger.confirmedAt, pending: false },
    );
    setTasks((current) =>
      shownTask
        ? restoreTask(replaceTask(current, id, shownTask), shownTask, ledger.index)
        : (current ?? []).filter((t) => t.id !== id),
    );
  }, []);

  /**
   * Change or delete one task. It shows at once; the save waits for any
   * earlier save to the same task, so answers come back in the order they were
   * sent and the last one is the task's real state. On failure, only this
   * change is undone — the task goes back to what the store last confirmed,
   * plus any changes still queued — and the user is told which change failed.
   * Never touches other tasks, and throws so a caller (the sort) can stop.
   */
  const writeOp = useCallback(
    (task: Task, patch: TaskPatch | null, failure: React.ReactNode, { quiet = false } = {}) => {
      const id = task.id;
      let ledger = ledgers.current.get(id);
      if (!ledger || ledger.pending.length === 0) {
        // Nothing in flight: start from the task as it is on screen now.
        ledger = {
          confirmed: task,
          confirmedAt: ledger?.confirmedAt ?? 0,
          pending: [],
          tail: ledger?.tail ?? Promise.resolve(),
          index: ledger?.index ?? 0,
        };
        ledgers.current.set(id, ledger);
      }
      const at = tasksRef.current?.findIndex((t) => t.id === id) ?? -1;
      if (at >= 0) ledger.index = at;
      const op = { seq: ++writeCounter.current, patch };
      ledger.pending.push(op);
      publish(id);

      const entry = ledger;
      const run = entry.tail.then(async () => {
        try {
          if (patch === null) {
            await repo.archiveTask(id);
            entry.confirmed = null;
          } else {
            entry.confirmed = await repo.updateTask(id, patch);
          }
          entry.confirmedAt = Date.now();
          entry.pending = entry.pending.filter((p) => p !== op);
          publish(id);
          savedOk();
          return entry.confirmed;
        } catch (e) {
          entry.pending = entry.pending.filter((p) => p !== op);
          publish(id);
          if (!quiet) report({ text: <>{failure}: {describeError(e)}</> });
          throw e;
        }
      });
      entry.tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    [repo, publish, savedOk, report],
  );

  const counts = useMemo(() => (now && tasks ? countTasks(tasks, now) : null), [tasks, now]);

  /** Settling tasks keep their old place in the view they were tapped in. */
  const shown = useMemo(() => {
    if (!tasks || settling.size === 0) return tasks;
    return tasks.map((t) => {
      const held = settling.get(t.id);
      return held && held.view === view ? held.copy : t;
    });
  }, [tasks, settling, view]);
  const result = useMemo(
    () => (now && shown ? buildView(view, shown, now) : null),
    [view, shown, now],
  );
  const byId = useMemo(() => new Map((tasks ?? []).map((t) => [t.id, t])), [tasks]);

  /** The view that has the task just added, or null while there is none to show. */
  const captureView =
    lastCapture && now && tasks && result
      ? holds(result, lastCapture.task.id) ? view : viewFor(lastCapture.task.id, tasks, now)
      : null;
  /** The card Show brought the user to, marked until it has been seen. */
  const [found, setFound] = useState<{ id: string } | null>(null);
  const showTask = (id: string, where: ViewId) => {
    setView(where);
    setFound({ id }); // a new object, so a second Show goes there again
  };
  useEffect(() => {
    if (!found) return;
    const card = document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(found.id)}"]`);
    card?.querySelector<HTMLElement>('.card-open')?.focus({ preventScroll: true });
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    const timer = setTimeout(() => setFound(null), FOUND_MS);
    return () => clearTimeout(timer);
  }, [found]);

  const create = useCallback(
    async (text: string): Promise<Task | null> => {
      setCreating(true);
      try {
        const { task, signal } = await repo.captureTask(text);
        ledgers.current.set(task.id, {
          confirmed: task,
          confirmedAt: Date.now(),
          pending: [],
          tail: Promise.resolve(),
          index: 0,
        });
        publish(task.id);
        setLastCapture({ task, signal });
        setSortNote(null);
        setProblems((current) => current.filter((p) => !p.add));
        savedOk();
        return task;
      } catch (e) {
        report({
          // The answer may be what was lost: then the task is saved, and Add would duplicate it.
          text: e instanceof UnconfirmedSaveError
            ? e.message
            : `Could not save the task: ${describeError(e)} Your text is still in the box — tap Add to try again.`,
          add: true,
        });
        return null;
      } finally {
        setCreating(false);
      }
    },
    [repo, publish, savedOk, report],
  );

  /** (Re)start the quiet period after which settling cards move to their new place. */
  const shiftedAt = useRef(0);
  const holdSettling = useCallback(() => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      shiftedAt.current = Date.now();
      setSettling(new Map());
      setAnswered(new Map());
    }, SETTLE_MS);
  }, []);
  /** Was the list just rearranged under the user's finger? */
  const justShifted = () => Date.now() - shiftedAt.current < SHIFT_GUARD_MS;
  const settlingRef = useRef(settling);
  settlingRef.current = settling;
  /**
   * Any touch on the list or the reminder rows while something is settling
   * restarts its wait, so nothing shifts under a finger that is about to tap.
   */
  const keepStill = () => {
    if (settlingRef.current.size > 0 || answered.size > 0) holdSettling();
  };

  const toggle = useCallback(
    async (task: Task) => {
      if (justShifted()) return;
      // The card may hold an older copy; act on the task as it is now.
      const live = tasksRef.current?.find((t) => t.id === task.id) ?? task;
      // A second tap undoes the first — unless that one's save failed and it was
      // already put back: then this is a new tap, held like any other.
      const held = settlingRef.current.get(live.id)?.copy;
      const undo = held !== undefined && held.status !== live.status;
      const next = undo ? held.status : live.status === 'Done' ? 'Todo' : 'Done';
      setSettling((current) => {
        const copy = new Map(current);
        // A second tap undoes the first: the card is back where it belongs.
        if (undo) copy.delete(live.id);
        else copy.set(live.id, { copy: live, view: viewRef.current });
        return copy;
      });
      holdSettling();
      const verb = next === 'Done' ? 'complete' : 'reopen';
      const patch: TaskPatch = { status: next };
      if (undo && next === 'Done') patch.completedAt = held.completedAt;
      // Completing answered the reminder, so a task reopened later does not
      // ring about a time long gone. Undoing a tick just made keeps it.
      if (!undo && answeredByCompleting(live, new Date())) patch.reminder = null;
      try {
        await writeOp(live, patch, <>Could not {verb} {named(live.title)}</>);
      } catch {
        // writeOp put the task back and said why.
      }
    },
    [holdSettling, writeOp],
  );

  const remove = useCallback(
    async (task: Task) => {
      try {
        await writeOp(task, null, <>Could not delete {named(task.title)}</>);
      } catch {
        // writeOp put the task back and said why.
      }
    },
    [writeOp],
  );

  // Counted from the settling copies: the bar must not vanish, and pull the list
  // up, under a finger that has just ticked the last task in Inbox.
  const inbox = useMemo(() => (shown ? inboxTasks(shown) : []), [shown]);

  const allCategories = useMemo(
    () => categoryList(customCategories, tasks ?? []),
    [customCategories, tasks],
  );

  /** Tasks per category, so a custom one nobody uses can be offered for removal. */
  const usage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks ?? []) {
      const key = categoryKey(t.category);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [tasks]);

  // Learn categories found on tasks — made on another device, or added straight
  // in Notion — so they appear in the picker and Gemini is offered them too, in
  // the spelling the tasks use.
  useEffect(() => {
    if (!tasks) return;
    const learned = learnCategories(customCategories, tasks);
    if (learned) onCustomCategoriesChange(learned);
  }, [tasks, customCategories, onCustomCategoriesChange]);

  useEffect(() => {
    if (tasks) onTasksChange?.(tasks);
  }, [tasks, onTasksChange]);

  const editing = editingId ? byId.get(editingId) ?? null : null;

  const changeCategory = useCallback(
    async (id: string, category: string) => {
      setEditingId(null);
      // The note under the box says where the last capture was filed; once the
      // user files it themselves, that is no longer true.
      setLastCapture((current) => (current?.task.id === id ? null : current));
      const live = tasksRef.current?.find((t) => t.id === id);
      if (!live || category === live.category) return;

      // A brand-new name joins the list straight away, so it is offered next time.
      if (!allCategories.some((c) => c.toLowerCase() === category.toLowerCase())) {
        onCustomCategoriesChange([...customCategories, category]);
      }

      try {
        await writeOp(live, { category }, <>Could not move {named(live.title)} to <bdi>{category}</bdi></>);
      } catch {
        // writeOp put the task back and said why.
      }
    },
    [allCategories, customCategories, onCustomCategoriesChange, writeOp],
  );

  /**
   * Changes to tasks that are not saved yet, by task id: being typed, being
   * saved, or left by a save that failed. Also kept on the device, so they
   * outlive the app closing.
   */
  const unsaved = useRef(new Map<string, UnsavedEdits>());
  /** Tasks with a save that failed while a later one was already on its way: that one does not cover what it held. */
  const failedEdits = useRef(new Set<string>());
  /** False once the board has closed: ⏻ has then forgotten these, and a late save must not put them back. */
  const boardOpen = useRef(true);
  const keepEdits = useCallback((id: string, entry: UnsavedEdits | null) => {
    if (!boardOpen.current) return;
    if (entry) unsaved.current.set(id, entry);
    else {
      unsaved.current.delete(id);
      failedEdits.current.delete(id);
      setProblems((current) => current.filter((p) => p.edit !== id));
    }
    storeUnsavedEdits(id, entry);
  }, []);
  useEffect(() => {
    boardOpen.current = true;
    unsaved.current = loadUnsavedEdits();
    // Another open copy of the app was still saving these, and has finished.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== EDITS_KEY) return;
      const left = loadUnsavedEdits();
      for (const id of [...unsaved.current.keys()]) if (!left.has(id)) keepEdits(id, null);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      boardOpen.current = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [keepEdits]);

  const saveEdits = useCallback(
    async (id: string, edits: TaskEdits) => {
      setOpened(null);
      const live = tasksRef.current?.find((t) => t.id === id);
      const patch = live && editPatch(live, edits, new Date());
      if (!patch) {
        keepEdits(id, null);
        return;
      }
      const entry = { task: live, edits };
      keepEdits(id, entry);
      // This save holds whatever an earlier one failed on, so that is out of date.
      failedEdits.current.delete(id);
      setProblems((current) => current.filter((p) => p.edit !== id));
      try {
        const saved = await writeOp(live, patch, '', { quiet: true });
        // Unless the sheet was opened again meanwhile, and holds newer ones.
        if (unsaved.current.get(id) !== entry) return;
        if (failedEdits.current.has(id) && saved && editPatch(saved, edits, new Date())) return;
        keepEdits(id, null);
      } catch (e) {
        failedEdits.current.add(id);
        if (!unsaved.current.has(id)) keepEdits(id, entry);
        report({
          text: (
            <>
              Could not save your changes to {named(live.title)}: {describeError(e)} Your changes
              are kept.
            </>
          ),
          edit: id,
        });
      }
    },
    [writeOp, keepEdits, report],
  );

  // Changes found on the device when the app opened. The save may have gone
  // through after all: what the list already shows needs no word. Why the rest
  // are there is not known (the app closed, a save failed, or another window
  // has the task open right now), so the message says only what is true of all.
  const checkedUnsaved = useRef(false);
  useEffect(() => {
    if (!tasks || !everLoaded.current || checkedUnsaved.current) return;
    checkedUnsaved.current = true;
    for (const [id, { task, edits }] of [...unsaved.current]) {
      const live = tasks.find((t) => t.id === id);
      const typed = edits.title !== undefined || edits.note !== undefined;
      if (live ? !editPatch(live, edits, new Date()) : !typed) {
        keepEdits(id, null);
        continue;
      }
      report({ text: <>Your changes to {named(task.title)} are not saved yet.</>, edit: id });
    }
  }, [tasks, keepEdits, report]);

  const { problem, behind } = currentProblem(problems) ?? { problem: null, behind: 0 };

  const reminding = remindingId ? byId.get(remindingId) ?? null : null;

  /** Set, move or (with null) remove one task's reminder. */
  const changeReminder = useCallback(
    async (id: string, reminder: string | null) => {
      setRemindingId(null);
      const live = tasksRef.current?.find((t) => t.id === id);
      if (!live || reminder === live.reminder) return;
      const failure = reminder
        ? <>Could not set the reminder for {named(live.title)}</>
        : <>Could not remove the reminder from {named(live.title)}</>;
      if (isRinging(live, new Date())) {
        setAnswered((current) => new Map(current).set(id, live));
        holdSettling();
      }
      try {
        await writeOp(live, { reminder }, failure);
      } catch {
        // writeOp put the task back and said why.
      }
    },
    [holdSettling, writeOp],
  );

  /** Reminders whose time has come, waiting for an answer. */
  const ringing = useMemo(() => (tasks && now ? ringingTasks(tasks, now) : []), [tasks, now]);
  /** Their rows, with those just answered (or whose task was just ticked) still in place. */
  const reminderRows = useMemo(
    () => (shown && now ? ringingTasks(shown.map((t) => answered.get(t.id) ?? t), now) : []),
    [shown, answered, now],
  );

  // Wake the board the moment the next reminder comes due, rather than at the
  // next minute tick.
  useEffect(() => {
    if (!tasks || !now) return;
    // Counted from the clock the board last looked at, not from this instant:
    // a reminder that came due in between (one just read from Notion, say) is
    // then due at once, instead of waiting for the next minute tick.
    const next = nextReminderAt(tasks, now);
    if (next === null) return;
    const timer = setTimeout(
      () => setNow(new Date()),
      Math.min(Math.max(next - Date.now(), 0) + 250, MAX_TIMER_MS),
    );
    return () => clearTimeout(timer);
  }, [tasks, now]);

  // Notify about each ringing reminder once per device (see reminders.ts).
  useEffect(() => {
    if (!tasks || ringing.length === 0) return;
    const announced = loadAnnounced();
    const fresh = unannounced(ringing, announced);
    if (fresh.length === 0) return;
    saveAnnounced(rememberAnnounced(announced, fresh, tasks));
    const onScreen = document.visibilityState === 'visible';
    for (const task of fresh) {
      const justDue = Date.now() - (reminderTime(task) ?? 0) < JUST_DUE_MS;
      if (!onScreen || justDue) void showReminder(task);
    }
  }, [ringing, tasks]);

  const removeCategory = useCallback(
    (name: string) => onCustomCategoriesChange(customCategories.filter((c) => c !== name)),
    [customCategories, onCustomCategoriesChange],
  );

  /**
   * A running sort is cancelled when the board closes (⏻, or leaving for the
   * first-launch screen) and when the AI settings or the store change: it must
   * not carry on with a key that was just removed, or a token that was just
   * forgotten.
   */
  const sortAbort = useRef<AbortController | null>(null);
  useEffect(() => () => sortAbort.current?.abort(), [classify, repo]);

  const sortWithAi = useCallback(async () => {
    if (!classify || !tasksRef.current || sortAbort.current) return;
    const controller = new AbortController();
    sortAbort.current = controller;
    setSortNote(null);
    setSorting({ done: 0, total: inboxTasks(tasksRef.current).length, changed: 0 });

    try {
      const outcome = await sortInbox(
        tasksRef.current,
        classify,
        async (task, category) => {
          const saved = await writeOp(task, { category }, 'Sort', { quiet: true });
          if (!saved) throw new Error('That task no longer exists.');
          // The note under the box may still say it is in Inbox.
          setLastCapture((current) => (current?.task.id === task.id ? null : current));
          return saved;
        },
        {
          onProgress: setSorting,
          current: (id) => tasksRef.current?.find((t) => t.id === id),
          signal: controller.signal,
        },
      );

      if (outcome.cancelled) {
        setSortNote('Sorting stopped because the AI settings or the saved tasks changed.');
        return;
      }
      const moved = `Moved ${outcome.changed} of ${outcome.total} out of Inbox.`;
      const skipped = outcome.skipped
        ? ` Left ${outcome.skipped} you changed meanwhile as you set ${outcome.skipped === 1 ? 'it' : 'them'}.`
        : '';
      const placed = outcome.changed + (outcome.skipped ?? 0);
      setSortNote(
        outcome.stoppedReason
          ? `${moved}${skipped} Stopped early: ${outcome.stoppedReason} Run it again to continue.`
          : placed < outcome.total
            ? `${moved}${skipped} Gemini could not place the rest — they are genuinely ambiguous.`
            : `${moved}${skipped}`,
      );
    } finally {
      if (sortAbort.current === controller) sortAbort.current = null;
      setSorting(null);
    }
  }, [classify, writeOp]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setNow(new Date());
    await load(true);
    setRefreshing(false);
  }, [load]);

  /**
   * Re-read whenever the user comes back to the app — the moment that matters
   * on a phone: edit a task in Notion, switch back, and it is already current.
   * Not a timer: nothing is fetched while the app sits unused, and bursts of
   * focus events collapse to one Notion request.
   *
   * Phone-only mode re-reads too, and also when another copy of the app (the
   * installed app and a browser tab share storage) changes the tasks, so a
   * copy left open never acts on a stale list. Reads merge with this device's
   * recent writes, so one landing mid-save cannot undo it.
   */
  const busyRef = useRef(false);
  busyRef.current = creating || refreshing || sorting !== null;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    const allow = createThrottle(isLocal ? 0 : RETURN_REFRESH_MIN_MS);
    allow(); // the initial load counts as the first read

    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      // A phone freezes the timers of an app it put away, so a reminder may
      // have come due meanwhile: look at the clock at once, whatever else waits.
      setNow(new Date());
      if (busyRef.current) return;
      if (!allow()) return;
      void refreshRef.current();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === TASKS_KEY) void refreshRef.current();
    };

    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    if (isLocal) window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('storage', onStorage);
    };
  }, [isLocal]);

  return (
    <>
      <header className="header" ref={trackHeaderHeight}>
        <div className="header-row">
          <h1 className="brand">
            Smart<span>Task</span>
          </h1>
          <div className="header-meta">
            {counts && <span className="open-count">{counts.open} open</span>}
            <button
              type="button"
              className={`icon-button${aiEnabled ? ' on' : ''}`}
              onClick={onOpenAi}
              title={aiEnabled ? 'Gemini is classifying tasks' : 'Turn on AI classification'}
              aria-label="AI classification settings"
            >
              {aiEnabled ? '✦ AI on' : '✦ AI'}
            </button>
            {storage.kind === 'notion' && (
              <a
                className="icon-button notion-link"
                href={notionDatabaseUrl(storage.databaseId)}
                target="_blank"
                rel="noreferrer"
                title="Open your tasks database in Notion"
              >
                Notion ↗
              </a>
            )}
            {!isLocal && (
              <button
                type="button"
                className="icon-button"
                onClick={refresh}
                disabled={refreshing}
                title="Re-read from Notion"
                aria-label="Refresh from Notion"
              >
                {refreshing ? '…' : '↻'}
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                // ⏻ forgets what this board holds and what another window left on the device.
                const lost = new Set([...unsaved.current.keys(), ...loadUnsavedEdits().keys()]).size;
                const message =
                  (storage.kind === 'notion'
                    ? `Forget the Notion token ${maskToken(storage.token)} on this device?\n\n` +
                      'Your tasks stay in Notion. You will need to paste the token again.'
                    : 'Switch away from phone-only storage?\n\n' +
                      'Your tasks stay saved on this device and come back if you choose ' +
                      'phone-only again.') + unsavedWarning(lost);
                if (confirm(message)) onLeave();
              }}
              title={isLocal ? 'Change where tasks are stored' : 'Forget the token on this device'}
              aria-label={isLocal ? 'Change where tasks are stored' : 'Forget Notion token'}
            >
              ⏻
            </button>
          </div>
        </div>

        {/* In the sticky header, so a tick or delete that failed and was put
            back is explained on screen however far down the list it was. */}
        {problem && (
          <div className="banner" role="alert">
            <span>
              {problem.text}
              {behind > 0 &&
                ` ${behind} ${problem.edit ? 'more ' : ''}${behind === 1 ? 'task has' : 'tasks have'} unsaved changes.`}
            </span>
            {problem.edit && (
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  const kept = unsaved.current.get(problem.edit!);
                  if (kept) setOpened({ task: byId.get(kept.task.id) ?? kept.task, start: 'title' });
                }}
              >
                Open
              </button>
            )}
            <button
              type="button"
              className="ghost-button"
              onClick={() => setProblems((current) => dismissProblem(current, problem))}
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        )}
      </header>

      {reminderRows.length > 0 && now && (
        <section
          className="reminders-due"
          aria-label="Reminders"
          onPointerDownCapture={keepStill}
        >
          {reminderRows.map((task) => {
            const waiting = ringing.some((t) => t.id === task.id);
            return (
              <div
                className={`reminder-due${waiting ? '' : ' answered'}`}
                key={task.id}
                role="status"
              >
                <span className="reminder-due-text">
                  <span aria-hidden="true">🔔</span>{' '}
                  <strong dir="auto">{task.title}</strong>
                  <span className="reminder-due-when">
                    <bdi>{task.reminder ? reminderLabel(task.reminder, now) : ''}</bdi>
                  </span>
                </span>
                <span className="reminder-due-actions">
                  <button
                    type="button"
                    className="icon-button"
                    disabled={!waiting}
                    onClick={() => !justShifted() && setRemindingId(task.id)}
                    aria-label={`Remind me later about ${task.title}`}
                  >
                    Later
                  </button>
                  <button
                    type="button"
                    className="icon-button on"
                    disabled={!waiting}
                    onClick={() => !justShifted() && void changeReminder(task.id, null)}
                    aria-label={`Got it: stop reminding about ${task.title}`}
                  >
                    Got it
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      )}

      <QuickAdd
        onCreate={create}
        busy={creating}
        aiEnabled={aiEnabled}
        categories={allCategories}
      />

      {lastCapture && (
        <CaptureNote
          // As it is now: its title or date may have been corrected since.
          task={byId.get(lastCapture.task.id) ?? lastCapture.task}
          now={now}
          signal={lastCapture.signal}
          dateRead={lastCapture.task.due !== null}
          aiEnabled={aiEnabled}
          onOpenAi={onOpenAi}
          onShow={captureView ? () => showTask(lastCapture.task.id, captureView) : undefined}
          // Nothing fitted and it is still in Inbox: offer to file it by hand.
          onChoose={
            byId.get(lastCapture.task.id)?.category === 'Inbox'
              ? () => setEditingId(lastCapture.task.id)
              : undefined
          }
          onSetDate={
            byId.has(lastCapture.task.id)
              ? () => setOpened({ task: byId.get(lastCapture.task.id)!, start: 'due' })
              : undefined
          }
          onDismiss={() => setLastCapture(null)}
        />
      )}

      {(sorting || sortNote || (inbox.length > 0 && aiEnabled)) && (
        <div className="inbox-bar">
          {sorting ? (
            <span>
              ✦ Sorting… {sorting.done} of {sorting.total}
            </span>
          ) : sortNote ? (
            <span>{sortNote}</span>
          ) : (
            <span>
              {inbox.length} {inbox.length === 1 ? 'task' : 'tasks'} in Inbox
            </span>
          )}
          {aiEnabled && !sorting && inbox.length > 0 && (
            <button
              type="button"
              className="icon-button on"
              // Ticked a moment ago: the bar is still here, with nothing left to sort.
              disabled={inboxTasks(tasks ?? []).length === 0}
              onClick={() => void sortWithAi()}
            >
              ✦ Sort with Gemini
            </button>
          )}
          {sortNote && !sorting && (
            <button
              type="button"
              className="ghost-button"
              onClick={() => setSortNote(null)}
              aria-label="Dismiss"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {loadError && (
        <div className="banner" role="alert">
          <span>
            {everLoaded.current
              ? `Could not refresh the list: ${loadError}`
              : `Could not load your tasks: ${loadError} Tasks you add now are still saved.`}
          </span>
          <button type="button" className="icon-button" onClick={() => void refresh()}>
            retry
          </button>
        </div>
      )}

      {counts && <ViewTabs active={view} counts={counts} onChange={setView} />}

      {!result || !now ? (
        <div aria-hidden="true">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : result.groups.length === 0 ? (
        <p className="empty">{result.emptyMessage}</p>
      ) : (
        <div onPointerDownCapture={keepStill}>
          {result.groups.map((group) => (
            <section className="group" key={group.key}>
              <div className={`group-head${group.key === 'overdue' ? ' overdue' : ''}`}>
                <h2 className="group-title">{group.label}</h2>
                <span className="group-count">{group.tasks.length}</span>
              </div>
              <div className="cards">
                {group.tasks.map((task) => (
                  <TaskCard
                    key={task.id}
                    // A settling card shows the real (done) task: struck through,
                    // and a tap reopens it.
                    task={settling.has(task.id) ? byId.get(task.id) ?? task : task}
                    now={now}
                    found={task.id === found?.id}
                    unsaved={problems.some((p) => p.edit === task.id)}
                    onOpen={(t, start) => !justShifted() && setOpened({ task: t, start })}
                    onEditCategory={(t) => setEditingId(t.id)}
                    onEditReminder={(t) => setRemindingId(t.id)}
                    onToggle={toggle}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {editing && (
        <CategoryPicker
          task={editing}
          categories={allCategories}
          usage={usage}
          onPick={(category) => void changeCategory(editing.id, category)}
          onRemove={removeCategory}
          onClose={() => setEditingId(null)}
        />
      )}

      {opened && (
        <TaskSheet
          key={opened.task.id}
          task={byId.get(opened.task.id) ?? opened.task}
          gone={everLoaded.current && !byId.has(opened.task.id)}
          start={opened.start}
          unsaved={unsaved.current.get(opened.task.id)?.edits}
          localOnly={isLocal}
          onEdit={(edits) => {
            const task = byId.get(opened.task.id) ?? opened.task;
            const entry = editPatch(task, edits, new Date()) ? { task, edits } : null;
            keepEdits(task.id, entry);
          }}
          onSave={(edits) => void saveEdits(opened.task.id, edits)}
          onDelete={() => {
            setOpened(null);
            keepEdits(opened.task.id, null);
            // The note under the box must not go on about a task that is gone.
            setLastCapture((current) => (current?.task.id === opened.task.id ? null : current));
            void remove(byId.get(opened.task.id) ?? opened.task);
          }}
          onClose={(discarded) => {
            setOpened(null);
            // Without a question asked, there was nothing left to save: a word
            // that something is waiting is out of date too.
            const said = problems.some((p) => p.edit === opened.task.id);
            if (discarded || said) keepEdits(opened.task.id, null);
          }}
        />
      )}

      {reminding && now && (
        <ReminderPicker
          task={reminding}
          now={now}
          onPick={(reminder) => void changeReminder(reminding.id, reminder)}
          onClose={() => setRemindingId(null)}
        />
      )}
    </>
  );
}

/**
 * One line under the capture box saying who filed the last task and where.
 * Without this, "Inbox from Gemini" and "Inbox because Gemini failed" look
 * identical — which is exactly the confusion it exists to prevent.
 */
function CaptureNote({
  task,
  now,
  signal,
  dateRead,
  aiEnabled,
  onOpenAi,
  onShow,
  onChoose,
  onSetDate,
  onDismiss,
}: {
  task: Task;
  now: Date | null;
  signal: CategorySignal;
  /** Was it saved with a date? One taken off since was still read. */
  dateRead: boolean;
  aiEnabled: boolean;
  onOpenAi: () => void;
  /** Goes to the task in the list; not given while no view has it. */
  onShow?: () => void;
  /** Opens the category sheet for this task; given while it still sits in Inbox. */
  onChoose?: () => void;
  /** Opens the task sheet at the date; given while the task is still in the list. */
  onSetDate?: () => void;
  onDismiss: () => void;
}) {
  const title = <strong dir="auto">{shortTitle(task.title)}</strong>;
  let body: React.ReactNode;
  let tone = 'ok';
  const due = task.due ? (
    <>
      , due{' '}
      <strong>
        <bdi>{dueInSentence(task.due, now ? daysUntilDue(task, now) : null)}</bdi>
      </strong>
    </>
  ) : null;

  // Whoever filed it, say so when no date was read: a "יום שלישי הבא" left in the
  // title, which the parser does not read, is easy to miss, and the task would
  // then never show in Today.
  const undated = !dateRead && !task.due && task.status !== 'Done';
  const noDate = undated && ' No date was read.';
  /** Gemini's reason, ending the sentence whether or not it came with a full stop. */
  const why = signal.reason && (
    <>
      {' '}
      — <bdi>{signal.reason.replace(/[.\s]+$/, '')}</bdi>
    </>
  );

  if (signal.source === 'gemini' && signal.created) {
    body = (
      <>
        ✦ None of your categories fitted {title}, so Gemini created{' '}
        <strong dir="auto">{signal.category}</strong>
        {due}
        {why}.{noDate} Tap the category on the task to change it.
      </>
    );
  } else if (signal.source === 'gemini') {
    body = (
      <>
        ✦ Gemini filed {title} under <strong dir="auto">{signal.category}</strong>
        {due}
        {why}.{noDate}
      </>
    );
  } else if (signal.fallbackReason) {
    tone = 'bad';
    body = (
      <>
        Gemini failed, so keyword rules filed {title} under{' '}
        <strong dir="auto">{signal.category}</strong>
        {due}.{noDate} {signal.fallbackReason}
      </>
    );
  } else if (signal.category === 'Inbox' && !aiEnabled && !rulesCanRead(task.title)) {
    // Only for text the English keyword lists cannot read at all; English that
    // simply matched nothing gets the plain note below.
    tone = 'hint';
    body = (
      <>
        Added {title} to <strong>Inbox</strong>
        {due}.{noDate} The keyword rules only sort tasks in English.{' '}
        <button type="button" className="link-button" onClick={onOpenAi}>
          Turn on ✦ AI
        </button>{' '}
        to sort tasks in any language{undated && ' and read more dates'}.
      </>
    );
  } else if (signal.category === 'Inbox') {
    body = (
      <>
        Added {title} to <strong>Inbox</strong>
        {due}. None of your categories fitted it.{noDate}
      </>
    );
  } else {
    body = (
      <>
        Added {title} to <strong dir="auto">{signal.category}</strong>
        {due} (keyword rules: {signal.reason}).{noDate}
      </>
    );
  }

  // None of the categories fitted. With Gemini on it would have created one;
  // here the user is asked, with the sheet that lists them all and makes new ones.
  const actions = [
    onShow && { label: 'Show', onClick: onShow },
    undated && onSetDate && { label: 'Set date', onClick: onSetDate },
    onChoose && { label: 'Pick or create a category', onClick: onChoose },
  ].filter((action) => action !== false && action !== undefined);

  return (
    <div className={`capture-note ${tone}`} role="status">
      <span>
        {body}
        {actions.length > 0 && (
          <span className="capture-actions">
            {actions.map(({ label, onClick }) => (
              <button key={label} type="button" className="link-button" onClick={onClick}>
                {label}
              </button>
            ))}
          </span>
        )}
      </span>
      <button type="button" className="ghost-button" onClick={onDismiss} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
}
