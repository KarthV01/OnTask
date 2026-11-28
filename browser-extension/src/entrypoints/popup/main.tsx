import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { DecisionContext } from "../../decision-engine.js";
import { completeTask, completedToday, setActiveTask } from "../../local-focus.js";
import { getSites } from "../../rules.js";
import { formatDeadline, formatFocusTime, useFocus } from "../../ui/focus.js";
import "../../ui/styles.css";

interface Inspection {
  context: DecisionContext;
  eligible: boolean;
}

function InspectTab() {
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function inspect() {
    setBusy(true);
    setInspection(null);
    setMessage("");
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const result = tab?.id === undefined ? null : await chrome.runtime.sendMessage({
        type: "ontask:inspect-classification",
        tabId: tab.id,
      }) as Inspection | null;
      if (result?.context) setInspection(result);
      else setMessage("Open a web page to inspect its classification context.");
    } catch {
      setMessage("Could not inspect this tab.");
    } finally {
      setBusy(false);
    }
  }
  const context = inspection?.context;
  return (
    <details className="panel small">
      <summary>Inspect this tab</summary>
      <div className="stack">
        <button type="button" className="secondary" onClick={() => void inspect()} disabled={busy}>
          {busy ? "Inspecting…" : "Show classification context"}
        </button>
        {context && <dl className="inspection">
          <div><dt>Current task</dt><dd>{context.current_task || "—"}</dd></div>
          <div><dt>Deadline in hours</dt><dd>{context.deadline_hours ?? "—"}</dd></div>
          <div><dt>Page category</dt><dd>{context.page_category || "—"}</dd></div>
          <div><dt>Page title</dt><dd>{context.page_title || "—"}</dd></div>
          <div><dt>Strictness</dt><dd>{context.strictness}</dd></div>
        </dl>}
        {inspection && <p className="muted">
          {inspection.eligible ? "Eligible for cloud classification." : "Cloud classification is inactive for this page."}
        </p>}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}

function Popup() {
  const { focus, error } = useFocus();
  const [blockCount, setBlockCount] = useState<number>();
  const [message, setMessage] = useState("");
  useEffect(() => {
    void getSites().then((sites) => setBlockCount(sites.length), () => setMessage("Could not load the block list."));
  }, []);

  async function run(action: () => Promise<void>) {
    setMessage("");
    try {
      await action();
    } catch {
      setMessage("Could not update OnTask. Try again.");
    }
  }

  const task = focus?.activeTask;
  const openTasks = focus?.items.filter((item) => !item.completedAt) ?? [];
  const completed = focus ? completedToday(focus.items) : 0;
  return (
    <main className="popup stack">
      <header className="masthead">
        <strong>OnTask</strong>
        <button type="button" className="secondary" onClick={() => void run(async () => {
          await chrome.runtime.openOptionsPage();
          window.close();
        })}>Settings</button>
      </header>
      <section className="panel stack" aria-labelledby="current-task">
        <h2 id="current-task">Current task</h2>
        {focus && openTasks.length > 0 && <select aria-label="Current task" value={task?.id ?? ""}
          onChange={(event) => void run(() => setActiveTask(event.target.value || null))}>
          <option value="">No active task</option>
          {openTasks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>}
        {focus && openTasks.length === 0 && <p className="muted">Add a task in Settings to get started.</p>}
        {task?.deadline && <p className="small muted">Due {formatDeadline(task.deadline)}</p>}
        {task && focus?.preferences.trackingEnabled && <p className="small muted">
          Focus time today · {formatFocusTime(focus.totals[task.id])}
        </p>}
        {task && <button type="button" onClick={() => void run(() => completeTask(task.id))}>Mark complete</button>}
        {focus?.preferences.goalUnlockEnabled && <p className="small muted">
          Daily goal · {completed} / {focus.preferences.dailyGoal} tasks complete
        </p>}
      </section>
      <InspectTab />
      {blockCount !== undefined && <p className="small muted">
        {blockCount} {blockCount === 1 ? "domain" : "domains"} on your block list
      </p>}
      {(error || message) && <p className="error small" role="status">{error || message}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Popup />);
