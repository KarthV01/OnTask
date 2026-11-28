# OnTask

## Local tab assessment

Extension pages can request an assessment for a tab. Set the active task in local extension storage and pass the tab ID to the background worker.

```js
await chrome.storage.local.set({
  current_task: "Study computer architecture",
  deadline_at: new Date(Date.now() + 18 * 3_600_000).toISOString(),
  strictness: "high",
});
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const assessment = await chrome.runtime.sendMessage({
  type: "ontask:assess-tab",
  tabId: tab.id,
});
```

The response contains `context` and a `decision` of `relevant`, `distracting`, or `uncertain`. A closed or unsupported tab returns `null`. The context has five fields: `current_task`, `deadline_hours`, `page_category`, `page_title`, and `strictness`. Deadline hours round up to the next whole hour and are `null` when a deadline is unavailable. Strictness defaults to `medium`.

The engine reads the tab title and hostname through Chrome's tab API. It infers a broad page category and checks whether the title shares words with the task. It reads no page body, form fields, or browsing history. Assessments are advisory and the message handler runs locally without an agent connection.

## Lambda agent fallback

The extension runs `runHardCheck(hostname)` when a top-level HTTP(S) navigation completes. Wire the hard-check implementation into `browser-extension/src/hard-check.ts`. Return `failed` to request an agent assessment, `passed` to skip it, or `unavailable` when there is no verdict. The stub returns `unavailable`. A thrown check error also skips the agent. When the agent is configured and the tab still matches the navigation, the request sends the hostname, failure verdict, and five-field context. The returned assessment is available from `checkNavigation` for a future consumer.

### Deploy the Lambda

Use AWS SAM CLI, Python 3.13, and AWS credentials. Stage only the Lambda sources and dependency manifest so local files such as `.env` stay out of the deployment bundle.

```powershell
New-Item -ItemType Directory -Force .lambda-source | Out-Null
Copy-Item -LiteralPath agent.py,lambda_handler.py,requirements.txt -Destination .lambda-source
sam build
sam deploy --guided
```

Supply `BedrockModelId`, `BedrockBearerToken`, and a separate random `AgentInvocationToken` of at least 32 URL-safe characters. Decline saving the guided arguments to `samconfig.toml` because they contain secrets. Deploy in the region where the model is available. The stack outputs an `AgentUrl`. The [SAM function URL](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-property-function-functionurlconfig.html) is publicly reachable and the handler requires the invocation token before processing a verdict or calling Bedrock. The verdict is reported by the authenticated extension.

### Configure the extension

Run `npm ci` and `npm run build` in `browser-extension`, then load `dist` as an unpacked extension. In its service worker DevTools console, set these values for each installed extension profile:

```js
await chrome.storage.local.set({
  agentUrl: "https://YOUR_ID.lambda-url.YOUR_REGION.on.aws/",
  agentToken: "YOUR_AGENT_INVOCATION_TOKEN",
});
```

Use `AgentInvocationToken` here and keep `BedrockBearerToken` in Lambda. With the hard-check adapter wired, trigger a known failing navigation and inspect the service worker's Network panel for the POST and JSON assessment. A passing navigation should produce no Lambda request.
