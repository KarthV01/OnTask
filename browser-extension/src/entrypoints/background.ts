import { defineBackground } from "wxt/utils/define-background";
import { registerBackground } from "../background.js";
import { registerFocusLifecycle } from "../focus-lifecycle.js";

export default defineBackground(() => {
  registerBackground();
  registerFocusLifecycle();
});
