import { randomBytes } from 'node:crypto';

const calendarScope = 'https://www.googleapis.com/auth/calendar.readonly';
const providers = {
  'google-calendar': {
    envPrefix: 'GOOGLE_OAUTH',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    params: { scope: calendarScope, access_type: 'offline' },
  },
  notion: {
    envPrefix: 'NOTION_OAUTH',
    authorize: 'https://api.notion.com/v1/oauth/authorize',
    token: 'https://api.notion.com/v1/oauth/token',
    params: { owner: 'user' },
  },
};

function reply(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

async function exchange(providerName, provider, clientId, secret, redirectUri, code) {
  const fields = { code, redirect_uri: redirectUri, grant_type: 'authorization_code' };
  const options = { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000) };
  if (providerName === 'notion') {
    options.headers = {
      Authorization: 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64'),
      'Content-Type': 'application/json',
    };
    options.body = JSON.stringify(fields);
  } else {
    options.body = new URLSearchParams({ ...fields, client_id: clientId, client_secret: secret });
  }
  const response = await fetch(provider.token, options);
  if (!response.ok) throw new Error('OAuth token exchange failed.');
  const tokens = await response.json();
  if (typeof tokens.access_token !== 'string' || !tokens.access_token) {
    throw new Error('OAuth provider returned no access token.');
  }
  return tokens;
}

export function createOAuthHandler({ origin, onAuthorized }) {
  const base = new URL(origin);
  const secure = base.protocol === 'https:';
  if (!secure && !(base.protocol === 'http:' && base.hostname === 'localhost')) {
    throw new Error('OAuth origin must use HTTPS or http://localhost.');
  }

  return async function handleOAuth(req, res) {
    const url = new URL(req.url, base);
    const route = /^\/auth\/(google-calendar|notion)\/(start|callback)$/.exec(url.pathname);
    if (!route) return false;

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      reply(res, 405, 'Use GET for this endpoint.');
      return true;
    }

    const [, name, action] = route;
    const provider = providers[name];
    const clientId = process.env[provider.envPrefix + '_CLIENT_ID'];
    const secret = process.env[provider.envPrefix + '_CLIENT_SECRET'];
    if (!clientId || !secret) {
      reply(res, 503, 'OAuth credentials for this provider are missing.');
      return true;
    }

    const redirectUri = new URL('/auth/' + name + '/callback', base).href;
    const cookieName = (secure ? '__Host-' : '') + 'ontask-oauth-' + name;
    const cookieFlags = '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');
    if (action === 'start') {
      const state = randomBytes(32).toString('base64url');
      const authorize = new URL(provider.authorize);
      authorize.search = new URLSearchParams({
        ...provider.params, client_id: clientId, redirect_uri: redirectUri,
        response_type: 'code', state,
      });
      res.setHeader('Set-Cookie', cookieName + '=' + state + cookieFlags + '; Max-Age=600');
      res.writeHead(302, { Location: authorize.href }).end();
      return true;
    }

    const cookie = req.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='));
    const state = url.searchParams.get('state');
    if (!state || cookie !== cookieName + '=' + state) {
      reply(res, 400, 'Invalid or expired authorization state.');
      return true;
    }
    res.setHeader('Set-Cookie', cookieName + '=' + cookieFlags + '; Max-Age=0');
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || !code) {
      reply(res, 400, 'Authorization was denied or no code was received.');
      return true;
    }

    let tokens;
    try {
      tokens = await exchange(name, provider, clientId, secret, redirectUri, code);
    } catch {
      reply(res, 502, 'The provider could not complete authorization.');
      return true;
    }
    try {
      await onAuthorized({ provider: name, tokens, request: req });
      res.writeHead(303, { Location: '/auth/complete' }).end();
    } catch {
      reply(res, 500, 'Could not complete authorization.');
    }
    return true;
  };
}
