import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dueChoices, EDITS_KEY, editPatch, editProblem, loadUnsavedEdits, oneLine, storeUnsavedEdits,
} from '../src/lib/edit-task.ts';
import { forgetPendingDraft } from '../src/lib/forget.ts';
import { ledgerTask } from '../src/lib/board-sync.ts';
import { createLocalRepository, exportBackup, importBackup, readTasks } from '../src/lib/local-store.ts';
import { patchToProperties } from '../src/lib/notion-mapping.ts';
import { parseTask } from '../src/lib/parse.ts';
import type { Task } from '../src/lib/types.ts';

const NOW = new Date(2026, 10, 17, 10, 0, 0); // Tuesday 17 November 2026, 10:00 local
const task = (o: Partial<Task> = {}): Task => ({
  id: 'a', title: 'Buy magazine', category: 'Errands', priority: 'Normal', status: 'Todo',
  due: '2026-11-20', project: 'home', tags: ['shop'], note: null, reminder: null,
  createdAt: '2026-11-06T06:00:00Z', completedAt: null, url: null, ...o,
});

test('only what differs from the task as it is now is saved', () => {
  assert.equal(editPatch(task(), {}, NOW), null);
  assert.equal(editPatch(task(), { title: ' Buy magazine ', note: '  ', due: '2026-11-20', priority: 'Normal' }, NOW), null);
  assert.deepEqual(editPatch(task(), { title: 'Buy Friday magazine' }, NOW), { title: 'Buy Friday magazine' });
  assert.deepEqual(editPatch(task(), { due: null, priority: 'High' }, NOW), { due: null, priority: 'High' });
  assert.deepEqual(editPatch(task({ note: 'old' }), { note: '' }, NOW), { note: null }, 'an emptied note is no note');
  // The task changed elsewhere while the sheet was open: untouched fields are not sent back over it.
  const changed = task({ note: 'from another device', due: '2026-12-01' });
  assert.deepEqual(editPatch(changed, { title: 'Mine' }, NOW), { title: 'Mine' });
});

test('a corrected title leaves the category alone, and is taken as written', () => {
  const patch = editPatch(task(), { title: 'Pay the electricity bill tomorrow !!' }, NOW);
  assert.deepEqual(patch, { title: 'Pay the electricity bill tomorrow !!' });
});

test('a title is one line; a note keeps its lines', () => {
  assert.equal(oneLine('call \r\n\n the bank'), 'call the bank');
  assert.deepEqual(editPatch(task(), { title: 'קניות\nלשבת' }, NOW), { title: 'קניות לשבת' });
  assert.deepEqual(editPatch(task(), { note: 'חלב\r\nbread\n' }, NOW), { note: 'חלב\nbread' });
});

test('an empty title, a text too long and an impossible year are refused', () => {
  assert.equal(editProblem({}), null);
  assert.equal(editProblem({ title: 'x', note: '', due: null, priority: 'Low' }), null);
  assert.equal(editProblem({ title: ' \n ' })?.field, 'title');
  assert.equal(editProblem({ title: 'x'.repeat(2000) }), null);
  assert.equal(editProblem({ title: 'x'.repeat(2001) })?.field, 'title');
  assert.equal(editProblem({ note: 'x'.repeat(2001) })?.field, 'note');
  assert.equal(editProblem({ due: '0026-12-25' })?.field, 'due', 'a year typed as 26');
  assert.equal(editProblem({ due: '2024-01-01' }), null, 'a past date is allowed');
});

test('the one-tap dates are local days, and mean what the capture box means', () => {
  for (const now of [NOW, new Date(2026, 11, 31, 23, 59, 59), new Date(2027, 0, 1, 0, 0, 0)]) {
    const due = Object.fromEntries(dueChoices(now).map((c) => [c.label, c.due]));
    for (const label of ['Today', 'Tomorrow', 'Next week']) {
      assert.equal(due[label], parseTask(`x ${label}`, now).due, `${label} at ${now}`);
    }
    assert.equal(due['No date'], null);
  }
});

