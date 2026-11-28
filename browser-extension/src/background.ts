import { checkNavigation } from "./agent-fallback.js";
import { assessTab } from "./decision-engine.js";

chrome.webNavigation.onCompleted.addListener(({ frameId, tabId, url }) => {
  if (frameId !== 0) return;
  void checkNavigation(url, undefined, async () => (await assessTab(tabId, url))?.context).catch((error: unknown) => {
    console.warn("OnTask navigation check could not complete.", error);
  });
}, { url: [{ schemes: ["https", "http"] }] });

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.tab || message?.type !== "ontask:assess-tab" || !Number.isInteger(message.tabId)) return;
  void assessTab(message.tabId).then(
    (assessment) => respond(assessment ?? null),
    () => respond(null),
  );
  return true;
});
