// Loaded in the portal's isolated world. No page data is read on injection.
(() => {
  const menu = "header,.profile-menu,.usermenu,.navbar,[data-testid='account-menu']";
  const names = [
    ".usermenu .usertext", ".usermenu .userfullname", ".usermenu [data-region='user-full-name']",
    "header [data-user-name]", "header .user-name", "header .username", ".profile-menu .full-name",
    ".navbar .user-name", ".navbar .user-fullname", "[data-testid='user-full-name']", "[data-my-profile] .full-name",
    ".usermenu .userinitials[title]", ".usermenu .initials[title]", ".my-profile .profile-name",
  ].join(",");
  const clean = value => (value || "").replace(/\s+/g, " ").trim();
  const person = value => /^[\p{L}\p{M}.'’ -]{3,100}$/u.test(value) && value.includes(" ");
  const canonical = name => name.toLowerCase().split(/\s+/).sort().join(" ");
  const visible = el => !el.closest("[hidden],[inert],[aria-hidden=true],template") &&
    (el.ownerDocument !== document || (el.getClientRects().length &&
       el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })));
  function account(doc = document) {
    for (const el of doc.querySelectorAll(names)) {
      if (!visible(el)) continue;
      const name = clean(el.matches(".initials,.userinitials") ? el.title : (el.innerText || el.textContent));
      if (person(name) && !/^(my profile|personal account|мой профиль|личный кабинет|менің профилім|жеке кабинет|sign in|log in)$/i.test(name)) return name;
    }
    return "";
  }

  // Only follow links from the portal's own navigation. No guessing account
  // identifiers, redirects, arbitrary query strings, form actions or remote sites.
  function route(href, base, ownMenu) {
    let url;
    try { url = new URL(href, base); } catch { return; }
    if (url.origin !== new URL(base).origin || url.username || url.password || url.hash) return;
    const path = url.pathname.replace(/^\/(en|ru|kk|kz)\//, "/").replace(/\/$/, "");
    if (path === "/user/profile.php" && ownMenu && /^(\?id=\d{1,12})?$/.test(url.search))
      return { kind: "profile", url: url.href };
    if (url.search) return;
    if (/^\/(my-profile|my\/profile|account\/profile|profile|personal-cabinet\/profile)$/.test(path))
      return { kind: "profile", url: url.href };
    if (/^\/(my-publications|my\/publications|profile\/publications|account\/publications|personal-cabinet\/publications)$/.test(path))
      return { kind: "works", url: url.href };
  }
  function links(doc, base) {
    const found = new Map();
    for (const a of doc.querySelectorAll("a[href]")) {
      if (!a.closest(menu + ",nav,aside,[data-my-profile]") || !visible(a) || a.hasAttribute("download")) continue;
      const item = route(a.getAttribute("href"), base, Boolean(a.closest(".usermenu,.profile-menu,[data-testid='account-menu']")));
      if (item && !found.has(item.kind)) found.set(item.kind, item.url);
    }
    return found;
  }
  function accountKey() {
    const name = account();
    if (!name) return "";
    const owner = document.querySelector("header [data-user-id],.usermenu [data-user-id],.usermenu[data-userid],.usermenu [data-userid],.profile-menu[data-user-id]");
    const id = owner?.getAttribute("data-user-id") || owner?.getAttribute("data-userid");
    const self = document.querySelector(".usermenu a[href*='/user/profile.php'],.profile-menu a[href*='/user/profile.php']");
    const url = self && route(self.getAttribute("href"), location.href, true)?.url;
    return JSON.stringify([name, /^\d{1,18}$/.test(id) ? id : "", url || ""]);
  }
  const publicationRoots = "[data-my-publications],.my-publications,#my-publications";
  const profileRoots = "[data-my-profile],.my-profile,#my-profile";
  function readProfile(root, out) {
    const title = root.querySelector(".profile-name,.full-name,[data-profile-name]");
    if (title && person(clean(title.textContent)) && canonical(clean(title.textContent)) !== canonical(out.name)) return;
    for (const el of root.querySelectorAll('a[href], [data-orcid], [data-openalex-id], .orcid, .openalex-id, dd, td, p, li')) {
      if (!visible(el) || el.closest(publicationRoots + ",.publications,article,form,[contenteditable]")) continue;
      const text = clean(el.innerText || el.textContent);
      if (text.length > 160) continue;
      const label = el.matches("dd,td") ? clean(el.previousElementSibling?.textContent) : "";
      const link = el.getAttribute("href") || "";
      const hint = [label, text, link].join(" ");
      const orcid = el.getAttribute("data-orcid") || (/orcid/i.test(hint) || el.matches(".orcid") ?
        hint.match(/\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/i)?.[0] : "");
      const author = el.getAttribute("data-openalex-id") || (/openalex/i.test(hint) || el.matches(".openalex-id") ?
        hint.match(/\bA\d{1,20}\b/i)?.[0] : "");
      if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(orcid)) out.orcids.add(orcid.toUpperCase());
      if (/^A\d{1,20}$/i.test(author)) out.authors.add(author.toUpperCase());
    }
  }
  function readWorks(root, out) {
    const { classify, fields } = UniBridgeAutofill;
    for (const row of root.querySelectorAll("tr,article,[data-publication],.publication-item,li")) {
      if (!visible(row) || row.closest("thead,form,nav,[contenteditable]") || out.publications.length >= 50) continue;
      const work = {};
      if (row.cells?.length) {
        const headers = row.closest("table").querySelectorAll("thead th");
        for (const [i, cell] of [...row.cells].entries()) {
          const key = classify(cell.getAttribute("data-label") || headers[i]?.textContent)?.key;
          if (key && visible(cell)) work[key] = clean(cell.innerText || cell.textContent);
        }
      }
      for (const { key, max } of fields) {
        const el = row.querySelector('[data-field="' + key + '"],.publication-' + key + ',[itemprop="' + (key === "title" ? "headline" : key) + '"]');
        if (el && visible(el)) work[key] = clean(el.innerText || el.textContent);
        if (work[key]?.length > max) delete work[key];
      }
      const heading = row.querySelector("h2,h3,h4,.title");
      if (!work.title && heading && visible(heading)) work.title = clean(heading.textContent);
      if (!work.title || work.title.length > 500) continue;
      const doiAnchor = row.querySelector('a[href^="https://doi.org/"]');
      work.doi = (work.doi || (doiAnchor && visible(doiAnchor) && doiAnchor.getAttribute("href")) || "")
        .match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0]?.slice(0,300) || "";
      if (work.doi) work.url = "https://doi.org/" + work.doi;
      else delete work.url;
      out.publications.push(work);
    }
  }
  function extract(doc, url, kind, out) {
    if (doc !== document && doc.querySelector("input[type=password]")) return;
    const header = account(doc);
    if (header && canonical(header) !== canonical(out.name)) return;
    const main = doc.querySelector("main,[role=main],#region-main");
    const profile = doc.querySelector(profileRoots) || (kind === "profile" && main);
    if (profile) readProfile(profile, out);
    const publications = doc.querySelector(publicationRoots) ||
      (kind === "works" ? main : profile && profile.querySelector(".publications,#publications"));
    if (publications) readWorks(publications, out);
  }
  async function read(signal, expected, loginPage) {
    const valid = () => !signal.aborted && !loginPage() && expected && accountKey() === expected;
    if (!valid()) return { stale: true };
    const out = { name: account(), orcids: new Set(), authors: new Set(), publications: [], pages: 1 };
    const page = location.href;
    const nav = links(document, page);
    const kind = route(page, page, nav.get("profile") === page)?.kind;
    extract(document, page, kind, out);
    for (const section of ["profile", "works"]) {
      const url = nav.get(section);
      if (!url || page === url || !valid()) continue;
      try {
        const response = await fetch(url, {
          method: "GET", credentials: "same-origin", mode: "same-origin", redirect: "error",
          referrerPolicy: "no-referrer", cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
        });
        if (!response.ok || !response.headers.get("content-type")?.includes("text/html") ||
            Number(response.headers.get("content-length")) > 2000000) continue;
        const html = await response.text();
        if (!valid() || html.length > 2000000) continue;
        // A template is inert. No scripts, subresources or page actions are run.
        const template = document.createElement("template");
        template.innerHTML = html;
        const doc = template.content;
        if (doc.querySelector('input[type=password]')) continue;
        const name = account(doc);
        if (name && canonical(name) !== canonical(out.name)) return { stale: true };
        extract(doc, url, section, out);
        out.pages++;
        if (section === "profile" && !nav.has("works")) nav.set("works", links(doc, url).get("works"));
      } catch { /* SPA or unavailable page. Retain the visible results. */ }
    }
    if (!valid()) return { stale: true };
    const ambiguous = out.orcids.size > 1 || out.authors.size > 1;
    return {
      name: out.name, pages: out.pages, publications: out.publications, ambiguous,
      orcid: !ambiguous && [...out.orcids][0] || "", author: !ambiguous && [...out.authors][0] || "",
    };
  }
  globalThis.UniBridgePortal = Object.freeze({ account, accountKey, read, route });
})();
