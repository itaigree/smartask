import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addProblem, currentProblem, dismissProblem, type SaveProblem } from '../src/lib/save-problems.ts';

const reported = (...all: SaveProblem[]) => all.reduce<SaveProblem[]>(addProblem, []);
const shown = (list: SaveProblem[]) => currentProblem(list)?.problem.text ?? null;
/** What saving or discarding a task's changes does to the list. */
const settled = (list: SaveProblem[], id: string) => list.filter((p) => p.edit !== id);

test('two failed edits: once the second is put right, the first is said again', () => {
  const list = reported({ text: 'Alpha', edit: 'a' }, { text: 'Beta', edit: 'b' });
  assert.equal(shown(list), 'Beta');
  assert.equal(currentProblem(list)?.behind, 1, 'and the first is counted meanwhile');
  assert.equal(shown(settled(list, 'b')), 'Alpha');
  assert.equal(currentProblem(settled(settled(list, 'b'), 'a')), null);
});

test('a failed tick covers a failed edit only until it is dismissed', () => {
  const list = reported({ text: 'Alpha', edit: 'a' }, { text: 'tick' });
  assert.deepEqual(currentProblem(list), { problem: { text: 'tick' }, behind: 1 });
  assert.equal(shown(dismissProblem(list, list[1])), 'Alpha');
  // Ticks, moves and adds share one place, as nothing is lost with them.
  assert.deepEqual(addProblem(list, { text: 'move' }).map((p) => p.text), ['Alpha', 'move']);
});

test('a dismissed edit is out of the way, but stays on record until it is saved', () => {
  const list = reported({ text: 'Alpha', edit: 'a' });
  const dismissed = dismissProblem(list, list[0]);
  assert.equal(currentProblem(dismissed), null);
  assert.ok(dismissed.some((p) => p.edit === 'a'), 'the card goes on saying it');
  // Trying again and failing again is news, and is said once.
  assert.deepEqual(currentProblem(addProblem(dismissed, { text: 'again', edit: 'a' })), {
    problem: { text: 'again', edit: 'a' }, behind: 0,
  });
});
