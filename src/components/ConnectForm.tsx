'use client';

import { useEffect, useRef, useState } from 'react';
import { normalizeDatabaseId, saveConfig, validateToken, type NotionConfig } from '../lib/config.ts';
import { checkDatabase, describeNotionError, notionErrorCode } from '../lib/notion.ts';
import { REQUIRED_PROPERTIES, type SchemaProblem } from '../lib/notion-mapping.ts';

/** The same steps in more detail, for someone doing this for the first time. */
const SETUP_GUIDE = 'https://github.com/itaigree/smartask#with-notion';

type Field = 'token' | 'database';
/** What went wrong, and under which field it is shown; null when it is about neither. */
interface Problem {
  field: Field | null;
  text: string;
  /** What to put right in a database that was found but is not ready. */
  fixes?: SchemaProblem[];
}

/** Which field a refusal from Notion is about. */
function problemOf(error: unknown): Problem {
  const code = notionErrorCode(error);
  const text = describeNotionError(error);
  if (code === 'unauthorized') return { field: 'token', text };
  // A plain Error is getDataSourceId's own: the link was to something else.
  const aboutLink = code === 'object_not_found' || code === 'validation_error'
    || (error instanceof Error && error.name === 'Error');
  return { field: aboutLink ? 'database' : null, text };
}

function Fix({ name, type, found, taken }: SchemaProblem) {
  if (!found) {
    return <>Add a property named <strong>{name}</strong>, of type {type}.</>;
  }
  if (taken) {
    return (
      <>
        Rename your {taken} property <strong>{name}</strong> to something else, then rename{' '}
        <strong><bdi>{found.name}</bdi></strong> to <strong>{name}</strong>.
      </>
    );
  }
  if (found.name !== name) {
    return <>Rename <strong><bdi>{found.name}</bdi></strong> to <strong>{name}</strong>.</>;
  }
  return <>Make <strong>{name}</strong> a {type} property. It is a {found.type} one now.</>;
}

/**
 * Setting up Notion, from an account with nothing in it to a connected app.
 * The database is read once before the form is left, so whatever is missing is
 * said here, beside the steps, with everything typed still in place.
 *
 * It says plainly where the credentials are stored, because the honest answer
 * is "on your device, readable by anything else on this domain".
 */
