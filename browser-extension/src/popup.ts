import { getSites } from "./rules.js";

const status = document.querySelector<HTMLElement>("#status")!;
document.querySelector<HTMLButtonElement>("#options")!.addEventListener("click", async () => {
  try {
    await chrome.runtime.openOptionsPage();
    window.close();
  } catch {
    status.textContent = "Couldn’t open settings.";
  }
});

try {
  const { length } = await getSites();
  status.textContent = length ? `${length} ${length === 1 ? "site" : "sites"} blocked` : "No sites blocked yet.";
} catch {
  status.textContent = "Couldn’t load the block list.";
}
