# Google Calendar and Notion OAuth

## Production integration

Use a Google OAuth Web application client with Google Calendar API enabled. Register the deployed API callback URL for Google Calendar and configure the read-only events scope `https://www.googleapis.com/auth/calendar.events.readonly` on the consent screen. For Notion, create a public OAuth connection with **Read content** as its only content capability. Register its deployed callback URL and share the task databases in the Notion consent picker. [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Notion authorization](https://developers.notion.com/guides/authorization/overview)

| Provider | Callback URL relative to the public API base |
| --- | --- |
| Google Calendar | `/integrations/google/callback` |
| Notion | `/integrations/notion/callback` |

Store the Web OAuth credentials in the Secrets Manager secret used by the integration Lambda. Its JSON keys are `googleClientId`, `googleClientSecret`, `notionClientId`, and `notionClientSecret`. Use the same API base in the extension's `VITE_ONTASK_API_URL`. Set `VITE_ONTASK_COGNITO_DOMAIN` to the Cognito managed login HTTPS origin and `VITE_ONTASK_COGNITO_CLIENT_ID` to the public app client ID. The deployed app client and integration Lambda use a fixed Chrome extension ID for their redirects.

Sign in to OnTask, connect each provider, and import from extension settings. Google Calendar reads the primary calendar for the next 30 days and considers up to 250 events. Notion scans up to 50 recently edited shared data sources and queries up to 100 recently edited rows in each of the first five sources with task columns. It recognizes date columns named Due, Due Date, or Deadline, and status or completion checkbox columns named Status, Done, Completed, or Complete. A Date column is also recognized when the source has a status or completion column. Rows marked finished or canceled are skipped. Newly shared sources can take time to appear in Notion search. [Calendar event list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list), [Notion data source query](https://developers.notion.com/reference/query-a-data-source), [Notion search limitations](https://developers.notion.com/reference/search-optimizations-and-limitations)

The Lambda processes the minimum requested provider fields during imports and returns IDs, titles, and deadlines for local use. DynamoDB stores linked credentials and short-lived authorization state, and Secrets Manager stores OAuth client secrets. The extension keeps its Cognito session in Chrome session storage until browser shutdown or sign-out. Disconnect removes the link from OnTask. Manage the upstream grant in Google Account or Notion connection settings.

## Standalone development scaffold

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
