(() => {
  const nonce = location.hash.match(/^#ub-connect=([a-f0-9-]{36})$/)?.[1];
  const source = chrome.runtime.getManifest().content_scripts.find(s => s.js.includes("connect.js"));
  if (location.origin !== new URL(source.matches[0]).origin) return;
  document.addEventListener("ub-logout", () => chrome.runtime.sendMessage({ action: "logout" }));
  if (!nonce) return;
  // Only listen on the UniBridge approval page. No login form or cookie access.
  let busy = false;
  document.addEventListener("ub-approve", async ({ detail }) => {
    if (busy || location.hash !== "#ub-connect=" + nonce) return;
    busy = true;
    let ok = false;
    try {
      const { account, search, language } = JSON.parse(detail);
      const pending = await chrome.runtime.sendMessage({ action: "check", nonce });
      if (!pending.ok) throw new Error();
      const response = await fetch("/api/browser-assistant/connect", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, search }), credentials: "same-origin",
        redirect: "error", signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      const result = await chrome.runtime.sendMessage({
        action: "finish", nonce, token: data.access_token, expires: data.expires_at, search, language,
      });
      ok = result.ok;
    } catch { /* The website only receives a success flag. */ }
    busy = false;
    document.dispatchEvent(new CustomEvent("ub-connected", { detail: ok }));
  });
})();
