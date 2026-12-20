const site = new URL(chrome.runtime.getManifest().content_scripts.find(s => s.js.includes("connect.js")).matches[0]).origin;
const panel = chrome.runtime.getURL("panel.html");
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Only the tab initiated by this browser can finish the sign-in. The URL
// contains a correlation ID, never an authorization code or bearer token.
async function handle(message, sender) {
  if (message.action === "logout" && sender.origin === site && sender.frameId === 0) {
    // A user can change accounts while the approval tab is still open.
    await chrome.storage.session.remove(["connection", "searchOnLogin"]);
    return { ok: true };
  }
  if (message.action === "login" && sender.url === panel) {
    const [current] = await chrome.tabs.query({ active: true, windowId: message.windowId });
    const nonce = crypto.randomUUID();
    const tab = await chrome.tabs.create({ windowId: message.windowId, url: site + "/#ub-connect=" + nonce });
    await chrome.storage.session.set({ pending: {
      nonce, tab: tab.id, returnTo: current?.id, until: Date.now() + 600000,
    } });
    return { ok: true };
  }

  const { pending } = await chrome.storage.session.get("pending");
  if (!pending || pending.until < Date.now() || sender.frameId !== 0 ||
      sender.tab?.id !== pending.tab || sender.origin !== site ||
      pending.nonce !== message.nonce) return { ok: false };
  if (message.action === "check") return { ok: true };
  if (message.action !== "finish" || !/^ubx1\.[a-f0-9]{64}$/.test(message.token)) return { ok: false };
  await chrome.storage.session.remove("pending");
  // session storage is only accessible to trusted extension pages by default.
  await chrome.storage.session.set({
    connection: { token: message.token, expires: message.expires, language: message.language },
    searchOnLogin: message.search === true,
  });
  if (pending.returnTo) {
    try {
      await chrome.tabs.update(pending.returnTo, { active: true });
      await chrome.tabs.remove(pending.tab);
    } catch { /* The original tab may have closed. */ }
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, () => reply({ ok: false }));
  return true;
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "update") return;
  // Retire the manually paired v2 credentials on upgrade.
  await chrome.storage.local.remove(["accessToken", "apiOrigin", "tokenExpiresAt"]);
});
