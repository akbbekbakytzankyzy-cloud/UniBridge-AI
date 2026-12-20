// All portal data lives in this panel, scoped to one origin, tab and account.
// Closing the panel or selecting another data source discards it.
const portalSession = (() => {
  let grant = null;
  const allowed = g => Boolean(g && g === grant && g.portal === portal && g.tab === tabId &&
    g.until > Date.now() && !g.abort.signal.aborted);
  function stop(reason) {
    const old = grant;
    grant = null;
    if (old) {
      old.abort.abort();
      clearTimeout(old.timer);
      clearInterval(old.watch);
      chrome.tabs.sendMessage(old.tab, { action: "portal-stop" }).catch(() => {});
    }
    activeScan++;
    scan = null;
    clearPaper();
    $("papers").replaceChildren();
    $("people").replaceChildren();
    $("findWork").value = "";
    $("form").replaceChildren();
    for (const id of ["readerName","readerId","progress","confirmation","model","count","portalInfo"]) text(id,"");
    text("portalName", portal || t("portal"));
    $("allow").disabled = false;
    show("reader",false);
    show("access", direct && Boolean(portal));
    show("rescan",false);
    message(reason);
  }
  async function check(g) {
    if (!allowed(g)) {
      if (g && g === grant) stop("ended");
      return false;
    }
    try {
      const tab = await activeTab();
      const status = tab?.id === g.tab && await chrome.tabs.sendMessage(g.tab, { action: "portal-check", key: g.key });
      if (status?.valid && allowed(g)) return true;
    } catch { /* A navigation may have removed the original content script. */ }
    if (g === grant) stop("changed");
    return false;
  }
  function render() {
    if (!allowed(grant)) return;
    const g = grant;
    const list = PortalResearch.combine(g.local, g.public, g.portal);
    const filter = $("findWork").value.trim().toLowerCase();
    const rows = list.filter(w => [w.title,w.authors,w.venue,w.doi].join(" ").toLowerCase().includes(filter));
    $("papers").replaceChildren(...rows.map(w => card(w.title,
      [w.source, w.year, w.venue].filter(Boolean).join(" · "), [w.doi, w.authors].filter(Boolean).join(" · "),
      async () => { if (await check(g)) choose(w, "portal"); })));
    $("findWork").placeholder = t("filter");
    $("findWork").setAttribute("aria-label",t("filter"));
    show("findWork", list.length > 4);
    text("progress", g.status ? t(g.status) : list.length ? t("choose") + " · " + rows.length : t("noPortalWorks"));
  }
  async function lookup(g, person) {
    if (!await check(g)) return;
    $("people").replaceChildren();
    g.status = "searching";
    render();
    const request = ++g.request;
    try {
      const data = await PortalResearch.discover(person, g.abort.signal);
      if (request !== g.request || !await check(g)) return;
      if (data.authors) {
        g.status = data.authors.length ? "chooseAuthor" : "noAuthor";
        $("people").replaceChildren(...data.authors.map(a =>
          card(a.name, a.orcid || a.id, a.institutions.join(" · "), () => lookup(g, { author: a.id }))));
      } else {
        g.public = data.publications;
        g.status = "";
      }
    } catch {
      if (!allowed(g) || request !== g.request) return;
      g.status = "publicError";
    }
    render();
  }
  async function start() {
    if (!direct || !portal || grant) return;
    const g = grant = {
      tab: tabId, portal, until: Date.now() + 600000, abort: new AbortController(),
      local: [], public: [], request: 0, status: "reading", external: $("external").checked,
    };
    g.timer = setTimeout(() => { if (g === grant) stop("ended"); }, 600000);
    message("");
    show("access",false);
    $("findWork").value = "";
    show("reader");
    show("matches");
    text("readerName",portal);
    render();
    try {
      if ((await activeTab())?.id !== g.tab || !allowed(g)) throw new Error();
      const initial = await chrome.tabs.sendMessage(g.tab, { action: "scan" });
      if (!allowed(g)) return;
      if (initial.login || !initial.key || !initial.name) {
        stop(initial.login ? "signin" : "noProfile");
        return;
      }
      g.key = initial.key;
      text("readerName", initial.name);
      const result = await chrome.tabs.sendMessage(g.tab, { action: "portal-read", key: g.key });
      if (!allowed(g)) return;
      if (!result || result.stale || result.name !== initial.name) return stop("changed");
      if (!await check(g)) return;
      g.local = result.publications;
      g.status = result.ambiguous ? "ambiguous" : "";
      text("readerId", [result.orcid, result.author, t("found") + " · " + g.local.length].filter(Boolean).join(" · "));
      show("rescan");
      render();
      g.watch = setInterval(() => { if (allowed(g) && scan) check(g); }, 3000);
      await inspect();
      if (g.external && !result.ambiguous && allowed(g)) {
        await lookup(g, { name: result.name, author: result.author, orcid: result.orcid });
      }
    } catch { if (g === grant) stop("reload"); }
  }
  function onTab() {
    if (grant && !allowed(grant)) stop("changed");
    show("access", Boolean(portal) && !grant);
    show("rescan", Boolean(portal && grant?.key));
    return Boolean(allowed(grant) && grant.key);
  }
  function accept(response) {
    if (!allowed(grant) || response?.login || !response?.key || response.key !== grant.key) {
      stop("changed");
      return false;
    }
    return true;
  }
  function init() {
    $("allow").onclick = start;
    $("stop").onclick = () => stop("");
    $("findWork").oninput = render;
    window.addEventListener("pagehide", () => { if (grant) stop(""); });
  }
  return {
    init, onTab, accept, stop, render, checkCurrent: () => check(grant),
    match: input => PortalResearch.match(input, grant.abort.signal),
  };
})();
