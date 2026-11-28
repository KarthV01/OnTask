# OnTask browser extension

## Load in Chrome or Edge

Use Node.js 22 or newer. From `browser-extension`, run `npm ci` and `npm run build`. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and use **Load unpacked** to select `browser-extension/dist/chrome-mv3`.

Open **Settings** from the toolbar popup to add tasks, set a deadline, choose strictness, or edit the site block list. A listed domain and its subdomains are always blocked on new navigation. The popup lets you switch the current task, mark it complete, and inspect the classification context for the active tab.

Goal unlocking, time tracking, and deadline reminders are optional. Goal unlocking lifts contextual blocks for the rest of the local calendar day once the completion target is reached. Time tracking records daily focus time per task in this browser when its window is focused and the device is active. Deadline reminders use browser notifications.

## Configure optional cloud features

Copy `.env.example` to `.env.local` in `browser-extension` and set `VITE_ONTASK_API_URL`, `VITE_ONTASK_COGNITO_DOMAIN`, and `VITE_ONTASK_COGNITO_CLIENT_ID` to the deployed OnTask API and Cognito outputs. For a stable unpacked extension ID, optionally set `VITE_ONTASK_EXTENSION_PUBLIC_KEY` to the base64 public key that corresponds to the ID registered with the service. Build again after changing these values.

Cloud classification starts off. To enable it, sign in to OnTask in **Settings**, select **Use cloud classification when local checks are inconclusive**, and save. Use **Inspect this tab** in the popup to see the five context fields and whether the page qualifies for cloud classification. Google Calendar and Notion task imports are available through **Accounts and integrations** where the service has those integrations configured.

Run `npm test` to type-check the extension.
