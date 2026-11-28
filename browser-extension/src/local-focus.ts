export type Strictness = "low" | "medium" | "high";
export type TaskSource = "google" | "notion";

export interface Task {
  id: string;
  title: string;
  deadline: string | null;
  completedAt: string | null;
  source?: TaskSource;
  sourceId?: string;
}

interface TaskList {
  items: Task[];
  activeId: string | null;
}

export interface FocusPreferences {
  strictness: Strictness;
  cloudEnabled: boolean;
  goalUnlockEnabled: boolean;
  dailyGoal: number;
  trackingEnabled: boolean;
  reminderMinutes: number;
}

const defaults: FocusPreferences = {
  strictness: "medium",
  cloudEnabled: false,
  goalUnlockEnabled: false,
  dailyGoal: 1,
  trackingEnabled: false,
  reminderMinutes: 0,
};

export const TASKS_KEY = "ontask_tasks";
export const TRACKING_KEY = "ontask_tracking";
const preferenceKeys = Object.keys(defaults);

interface DayTracking {
  day: string;
  totals: Record<string, number>;
}

export function localDay(timestamp = Date.now()): string {
  const date = new Date(timestamp);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

function normalizeDeadline(value: unknown): string | null {
  const date = typeof value === "string"
    ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59` : value)
    : NaN;
  return Number.isFinite(date) ? new Date(date).toISOString() : null;
}

function readTaskList(values: Record<string, unknown>): TaskList {
  if (values[TASKS_KEY]) return values[TASKS_KEY] as TaskList;
  const title = typeof values.current_task === "string" ? values.current_task.trim().slice(0, 160) : "";
  if (!title) return { items: [], activeId: null };
  const task = {
    id: "legacy",
    title,
    deadline: normalizeDeadline(values.deadline_at),
    completedAt: null,
  };
  return { items: [task], activeId: task.id };
}

export function completedToday(tasks: Task[], now = Date.now()): number {
  return tasks.filter((task) => task.completedAt && localDay(Date.parse(task.completedAt)) === localDay(now)).length;
}

export async function readFocus() {
  const values = await chrome.storage.local.get([
    TASKS_KEY, TRACKING_KEY, "current_task", "deadline_at", ...preferenceKeys,
  ]);
  const tasks = readTaskList(values);
  const tracking = values[TRACKING_KEY] as DayTracking | undefined;
  const preferences = { ...defaults };
  if (values.strictness === "low" || values.strictness === "high") preferences.strictness = values.strictness;
  preferences.cloudEnabled = values.cloudEnabled === true;
  preferences.goalUnlockEnabled = values.goalUnlockEnabled === true;
  preferences.trackingEnabled = values.trackingEnabled === true;
  if (Number.isInteger(values.dailyGoal) && values.dailyGoal >= 1 && values.dailyGoal <= 20) {
    preferences.dailyGoal = values.dailyGoal;
  }
  if ([5, 15, 30, 60].includes(values.reminderMinutes)) preferences.reminderMinutes = values.reminderMinutes;
  return {
    ...tasks,
    activeTask: tasks.items.find((task) => task.id === tasks.activeId && !task.completedAt),
    preferences,
    totals: tracking?.day === localDay() ? tracking.totals : {},
  };
}

export async function isGoalUnlocked(): Promise<boolean> {
  const { items, preferences } = await readFocus();
  return preferences.goalUnlockEnabled && completedToday(items) >= preferences.dailyGoal;
}

export async function saveFocusPreferences(preferences: FocusPreferences): Promise<void> {
  await chrome.storage.local.set(preferences);
}

async function updateTasks(update: (tasks: TaskList) => void): Promise<void> {
  await navigator.locks.request(TASKS_KEY, async () => {
    const values = await chrome.storage.local.get([TASKS_KEY, "current_task", "deadline_at"]);
    const tasks = readTaskList(values);
    update(tasks);
    const active = tasks.items.find((task) => task.id === tasks.activeId && !task.completedAt);
    await chrome.storage.local.set({
      [TASKS_KEY]: tasks,
      current_task: active?.title ?? "",
      deadline_at: active?.deadline ?? null,
    });
  });
}

export async function addTask(title: string, deadline: string | null): Promise<void> {
  const taskTitle = title.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!taskTitle) throw new Error("Enter a task title.");
  await updateTasks((tasks) => {
    const task = {
      id: crypto.randomUUID(),
      title: taskTitle,
      deadline: normalizeDeadline(deadline),
      completedAt: null,
    };
    tasks.items.push(task);
    tasks.activeId ??= task.id;
  });
}

export async function importTasks(
  source: TaskSource,
  incoming: Array<{ id: string; title: string; deadline: string | null }>,
): Promise<number> {
  let added = 0;
  await updateTasks((tasks) => {
    const knownIds = new Set(tasks.items.filter((task) => task.source === source).map((task) => task.sourceId));
    for (const entry of incoming) {
      if (knownIds.has(entry.id)) continue;
      const title = entry.title.trim().slice(0, 160);
      if (!title) continue;
      tasks.items.push({
        id: crypto.randomUUID(),
        title,
        deadline: normalizeDeadline(entry.deadline),
        completedAt: null,
        source,
        sourceId: entry.id,
      });
      knownIds.add(entry.id);
      added += 1;
    }
  });
  return added;
}

export function setActiveTask(id: string | null): Promise<void> {
  return updateTasks((tasks) => {
    if (id === null || tasks.items.some((task) => task.id === id && !task.completedAt)) tasks.activeId = id;
  });
}

export function completeTask(id: string): Promise<void> {
  return updateTasks((tasks) => {
    const task = tasks.items.find((item) => item.id === id);
    if (!task || task.completedAt) return;
    task.completedAt = new Date().toISOString();
    if (tasks.activeId === id) tasks.activeId = null;
  });
}

export function removeTask(id: string): Promise<void> {
  return updateTasks((tasks) => {
    tasks.items = tasks.items.filter((task) => task.id !== id);
    if (tasks.activeId === id) tasks.activeId = null;
  });
}
