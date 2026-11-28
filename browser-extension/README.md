# OnTask Site Blocker

## Load in Chrome or Edge

From `browser-extension`, run `npm ci` and `npm run build`. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and use **Load unpacked** to select `browser-extension/dist`.

Open the toolbar popup and choose **Edit block list**. Add one domain per line and save. Each domain and its subdomains are blocked on new navigation. Clear the list and save to remove the blocks.
