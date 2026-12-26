import { MAX_TASK_LENGTH } from './capture.ts';
import { addDays, localDateOf, toISODate } from './parse.ts';
import { reminderAfterMove } from './reminders.ts';
import { sanitizeStoredTask } from './local-store.ts';
import { isPriority, type Priority, type Task, type TaskPatch } from './types.ts';

/**
 * Correcting a saved task: what the task sheet holds while it is open, what a
 * save sends, and the changes a failed save must not lose.
 *
 * The rules are pure and clock-injected (PLAN.md decision 4); only the last
 * part, which keeps unsaved changes on the device, touches storage.
 */

/**
 * The fields the user has touched, as they stand in the sheet. A field that is
 * absent follows the task, so an edit made meanwhile in Notion or in another
 * open copy of the app shows in the sheet and is never written back over.
 */
export interface TaskEdits {
  title?: string;
  note?: string;
  due?: string | null;
  priority?: Priority;
}
export type TaskField = keyof TaskEdits;

/** A title is one line: a pasted line break becomes a space, as in the capture box. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ');
}

const cleanTitle = (raw: string) => oneLine(raw).trim();
const cleanNote = (raw: string) => raw.replace(/\r\n?/g, '\n').trim() || null;

/**
 * What saving these edits changes, or null when that is nothing. Only what
 * differs from the task as it is now is sent; the category never is, even when
 * the new title would suggest another one.
 */
export function editPatch(task: Task, edits: TaskEdits, now: Date): TaskPatch | null {
  const patch: TaskPatch = {};
  if (edits.title !== undefined && cleanTitle(edits.title) !== task.title) {
    patch.title = cleanTitle(edits.title);
  }
  if (edits.note !== undefined && cleanNote(edits.note) !== task.note) {
    patch.note = cleanNote(edits.note);
  }
  if (edits.priority !== undefined && edits.priority !== task.priority) {
    patch.priority = edits.priority;
  }
  if (edits.due !== undefined && edits.due !== task.due) {
    patch.due = edits.due;
    const reminder = reminderAfterMove(task, edits.due, now);
    if (reminder) patch.reminder = reminder;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Why these edits cannot be saved, and in which field; null when they can. */
export function editProblem(edits: TaskEdits): { field: TaskField; text: string } | null {
  const tooLong = `Too long: ${MAX_TASK_LENGTH.toLocaleString('en')} characters at most.`;
  if (edits.title !== undefined) {
    if (!cleanTitle(edits.title)) return { field: 'title', text: 'A task needs a title.' };
    if (cleanTitle(edits.title).length > MAX_TASK_LENGTH) return { field: 'title', text: tooLong };
  }
  if ((cleanNote(edits.note ?? '') ?? '').length > MAX_TASK_LENGTH) {
    return { field: 'note', text: tooLong };
  }
  // A year typed as "26" arrives from the date field as 0026.
  if (edits.due && !localDateOf(edits.due)) {
    return { field: 'due', text: 'That date does not look right. Check the year.' };
  }
  return null;
}

/** The one-tap due dates. "Next week" is the day the capture box means by it. */
export function dueChoices(now: Date): Array<{ label: string; due: string | null }> {
  return [
    { label: 'Today', due: toISODate(now) },
    { label: 'Tomorrow', due: toISODate(addDays(now, 1)) },
    { label: 'Next week', due: toISODate(addDays(now, 7)) },
    { label: 'No date', due: null },
  ];
}

/* ------------------------------------------------------------------ *
 * Changes not saved yet
 * ------------------------------------------------------------------ */

/**
 * Edits that are being typed, being saved, or that a save failed on. Kept on
 * the device, by task id, until they are saved or discarded: if the save fails
 * or the app closes first, opening the task again brings them back.
 */
export const EDITS_KEY = 'smartask.edits.v1';

export interface UnsavedEdits {
  /** The task as it was then, for when it is gone by the time the edits are looked at. */
  task: Task;
  edits: TaskEdits;
}

function readEdits(raw: unknown): TaskEdits {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ...(typeof e.title === 'string' ? { title: e.title } : {}),
    ...(typeof e.note === 'string' ? { note: e.note } : {}),
    ...(e.due === null || localDateOf(e.due) ? { due: e.due as string | null } : {}),
    ...(isPriority(e.priority) ? { priority: e.priority } : {}),
  };
}

export function loadUnsavedEdits(): Map<string, UnsavedEdits> {
  const found = new Map<string, UnsavedEdits>();
  if (typeof window === 'undefined') return found;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(EDITS_KEY) ?? '[]') as unknown;
    for (const entry of Array.isArray(parsed) ? parsed : []) {
      const task = sanitizeStoredTask(entry?.task);
      const edits = readEdits(entry?.edits);
      if (task && Object.keys(edits).length) found.set(task.id, { task, edits });
    }
  } catch {
    // Storage blocked or damaged: there is nothing to bring back.
  }
  return found;
}

/**
 * Keep one task's edits, or with null forget them. Read and written back whole
 * each time, so two open copies of the app never drop each other's.
 */
export function storeUnsavedEdits(id: string, entry: UnsavedEdits | null): void {
  if (typeof window === 'undefined') return;
  try {
    const all = loadUnsavedEdits();
    if (entry) all.set(id, entry);
    else if (!all.delete(id)) return;
    if (all.size) window.localStorage.setItem(EDITS_KEY, JSON.stringify([...all.values()]));
    else window.localStorage.removeItem(EDITS_KEY);
  } catch {
    // Storage full or blocked: the board still holds them while it is open.
  }
}
