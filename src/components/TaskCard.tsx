'use client';

import type { TaskField } from '../lib/edit-task.ts';
import type { Task } from '../lib/types.ts';
import { isRinging, reminderLabel } from '../lib/reminders.ts';
import { daysUntilDue } from '../lib/views.ts';
import {
  AddDateChip, CategoryChip, DueChip, PriorityChip, ProjectChip, ReminderChip, TagChip, UnsavedChip,
} from './Chips.tsx';

export default function TaskCard({
  task,
  now,
  found = false,
  unsaved = false,
  onOpen,
  onEditCategory,
  onEditReminder,
  onToggle,
}: {
  task: Task;
  now: Date;
  /** Marked for a moment, after Show brought the user to it. */
  found?: boolean;
  /** Corrections to it were typed and are still not saved. */
  unsaved?: boolean;
  /** Opens the task sheet, at the field that was tapped. */
  onOpen: (task: Task, field: TaskField) => void;
  /** Opens the category picker for this task. */
  onEditCategory?: (task: Task) => void;
  /** Opens the reminder sheet for this task. */
  onEditReminder?: (task: Task) => void;
  onToggle: (task: Task) => Promise<void>;
}) {
  const done = task.status === 'Done';
  const daysAway = daysUntilDue(task, now);

  return (
    <article
      className={`card${done ? ' done' : ''}${found ? ' found' : ''}`}
      // How a sheet finds this card again, to hand focus back to it.
      data-task-id={task.id}
    >
      <button
        type="button"
        className="check"
        aria-pressed={done}
        aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
        // Never disabled while saving: saves to one task are queued in order,
        // and a second tap is how a just-ticked task is reopened.
        onClick={() => void onToggle(task)}
      >
        ✓
      </button>

      <div className="card-body">
        {/* The title is the button; what it covers, the note too, opens the sheet. */}
        <div className="card-text">
          {/* dir="auto": a Hebrew title reads right-to-left, an English one left-to-right. */}
          <h3 className="card-title" dir="auto">
            <button
              type="button"
              className="card-open"
              aria-haspopup="dialog"
              onClick={() => onOpen(task, 'title')}
            >
              {task.title}
            </button>
          </h3>
          {task.note && (
            <p className="card-note" dir="auto">
              {task.note}
            </p>
          )}
        </div>

        <div className="card-meta">
          {unsaved && <UnsavedChip title={task.title} onClick={() => onOpen(task, 'title')} />}
          <CategoryChip
            category={task.category}
            onClick={onEditCategory ? () => onEditCategory(task) : undefined}
          />
          {!done && (
            <PriorityChip
              priority={task.priority}
              title={task.title}
              onClick={() => onOpen(task, 'priority')}
            />
          )}
          {task.due ? (
            <DueChip
              due={task.due}
              daysAway={done ? null : daysAway}
              title={task.title}
              onClick={() => onOpen(task, 'due')}
            />
          ) : (
            !done && <AddDateChip title={task.title} onClick={() => onOpen(task, 'due')} />
          )}
          {/* A finished task has nothing left to remind about. */}
          {task.reminder && !done && (
            <ReminderChip
              label={reminderLabel(task.reminder, now)}
              ringing={isRinging(task, now)}
              onClick={onEditReminder ? () => onEditReminder(task) : undefined}
            />
          )}
          {task.project && <ProjectChip project={task.project} />}
          {task.tags.map((tag) => (
            <TagChip key={tag} tag={tag} />
          ))}
        </div>
      </div>

      <div className="card-actions">
        {/* With a reminder set, its chip is the control; this is the way to set one. */}
        {onEditReminder && !done && !task.reminder && (
          <button
            type="button"
            className="ghost-button bell reminder-control"
            title="Set a reminder"
            aria-label={`Set a reminder for ${task.title}`}
            onClick={() => onEditReminder(task)}
          >
            🔔
          </button>
        )}
        {task.url && (
          <a
            className="ghost-button"
            href={task.url}
            target="_blank"
            rel="noreferrer"
            title="Open in Notion"
            aria-label={`Open ${task.title} in Notion`}
          >
            ↗
          </a>
        )}
      </div>
    </article>
  );
}
