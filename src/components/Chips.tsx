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

export function PriorityChip({ priority }: { priority: Priority }) {
  if (priority === 'Normal') return null;
  return <span className={`chip priority ${priority}`}>{priority}</span>;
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
  const date = new Date(due + 'T00:00:00');
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAway);
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    // A date that has passed this year means the next one: say so.
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function DueChip({ due, daysAway }: { due: string; daysAway: number | null }) {
  const tone = daysAway === null ? '' : daysAway < 0 ? 'late' : daysAway <= 1 ? 'soon' : '';
  return (
    <span className={`chip due ${tone}`}>
      <bdi>{dueLabel(due, daysAway)}</bdi>
    </span>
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
