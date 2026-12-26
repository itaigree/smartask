import { clearGeminiConfig, loadGeminiConfig } from './config.ts';
import { loadCustomCategories, saveCustomCategories } from './categories.ts';
import { EDITS_KEY } from './edit-task.ts';
import { ANNOUNCED_KEY } from './reminders.ts';

/**
 * ⏻ is how someone cleans up a shared device. Leaving a store forgets only
 * that store's own settings (and never deletes a task), but two things are
 * kept for the whole device, whichever store is in use: the Gemini key and the
 * custom category names. Left behind, they pass to whoever uses the app next —
 * their tasks are sent to Gemini on this key, and these names show in their
 * category list and in the Gemini prompt. So ⏻ offers to forget them too.
 */

export interface LeftBehind {
  geminiKey: boolean;
  customCategories: number;
}

/** What is still saved on this device after leaving a store. */
export function leftBehind(): LeftBehind {
  return {
    geminiKey: loadGeminiConfig() !== null,
    customCategories: loadCustomCategories().length,
  };
}

/**
 * The question to ask after leaving, or null when there is nothing else to
 * forget. `keptTasks` is set when leaving phone-only mode, whose tasks stay on
 * the device whatever the answer.
 */
export function forgetQuestion(left: LeftBehind, keptTasks = false): string | null {
  const things: string[] = [];
  if (left.geminiKey) things.push('the Gemini key');
  if (left.customCategories === 1) things.push('your custom category');
  if (left.customCategories > 1) things.push(`your ${left.customCategories} custom categories`);
  if (things.length === 0) return null;

  return (
    `Also forget ${things.join(' and ')} on this device?\n\n` +
    'Do this on a shared device. Cancel keeps them for next time.' +
    (keptTasks ? ' Your phone-only tasks stay either way.' : '')
  );
}

/** What ⏻'s first question adds when it is about to drop changes that were never saved. */
export function unsavedWarning(tasks: number): string {
  if (tasks === 0) return '';
  return `\n\nChanges to ${tasks} ${tasks === 1 ? 'task' : 'tasks'} that are not saved yet will be lost.`;
}

/**
 * The text of a task that was still saving when the app closed (QuickAdd puts
 * it back in the box next time), and changes to saved tasks that were not saved
 * yet. They belong to whoever is leaving: neither the next person nor the other
 * store should be offered them.
 */
export function forgetPendingDraft(): void {
  try {
    window.localStorage.removeItem('smartask.pending.v1');
    window.localStorage.removeItem(EDITS_KEY);
  } catch {
    // Storage blocked: there is nothing saved to forget.
  }
}

/**
 * Which reminders this device has notified about: a list of the leaving
 * person's task ids. Nothing the next person, or the other store, should find.
 */
export function forgetReminderRecord(): void {
  try {
    window.localStorage.removeItem(ANNOUNCED_KEY);
  } catch {
    // Storage blocked: there is nothing saved to forget.
  }
}

/** Forget the Gemini key and the custom category names. Never touches tasks. */
export function forgetDeviceSettings(): void {
  clearGeminiConfig();
  saveCustomCategories([]);
}
