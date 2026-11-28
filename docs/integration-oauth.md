# Google Calendar and Notion OAuth

This document covers the standalone local OAuth scaffold. For the extension's deployed account linking and task import, follow the [AWS deployment guide](aws-deployment.md).

Use Node.js 22 or later. Add these values to the project root's ignored `.env` alongside the existing settings. Use the OAuth client IDs and secrets from each provider. Each user's access and refresh tokens come from the callback exchange.

```dotenv
OAUTH_ORIGIN=http://localhost:3000
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
NOTION_OAUTH_CLIENT_ID=
NOTION_OAUTH_CLIENT_SECRET=
```

Register the callback URLs exactly as shown for local development. For deployment use your public HTTPS origin in both the provider settings and `OAUTH_ORIGIN`.

| Integration | Button destination | Registered callback URL |
| --- | --- | --- |
| Google Calendar | `/auth/google-calendar/start` | `http://localhost:3000/auth/google-calendar/callback` |
| Notion | `/auth/notion/start` | `http://localhost:3000/auth/notion/callback` |

Enable the Calendar API in the Google Cloud project and create a Web application OAuth client. The scaffold requests read-only Calendar access and asks for offline access. Google may only return the refresh token on the first grant. [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)

Create a Notion OAuth integration with the appropriate capabilities. Users can choose Continue with Google on Notion's sign-in screen if their account supports it, then select what to share on Notion's consent screen. Notion issues the workspace tokens. [Notion authorization](https://developers.notion.com/guides/authorization/overview)

Run `node oauth-server.mjs` and navigate to either start URL in a browser. The standalone server completes the token exchange and discards the result. It exists to exercise the provider flows before OnTask has an account or storage layer.

In the app server, create the handler with `createOAuthHandler({ origin, onAuthorized })` exported from `oauth.mjs` and call `await handleOAuth(req, res)` before the app's fallback. It returns `true` if it handled the request. Link each button to its start URL using normal browser navigation.

When the account layer is ready, require an authenticated OnTask session for starting and completing account linking, bind the pending flow to that session, and supply an `onAuthorized({ provider, tokens, request })` callback that verifies the session and saves the provider credentials securely under that account. Keep the previous Google refresh token when a callback omits it. Serve an app landing page at `/auth/complete`, the redirect destination after the callback succeeds.
