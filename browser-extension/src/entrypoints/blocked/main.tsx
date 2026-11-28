import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../ui/styles.css";

const contextual = new URLSearchParams(location.search).get("contextual") === "1";

function BlockedPage() {
  const [waitUntil, setWaitUntil] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!waitUntil) return;
    const update = () => setRemainingSeconds(Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000)));
    update();
    const interval = window.setInterval(update, 250);
    return () => window.clearInterval(interval);
  }, [waitUntil]);

  async function requestOverride() {
    setRequesting(true);
    setMessage("");
    try {
      const result = await chrome.runtime.sendMessage({ type: "ontask:override-block" }) as {
        status: "wait" | "allowed" | "unavailable";
        retryAfterMs?: number;
      } | undefined;
      if (result?.status === "wait") {
        const delay = result.retryAfterMs ?? 10_000;
        setRemainingSeconds(Math.ceil(delay / 1000));
        setWaitUntil(Date.now() + delay);
        setMessage("Take a moment to decide whether this page helps with your task.");
      } else if (result?.status === "allowed") {
        setMessage("Returning to the page.");
      } else {
        setMessage("This block can no longer be overridden.");
      }
    } catch {
      setMessage("Could not request an override.");
    } finally {
      setRequesting(false);
    }
  }

  return (
    <main className="blocked">
      <section className="panel stack">
        <p className="brand">OnTask</p>
        <h1>Site blocked</h1>
        <p>{contextual ? "This page appears unrelated to your current task." : "This site is on your block list."}</p>
        <div className="row">
          <a href="options.html" className="button secondary">{contextual ? "Open settings" : "Edit block list"}</a>
          {contextual && <button type="button" disabled={requesting || remainingSeconds > 0}
            onClick={() => void requestOverride()}>
            {remainingSeconds > 0 ? `Wait ${remainingSeconds}s` : waitUntil ? "Confirm override" : "Request override"}
          </button>}
        </div>
        {message && <p className="status" role="status">{message}</p>}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<BlockedPage />);
