import { type FormEvent, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  addTask, completeTask, completedToday, type FocusPreferences, importTasks, removeTask,
  saveFocusPreferences, setActiveTask, type TaskSource,
} from "../../local-focus.js";
import {
  connectProvider, disconnectProvider, getAccessToken, getApiBaseUrl, getConnections,
  importProviderTasks, signIn, signOut,
} from "../../provider-client.js";
import { getSites, parseSites, saveSites } from "../../rules.js";
import { formatDeadline, formatFocusTime, useFocus } from "../../ui/focus.js";
import "../../ui/styles.css";

type Focus = NonNullable<ReturnType<typeof useFocus>["focus"]>;

function Tasks({ focus }: { focus: Focus }) {
  const [title, setTitle] = useState("");
  const [deadline, setDeadline] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update tasks.");
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await addTask(title, deadline || null);
      setTitle("");
      setDeadline("");
    });
  }

  return (
    <section className="panel stack" aria-labelledby="tasks-heading">
      <h2 id="tasks-heading">Tasks</h2>
      <form className="stack" onSubmit={submit}>
        <label>Task title
          <input value={title} required maxLength={160} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label>Deadline (optional)
          <input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
        </label>
        <div><button type="submit" disabled={busy}>Add task</button></div>
      </form>
      <ul className="task-list">
        {focus.items.map((task) => {
          const active = focus.activeId === task.id;
          return <li key={task.id} className="task">
            <div>
              <h3 className="task-title">{task.title}</h3>
              <p className="small muted">
                {task.completedAt ? "Complete" : active ? "Current task" : "Open"}
                {task.deadline && ` · Due ${formatDeadline(task.deadline)}`}
              </p>
              {focus.preferences.trackingEnabled && <p className="small muted">
                Focus time today · {formatFocusTime(focus.totals[task.id])}
              </p>}
            </div>
            <div className="row">
              {!task.completedAt && <button type="button" className="secondary" disabled={busy}
                onClick={() => void run(() => setActiveTask(active ? null : task.id))}>
                {active ? "Stop focus" : "Focus"}
              </button>}
              {!task.completedAt && <button type="button" className="secondary" disabled={busy}
                onClick={() => void run(() => completeTask(task.id))}>Complete</button>}
              <button type="button" className="secondary" disabled={busy} aria-label={`Remove ${task.title}`}
                onClick={() => void run(() => removeTask(task.id))}>Remove</button>
            </div>
          </li>;
        })}
      </ul>
      {message && <p className="error small" role="status">{message}</p>}
    </section>
  );
}

function BlockList() {
  const [sites, setSites] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void getSites().then((domains) => {
      setSites(domains.join("\n"));
      setReady(true);
    }, () => setMessage("Could not load the block list. Reload to try again."));
  }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const domains = parseSites(sites);
      await saveSites(domains);
      setSites(domains.join("\n"));
      setMessage(domains.length ? "Block list saved." : "Block list cleared.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the block list.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel stack" aria-labelledby="block-list-heading">
      <h2 id="block-list-heading">Site block list</h2>
      <form className="stack" onSubmit={(event) => void save(event)}>
        <label>Blocked domains
          <textarea rows={7} value={sites} onChange={(event) => setSites(event.target.value)}
            disabled={!ready || busy} aria-describedby="block-list-help" />
        </label>
        <p id="block-list-help" className="small muted">Enter one domain per line. A block covers the domain and its subdomains.</p>
        <div><button type="submit" disabled={!ready || busy}>Save block list</button></div>
        <p className="status" role="status">{message}</p>
      </form>
    </section>
  );
}

