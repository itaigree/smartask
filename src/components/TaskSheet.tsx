'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  dueChoices, editPatch, editProblem, oneLine, type TaskEdits, type TaskField,
} from '../lib/edit-task.ts';
import { reminderLabel, reminderTime } from '../lib/reminders.ts';
import { PRIORITIES, type Task } from '../lib/types.ts';
import Sheet from './Sheet.tsx';

/** A field grows with its text. Newer browsers do it in CSS (`field-sizing`); this is for the rest. */
function grow(field: HTMLTextAreaElement | null): void {
  if (!field || CSS.supports('field-sizing', 'content')) return;
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight + 2}px`; // its borders
}

/**
 * The sheet for correcting one saved task: its title, note, due date and
 * priority, all saved together, and deleting it.
 *
 * Only the fields the user touches are held here; the rest follow the task, so
 * a change made elsewhere while the sheet is open is shown and kept.
 */
export default function TaskSheet({
  task,
  gone,
  start,
  unsaved,
  localOnly,
  onEdit,
  onSave,
  onDelete,
  onClose,
}: {
  task: Task;
  /** The task has left the list — deleted elsewhere — so nothing can be saved to it. */
  gone: boolean;
  /** The field the user tapped to get here. */
  start: TaskField;
  /** Changes to this task that were typed before and never saved. */
  unsaved?: TaskEdits;
  /** Phone-only tasks have no trash to recover from, so the warning is stronger. */
  localOnly: boolean;
  /** Told every change as it is made, so none is lost if the app closes. */
  onEdit: (edits: TaskEdits) => void;
  onSave: (edits: TaskEdits) => void;
  onDelete: () => void;
  /** Close with nothing to save, or with the changes discarded. */
  onClose: (discarded: boolean) => void;
}) {
  const [edits, setEdits] = useState<TaskEdits>(unsaved ?? {});
  const [problem, setProblem] = useState<ReturnType<typeof editProblem>>(null);
  const id = useId();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const dueRef = useRef<HTMLDivElement>(null);
  const priorityRef = useRef<HTMLDivElement>(null);
  const problemRef = useRef<HTMLParagraphElement>(null);

  // Read on every render rather than held: a sheet left open past midnight
  // must not offer yesterday as "Today".
  const now = new Date();
  const { title, note, due, priority } = { ...task, note: task.note ?? '', ...edits };
  const patch = editPatch(task, edits, now);
  /** Were there changes left from before when the sheet opened? */
  const [restored] = useState(patch !== null);

  function edit(change: TaskEdits) {
    const next = { ...edits, ...change };
    setEdits(next);
    setProblem(null);
    onEdit(next);
  }

  // Runs after the sheet has opened: before that, nothing in it has a size or
  // can take the focus. A chip opens it on its own row; the title opens it on
  // the sheet itself, so a phone's keyboard does not cover what was asked for.
  useLayoutEffect(() => {
    const row = start === 'due' ? dueRef.current : start === 'priority' ? priorityRef.current : null;
    const at = row?.querySelector('[aria-pressed="true"]') ?? row?.querySelector('button');
    (at as HTMLElement | null | undefined)?.focus({ preventScroll: true });
    // The whole row, not only the choice in focus: on a narrow phone it is two lines.
    row?.scrollIntoView({ block: 'nearest' });
  }, []);
  // The message comes under its field, where a sheet that scrolls may end.
  useLayoutEffect(() => {
    problemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [problem]);
  useLayoutEffect(() => grow(titleRef.current), [title]);
  useLayoutEffect(() => grow(noteRef.current), [note]);

  function close(): boolean {
    if (patch && !confirm('Discard your changes to this task?')) return false;
    onClose(patch !== null);
    return true;
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (gone) return;
    // A half-typed date reads as empty: it must not be saved as "No date".
    const found = dateRef.current?.validity.badInput
      ? { field: 'due' as const, text: 'Finish the date, or choose No date.' }
      : editProblem(edits);
    setProblem(found);
    if (found) {
      const field = { title: titleRef, note: noteRef, due: dateRef, priority: null }[found.field];
      field?.current?.focus();
      return;
    }
    onSave(edits);
  }

  /** What ties a field to its problem, for the eye and for a screen reader. */
  const flawed = (field: TaskField) =>
    problem?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${id}-problem` } : {};
  const problemUnder = (field: TaskField) =>
    problem?.field === field && (
      <p className="note bad" role="alert" id={`${id}-problem`} ref={problemRef}>
        {problem.text}
      </p>
    );

  return (
    <Sheet
      label="Edit task"
      heading="Edit task"
      returnFocusTo={`[data-task-id="${CSS.escape(task.id)}"] .card-open`}
      onClose={close}
    >
      {gone ? (
        <p className="note bad" role="alert">
          This task is no longer in your list, so changes to it cannot be saved. Copy anything you
          want to keep before you close this.
        </p>
      ) : restored && patch ? (
        <p className="note" role="status">
          These changes are not saved yet.
        </p>
      ) : null}

      <form className="task-form" onSubmit={save} noValidate>
        <label htmlFor={`${id}-title`}>Title</label>
        <textarea
          id={`${id}-title`}
          ref={titleRef}
          rows={1}
          dir="auto"
          value={title}
          readOnly={gone}
          onChange={(e) => edit({ title: oneLine(e.target.value) })}
          onKeyDown={(e) => {
            // One line, as in the capture box: Enter saves instead of breaking it.
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          enterKeyHint="done"
          autoComplete="off"
          {...flawed('title')}
        />
        {problemUnder('title')}

        <label htmlFor={`${id}-note`}>Note</label>
        <textarea
          id={`${id}-note`}
          ref={noteRef}
          rows={1}
          dir="auto"
          value={note}
          readOnly={gone}
          onChange={(e) => edit({ note: e.target.value })}
          {...flawed('note')}
        />
        {problemUnder('note')}

        <span className="field-label" id={`${id}-due`}>Due</span>
        <div className="pick-row" role="group" aria-labelledby={`${id}-due`} ref={dueRef}>
          {dueChoices(now).map((choice) => (
            <button
              key={choice.label}
              type="button"
              className={`option${choice.due === due ? ' current' : ''}`}
              aria-pressed={choice.due === due}
              disabled={gone}
              onClick={() => {
                // The clock may have moved on since these were drawn.
                const at = dueChoices(new Date()).find((c) => c.label === choice.label);
                edit({ due: at?.due ?? null });
                // Clears a half-typed date, which React does not see.
                if (dateRef.current) dateRef.current.value = at?.due ?? '';
              }}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <input
          type="date"
          ref={dateRef}
          value={due ?? ''}
          max="9999-12-31" // without it the year takes six digits
          readOnly={gone}
          onChange={(e) => edit({ due: e.target.value || null })}
          aria-label="Due date"
          {...flawed('due')}
        />
        {problemUnder('due')}
        {patch?.due !== undefined && task.reminder && reminderTime(task)! > now.getTime() && (
          <p className="sheet-note" role="status">
            🔔 The reminder {patch.reminder ? 'moves with it, to' : 'stays at'}{' '}
            <strong>
              <bdi>{reminderLabel(patch.reminder ?? task.reminder, now)}</bdi>
            </strong>
            .
          </p>
        )}

        <span className="field-label" id={`${id}-priority`}>Priority</span>
        <div className="pick-row" role="group" aria-labelledby={`${id}-priority`} ref={priorityRef}>
          {PRIORITIES.map((level) => (
            <button
              key={level}
              type="button"
              className={`option${level === priority ? ' current' : ''}`}
              aria-pressed={level === priority}
              disabled={gone}
              onClick={() => edit({ priority: level })}
            >
              {level}
            </button>
          ))}
        </div>

        {!gone && (
          <div className="task-form-actions">
            <button
              type="button"
              className="delete-button"
              onClick={() => {
                const question = localOnly
                  ? `Delete "${task.title}"? It is only on this device, so this cannot be undone.`
                  : `Move "${task.title}" to the Notion trash?`;
                if (confirm(question)) onDelete();
              }}
            >
              {localOnly ? 'Delete' : 'Move to Notion trash'}
            </button>
            <button type="submit" className="primary-button">
              Save
            </button>
          </div>
        )}
      </form>
    </Sheet>
  );
}
