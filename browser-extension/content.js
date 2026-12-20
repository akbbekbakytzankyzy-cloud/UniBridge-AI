(() => {
  const { portals, blocked, classify, compatible, fields } = globalThis.UniBridgeAutofill;
  const portal = portals[location.hostname];
  if (!portal || window.top !== window || location.origin !== "https://" + location.hostname) return;

  const visible = el => el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest("[hidden],[inert],[aria-hidden=true]") &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const clean = text => (text || "").replace(/\s+/g, " ").trim();
  const firstVisible = selector => [...document.querySelectorAll(selector)].find(visible);
  const { account, accountKey, read } = UniBridgePortal;
  let reading;
  function loginPage() {
    return Boolean(firstVisible('input[type=password], input[autocomplete="one-time-code"]')) ||
      /\/(login|sign-in|signin|auth)([./?#]|$)/i.test(location.pathname + location.hash);
  }
  const controls = 'input:not([type]),input[type=text],input[type=number],input[type=url],textarea,select,[contenteditable=true]';
  const typeOf = el => el.isContentEditable ? "contenteditable" : el.localName === "select" ? "select" : el.type;
  const valueOf = el => el.isContentEditable ? el.textContent : el.value;
  function labelText(node) {
    if (!node || node.matches("input,textarea,select,[contenteditable]")) return "";
    // Exclude nested form values and select options from the AI payload.
    const copy = node.cloneNode(true);
    copy.querySelectorAll("input,textarea,select,button,[contenteditable],script,style,[hidden],[aria-hidden=true]").forEach(el => el.remove());
    return clean(copy.textContent);
  }
  const labelOf = el => {
    if (portal === "LMS" && el.id === "id_name" && el.form?.querySelector("#id_externalurl")) return "Resource name";
    if (portal === "LMS" && el.id === "id_externalurl") return "External URL";
    const refs = el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => labelText(document.getElementById(id))).join(" ");
    const label = el.labels?.[0] || el.closest(".form-group,.form-item,.fitem,.ant-form-item,.mat-mdc-form-field")?.querySelector("label,mat-label");
    const text = clean(labelText(label) || refs || el.getAttribute("aria-label") || el.placeholder ||
      el.name?.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ") || "");
    return text.replace(/[*:]+$/g, "").trim().slice(0, 120);
  };
  function eligible(el, label) {
    if (!visible(el) || !el.matches(controls) || el.matches(":disabled,[aria-disabled=true],[aria-readonly=true]") ||
        el.readOnly || el.multiple || el.closest('[role=search],nav,[role=navigation]') ||
        !label || !["text", "number", "url", "textarea", "select", "contenteditable"].includes(typeOf(el))) return false;
    const metadata = [label, el.name, el.id, el.autocomplete, el.placeholder].join(" ");
    return !blocked.test(metadata) && !/\b(?:name|given-name|family-name|cc-\w+|tel)\b/i.test(el.autocomplete || "") &&
      !/^(?:name|имя|есім|фио|full name|аты-жөні)$/i.test(label) &&
      !(el.isContentEditable && el.querySelector(":not(br,p,div,span)"));
  }
  let scan;
  let undo;
  function inspect() {
    scan = null;
    if (loginPage()) return { login: true, groups: [] };
    const groups = new Map();
    const targets = new Map();
    const dialog = firstVisible('dialog[open],[aria-modal="true"]');
    for (const el of (dialog || document).querySelectorAll(controls)) {
      const label = labelOf(el);
      if (!eligible(el, label)) continue;
      const form = el.form || el.closest('form,[role=form],dialog,[role=dialog]') || document.body;
      if (!groups.has(form)) groups.set(form, { items: [], occupied: 0, score: 0 });
      const group = groups.get(form);
      if (clean(valueOf(el))) { group.occupied++; continue; }
      if (group.items.length >= 80) continue;
      const id = "f" + targets.size;
      const type = typeOf(el);
      group.items.push({ id, label, type });
      if (classify(label, portal)) group.score++;
      targets.set(id, { el, label, type, form });
    }
    scan = { id: crypto.randomUUID(), targets, url: location.href, name: account(), key: accountKey() };
    return { id: scan.id, name: scan.name, key: scan.key, groups: [...groups.values()].filter(g => g.items.length).sort((a,b) => b.score - a.score) };
  }

  function setValue(el, type, value) {
    if (type === "contenteditable") el.textContent = value;
    else {
      const proto = type === "select" ? HTMLSelectElement.prototype :
        type === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function matches(target) {
    const { el, label, type, form } = target;
    return eligible(el, label) && labelOf(el) === label && typeOf(el) === type &&
      (el.form || el.closest('form,[role=form],dialog,[role=dialog]') || document.body) === form;
  }
  function apply(message) {
    if (!scan || scan.id !== message.id || scan.url !== location.href || loginPage() || accountKey() !== scan.key) return { stale: true };
    const edits = [];
    const original = scan;
    scan = null;
    for (const { id, key, value } of message.assignments) {
      const target = original.targets.get(id);
      if (!target || !matches(target) || !compatible(target.type, key) || original.url !== location.href ||
          accountKey() !== original.key || loginPage()) continue;
      const { el, type } = target;
      const before = valueOf(el);
      if (clean(before) || !value || value.length > fields.find(f => f.key === key).max ||
          (el.maxLength >= 0 && value.length > el.maxLength)) continue;
      let next = value;
      if (type === "select") {
        const options = [...el.options].filter(o => !o.matches(":disabled") && o.value &&
          (o.value === value || clean(o.text) === value));
        if (options.length !== 1) continue;
        next = options[0].value;
      } else if (el instanceof HTMLInputElement) {
        const probe = el.cloneNode(false);
        probe.value = value;
        if (probe.value !== value || !probe.validity.valid) continue;
      }
      setValue(el, type, next);
      if (valueOf(el) === next) edits.push({ ...target, before, next });
    }
    undo = { id: original.id, url: original.url, edits, key: original.key };
    return { filled: edits.length };
  }
  function revert(id) {
    if (!undo || undo.id !== id || location.href !== undo.url || accountKey() !== undo.key || loginPage()) return { stale: true };
    let restored = 0;
    for (const edit of undo.edits) {
      if (!matches(edit) || valueOf(edit.el) !== edit.next) continue;
      setValue(edit.el, edit.type, edit.before);
      restored++;
    }
    undo = null;
    return { restored };
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.url !== chrome.runtime.getURL("panel.html")) return;
    if (msg.action === "portal-check") reply({ valid: !loginPage() && Boolean(msg.key) && accountKey() === msg.key });
    if (msg.action === "portal-read") {
      reading?.abort();
      reading = new AbortController();
      read(reading.signal, msg.key, loginPage).then(reply, () => reply({ stale: true }));
      return true;
    }
    if (msg.action === "portal-stop") {
      reading?.abort();
      scan = undo = null;
      reply({ ok: true });
    }
    if (msg.action === "scan") reply(inspect());
    if (msg.action === "apply") reply(apply(msg));
    if (msg.action === "undo") reply(revert(msg.id));
  });
})();
