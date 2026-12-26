/**
 * The saves that failed, for the red line in the header. The newest is shown;
 * when it is dismissed or put right, the one before it is shown again.
 *
 * Each task with corrections waiting has a place of its own, so no other
 * failure can push out the only word that they are not saved. Everything else
 * shares one place: a tick, a move or an add that failed was undone or is still
 * in the box, and nothing is lost when the next message covers it.
 */
export interface SaveProblem<Text = string> {
  text: Text;
  /** From the capture box: goes once an add goes through. */
  add?: boolean;
  /** The id of a task whose corrections are waiting: goes once they are saved or discarded. */
  edit?: string;
  /** Dismissed, and kept only because the task's card still has to say so. */
  seen?: boolean;
}

/** One more failure, in place of what was said before about the same thing. */
export function addProblem<T>(list: SaveProblem<T>[], next: SaveProblem<T>): SaveProblem<T>[] {
  return [...list.filter((p) => p.edit !== next.edit), next];
}

export function dismissProblem<T>(list: SaveProblem<T>[], shown: SaveProblem<T>): SaveProblem<T>[] {
  if (shown.edit === undefined) return list.filter((p) => p !== shown);
  return list.map((p) => (p === shown ? { ...p, seen: true } : p));
}

/** What to show, and how many other tasks have changes waiting behind it. */
export function currentProblem<T>(
  list: SaveProblem<T>[],
): { problem: SaveProblem<T>; behind: number } | null {
  const unseen = list.filter((p) => !p.seen);
  const problem = unseen.at(-1);
  if (!problem) return null;
  return { problem, behind: unseen.filter((p) => p !== problem && p.edit !== undefined).length };
}
