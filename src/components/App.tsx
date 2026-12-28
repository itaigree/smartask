'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearConfig, loadConfig, loadGeminiConfig, loadLocalChosen, notionDatabaseUrl, resolveStorageMode,
  setLocalChosen,
  type GeminiConfig, type NotionConfig,
} from '../lib/config.ts';
import {
  getCategorizer, withCategories, type Categorizer, type CategorySignal,
} from '../lib/categorize/index.ts';
import {
  categoryExamples, categoryList, loadCustomCategories, saveCustomCategories,
} from '../lib/categories.ts';
import type { Task } from '../lib/types.ts';
import { classifyWithGemini, createGeminiCategorizer } from '../lib/categorize/gemini.ts';
import {
  forgetDeviceSettings, forgetPendingDraft, forgetQuestion, forgetReminderRecord, leftBehind,
} from '../lib/forget.ts';
import {
  countLocalTasks, createLocalRepository, requestPersistentStorage,
} from '../lib/local-store.ts';
import { createTaskRepository } from '../lib/tasks.ts';
import { browserBackLayers } from '../lib/back-layers.ts';
import AiSettings from './AiSettings.tsx';
import Coffee from './Coffee.tsx';
import ConnectForm from './ConnectForm.tsx';
import LocalBackup from './LocalBackup.tsx';
import StorageChoice from './StorageChoice.tsx';
import TaskBoard from './TaskBoard.tsx';
import { useCloseOnBack } from './useCloseOnBack.ts';

/**
 * Top of the client-only app. Decides which store holds the tasks — Notion or
 * this device — and owns the single place credentials are read or dropped.
 *
 * Saved Notion credentials always win (see resolveStorageMode), so anyone who
 * connected Notion before phone-only mode existed sees no change at all.
 */
