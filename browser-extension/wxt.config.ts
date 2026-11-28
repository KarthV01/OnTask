import { createPublicKey } from "node:crypto";
import { defineConfig } from "wxt";

function extensionPublicKey(): string | undefined {
  const key = process.env.VITE_ONTASK_EXTENSION_PUBLIC_KEY?.trim();
  if (!key) return;
  try {
    createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    return key;
  } catch {
    throw new Error("VITE_ONTASK_EXTENSION_PUBLIC_KEY must be a base64-encoded extension public key.");
  }
}

export default defineConfig({
  srcDir: "src",
  outDir: "dist",
  modules: ["@wxt-dev/module-react"],
  vite: () => ({ build: { target: "chrome106" } }),
  manifest: () => ({
    name: "OnTask",
    description: "Keep a task in focus and block distracting sites.",
    minimum_chrome_version: "106",
    permissions: ["alarms", "declarativeNetRequest", "identity", "idle", "notifications", "storage", "webNavigation"],
    host_permissions: ["http://*/*", "https://*/*"],
    web_accessible_resources: [{
      resources: ["blocked.html"],
      matches: ["http://*/*", "https://*/*"],
    }],
    key: extensionPublicKey(),
  }),
});
