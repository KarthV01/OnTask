import { checkNavigation } from "./agent-fallback.js";

chrome.webNavigation.onCommitted.addListener(({ frameId, url }) => {
  if (frameId !== 0) return;
  void checkNavigation(url).catch((error: unknown) => {
    console.warn("OnTask navigation check could not complete.", error);
  });
}, { url: [{ schemes: ["https", "http"] }] });