export default function App() {
  const [config, setConfig] = useState<NotionConfig | null>(null);
  const [localChosen, setLocalChosenState] = useState(false);
  const [gemini, setGemini] = useState<GeminiConfig | null>(null);
  const [showAi, setShowAi] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [ready, setReady] = useState(false);
  /** Bumped after a restore so the board re-reads local storage. */
  const [revision, setRevision] = useState(0);
  const [customCategories, setCustomCategoriesState] = useState<string[]>([]);

  // Categories Gemini has just created are offered straight away, before the
  // saved task comes back and the saved list catches up — so two tasks added
  // in quick succession share one new category instead of inventing two.
  const createdRef = useRef<string[]>([]);

  const setCustomCategories = useCallback((next: string[]) => {
    setCustomCategoriesState(next);
    saveCustomCategories(next);
    // Once a created name is in the saved list, the list owns it: removing it
    // there must remove it for good, not leave it offered from here.
    const saved = new Set(next.map((c) => c.toLowerCase()));
    createdRef.current = createdRef.current.filter((c) => !saved.has(c.toLowerCase()));
  }, []);

  // Gemini reads the category list when it classifies, not when it was set up,
  // so a category created a moment ago is already on offer.
  const categoriesRef = useRef<string[]>([]);
  categoriesRef.current = categoryList(customCategories);

  const offeredCategories = useCallback(
    () => categoryList([...categoriesRef.current, ...createdRef.current]),
    [],
  );
  // What each of the user's own categories already holds: a few task titles,
  // kept up to date by the board. Gemini is shown them when it goes through
  // the categories, so "Pets" means the tasks in it and not just the word.
  const examplesRef = useRef<ReadonlyMap<string, readonly string[]>>(new Map());
  const noteTasks = useCallback((tasks: readonly Task[]) => {
    examplesRef.current = categoryExamples(tasks);
  }, []);

  const rememberCreated = useCallback((signal: CategorySignal) => {
    if (signal.created && !createdRef.current.includes(signal.category)) {
      createdRef.current = [...createdRef.current, signal.category];
    }
    return signal;
  }, []);

  // Local storage is not available while the page is being prerendered at build
  // time, so everything is read after mount. `ready` keeps the first-launch
  // screen from flashing in front of someone who is already set up.
  useEffect(() => {
    setConfig(loadConfig());
    setLocalChosenState(loadLocalChosen());
    setGemini(loadGeminiConfig());
    setCustomCategoriesState(loadCustomCategories());
    setReady(true);
    // Now, not when the first sheet opens: it also clears what a reload with a
    // sheet open left in the history.
    browserBackLayers();
  }, []);

  const mode = resolveStorageMode(config, localChosen);

  // Phone-only tasks are only as safe as the browser's storage; ask it not to
  // evict them. Android grants this readily for an installed app.
  useEffect(() => {
    if (mode === 'local') void requestPersistentStorage();
  }, [mode]);

  /**
   * Gemini classifies when a key is present, and the keyword rules stand behind
   * it: a failed request must never stop a task being saved.
   */
  const categorizer = useMemo((): Categorizer => {
    // The rules are told the user's categories too, so `@research` names Research.
    const rules = withCategories(getCategorizer(), offeredCategories);
    if (!gemini) return rules;
    const ai = createGeminiCategorizer(gemini, rules, undefined, offeredCategories);
    return {
      name: ai.name,
      categorize: async (input) =>
        rememberCreated(await ai.categorize({ ...input, examples: examplesRef.current })),
    };
  }, [gemini, offeredCategories, rememberCreated]);

  /** For re-sorting Inbox: must throw on failure, never fall back to the rules. */
  const classify = useMemo(
    () =>
      gemini
        ? async (input: Parameters<typeof classifyWithGemini>[1]) =>
            rememberCreated(
              await classifyWithGemini(
                gemini,
                { ...input, examples: examplesRef.current },
                offeredCategories(),
              ),
            )
        : null,
    [gemini, offeredCategories, rememberCreated],
  );

  const repo = useMemo(() => {
    if (mode === 'notion' && config) return createTaskRepository(config, categorizer);
    if (mode === 'local') return createLocalRepository(categorizer);
    return null;
    // `revision` is a deliberate extra dependency: a restore bumps it so a fresh
    // repository is built and the board reloads what was restored.
  }, [mode, config, categorizer, revision]);

  // Android's back gesture closes AI settings or the Connect form — keeping
  // the board, or the storage choice, behind it — instead of leaving the app.
  const showingBoard = Boolean(mode && repo);
  useCloseOnBack(showAi && showingBoard, () => setShowAi(false));
  useCloseOnBack(connecting && !showingBoard, () => setConnecting(false));

  function chooseLocal() {
    setLocalChosen(true);
    setLocalChosenState(true);
  }

  function connectedNotion(next: NotionConfig) {
    // Choosing Notion replaces phone-only mode as the active store. Local tasks
    // are not deleted — they stay on the device and reappear if phone-only is
    // chosen again.
    setLocalChosen(false);
    setLocalChosenState(false);
    setConnecting(false);
    setConfig(next);
  }

  /**
   * Leave the current store and return to the first-launch choice. Deletes no
   * tasks. Then offers to forget the device-wide settings too (see forget.ts),
   * since ⏻ is how a shared device is cleaned up.
   */
  function leave() {
    forgetPendingDraft();
    forgetReminderRecord();
    // The task titles Gemini is shown belong to the store being left: a task
    // added to the next one before its list loads must not send them along.
    examplesRef.current = new Map();
    if (mode === 'notion') {
      clearConfig();
      setConfig(null);
    } else {
      setLocalChosen(false);
      setLocalChosenState(false);
    }

    const question = forgetQuestion(leftBehind(), mode === 'local');
    if (question && confirm(question)) {
      forgetDeviceSettings();
      setGemini(null);
      setCustomCategoriesState([]);
      createdRef.current = [];
    }
  }

  if (!ready) {
    return (
      <div aria-hidden="true" style={{ paddingTop: 32 }}>
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
    );
  }

  if (!mode || !repo) {
    return (
      <>
        <Masthead />
        {connecting ? (
          <ConnectForm onConnected={connectedNotion} onBack={() => setConnecting(false)} />
        ) : (
          <StorageChoice
            localTaskCount={countLocalTasks()}
            onLocal={chooseLocal}
            onNotion={() => setConnecting(true)}
          />
        )}
      </>
    );
  }

  // AI settings cover the board rather than replace it: the board stays
  // mounted, so a half-typed or spoken draft, the chosen view and the notes are
  // all still there on return. (A running sort is cancelled by the board itself
  // if the key changes.)
  return (
    <>
      {showAi && (
        <>
          <Masthead />
          <AiSettings config={gemini} onChange={setGemini} onClose={() => setShowAi(false)} />
        </>
      )}
      <div hidden={showAi}>
        <TaskBoard
          // A different store is a fresh board. Changing the AI settings or
          // restoring a backup is not: the board, a half-typed task and its
          // pending saves carry on, and a new `repo` makes it read again.
          key={`${mode}:${mode === 'notion' ? config?.databaseId : 'device'}`}
          repo={repo}
          storage={
            mode === 'notion' && config
              ? { kind: 'notion', token: config.token, databaseId: config.databaseId }
              : { kind: 'local' }
          }
          aiEnabled={Boolean(gemini)}
          classify={classify}
          onLeave={leave}
          onOpenAi={() => setShowAi(true)}
          customCategories={customCategories}
          onCustomCategoriesChange={setCustomCategories}
          onTasksChange={noteTasks}
        />
        {mode === 'notion' ? (
          <p className="footer">
            Every task lives in your own{' '}
            <a href={config ? notionDatabaseUrl(config.databaseId) : '#'} target="_blank" rel="noreferrer">
              Notion database ↗
            </a>
          </p>
        ) : (
          <LocalBackup onRestored={() => setRevision((r) => r + 1)} />
        )}
        <Coffee />
      </div>
    </>
  );
}

export function Masthead() {
  return (
    <header className="header">
      <div className="header-row">
        <h1 className="brand">
          Smart<span>Task</span>
        </h1>
      </div>
    </header>
  );
}
