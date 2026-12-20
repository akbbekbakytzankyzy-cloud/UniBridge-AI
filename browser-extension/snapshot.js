(() => {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.action !== "snapshot" || sender.url !== chrome.runtime.getURL("panel.html")) return;
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll("script,style,noscript,svg,canvas,iframe,input,textarea,select,button,[contenteditable],[hidden],[aria-hidden=true]").forEach(node => node.remove());
    reply({
      version: 1,
      sourceUrl: location.origin + location.pathname,
      capturedAt: new Date().toISOString(),
      content: (clone.textContent || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 30000),
    });
  });
})();