export default function ConnectForm({
  onConnected,
  onBack,
}: {
  onConnected: (c: NotionConfig) => void;
  /** Return to the storage choice, for someone who would rather not use Notion. */
  onBack?: () => void;
}) {
  const [token, setToken] = useState('');
  const [databaseId, setDatabaseId] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [checking, setChecking] = useState(false);
  const tokenRef = useRef<HTMLInputElement>(null);
  const databaseRef = useRef<HTMLInputElement>(null);

  /** False once the form is left: an answer that comes after that connects nothing. */
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  function show(found: Problem) {
    setProblem(found);
    if (found.field) (found.field === 'token' ? tokenRef : databaseRef).current?.focus();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (checking) return;

    const cleanToken = validateToken(token);
    if (!cleanToken) {
      show({
        field: 'token',
        text: 'Paste the Internal Integration Secret — it should have no spaces in it.',
      });
      return;
    }

    const cleanId = normalizeDatabaseId(databaseId);
    if (!cleanId) {
      show({ field: 'database', text: 'That does not look like a Notion database link or id.' });
      return;
    }

    const config = { token: cleanToken, databaseId: cleanId };
    setProblem(null);
    setChecking(true);
    let found: Problem | null = null;
    try {
      const fixes = await checkDatabase(config);
      if (fixes.length) {
        found = {
          field: 'database',
          text: 'The app can see that database, but it is not ready yet. In Notion:',
          fixes,
        };
      }
    } catch (error) {
      found = problemOf(error);
    }
    if (!open.current) return;
    setChecking(false);

    if (!found && !saveConfig(config)) {
      found = {
        field: null,
        text:
          'This browser will not let the app save anything. Private browsing mode usually ' +
          'causes this — try a normal window.',
      };
    }
    if (found) show(found);
    else onConnected(config);
  }

  const flawed = (field: Field, hint: string) =>
    problem?.field === field
      ? { 'aria-invalid': true, 'aria-describedby': `${hint} connect-problem` }
      : { 'aria-describedby': hint };
  const problemUnder = (field: Field | null) =>
    problem?.field === field && (
      <div className="note bad" role="alert" id="connect-problem">
        {problem.text}
        {problem.fixes && (
          <>
            <ul>
              {problem.fixes.map((fix) => (
                <li key={fix.name}>
                  <Fix {...fix} />
                </li>
              ))}
            </ul>
            Then tap Connect again.
          </>
        )}
      </div>
    );

  return (
    <div className="setup">
      <div className="panel-head">
        <h2>Connect your Notion</h2>
        {onBack && (
          <button type="button" className="icon-button" onClick={onBack}>
            back
          </button>
        )}
      </div>
      <p>
        SmartTask keeps every task in your own Notion database. Nothing is stored anywhere
        else, and there is no server in between. You set it up once, in three steps. The{' '}
        <a href={SETUP_GUIDE} target="_blank" rel="noreferrer">
          setup guide ↗
        </a>{' '}
        goes through them in more detail.
      </p>

      <form onSubmit={(event) => void submit(event)} className="connect-form">
        <ol>
          <li>
            <h3>Create an integration</h3>
            <p id="token-hint">
              It is what lets the app into your Notion. Make a new one at{' '}
              <a href="https://www.notion.so/my-integrations" target="_blank" rel="noreferrer">
                notion.so/my-integrations
              </a>{' '}
              and copy its secret.
            </p>
            <label htmlFor="token">Internal Integration Secret</label>
            <input
              id="token"
              ref={tokenRef}
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setProblem(null);
              }}
              readOnly={checking}
              placeholder="ntn_…"
              autoComplete="off"
              spellCheck={false}
              {...flawed('token', 'token-hint')}
            />
            {problemUnder('token')}
          </li>

          <li>
            <h3>Make a tasks database</h3>
            <p>
              In Notion, create a database with these {REQUIRED_PROPERTIES.length} properties. The
              names and types must match exactly.
            </p>
            <dl className="properties">
              {REQUIRED_PROPERTIES.map(({ name, type }) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{type}</dd>
                </div>
              ))}
            </dl>
            <p>
              <strong>Status</strong> has to be a Select too, not Notion&rsquo;s own Status type.
            </p>
          </li>

          <li>
            <h3>Connect the two</h3>
            <p id="database-hint">
              Open the database in Notion, then <strong>••• → Connections</strong>, and add your
              integration — otherwise it cannot see the database. Then copy the database&rsquo;s
              link and paste all of it here.
            </p>
            <label htmlFor="database">Database link or id</label>
            <input
              id="database"
              ref={databaseRef}
              type="text"
              value={databaseId}
              onChange={(e) => {
                setDatabaseId(e.target.value);
                setProblem(null);
              }}
              readOnly={checking}
              placeholder="https://notion.so/… or 0a8fbd62…"
              autoComplete="off"
              spellCheck={false}
              {...flawed('database', 'database-hint')}
            />
            {problemUnder('database')}
          </li>
        </ol>

        {problemUnder(null)}
        {/* Not `disabled`: that would drop the focus, and the answer is a moment away. */}
        <button type="submit" className="primary-button" aria-disabled={checking}>
          {checking ? 'Checking…' : 'Connect'}
        </button>
        <p className="field-hint" role="status">
          {checking
            ? 'Reading your database in Notion…'
            : 'The app first checks that it can read the database. That changes nothing in Notion.'}
        </p>
      </form>

      <div className="disclosure">
        <h3>Where your token is kept</h3>
        <p>
          In this browser&rsquo;s local storage, on this device only. It is never sent anywhere
          except Notion, and it is not part of the app&rsquo;s code.
        </p>
        <p>
          Local storage belongs to the whole domain, not just this app. On a shared domain such
          as <code>github.io</code>, another site you host there could read it. Use a browser you
          trust. On a shared device, tap <strong>⏻</strong> at the top of your task list when you
          are done, to forget the token.
        </p>
      </div>
    </div>
  );
}