test('a reminder set by the due date moves with it, and any other stays', () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString();
  const move = (reminder: string, due: string | null) => editPatch(task({ reminder }), { due }, NOW);

  // Due Friday the 20th, moved to Monday the 23rd.
  assert.deepEqual(move(at(19, 18), '2026-11-23'), { due: '2026-11-23', reminder: at(22, 18) }, 'the evening before');
  assert.deepEqual(move(at(20, 9), '2026-11-23'), { due: '2026-11-23', reminder: at(23, 9) }, 'that morning');
  assert.deepEqual(move(at(19, 12), '2026-11-23'), { due: '2026-11-23' }, 'a time chosen for itself');
  assert.deepEqual(move(at(19, 18), null), { due: null }, 'no date to count from');
  assert.deepEqual(move(at(20, 9), '2026-11-17'), { due: '2026-11-17' }, 'this morning has passed');
  // Waiting for an answer already: its row at the top must not disappear.
  const rung = task({ due: '2026-11-17', reminder: at(17, 9) });
  assert.deepEqual(editPatch(rung, { due: '2026-11-20' }, NOW), { due: '2026-11-20' });
  // Nothing else about the task touches it.
  assert.deepEqual(editPatch(task({ reminder: at(19, 18) }), { title: 'x' }, NOW), { title: 'x' });
});

test('an edit goes through both stores and a backup, and leaves the rest of the task as it was', async () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const repo = createLocalRepository(undefined, store);
  const saved = await repo.createTask({ ...task(), status: 'Todo' });
  await repo.updateTask(saved.id, { status: 'Done' });
  const done = readTasks(store)[0];

  const patch = editPatch(done, { title: 'קנה magazine', note: 'שורה\nline', due: null, priority: 'Low' }, NOW)!;
  const after = await repo.updateTask(saved.id, patch);
  assert.deepEqual(after, { ...done, title: 'קנה magazine', note: 'שורה\nline', due: null, priority: 'Low' });

  const other = new Map<string, string>();
  importBackup(exportBackup(store), { getItem: (k) => other.get(k) ?? null, setItem: (k, v) => void other.set(k, v) });
  assert.deepEqual(JSON.parse(other.get('smartask.tasks.v1')!).tasks, [after]);

  assert.deepEqual(Object.keys(patchToProperties(patch)), ['Name', 'Priority', 'Due', 'Note'], 'Notion is sent no more than that');
});

test('an edit queued behind a tick or a sort keeps both', () => {
  const ledger = {
    confirmed: task({ category: 'Inbox' }), confirmedAt: 0, tail: Promise.resolve(), index: 0,
    pending: [{ seq: 1, patch: { category: 'Finance' } }, { seq: 2, patch: editPatch(task(), { title: 'New' }, NOW) }],
  };
  assert.deepEqual(ledgerTask(ledger), task({ category: 'Finance', title: 'New' }));
});

test('changes not saved yet outlive the app, one task apart from another, and ⏻ forgets them', () => {
  const data = new Map<string, string>();
  const g = globalThis as { window?: unknown };
  g.window = {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  };
  try {
    assert.equal(loadUnsavedEdits().size, 0);
    storeUnsavedEdits('a', { task: task(), edits: { title: 'half typ', due: null } });
    storeUnsavedEdits('b', { task: task({ id: 'b' }), edits: { note: 'הערה' } });
    assert.deepEqual(loadUnsavedEdits().get('a')?.edits, { title: 'half typ', due: null });
    storeUnsavedEdits('a', null);
    assert.deepEqual([...loadUnsavedEdits().keys()], ['b']);
    storeUnsavedEdits('b', null);
    assert.equal(data.has(EDITS_KEY), false, 'nothing is left behind once all are saved');

    storeUnsavedEdits('a', { task: task(), edits: { title: 'private' } });
    forgetPendingDraft();
    assert.equal(data.has(EDITS_KEY), false);

    // Damaged or hand-edited entries are dropped, never a crash.
    for (const bad of ['{', '7', '[null, {"task":{}}]', JSON.stringify([{ task: task(), edits: { due: 'soon', priority: 'Max' } }])]) {
      data.set(EDITS_KEY, bad);
      assert.equal(loadUnsavedEdits().size, 0, bad);
    }
  } finally {
    delete g.window;
  }
});
