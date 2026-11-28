import { classify } from "./classification.js";
import { assessTab } from "./decision-engine.js";
import { isGoalUnlocked } from "./local-focus.js";

const overrideDelay = 10_000;
const overrideLifetime = 10 * 60_000;
const blockLifetime = 5 * 60_000;

interface Visit {
  url: string;
  documentId?: string;
}

interface BlockState {
  url: string;
  expires: number;
  requestedAt?: number;
  overrideUntil?: number;
}

const visits = new Map<number, Visit>();
const blockKey = (tabId: number) => `ontask_contextual_block_${tabId}`;
const blockedPage = () => chrome.runtime.getURL("blocked.html?contextual=1");

async function blockState(tabId: number): Promise<BlockState | undefined> {
  const key = blockKey(tabId);
  return (await chrome.storage.session.get(key))[key] as BlockState | undefined;
}

async function overrideBlock(tabId: number) {
  const state = await blockState(tabId);
  const tab = await chrome.tabs.get(tabId);
  const now = Date.now();
  if (tab.url !== blockedPage() || !state || state.expires < now) return { status: "unavailable" };
  if (state.requestedAt === undefined) {
    await chrome.storage.session.set({ [blockKey(tabId)]: { ...state, requestedAt: now } });
    return { status: "wait", retryAfterMs: overrideDelay };
  }
  const remaining = state.requestedAt + overrideDelay - now;
  if (remaining > 0) return { status: "wait", retryAfterMs: remaining };
  await chrome.storage.session.set({ [blockKey(tabId)]: { ...state, overrideUntil: now + overrideLifetime } });
  if ((await chrome.tabs.get(tabId)).url !== blockedPage()) return { status: "unavailable" };
  await chrome.tabs.update(tabId, { url: state.url });
  return { status: "allowed" };
}

async function assessNavigation(tabId: number, url?: string) {
  const [assessment, settings, unlocked, tab] = await Promise.all([
    assessTab(tabId, url),
    chrome.storage.local.get("cloudEnabled"),
    isGoalUnlocked(),
    chrome.tabs.get(tabId),
  ]);
  if (!assessment || !tab.url || tab.incognito || (url && tab.url !== url)) return;
  const page = new URL(tab.url);
  const privateHost = /(^localhost$|\.(localhost|local)$|^[\d.]+$|^\[)/.test(page.hostname);
  const authHost = /^(accounts\.google\.com|api\.notion\.com)$|\.(amazoncognito\.com|execute-api\.[^.]+\.amazonaws\.com)$/.test(page.hostname);
  const { context, decision } = assessment;
  const active = Boolean(context.current_task) && context.strictness !== "low"
    && !unlocked && !privateHost && !authHost && !page.username && !page.password;
  const eligible = active && settings.cloudEnabled === true && decision === "uncertain" && Boolean(context.page_title);
  return { context, decision, active, eligible };
}

async function enforce(tabId: number, visit: Visit) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.incognito || tab.url !== visit.url || tab.status !== "complete") return;
  const url = new URL(visit.url);
  if (url.username || url.password) return;
  const assessment = await assessNavigation(tabId, visit.url);
  if (!assessment?.active || visits.get(tabId) !== visit) return;
  const previous = await blockState(tabId);
  if (previous?.url === visit.url && (previous.overrideUntil ?? 0) > Date.now()) return;
  let shouldBlock = assessment.decision === "distracting";
  if (assessment.eligible) {
    const result = await classify(url.hostname, assessment.context);
    const { strictness, deadline_hours } = assessment.context;
    const urgent = deadline_hours !== null && deadline_hours <= 24;
    const threshold = strictness === "high" || urgent ? 0.8 : 0.9;
    shouldBlock = result?.decision === "BLOCK" && result.confidence >= threshold;
  }
  if (!shouldBlock || visits.get(tabId) !== visit) return;

  const current = await assessNavigation(tabId, visit.url);
  if (!current?.active || current.decision !== assessment.decision
    || current.eligible !== assessment.eligible
    || JSON.stringify(current.context) !== JSON.stringify(assessment.context)) return;
  if (visits.get(tabId) !== visit) return;
  await chrome.storage.session.set({
    [blockKey(tabId)]: { url: visit.url, expires: Date.now() + blockLifetime } satisfies BlockState,
  });
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
  const latestTab = await chrome.tabs.get(tabId);
  if (visits.get(tabId) === visit && latestTab.url === visit.url && !latestTab.pendingUrl
    && frame?.url === visit.url && (!visit.documentId || frame.documentId === visit.documentId)) {
    await chrome.tabs.update(tabId, { url: blockedPage() });
  }
}

function onNavigation({ tabId, frameId, url, documentId, documentLifecycle }: {
  tabId: number;
  frameId: number;
  url: string;
  documentId?: string;
  documentLifecycle?: string;
}) {
  if (frameId !== 0 || (documentLifecycle && documentLifecycle !== "active")) return;
  const visit = { url, documentId };
  visits.set(tabId, visit);
  void enforce(tabId, visit).catch(() => {}).finally(() => {
    if (visits.get(tabId) === visit) visits.delete(tabId);
  });
}

export function registerBackground() {
  const webPages = { url: [{ schemes: ["https", "http"] }] };
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
    if (frameId === 0) visits.delete(tabId);
  });
  chrome.webNavigation.onCompleted.addListener(onNavigation, webPages);
  chrome.webNavigation.onHistoryStateUpdated.addListener(onNavigation, webPages);
  chrome.tabs.onRemoved.addListener((tabId) => {
    visits.delete(tabId);
    void chrome.storage.session.remove(blockKey(tabId)).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "ontask:override-block" && sender.url === blockedPage() && sender.tab?.id !== undefined) {
      void overrideBlock(sender.tab.id).then(respond, () => respond({ status: "unavailable" }));
      return true;
    }
    if (!sender.url?.startsWith(chrome.runtime.getURL("/")) || !Number.isInteger(message?.tabId)) return;
    if (message.type === "ontask:assess-tab") {
      void assessTab(message.tabId).then((assessment) => respond(assessment ?? null), () => respond(null));
      return true;
    }
    if (message.type === "ontask:inspect-classification") {
      void assessNavigation(message.tabId).then(
        (assessment) => respond(assessment ? { context: assessment.context, eligible: assessment.eligible } : null),
        () => respond(null),
      );
      return true;
    }
  });
}
