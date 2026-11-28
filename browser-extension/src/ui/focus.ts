import { useEffect, useState } from "react";
import { readFocus } from "../local-focus.js";

export function useFocus() {
  const [focus, setFocus] = useState<Awaited<ReturnType<typeof readFocus>>>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void readFocus().then((snapshot) => {
        if (active && request === current) {
          setFocus(snapshot);
          setError("");
        }
      }, () => {
        if (active && request === current) setError("Could not load OnTask settings.");
      });
    };
    const onChange = (_changes: unknown, area: string) => {
      if (area === "local") refresh();
    };
    chrome.storage.onChanged.addListener(onChange);
    refresh();
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return { focus, error };
}

export function formatDeadline(deadline: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(deadline));
}

export function formatFocusTime(milliseconds = 0): string {
  const minutes = Math.floor(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} hr ${minutes % 60} min` : `${minutes} min`;
}
