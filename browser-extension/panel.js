const $ = id => document.getElementById(id);
const manifest = chrome.runtime.getManifest();
const site = new URL(manifest.content_scripts.find(s => s.js.includes("connect.js")).matches[0]).origin;
const { portals, fields, compatible, suggest, validatePublicationFile } = UniBridgeAutofill;
const panelWindow = chrome.windows.getCurrent().then(w => w.id);
const languages = ["ru", "kk", "en"];
let language = "ru";
let direct = true;
let sourceRevision = 0;
let connection, identity, paper, scan, tabId, portal, snapshot;
let mode = "saved";
let results = [];
let matchOnNextForm = false;
let activeSearch = 0, activeScan = 0, activeAI = 0, revision = 0;
let expiry, typing;
const t = key => copy[key]?.[languages.indexOf(language)] || key;
const show = (id, on = true) => { $(id).hidden = !on; };
const text = (id, value) => { $(id).textContent = value; };
function message(key, detail = "") {
  text("notice", key ? t(key) + detail : "");
  show("notice", Boolean(key));
}
function node(tag, value, cls) {
  const el = document.createElement(tag);
  if (value) el.textContent = value;
  if (cls) el.className = cls;
  return el;
}
function translate(code) {
  language = languages.includes(code) ? code : "ru";
  $("language").value = language;
  document.documentElement.lang = language;
  document.querySelectorAll("[data-i]").forEach(el => { el.textContent = t(el.dataset.i); });
  $("filter").placeholder = t("filter");
  $("filter").setAttribute("aria-label", t("filter"));
  $("text").setAttribute("aria-label", t("snapshot"));
}
const activeTab = async () => (await chrome.tabs.query({ active: true, windowId: await panelWindow }))[0];

