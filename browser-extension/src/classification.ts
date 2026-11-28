import type { DecisionContext } from "./decision-engine.js";
import { getAccessToken, getApiBaseUrl } from "./provider-client.js";

type Classification = { decision: "ALLOW" | "BLOCK" | "UNCERTAIN"; confidence: number };
type CachedDecision = Classification & { expires: number };

const cacheKey = "ontask_classification_cache";
const pending = new Map<string, Promise<Classification | undefined>>();
const cacheLifetime = 15 * 60_000;
let cache: Promise<Map<string, CachedDecision>> | undefined;

function loadCache() {
  cache ??= chrome.storage.session.get(cacheKey).then(
    (data) => new Map<string, CachedDecision>(data[cacheKey] ?? []),
    () => new Map<string, CachedDecision>(),
  );
  return cache;
}

async function requestClassification(endpoint: URL, context: DecisionContext, token: string) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(context),
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(24_000),
  });
  if (!response.ok) return;
  const data: unknown = await response.json();
  if (typeof data !== "object" || data === null) return;
  const { decision, confidence } = data as Partial<Classification>;
  if ((decision === "BLOCK" || decision === "ALLOW" || decision === "UNCERTAIN")
    && typeof confidence === "number" && confidence >= 0 && confidence <= 1) {
    return { decision, confidence };
  }
}

export async function classify(hostname: string, context: DecisionContext) {
  const base = getApiBaseUrl();
  if (!base) return;
  const endpoint = new URL(base.replace(/\/$/, "") + "/classify");
  if (endpoint.protocol !== "https:") return;
  const token = await getAccessToken().catch(() => undefined);
  if (!token) return;
  const input = new TextEncoder().encode(JSON.stringify([endpoint.href, hostname, context]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  const key = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const decisions = await loadCache();
  const cached = decisions.get(key);
  if (cached && cached.expires > Date.now()) return cached;
  decisions.delete(key);
  const existing = pending.get(key);
  if (existing || pending.size >= 3) return existing;
  const request = requestClassification(endpoint, context, token).then((result) => {
    if (result) {
      const oldest = decisions.keys().next();
      if (decisions.size >= 100 && !oldest.done) decisions.delete(oldest.value);
      decisions.set(key, { ...result, expires: Date.now() + cacheLifetime });
      void chrome.storage.session.set({ [cacheKey]: [...decisions] }).catch(() => {});
    }
    return result;
  }).catch(() => undefined).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
