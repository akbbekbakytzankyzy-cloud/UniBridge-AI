// Shared, dependency-free matching/validation helpers used by the extension UI.
(() => {
  const fields = [
    { key: "title", label: "Title", max: 500, hints: ["publication title", "article title", "title", "название статьи", "название публикации", "название", "заголовок", "мақала атауы", "жарияланым атауы", "атауы"] },
    { key: "authors", label: "Authors", max: 2000, hints: ["authors", "author", "авторы", "автор", "авторлар", "автор(ы)"] },
    { key: "year", label: "Publication year", max: 4, hints: ["publication year", "year of publication", "year", "год публикации", "год издания", "год", "жарияланған жылы", "жыл"] },
    { key: "doi", label: "DOI", max: 300, hints: ["digital object identifier", "doi"] },
    { key: "venue", label: "Journal / conference", max: 300, hints: ["journal or conference", "journal", "conference", "publication venue", "venue", "журнал", "конференция", "басылым", "журнал атауы"] },
    { key: "abstract", label: "Abstract / description", max: 5000, hints: ["abstract", "description", "summary", "аннотация", "реферат", "описание", "аңдатпа", "түйін", "сипаттама"] },
    { key: "url", label: "Article URL", max: 2048, hints: ["article url", "publication url", "article link", "doi url", "url", "ссылка на статью", "ссылка на публикацию", "мақала сілтемесі", "сілтеме"] },
  ];

  const normalize = (value) => String(value || "")
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, " ")
    .trim();

  const portals = {
    "du.astanait.edu.kz": "DU",
    "my-du.astanait.edu.kz": "MyDU",
    "lms.astanait.edu.kz": "LMS",
  };
  const blocked = /password|парол|құпия|login|username|логин|почт|пошт|e.?mail|телефон|phone|mobile|token|captcha|passcode|\botp\b|secret|address|адрес|iin\b|иин|жсн|birth|salary|grade|score|оценк|баға|student|студент|department|кафедр|должност|position|(?<!re)search|поиск|іздеу|first.?name|last.?name|full.?name|фамил|отчеств|фио|жалақы|зарплат|@|https?:|[0-9]{6}/i;
  function classify(labelText, portal) {
    if (blocked.test(labelText)) return null;
    const label = normalize(labelText);
    const aliases = portal === "LMS"
      ? { "external url": "url", "внешний url": "url", "сыртқы url": "url", "resource name": "title", "название ресурса": "title", "ресурс атауы": "title" }
      : { "наименование публикации": "title", "publication name": "title", "выходные данные": "venue", "название журнала": "venue", "journal title": "venue", "journal name": "venue", "ссылка doi": "url" };
    if (Object.hasOwn(aliases, label)) return fields.find(f => f.key === aliases[label]);
    // Prefer a complete phrase over a generic word, e.g. DOI URL and журнал атауы.
    let best = null;
    let length = 0;
    for (const field of fields) for (const hint of field.hints) {
      const term = normalize(hint);
      if (term.length > length && (" " + label + " ").includes(" " + term + " ")) {
        length = term.length;
        best = field;
      }
    }
    return best;
  }

  function compatible(type, key) {
    if (type === "number") return key === "year";
    if (type === "url") return key === "url";
    if (type === "select") return ["year", "venue"].includes(key);
    return fields.some(field => field.key === key);
  }

  function suggest(controls, publication, portal, proposals = []) {
    const byId = new Map(proposals.map(p => [p.field_id, p]));
    const used = new Set();
    return controls.map(control => {
      const rule = classify(control.label, portal)?.key;
      const ai = byId.get(control.id);
      const key = ai?.source_key || rule;
      if (!key || blocked.test(control.label) || !compatible(control.type, key) || !publication[key] || used.has(key)) {
        return { key: "", checked: false };
      }
      used.add(key);
      const conflict = rule && rule !== key;
      const checked = !conflict && (ai?.source_key ? ai.confidence === "high" : Boolean(rule));
      return { key, checked, reason: ai?.source_key ? ai.reason : "", confidence: ai?.source_key ? ai.confidence : "" };
    });
  }

  function validatePublicationFile(payload, fileSize = 0) {
    if (fileSize > 1_000_000) throw new Error("The selected JSON file is too large.");
    const source = payload?.publication;
    if (payload?.format !== "unibridge-publication-v1" || !source) {
      throw new Error("Choose a publication JSON file exported from UniBridgeAI.");
    }
    const publication = {};
    for (const field of fields) {
      const value = source[field.key];
      if (field.key === "year" && typeof value === "number") publication[field.key] = String(value);
      else if (typeof value === "string") publication[field.key] = value.trim();
      else publication[field.key] = "";
      if (publication[field.key].length > field.max) {
        throw new Error(`${field.label} exceeds the allowed length.`);
      }
    }
    if (!publication.title) throw new Error("The publication file has no title.");
    if (publication.year && !/^(18\d{2}|19\d{2}|20\d{2}|21\d{2}|2200)$/.test(publication.year)) {
      publication.year = "";
    }
    if (publication.url) {
      try {
        const url = new URL(publication.url);
        if (url.protocol !== "https:" || url.username || url.password) publication.url = "";
      } catch {
        publication.url = "";
      }
    }
    return publication;
  }

  globalThis.UniBridgeAutofill = Object.freeze({ fields, classify, validatePublicationFile, blocked, portals, compatible, suggest });
})();