async function api(path, body, method = body ? "POST" : "GET", current = connection) {
  const context = sourceRevision;
  if (!current) throw new Error("expired");
  const response = await fetch(site + "/api/browser-assistant" + path, {
    method, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + current.token, ...(body && { "Content-Type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  if (context !== sourceRevision || (!direct && connection !== current)) throw new Error("expired");
  if (response.status === 401) {
    await chrome.storage.session.remove(["connection", "searchOnLogin"]);
    throw new Error("expired");
  }
  if (!response.ok) throw new Error("error");
  return response.status === 204 ? null : response.json();
}

async function login() {
  try {
    const result = await chrome.runtime.sendMessage({ action: "login", windowId: await panelWindow });
    message(result?.ok ? "waiting" : "error");
  } catch { message("error"); }
}
$("login").onclick = login;
$("enable").onclick = login;
$("disconnect").onclick = async () => {
  try { await api("/revoke", null, "DELETE"); } catch {
    // Offline disconnect still removes the local session and cached UI.
    if (connection) message("error");
  }
  await chrome.storage.session.remove(["connection", "searchOnLogin", "pending"]);
};

async function refreshAccount() {
  if (direct) return;
  const context = sourceRevision;
  const state = await chrome.storage.session.get(["connection", "searchOnLogin"]);
  if (direct || context !== sourceRevision) return;
  clearTimeout(expiry);
  connection = state.connection;
  identity = null;
  results = [];
  activeSearch++;
  clearTimeout(typing);
  text("name", "");
  text("initials", "");
  text("listInfo", "");
  $("authors").replaceChildren();
  $("works").replaceChildren();
  $("query").replaceChildren();
  $("filter").value = "";
  $("file").value = "";
  show("welcome", !connection);
  show("account", false);
  show("library", false);
  clearPaper();
  if (!connection) return;
  const remaining = Date.parse(connection.expires) - Date.now();
  if (!(remaining > 0)) {
    await chrome.storage.session.remove(["connection", "searchOnLogin"]);
    return;
  }
  expiry = setTimeout(() => chrome.storage.session.remove(["connection", "searchOnLogin"]), remaining);
  try {
    const profile = await api("/library/profile");
    if (direct || context !== sourceRevision) return;
    identity = profile;
    message("");
    if (connection.language) translate(localStorage.getItem("locale") || connection.language);
    text("name", identity.name);
    text("initials", identity.name.split(/\s+/).slice(0, 2).map(n => n[0]).join(""));
    show("account");
    show("library");
    fillQueries();
    if (state.searchOnLogin) await chrome.storage.session.remove("searchOnLogin");
    if (direct || context !== sourceRevision) return;
    if (state.searchOnLogin && identity.discovery && identity.queries.length) {
      changeMode("public");
      await discover();
    } else changeMode("saved");
  } catch (error) {
    if (direct || context !== sourceRevision) return;
    message(error.message === "expired" ? "expired" : "error");
    show("welcome");
    show("account", Boolean(connection));
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (direct || area !== "session" || !changes.connection) return;
  if (!changes.connection.newValue && Date.parse(changes.connection.oldValue?.expires) <= Date.now()) message("expired");
  refreshAccount();
});

function fillQueries() {
  const normalize = value => value.toLowerCase().trim().split(/\s+/).sort().join(" ");
  show("verifyName", Boolean(identity && scan?.name &&
    !identity.queries.some(q => normalize(q.value) === normalize(scan.name))));
  if (!identity) return;
  const select = $("query");
  const previous = select.selectedOptions[0]?.text;
  select.replaceChildren(...identity.queries.map((q, i) => {
    const prefix = q.searchBy === "orcid" ? "ORCID · " : q.searchBy === "author_id" ? "OpenAlex · " : "";
    return new Option(prefix + q.value, String(i));
  }));
  const match = [...select.options].find(item => item.text === previous);
  if (match) select.value = match.value;
  $("search").disabled = !select.options.length;
  show("search", identity.discovery);
  show("enable", !identity.discovery);
  text("searchHint", t("searchHint"));
}

function changeMode(next) {
  revision++;
  activeSearch++;
  clearTimeout(typing);
  mode = next;
  results = [];
  $("saved").setAttribute("aria-pressed", mode === "saved");
  $("public").setAttribute("aria-pressed", mode === "public");
  show("lookup", mode === "public");
  show("more", false);
  show("filter", mode === "saved");
  $("filter").value = "";
  $("authors").replaceChildren();
  $("works").replaceChildren();
  text("listInfo", "");
  if (mode === "saved") loadSaved();
}
$("public").onclick = () => changeMode("public");
$("saved").onclick = () => changeMode("saved");
$("filter").oninput = () => {
  clearTimeout(typing);
  if (mode === "saved") {
    activeSearch++;
    show("more", false);
    typing = setTimeout(() => loadSaved(), 250);
  } else renderWorks();
};
$("more").onclick = () => loadSaved(true);

function card(title, caption, detail, click) {
  const el = node("button", "", "card");
  el.append(node("span", caption), node("strong", title), node("small", detail));
  el.onclick = click;
  return el;
}
function renderWorks() {
  const term = $("filter").value.trim().toLowerCase();
  const visible = results.filter(w => mode === "saved" || [w.title,w.doi,w.venue,w.authors].join(" ").toLowerCase().includes(term));
  $("works").replaceChildren(...visible.map(w => card(w.title,
    [w.year, w.venue, w.saved ? t("already") : ""].filter(Boolean).join(" · "),
    [w.doi, mode === "public" && w.authors].filter(Boolean).join(" · "),
    () => choose(w, mode))));
  text("listInfo", !visible.length ? t(mode === "saved" ? "noSaved" : "noWorks") : mode === "public" ? t("results") : "");
}
async function loadSaved(append = false) {
  const run = ++activeSearch;
  show("more", false);
  text("listInfo", t("searching"));
  try {
    const query = new URLSearchParams({ q: $("filter").value, offset: append ? results.length : 0 });
    const data = await api("/library/works?" + query);
    if (run !== activeSearch) return;
    results = append ? results.concat(data.publications) : data.publications;
    renderWorks();
    show("more", data.more);
  } catch { if (run === activeSearch) text("listInfo", t("error")); }
}
$("search").onclick = () => discover();
$("query").onchange = () => changeMode("public");
async function discover(author) {
  const run = ++activeSearch;
  const query = $("query").value;
  const args = author ? { author } : { queryIndex: Number(query) };
  $("filter").value = "";
  show("filter", false);
  $("authors").replaceChildren();
  $("works").replaceChildren();
  text("listInfo", t("searching"));
  try {
    const data = await api("/library/discover", { allowPublicLookup: true, ...args });
    if (run !== activeSearch) return;
    if (data.authors.length) {
      text("listInfo", t("chooseAuthor"));
      $("authors").replaceChildren(...data.authors.map(a => card(a.name, a.orcid || a.id,
        a.institutions.join(" · "), () => discover(a.id))));
    } else {
      results = data.publications;
      show("filter", Boolean(results.length));
      renderWorks();
    }
  } catch { if (run === activeSearch) text("listInfo", t("offline")); }
}

async function choose(work, source) {
  const run = ++revision;
  try {
    const data = source === "saved" ? (await api("/library/works/" + work.id)).publication : work;
    if (run !== revision) return;
    paper = validatePublicationFile({ format: "unibridge-publication-v1", publication: data });
    message("");
    show("library", false);
    show("welcome", false);
    show("matches", false);
    show("review");
    text("paper", paper.title);
    text("citation", [paper.year, paper.venue, paper.doi, paper.authors].filter(Boolean).join(" · "));
    $("cloud").value = "auto";
    $("modelArea").open = false;
    matchOnNextForm = Boolean(identity || direct);
    window.scrollTo(0, 0);
    await inspect();
  } catch (e) { message(source === "file" ? "invalid" : e.message === "expired" ? "expired" : "error"); }
}
function clearPaper() {
  revision++;
  activeAI++;
  paper = null;
  matchOnNextForm = false;
  show("review", false);
  show("done", false);
  text("paper", "");
  text("citation", "");
  $("fields").replaceChildren();
  show("matches", direct);
  show("library", !direct && Boolean(identity));
  show("welcome", !direct && !connection);
  fillQueries();
}
$("back").onclick = () => { clearPaper(); message(""); };
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  try {
    if (file.size > 1000000) throw new Error();
    const publication = validatePublicationFile(JSON.parse(await file.text()), file.size);
    await choose(publication, "file");
    $("tools").open = false;
  } catch { message("invalid"); }
  $("file").value = "";
};
// Keep the page and proposed values separate. The portal only receives
// confirmed values, never the library, account details or model response.
for (const [host, label] of Object.entries(portals)) {
  const button = node("button", label);
  button.onclick = () => chrome.tabs.create({ url: "https://" + host + "/" });
  $("sites").append(button);
}
function group() { return scan?.groups[Number($("form").value)]; }
async function inspect() {
  const run = ++activeScan;
  activeAI++;
  scan = null;
  show("formArea", false);
  show("done", false);
  show("export", false);
  $("text").value = "";
  snapshot = null;
  $("fields").replaceChildren();
  text("portalInfo", "");
  const tab = await activeTab();
  if (run !== activeScan) return;
  tabId = tab?.id;
  const url = new URL(tab?.url || "about:blank");
  portal = url.protocol === "https:" && !url.port ? portals[url.hostname] : null;
  text("portalName", portal || t("portal"));
  show("sites", !portal);
  show("rescan", Boolean(portal));
  fillQueries();
  const canRead = !direct || portalSession.onTab();
  if (!portal) { text("portalInfo", t("go")); return; }
  if (!canRead) return;
  if (!direct && !paper) { text("portalInfo", t("go")); return; }
  try {
    const response = await chrome.tabs.sendMessage(tabId, { action: "scan" });
    if (run !== activeScan) return;
    if (direct && !portalSession.accept(response)) return;
    scan = response;
    fillQueries();
    text("portalName", direct ? portal : [portal, scan.name].filter(Boolean).join(" · "));
    if (scan.login || !scan.groups.length) {
      text("portalInfo", t(scan.login ? "signin" : direct && !paper ? "ready" : "empty"));
      return;
    }
    $("form").replaceChildren(...scan.groups.map((g,i) => new Option(
      (i+1) + ". " + g.items.slice(0, 2).map(f => f.label).join(" · ") + " (" + g.items.length + ")", i)));
    show("form", scan.groups.length > 1);
    show("formLabel", scan.groups.length > 1);
    reviewForm();
  } catch {
    if (run !== activeScan) return;
    if (direct) portalSession.stop("reload");
    else text("portalInfo", t("reload"));
  }
}
function reviewForm() {
  const g = group();
  if (!g) return;
  text("portalInfo", t("available") + " · " + g.items.length + "    " + t("occupied") + " · " + g.occupied);
  if (!paper) return;
  show("formArea");
  show("modelArea", direct || Boolean(identity));
  show("cloud", direct || Boolean(identity?.cloud));
  $("cloud").options[0].text = direct ? t("device") : t("auto") + " · " + (identity?.cloud && identity.cloudGrant ? "OpenRouter" : "Ollama");
  $("cloud").options[1].hidden = direct;
  $("cloud").options[2].text = direct ? t("serverOnce") : t("cloud");
  text("aiInfo", t(direct ? "deviceInfo" : "aiInfo"));
  $("ai").disabled = false;
  text("model", "");
  drawFields();
  if (matchOnNextForm && scan.groups.length === 1) {
    matchOnNextForm = false;
    refine();
  }
}
$("form").onchange = () => { activeAI++; reviewForm(); };
$("rescan").onclick = () => { message(""); inspect(); };
$("ai").onclick = () => refine();
$("cloud").onchange = () => { activeAI++; $("ai").disabled = false; text("model", ""); };
async function refine() {
  const run = ++activeAI;
  const provider = $("cloud").value;
  const g = group();
  if (!g || !paper) return;
  matchOnNextForm = false;
  text("model", t("busy"));
  $("ai").disabled = true;
  if (provider === "once") $("cloud").value = "auto";
  try {
    const input = {
      language, keys: fields.filter(f => paper[f.key]).map(f => f.key), fields: g.items,
      ...(provider === "auto" ? {} : { cloud_consent: provider === "once" }),
    };
    let result;
    if (direct && provider !== "once") result = await portalSession.match(input);
    else if (direct) {
      const state = await chrome.storage.session.get("connection");
      if (run !== activeAI || !await portalSession.checkCurrent() || run !== activeAI) return;
      if (!state.connection) { text("model", t("noBridge")); return; }
      result = await api("/map", input, "POST", state.connection);
    } else result = await api("/map", input);
    if (run !== activeAI) return;
    if (result.provider !== "rules") drawFields(result.mappings);
    text("model", result.provider === "device" ? t("device") : result.provider === "rules" ? t(direct ? "rules" : "fallback") :
      [result.provider === "cloud" ? "OpenRouter" : "Ollama", result.model].filter(Boolean).join(" · "));
  } catch { if (run === activeAI) text("model", t("fallback")); }
  finally { if (run === activeAI) $("ai").disabled = false; }
}
function manualEdit() {
  // Never replace a manual selection with a late model response.
  if ($("ai").disabled) text("model", "");
  activeAI++;
  matchOnNextForm = false;
  $("ai").disabled = false;
  $("confirm").checked = false;
  count();
}
function drawFields(proposals) {
  const controls = group().items;
  const matches = suggest(controls, paper, portal, proposals);
  const rows = [];
  for (const [i, field] of controls.entries()) {
    const match = matches[i];
    const choices = fields.filter(f => paper[f.key] && compatible(field.type, f.key));
    if (!choices.length) continue;
    const row = node("div", "", "field");
    const label = node("label", "", "check");
    const check = node("input");
    check.type = "checkbox";
    check.checked = match.checked;
    label.append(check, node("span", field.label));
    const select = node("select");
    select.setAttribute("aria-label", field.label);
    select.dataset.id = field.id;
    select.add(new Option(t("skip"), ""));
    for (const f of choices) select.add(new Option(t(f.key), f.key));
    select.value = match.key;
    check.disabled = !select.value;
    const value = node("p", paper[select.value]);
    const hint = node("small", match.confidence ? [t(match.confidence), match.reason].filter(Boolean).join(" · ") : "");
    select.onchange = () => {
      check.disabled = !select.value;
      check.checked = Boolean(select.value);
      value.textContent = paper[select.value] || "";
      hint.textContent = "";
      manualEdit();
    };
    check.onchange = manualEdit;
    row.append(label, select, value, hint);
    rows.push(row);
  }
  $("fields").replaceChildren(...rows);
  $("confirm").checked = false;
  text("confirmation", t("confirm") + " · " + (scan.name || portal));
  count();
}
function assignments() {
  return [...$("fields").querySelectorAll("input:checked")].map(check => {
    const select = check.closest(".field").querySelector("select");
    return { id: select.dataset.id, key: select.value, value: paper[select.value] };
  });
}
function count() {
  const n = assignments().length;
  text("apply", t("fill") + " · " + n);
  $("apply").disabled = !n || !$("confirm").checked;
}
$("confirm").onchange = () => {
  matchOnNextForm = false;
  if ($("ai").disabled) text("model", "");
  activeAI++;
  $("ai").disabled = false;
  count();
};
async function changeForm(undo) {
  const current = scan;
  const id = tabId;
  const list = undo ? [] : assignments();
  if (!current || (!undo && (!list.length || !$("confirm").checked))) return;
  activeAI++;
  const button = $(undo ? "undo" : "apply");
  button.disabled = true;
  try {
    if ((await activeTab())?.id !== id || current !== scan) throw new Error();
    if (direct && !await portalSession.checkCurrent()) return;
    // A revoked browser session cannot apply a previously previewed paper.
    if (identity) await api("/library/profile");
    if ((await activeTab())?.id !== id || current !== scan ||
        (!undo && (!paper || !$("confirm").checked || JSON.stringify(assignments()) !== JSON.stringify(list)))) throw new Error();
    const result = await chrome.tabs.sendMessage(id, {
      action: undo ? "undo" : "apply", id: current.id, assignments: list,
    });
    if (current !== scan) return;
    if (!result || result.stale) throw new Error();
    show("formArea", false);
    show("done");
    $("done").scrollIntoView({ block: "center" });
    show("undo", !undo && result.filled > 0);
    text("count", undo ? t("restored") + " · " + result.restored : t("filled") + " · " + result.filled + " / " + list.length);
    text("portalInfo", "");
    $("undo").disabled = false;
  } catch (error) {
    message(error.message === "expired" ? "expired" : "stale");
    if (current === scan) await inspect();
  }
}
$("apply").onclick = () => changeForm(false);
$("undo").onclick = () => changeForm(true);

$("snapshot").onclick = async () => {
  try {
    snapshot = await chrome.tabs.sendMessage(tabId, { action: "snapshot" });
    $("text").value = snapshot.content;
    show("export");
  } catch { message("go"); }
};
$("save").onclick = () => {
  if (!snapshot || !$("text").value.trim()) return;
  const data = { ...snapshot, content: $("text").value.trim() };
  const link = document.createElement("a");
  link.download = "UniBridgeAI-page-snapshot.json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
};
$("language").onchange = () => {
  translate($("language").value);
  localStorage.setItem("locale", language);
  fillQueries();
  if (direct) portalSession.render();
  if (results.length) renderWorks();
  if (!paper) { inspect(); return; }
  if (!$("formArea").hidden) {
    for (const select of $("fields").querySelectorAll("select")) {
      for (const option of select.options) option.text = t(option.value || "skip");
    }
    text("confirmation", t("confirm") + " · " + (scan.name || portal));
    count();
  }
};
chrome.tabs.onActivated.addListener(async info => {
  if (info.windowId === await panelWindow) inspect();
});
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (id !== tabId) return;
  if (changes.status === "loading") {
    // Keep results while the same tab loads a publication form. Discard the
    // old DOM targets and re-check the active account on the new document.
    activeScan++;
    activeAI++;
    scan = null;
    show("formArea", false);
    show("done", false);
    if (changes.url && portals[new URL(changes.url).hostname] !== portal && direct) portalSession.stop("changed");
    return;
  }
  if (changes.status === "complete" || changes.url) inspect();
});
text("version", "UniBridge AI · " + (manifest.version_name || manifest.version));
function selectSource(usePortal) {
  sourceRevision++;
  activeSearch++;
  clearTimeout(expiry);
  clearTimeout(typing);
  direct = usePortal;
  identity = connection = null;
  results = [];
  portalSession.stop("");
  for (const id of ["works","authors","query"]) $(id).replaceChildren();
  text("name","");
  text("initials","");
  $("filter").value = "";
  $("direct").setAttribute("aria-pressed", direct);
  $("bridge").setAttribute("aria-pressed", !direct);
  show("account",false);
  show("tools",!direct);
  show("welcome",!direct);
  inspect();
  if (!direct) refreshAccount();
}
$("direct").onclick = () => { if (!direct) selectSource(true); };
$("bridge").onclick = () => { if (direct) selectSource(false); };
translate(localStorage.getItem("locale") || navigator.language.split("-")[0]);
portalSession.init();
selectSource(true);

async function checkForUpdate() {
  const base = site + "/downloads/UniBridgeAI-Form-Assistant";
  try {
    const response = await fetch(base + ".json", {
      credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return;
    const { version } = await response.json();
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) return;
    const current = manifest.version.split(".").map(Number);
    const difference = version.split(".").map((n, i) => Number(n) - current[i]).find(Boolean);
    if (difference > 0) {
      $("download").href = base + ".zip";
      text("newVersion", version);
      show("upgrade");
    }
  } catch { /* The release link stays available offline. */ }
}
checkForUpdate();
