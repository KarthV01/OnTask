# OnTask privacy

Manual block rules, tasks, settings, and focus-time totals are stored in your browser profile. OnTask reads the current tab's title and hostname to assess relevance. It does not read page content, screenshots, keystrokes, passwords, messages, or browser history. OnTask does not collect analytics.

## Optional cloud classification

Cloud classification starts off. The extension settings preview the payload for the selected page. For an ambiguous page, the extension can send only the current task title, hours to deadline, page category, page title, and strictness. A task or page title can contain personal information. The classifier uses the signed-in account identifier for rate limits and does not log the inference payload. The browser keeps a short-lived cache of results keyed by a hash of the local context.

The manual block list and local assessment continue to work when cloud classification is off. Disable cloud classification to stop new cloud assessments. A contextual block can be overridden temporarily from the blocked page. The URL needed to return to that page is held in browser session storage.

## Optional Google Calendar and Notion connections

Connecting either provider requires an OnTask account and your consent. The AWS integration broker exchanges OAuth codes, retains provider credentials in encrypted DynamoDB storage, and talks to the provider when you ask to import tasks. Imported task details pass through the API and are stored by the extension in your browser. The integration database does not store imported event or page content. Imported details only enter an AI request when one is the active task and you have enabled cloud classification.

Disconnect a provider to remove the stored connection. Remove imported tasks or clear local focus data in the extension to delete browser copies. You can also revoke access in Google or Notion.
