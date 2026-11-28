type Strictness = "low" | "medium" | "high";

export interface DecisionContext {
  current_task: string;
  deadline_hours: number | null;
  page_category: string;
  page_title: string;
  strictness: Strictness;
}

function shortText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 160) : "";
}

function terms(value: string): Set<string> {
  return new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(
    (term) => term.length >= 3 && !/^(the|and|for|with|study|learn|review|watch|read)$/.test(term),
  ));
}

export function assessPage(url: URL, title: string, settings: Record<string, unknown>, now = Date.now()) {
  const pageTitle = shortText(title);
  const task = shortText(settings.current_task);
  const strictness = settings.strictness === "high" || settings.strictness === "low"
    ? settings.strictness : "medium";
  const deadline = typeof settings.deadline_at === "string" ? Date.parse(settings.deadline_at) : NaN;
  const hours = Number.isFinite(deadline) ? Math.ceil((deadline - now) / 3_600_000) : null;
  const hostname = url.hostname.replace(/^www\./, "");
  const video = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(hostname);
  const educational = /\b(lecture|tutorial|course|lesson|university|education)\b/i.test(pageTitle)
    || /(^|\.)(khanacademy\.org|coursera\.org|edx\.org)$/.test(hostname);
  const social = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|reddit\.com|x\.com)$/.test(hostname);
  const pageCategory = video ? (educational ? "educational video" : "video")
    : educational ? "education" : social ? "social media" : "unknown";
  const context: DecisionContext = {
    current_task: task,
    deadline_hours: hours === 0 ? 0 : hours,
    page_category: pageCategory,
    page_title: pageTitle,
    strictness,
  };
  const taskTerms = terms(task);
  const matches = [...terms(pageTitle)].filter((term) => taskTerms.has(term)).length;
  const focused = strictness === "high" || (strictness === "medium" && hours !== null && hours <= 24);
  const decision = !task ? "uncertain"
    : matches >= (focused ? Math.min(2, taskTerms.size || 1) : 1) && !social ? "relevant"
    : pageTitle && social && !matches && strictness !== "low" ? "distracting"
    : "uncertain";
  return { context, decision };
}

export async function assessTab(tabId: number, expectedUrl?: string) {
  const [tab, settings] = await Promise.all([
    chrome.tabs.get(tabId),
    chrome.storage.local.get(["current_task", "deadline_at", "strictness"]),
  ]);
  if (!tab.url || !/^https?:\/\//.test(tab.url) || (expectedUrl && tab.url !== expectedUrl)) return;
  return assessPage(new URL(tab.url), tab.status === "complete" ? tab.title ?? "" : "", settings);
}
