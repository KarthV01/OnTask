import { createHash, randomBytes } from 'node:crypto';
import { fetchTasks, fetchTokens, ProviderError, providers } from './providers.mjs';
import * as store from './store.mjs';

const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const nonce = () => randomBytes(32).toString('base64url');
const isNonce = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
const nowSeconds = () => Math.floor(Date.now() / 1000);

function reply(statusCode, body) {
  return {
    statusCode,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function failure(status, message) {
  return reply(status, { error: message });
}

function redirect(values) {
  const location = new URL(process.env.INTEGRATIONS_EXTENSION_REDIRECT);
  if (!/^https:\/\/[a-p]{32}\.chromiumapp\.org\/integration$/.test(location.href)) {
    throw new Error('The extension redirect is invalid.');
  }
  location.search = new URLSearchParams(values);
  return { statusCode: 303, headers: { ...headers, Location: location.href } };
}

function callbackUri(event, provider) {
  const base = process.env.INTEGRATIONS_CALLBACK_BASE || 'https://' + event.requestContext?.domainName;
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password
    || (!process.env.INTEGRATIONS_CALLBACK_BASE && !/^[\w-]+\.execute-api\.[\w-]+\.amazonaws\.com(?:\.cn)?$/.test(url.hostname))) {
    throw new Error('The provider callback base is invalid.');
  }
  return url.href.replace(/\/$/, '') + '/integrations/' + provider + '/callback';
}

async function start(event, sub, provider) {
  const { clientId } = await store.credentials(provider);
  const redirectUri = callbackUri(event, provider);
  const state = nonce();
  const expiresAt = nowSeconds() + 600;
  const verifier = provider === 'google' ? nonce() : undefined;
  await store.beginLink({ sub, provider, state, flow: nonce(), expiresAt, redirectUri, verifier });

  const authorize = new URL(providers[provider].authorize);
  authorize.search = new URLSearchParams({
    ...providers[provider].params,
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });
  if (verifier) {
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
  }
  return reply(200, { authorizationUrl: authorize.href });
}

function storedTokens(tokens, previous = {}) {
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || previous.refreshToken,
    expiry: Number.isFinite(tokens.expires_in) && tokens.expires_in > 0
      ? nowSeconds() + tokens.expires_in
      : null,
  };
}

async function callback(event, provider) {
  const { state, code, error } = event.queryStringParameters ?? {};
  if (!isNonce(state)) return failure(400, 'The authorization request expired or is invalid.');
  let pending;
  try {
    pending = await store.takeState(state, provider, nowSeconds());
  } catch (error) {
    if (store.conditionFailed(error)) return failure(400, 'The authorization request expired or is invalid.');
    throw error;
  }
  if (error || !code) return redirect({ error: 'authorization_denied' });

  try {
    const rawTokens = await fetchTokens(provider, await store.credentials(provider), {
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      ...(pending.verifier ? { code_verifier: pending.verifier } : {}),
    });
    const tokens = storedTokens(rawTokens);
    if (provider === 'google' && !tokens.refreshToken) return redirect({ error: 'provider_authorization_failed' });
    const receipt = nonce();
    await store.saveReceipt(receipt, pending, tokens);
    return redirect({ receipt });
  } catch {
    return redirect({ error: 'provider_authorization_failed' });
  }
}

async function complete(event, sub, provider) {
  let body;
  try {
    const input = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body;
    if (!input || input.length > 1024) return failure(400, 'A link receipt is required.');
    body = JSON.parse(input);
  } catch {
    return failure(400, 'A link receipt is required.');
  }
  if (!isNonce(body?.receipt)) return failure(400, 'A link receipt is required.');
  try {
    if (await store.completeLink(sub, provider, body.receipt, nowSeconds())) return reply(200, { connected: true });
  } catch (error) {
    if (!store.conditionFailed(error)) throw error;
  }
  return failure(409, 'The authorization expired or was replaced. Connect again.');
}

async function refresh(sub, provider, link, signal) {
  const owner = nonce();
  await store.acquireRefresh(sub, provider, link.revision, owner, nowSeconds());
  let replacement = link.tokens.refreshToken ? undefined : null;
  try {
    if (link.tokens.refreshToken) {
      const rawTokens = await fetchTokens(provider, await store.credentials(provider), {
        grant_type: 'refresh_token',
        refresh_token: link.tokens.refreshToken,
      }, signal);
      replacement = storedTokens(rawTokens, link.tokens);
    }
  } catch (error) {
    if (!error.invalidGrant) throw error;
    replacement = null;
  } finally {
    await store.finishRefresh(sub, provider, owner, replacement);
  }
  return replacement;
}

async function tasks(sub, provider) {
  const link = await store.findLink(sub, provider);
  if (!link?.tokens) return failure(409, 'Connect this provider before importing.');
  const signal = AbortSignal.timeout(20_000);
  const reconnect = () => failure(409, 'The provider authorization ended. Connect again.');
  try {
    const expiresSoon = link.tokens.expiry !== null && link.tokens.expiry <= nowSeconds() + 30;
    let tokens = expiresSoon ? await refresh(sub, provider, link, signal) : link.tokens;
    if (!tokens) return reconnect();
    try {
      return reply(200, { tasks: await fetchTasks(provider, tokens.accessToken, signal) });
    } catch (error) {
      if (expiresSoon || error.status !== 401) throw error;
      tokens = await refresh(sub, provider, link, signal);
      if (!tokens) return reconnect();
      return reply(200, { tasks: await fetchTasks(provider, tokens.accessToken, signal) });
    }
  } catch (error) {
    if (store.conditionFailed(error)) return failure(409, 'The connection changed. Try importing again.');
    if (error instanceof ProviderError && [401, 403].includes(error.status)) return reconnect();
    if (error instanceof ProviderError && error.status === 429) return failure(429, 'The provider is busy. Try again shortly.');
    if (signal.aborted || error.name === 'TimeoutError' || error instanceof ProviderError) {
      return failure(502, 'The provider could not return tasks. Try again shortly.');
    }
    throw error;
  }
}

export async function handler(event) {
  const route = event.routeKey;
  const provider = event.pathParameters?.provider;
  try {
    if (route?.includes('{provider}') && !Object.hasOwn(providers, provider)) {
      return failure(404, 'Unknown integration.');
    }
    if (route === 'GET /integrations/{provider}/callback') return await callback(event, provider);

    const claims = event.requestContext?.authorizer?.jwt?.claims;
    if (typeof claims?.sub !== 'string' || !claims.sub || claims.token_use !== 'access') {
      return failure(401, 'Sign in to OnTask first.');
    }
    const { sub } = claims;
    switch (route) {
      case 'GET /integrations': {
        const [google, notion] = await Promise.all([
          store.findLink(sub, 'google'), store.findLink(sub, 'notion'),
        ]);
        return reply(200, { google: Boolean(google?.tokens), notion: Boolean(notion?.tokens) });
      }
      case 'POST /integrations/{provider}/connect':
        return await start(event, sub, provider);
      case 'POST /integrations/{provider}/complete':
        return await complete(event, sub, provider);
      case 'DELETE /integrations/{provider}':
        await store.disconnect(sub, provider);
        return { statusCode: 204, headers };
      case 'GET /integrations/{provider}/tasks':
        return await tasks(sub, provider);
      default:
        return failure(404, 'Unknown integration.');
    }
  } catch (error) {
    console.error('Integration request failed', { route, errorType: error.name });
    return failure(503, 'The integration is temporarily unavailable. Try again shortly.');
  }
}
