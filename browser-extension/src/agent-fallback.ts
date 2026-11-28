import { runHardCheck } from "./hard-check.js";
import type { DecisionContext } from "./decision-engine.js";

export async function checkNavigation(
  url: string,
  check = runHardCheck,
  getContext?: () => Promise<DecisionContext | undefined>,
): Promise<string | undefined> {
  const page = new URL(url);
  if (page.protocol !== "https:" && page.protocol !== "http:") return;

  if (await check(page.hostname) !== "failed") return;

  const { agentUrl, agentToken } = await chrome.storage.local.get(["agentUrl", "agentToken"]);
  if (agentUrl === undefined && agentToken === undefined) return;
  if (typeof agentUrl !== "string" || typeof agentToken !== "string"
    || !/^https:\/\/[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws\/?$/.test(agentUrl)
    || !/^[A-Za-z0-9_-]{32,}$/.test(agentToken)) {
    throw new Error("Configure the OnTask Lambda URL and invocation token.");
  }

  const context = await getContext?.();
  if (getContext && !context) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28_000);
  try {
    const response = await fetch(agentUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${agentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ hardCheck: "failed", hostname: page.hostname, context }),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`OnTask Lambda returned HTTP ${response.status}.`);

    const { result } = await response.json();
    if (typeof result !== "string") throw new Error("OnTask Lambda returned an invalid result.");
    return result;
  } finally {
    clearTimeout(timer);
  }
}
