import { browser } from "wxt/browser";

export type Provider = "google" | "notion";

export interface ImportedTask {
  id: string;
  title: string;
  deadline: string | null;
}

interface Session {
  id: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

interface CognitoTokens {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

const sessionKey = "ontask_cognito_session";
const sessionLock = "ontask_cognito_session";
const authorizationHosts: Record<Provider, string> = {
  google: "accounts.google.com",
  notion: "api.notion.com",
};

function httpsUrl(value: string | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch {
    return;
  }
}

export function getApiBaseUrl(): string | undefined {
  return httpsUrl(import.meta.env.VITE_ONTASK_API_URL)?.href.replace(/\/$/, "");
}

function cognitoConfig() {
  const value: string | undefined = import.meta.env.VITE_ONTASK_COGNITO_DOMAIN;
  const domain = httpsUrl(value && (value.includes("://") ? value : "https://" + value));
  const clientId: string | undefined = import.meta.env.VITE_ONTASK_COGNITO_CLIENT_ID;
  if (!domain || domain.pathname !== "/" || !clientId || !getApiBaseUrl()) {
    throw new Error("OnTask cloud sign-in is not configured in this build.");
  }
  return { domain, clientId, redirectUri: browser.identity.getRedirectURL("ontask-auth") };
}

async function readSession(): Promise<Session | undefined> {
  const values = await browser.storage.session.get(sessionKey);
  return values[sessionKey] as Session | undefined;
}

function saveSession(tokens: CognitoTokens, refreshToken: string, id: string): Promise<void> {
  return browser.storage.session.set({
    [sessionKey]: {
      id,
      accessToken: tokens.access_token,
      refreshToken,
      expiresAt: Date.now() + tokens.expires_in * 1000,
    } satisfies Session,
  });
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function nonce(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function tokenRequest(domain: URL, values: Record<string, string>): Promise<CognitoTokens | undefined> {
  const response = await fetch(new URL("/oauth2/token", domain), {
    method: "POST",
    body: new URLSearchParams(values),
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  const data = await response.json();
  if (!response.ok) {
    if (data?.error === "invalid_grant") return;
    throw new Error("OnTask cloud sign-in could not be completed.");
  }
  if (typeof data?.access_token !== "string" || !data.access_token
    || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new Error("OnTask cloud sign-in returned an invalid response.");
  }
  return data as CognitoTokens;
}

async function openFlow(url: URL, redirectUri: string): Promise<URL> {
  const returned = await browser.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  const expected = new URL(redirectUri);
  const actual = returned ? new URL(returned) : undefined;
  if (!actual || actual.origin !== expected.origin || actual.pathname !== expected.pathname || actual.hash) {
    throw new Error("Authorization ended before the expected redirect.");
  }
  return actual;
}

export async function signIn(): Promise<void> {
  const { domain, clientId, redirectUri } = cognitoConfig();
  const verifier = nonce();
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const state = nonce();
  const authorize = new URL("/oauth2/authorize", domain);
  authorize.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  const returned = await openFlow(authorize, redirectUri);
  const code = returned.searchParams.get("code");
  if (returned.searchParams.get("state") !== state || !code || returned.searchParams.has("error")) {
    throw new Error("OnTask cloud sign-in was canceled or expired.");
  }
  const tokens = await tokenRequest(domain, {
    client_id: clientId,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
  });
  if (!tokens?.refresh_token) throw new Error("OnTask cloud sign-in did not establish a session.");
  const refreshToken = tokens.refresh_token;
  await navigator.locks.request(sessionLock, () => saveSession(tokens, refreshToken, nonce()));
}

export async function signOut(): Promise<void> {
  const session = await navigator.locks.request(sessionLock, async () => {
    const session = await readSession();
    await browser.storage.session.remove(sessionKey);
    return session;
  });
  if (!session) return;
  const { domain, clientId, redirectUri } = cognitoConfig();
  const revoke = fetch(new URL("/oauth2/revoke", domain), {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, token: session.refreshToken }),
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  const logout = new URL("/logout", domain);
  logout.search = new URLSearchParams({ client_id: clientId, logout_uri: redirectUri }).toString();
  const [revocation, hostedLogout] = await Promise.allSettled([revoke, openFlow(logout, redirectUri)]);
  if (revocation.status === "rejected" || !revocation.value.ok || hostedLogout.status === "rejected") {
    throw new Error("Signed out in this extension. Cognito sign-out could not be confirmed.");
  }
}

async function currentSession(): Promise<Session | undefined> {
  const session = await readSession();
  if (!session || session.expiresAt > Date.now() + 30_000) return session;
  return navigator.locks.request(sessionLock, async () => {
    const current = await readSession();
    if (!current || current.expiresAt > Date.now() + 30_000) return current;
    const { domain, clientId } = cognitoConfig();
    const tokens = await tokenRequest(domain, {
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: current.refreshToken,
    });
    if (!tokens) {
      await browser.storage.session.remove(sessionKey);
      return;
    }
    await saveSession(tokens, tokens.refresh_token ?? current.refreshToken, current.id);
    return readSession();
  });
}

export async function getAccessToken(): Promise<string | undefined> {
  return (await currentSession())?.accessToken;
}

async function api<T>(path: string, method = "GET", body?: object, sessionId?: string): Promise<T> {
  const base = getApiBaseUrl();
  if (!base) throw new Error("OnTask cloud is not configured in this build.");
  const session = await currentSession();
  if (!session || (sessionId && sessionId !== session.id)) throw new Error("Sign in to OnTask first.");
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: "Bearer " + session.accessToken,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(28_000),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data?.error === "string" ? data.error : "The OnTask integration request failed.");
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export function getConnections(): Promise<Record<Provider, boolean>> {
  return api("/integrations");
}

export async function connectProvider(provider: Provider): Promise<void> {
  const session = await currentSession();
  if (!session) throw new Error("Sign in to OnTask first.");
  const path = "/integrations/" + provider;
  const { authorizationUrl } = await api<{ authorizationUrl: string }>(path + "/connect", "POST", undefined, session.id);
  const authorize = httpsUrl(authorizationUrl?.split("?")[0]) && new URL(authorizationUrl);
  if (!authorize || authorize.hostname !== authorizationHosts[provider]) {
    throw new Error("The integration returned an invalid authorization URL.");
  }
  const returned = await openFlow(authorize, browser.identity.getRedirectURL("integration"));
  const receipt = returned.searchParams.get("receipt");
  if (returned.searchParams.has("error") || !receipt || !/^[a-zA-Z0-9_-]{43}$/.test(receipt)) {
    throw new Error("The provider did not complete authorization. Connect again.");
  }
  await api(path + "/complete", "POST", { receipt }, session.id);
}

export function disconnectProvider(provider: Provider): Promise<void> {
  return api("/integrations/" + provider, "DELETE");
}

export async function importProviderTasks(provider: Provider): Promise<ImportedTask[]> {
  const result = await api<{ tasks: ImportedTask[] }>("/integrations/" + provider + "/tasks");
  return result.tasks;
}
