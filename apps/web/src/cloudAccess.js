import { useEffect, useState } from "react";
import { api } from "./api.js";

// True when the owner saved the single OpenRouter permission in Data access.
// The server applies the same rule, so screens only hide the repeated question.
export function useCloudAiGranted() {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api("/tasks/access")
      .then((r) => {
        if (!cancelled) setGranted(r.scopes.some((s) => s.scope === "cloud_ai" && s.granted));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return granted;
}
