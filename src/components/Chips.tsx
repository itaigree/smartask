'use client';

import { categoryHue } from '../lib/categories.ts';
import { isBuiltInCategory, type Category, type Priority } from '../lib/types.ts';

/** Small presentational chips shared by the capture preview and the task cards. */

/**
 * Built-ins use their palette colour. A custom category gets a hue derived from
 * its name — stable everywhere — at a lightness set per theme in CSS.
 */
function categoryStyle(category: Category): React.CSSProperties {
  return isBuiltInCategory(category)
    ? ({ '--chip-color': `var(--cat-${category})` } as React.CSSProperties)
    : ({ '--chip-hue': categoryHue(category) } as React.CSSProperties);
}

/**
 * A chip's text. A long category or tag is cut short with an ellipsis rather
 * than pushing the card wider than the screen; hovering shows it all, and the
 * category sheet shows it in full.
 */
function ChipLabel({ text }: { text: string }) {
  return (
    <span className="chip-label" title={text}>
      {text}
    </span>
  );
}

export function CategoryChip({
  category,
  onClick,
}: {
  category: Category;
  /** When given, the chip is a button that opens the category picker. */
  onClick?: () => void;
}) {
  const className = `chip category${isBuiltInCategory(category) ? '' : ' custom'}`;
  if (!onClick) {
    return (
      <span className={className} style={categoryStyle(category)} dir="auto">
        <ChipLabel text={category} />
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${className} editable`}
      style={categoryStyle(category)}
      onClick={onClick}
      aria-label={`Category: ${category}. Tap to change.`}
      dir="auto"
    >
      <ChipLabel text={category} />
      <span className="chip-caret" aria-hidden="true">▾</span>
    </button>
  );
}

export function PriorityChip({
  priority,
  title,
  onClick,
}: {
  priority: Priority;
  /** The task's title, to tell one task's chip from another's by name; given with `onClick`. */
  title?: string;
  /** When given, the chip is a button that opens the task sheet. */
  onClick?: () => void;
}) {
  if (priority === 'Normal') return null;
  const className = `chip priority ${priority}`;
  if (!onClick) return <span className={className}>{priority}</span>;
  return (
    <button
      type="button"
      className={`${className} editable`}
      onClick={onClick}
      aria-label={`Priority ${priority}: ${title}. Tap to change.`}
    >
      {priority}
      <span className="chip-caret" aria-hidden="true">▾</span>
    </button>
  );
}

/**
 * Days until due, rendered the way a person would say it. In the phone's own
 * language, so show it in a <bdi>: "1 בפבר׳" must not take the page's direction.
 */
export function dueLabel(due: string, daysAway: number | null): string {
  if (daysAway === null) return due;
  if (daysAway === 0) return 'Today';
  if (daysAway === 1) return 'Tomorrow';
  if (daysAway === -1) return 'Yesterday';
  if (daysAway < 0) return `${-daysAway} days late`;
  if (daysAway <= 6) {
    return new Date(due + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long' });
  }
  return calendarDay(due, daysAway);
}

function calendarDay(due: string, daysAway: number): string {
  const date = new Date(due + 'T00:00:00');
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAway);
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    // A date that has passed this year means the next one: say so.
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** The same inside a sentence, after "due": "tomorrow", and a day long gone by its date. */
export function dueInSentence(due: string, daysAway: number | null): string {
  if (daysAway === null) return due;
  if (daysAway < -1) return calendarDay(due, daysAway);
  const label = dueLabel(due, daysAway);
  return daysAway <= 1 ? label.toLowerCase() : label;
}

export function DueChip({
  due,
  daysAway,
  title,
  onClick,
}: {
  due: string;
  daysAway: number | null;
  /** The task's title, as for `PriorityChip`. */
  title?: string;
  /** When given, the chip is a button that opens the task sheet. */
  onClick?: () => void;
}) {
  const tone = daysAway === null ? '' : daysAway < 0 ? 'late' : daysAway <= 1 ? 'soon' : '';
  const label = dueLabel(due, daysAway);
  if (!onClick) {
    return (
      <span className={`chip due ${tone}`}>
        <bdi>{label}</bdi>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`chip due ${tone} editable`}
      onClick={onClick}
      aria-label={`Due ${label}: ${title}. Tap to change.`}
    >
      <bdi>{label}</bdi>
      <span className="chip-caret" aria-hidden="true">▾</span>
    </button>
  );
}

/**
 * On a task whose corrections were not saved. The card shows the task as it is
 * stored, so without this nothing in the list says that newer text is waiting.
 */
export function UnsavedChip({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="chip unsaved editable"
      onClick={onClick}
      aria-label={`Changes not saved: ${title}. Tap to open them.`}
    >
      Changes not saved
    </button>
  );
}

/** In the due date's place on an open task without one. */
export function AddDateChip({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="chip due add editable"
      onClick={onClick}
      aria-label={`Add date: ${title}`}
    >
      Add date
    </button>
  );
}

/**
 * A task's reminder, and the way to change it. `ringing` marks one whose time
 * has come and that nobody has answered yet.
 */
export function ReminderChip({
  label,
  ringing,
  onClick,
}: {
  label: string;
  ringing: boolean;
  onClick?: () => void;
}) {
  const className = `chip reminder${ringing ? ' ringing' : ''}`;
  if (!onClick) {
    return (
      <span className={className}>
        <span aria-hidden="true">🔔</span> <bdi>{label}</bdi>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${className} editable reminder-control`}
      onClick={onClick}
      aria-label={`Reminder: ${label}. Tap to change.`}
    >
      <span aria-hidden="true">🔔</span> <bdi>{label}</bdi>
    </button>
  );
}

export function ProjectChip({ project }: { project: string }) {
  return (
    <span className="chip project" dir="auto">
      <ChipLabel text={project} />
    </span>
  );
}

export function TagChip({ tag }: { tag: string }) {
  return (
    <span className="chip tag" dir="auto">
      <ChipLabel text={tag} />
    </span>
  );
}
