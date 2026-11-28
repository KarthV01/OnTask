import { localDay, readFocus, TASKS_KEY, TRACKING_KEY } from "./local-focus.js";

const alarmName = "ontask:focus";
const anchorKey = "ontask_tracking_anchor";
const remindersKey = "ontask_due_reminders";
const notificationIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAfklEQVR4nO3UUQqAIBCEYQ/TUbpD9z/JBEEQmM7MxlLBLj7q/72obdnW1NUKKKCAfwEAEgEckwXgnBQAl1GB26207gGKQesEmBtKnQOjk2JdAvrzen12i0YVq06uad9y6/wdYDxKXXpoT+rqSw7Xja8iVv8YYP1RNhBeBbwP7EuV2iidT0Y1AAAAAElFTkSuQmCC";

interface Anchor {
  taskId: string;
  started: number;
}

async function recordFocusTime(focus: Awaited<ReturnType<typeof readFocus>>, now: number) {
  const saved = await chrome.storage.session.get(anchorKey);
  const previous = saved[anchorKey] as Anchor | undefined;
  if (focus.preferences.trackingEnabled && previous && now - previous.started <= 90_000) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    const elapsed = now - Math.max(date.getTime(), previous.started);
    if (elapsed > 0) {
      focus.totals[previous.taskId] = (focus.totals[previous.taskId] ?? 0) + elapsed;
      await chrome.storage.local.set({ [TRACKING_KEY]: { day: localDay(now), totals: focus.totals } });
    }
  }

  if (focus.preferences.trackingEnabled && focus.activeTask) {
    const [window, activity] = await Promise.all([chrome.windows.getLastFocused(), chrome.idle.queryState(60)]);
    if (window.focused && activity === "active") {
      await chrome.storage.session.set({ [anchorKey]: { taskId: focus.activeTask.id, started: now } });
      return;
    }
  }
  if (previous) await chrome.storage.session.remove(anchorKey);
}

async function sendDueReminders(focus: Awaited<ReturnType<typeof readFocus>>, now: number) {
  if (!focus.preferences.reminderMinutes) return;
  const stored = await chrome.storage.local.get(remindersKey);
  const previous = (stored[remindersKey] ?? {}) as Record<string, string>;
  const shown: Record<string, string> = {};
  for (const task of focus.items) {
    if (!task.deadline || task.completedAt) continue;
    const remaining = Date.parse(task.deadline) - now;
    if (remaining <= 0) continue;
    if (previous[task.id] === task.deadline) {
      shown[task.id] = task.deadline;
      continue;
    }
    if (remaining > focus.preferences.reminderMinutes * 60_000) continue;
    await chrome.notifications.create(`ontask:due:${task.id}`, {
      type: "basic",
      iconUrl: notificationIcon,
      title: "OnTask deadline",
      message: `${task.title} is due in ${Math.ceil(remaining / 60_000)} min.`,
    });
    shown[task.id] = task.deadline;
    await chrome.storage.local.set({ [remindersKey]: { ...previous, ...shown } });
  }
  if (Object.keys(previous).some((id) => !(id in shown))) {
    await chrome.storage.local.set({ [remindersKey]: shown });
  }
}

export function registerFocusLifecycle(): void {
  let pending = Promise.resolve();
  const reconcile = () => {
    pending = pending.then(async () => {
      const now = Date.now();
      const focus = await readFocus();
      const hasUpcomingDeadline = focus.items.some((task) => (
        !task.completedAt && task.deadline && Date.parse(task.deadline) > now
      ));
      const needsAlarm = (focus.preferences.trackingEnabled && Boolean(focus.activeTask))
        || (focus.preferences.reminderMinutes > 0 && hasUpcomingDeadline);
      const alarm = await chrome.alarms.get(alarmName);
      if (needsAlarm && !alarm) await chrome.alarms.create(alarmName, { periodInMinutes: 1 });
      if (!needsAlarm && alarm) await chrome.alarms.clear(alarmName);
      const results = await Promise.allSettled([recordFocusTime(focus, now), sendDueReminders(focus, now)]);
      for (const result of results) {
        if (result.status === "rejected") console.warn("OnTask focus update could not complete.", result.reason);
      }
    }).catch((error: unknown) => console.warn("OnTask focus update could not complete.", error));
  };

  chrome.runtime.onStartup.addListener(reconcile);
  chrome.runtime.onInstalled.addListener(reconcile);
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === alarmName) reconcile();
  });
  chrome.windows.onFocusChanged.addListener(reconcile);
  chrome.idle.setDetectionInterval(60);
  chrome.idle.onStateChanged.addListener(reconcile);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (TASKS_KEY in changes || "trackingEnabled" in changes || "reminderMinutes" in changes)) {
      reconcile();
    }
  });
}
