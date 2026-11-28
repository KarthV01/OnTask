# OnTask

OnTask is a local-first browser extension for staying focused on your current task. It blocks sites on your list, checks page titles against your task, and can opt in to an AWS classifier for ambiguous pages.

## Run locally

Use Node.js 24 for the extension build.

```powershell
cd browser-extension
npm ci
npm test
npm run build
```

Load `browser-extension/dist/chrome-mv3` as an unpacked extension in Chrome or Edge. Open the extension settings to add tasks, set a deadline, and manage the block list. Local focus features work without any environment variables.

## How a decision is made

1. Chrome's declarative network rules enforce the manual block list.
2. For other sites, the extension evaluates the active task, deadline, title, and site category locally. Low strictness and goal completion allow contextual browsing. The manual block list stays active.
3. When the local result is uncertain and you enable cloud classification, the extension can reuse a recent browser-session result or send a short context to the AWS API. Lambda validates the request and calls Bedrock. The extension only enforces a high-confidence block and offers a timed override.

Tasks, reminders, time totals, and preferences are saved in the browser. Cloud classification and connecting Google Calendar or Notion are optional. See [privacy and data handling](docs/privacy.md) and [AWS deployment and smoke tests](docs/aws-deployment.md).