function Preferences({ focus }: { focus: Focus }) {
  const [preferences, setPreferences] = useState(focus.preferences);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const configured = Boolean(getApiBaseUrl());
  const completed = completedToday(focus.items);
  function update<Key extends keyof FocusPreferences>(key: Key, value: FocusPreferences[Key]) {
    setPreferences((old) => ({ ...old, [key]: value }));
    setMessage("");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await saveFocusPreferences({ ...preferences, cloudEnabled: configured && preferences.cloudEnabled });
      setMessage("Preferences saved.");
    } catch {
      setMessage("Could not save preferences.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel stack" aria-labelledby="preferences-heading">
      <h2 id="preferences-heading">Focus and privacy</h2>
      <form className="stack" onSubmit={(event) => void save(event)}>
        <label>Strictness
          <select value={preferences.strictness}
            onChange={(event) => update("strictness", event.target.value as FocusPreferences["strictness"])}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={preferences.goalUnlockEnabled}
            onChange={(event) => update("goalUnlockEnabled", event.target.checked)} />
          Unlock contextual blocks after the daily goal
        </label>
        {preferences.goalUnlockEnabled && <>
          <label>Tasks to complete each day
            <input type="number" min={1} max={20} required value={preferences.dailyGoal || ""}
              onChange={(event) => update("dailyGoal", Number(event.target.value))} />
          </label>
          <p className="small muted">{completed} completed today. Your site block list stays active.</p>
        </>}
        <label className="check">
          <input type="checkbox" checked={preferences.trackingEnabled}
            onChange={(event) => update("trackingEnabled", event.target.checked)} />
          Track focus time on this device
        </label>
        <p className="small muted">Counts time for the current task while this browser is focused and you’re active.</p>
        <label>Deadline reminders
          <select value={preferences.reminderMinutes}
            onChange={(event) => update("reminderMinutes", Number(event.target.value))}>
            <option value={0}>Off</option>
            {[5, 15, 30, 60].map((minutes) => <option value={minutes} key={minutes}>{minutes} minutes before due</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={configured && preferences.cloudEnabled} disabled={!configured}
            onChange={(event) => update("cloudEnabled", event.target.checked)} />
          Use cloud classification when local checks are inconclusive
        </label>
        <p className="small muted">{configured
          ? "Requires sign-in. Eligible checks can send the current task, hours until its deadline, page category, page title, and strictness."
          : "This build runs classification on this device. Cloud classification requires a configured OnTask service."}</p>
        <div><button type="submit" disabled={busy}>Save preferences</button></div>
        <p className="status" role="status">{message}</p>
      </form>
    </section>
  );
}

const providers = { google: "Google Calendar", notion: "Notion" } as const;
const emptyConnections = { google: false, notion: false };

function Integrations() {
  const [signedIn, setSignedIn] = useState(false);
  const [connections, setConnections] = useState(emptyConnections);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const configured = Boolean(getApiBaseUrl());
  async function refresh() {
    const token = await getAccessToken();
    setSignedIn(Boolean(token));
    setConnections(token ? await getConnections() : emptyConnections);
  }
  useEffect(() => {
    if (!configured) return;
    void refresh().catch(() => setMessage("Could not load integration status."))
      .finally(() => setBusy(false));
  }, [configured]);
  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch {
      setMessage(failure);
    } finally {
      setBusy(false);
    }
  }
  async function importFrom(provider: TaskSource) {
    const count = await importTasks(provider, await importProviderTasks(provider));
    setMessage(count ? `Imported ${count} ${count === 1 ? "task" : "tasks"}.` : "No new tasks to import.");
  }
  return (
    <section className="panel stack" aria-labelledby="integrations-heading">
      <h2 id="integrations-heading">Accounts and integrations</h2>
      {!configured && <p className="small muted">Account sign-in and task imports require a configured OnTask service.</p>}
      {configured && <>
        <div className="row">
          {signedIn
            ? <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () => {
              try {
                await signOut();
              } finally {
                await refresh();
              }
            }, "Could not confirm sign-out with OnTask.")}>Sign out</button>
            : <button type="button" disabled={busy} onClick={() => void run(async () => {
              await signIn();
              await refresh();
            }, "Could not sign in.")}>Sign in to OnTask</button>}
        </div>
        {signedIn && (Object.keys(providers) as TaskSource[]).map((provider) => <div key={provider} className="task">
          <div>
            <h3>{providers[provider]}</h3>
            <p className="small muted">{connections[provider] ? "Connected" : "Disconnected"}</p>
          </div>
          <div className="row">
            {connections[provider] && <button type="button" disabled={busy}
              onClick={() => void run(() => importFrom(provider), "Could not import tasks.")}>Import tasks</button>}
            <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () => {
              if (connections[provider]) await disconnectProvider(provider);
              else await connectProvider(provider);
              await refresh();
            }, `Could not update the ${providers[provider]} connection.`)}>
              {connections[provider] ? "Disconnect" : "Connect"}
            </button>
          </div>
        </div>)}
      </>}
      {message && <p className="status" role="status">{message}</p>}
    </section>
  );
}

function Settings() {
  const { focus, error } = useFocus();
  return (
    <main className="page">
      <header className="masthead">
        <div><h1>OnTask settings</h1></div>
      </header>
      {error && <p className="error" role="status">{error}</p>}
      <div className="grid">
        {focus && <Tasks focus={focus} />}
        <BlockList />
        {focus && <Preferences focus={focus} />}
        <Integrations />
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Settings />);
