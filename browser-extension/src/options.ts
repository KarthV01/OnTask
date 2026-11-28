import { getSites, parseSites, saveSites } from "./rules.js";

const form = document.querySelector<HTMLFormElement>("#settings")!;
const sites = document.querySelector<HTMLTextAreaElement>("#sites")!;
const save = document.querySelector<HTMLButtonElement>("#save")!;
const status = document.querySelector<HTMLElement>("#status")!;

try {
  sites.value = (await getSites()).join("\n");
  sites.disabled = false;
  save.disabled = false;
} catch {
  status.textContent = "Couldn’t load the block list. Reload this page to try again.";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  save.disabled = true;
  sites.disabled = true;
  status.textContent = "";
  try {
    const domains = parseSites(sites.value);
    await saveSites(domains);
    sites.value = domains.join("\n");
    status.textContent = domains.length ? "Block list saved." : "Block list cleared.";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Couldn’t save the block list.";
  } finally {
    sites.disabled = false;
    save.disabled = false;
  }
});
