# OnTask

## Lambda agent fallback

The extension runs `runHardCheck(hostname)` on committed top-level HTTP(S) navigations. Wire the hard-check implementation into `browser-extension/src/hard-check.ts`. Return `failed` to request an agent assessment, `passed` to skip it, or `unavailable` when there is no verdict. The stub returns `unavailable`. A thrown check error also skips the agent. The Lambda request contains the hostname and failure verdict. The returned assessment is available from `checkNavigation` for a future consumer.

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
